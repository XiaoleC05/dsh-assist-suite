/**
 * 对话助手套件的融合插件（包根 Loader 行）。
 *
 * 一个插件主体同时承载：
 *   - Confluence：工作区总线 / 长期记忆 / 用户画像 / 风格卡（8 个工具 + 面板路由）
 *   - pro-prompt：输入框语音与提示词优化（面板路由 + 密钥设置）
 *   - 风格预设：按场景注入表达风格，并在回复落地时检查禁用词
 *   - 合并后的浏览器模块（入口页 + 记忆面板 + 输入框按钮）
 *   - 「重启应用」路由：Windows 桌面端没有可用的重启入口，这里提供一个设置页按钮
 *     的后端（延迟拉起新的桌面实例，再退出旧的主进程）。
 *
 * 三个功能是同一个插件里的模块（src/<module>/），各自导出 apply(ctx, config)，
 * 由这里统一挂载；插件列表只有一行、只有一份清单。
 */
import z from '@deepseek-ai/schemastery'
import { isDesktopHost, relaunchDesktop } from './src/restart.js'
import { JSON_HEADERS, guard } from './src/web.js'
import * as confluence from './src/confluence/index.js'
import * as proPrompt from './src/pro-prompt/index.js'
import * as style from './src/style/index.js'

export const name = 'assist-suite'

/** 成员可能用到的服务并集。 */
export const inject = ['tools', 'webServer', 'systemPrompt', 'subprocess', 'workingDirectory', 'llm']

/** 融合配置：每个模块拿自己的 section。 */
export const Config = z.object({
  confluence: z.any(),
  proPrompt: z.any(),
  style: z.any(),
})

const RESTART_STATUS_PATH = '/assist-suite/restart/status'
const RESTART_PATH = '/assist-suite/restart'

/** 输出质量技能正文：对最终回答做优化与统一规范。 */
// Adversarial review (`grill-me`): the counterpart to the reply styles. A style
// changes the tone; this skill changes the job — interrogate the plan instead of
// reassuring the author. Kept short so the model actually follows the order.
const GRILL_SKILL = `# 拷问（grill-me）

用途：被要求“拷问我”“评审这个方案”“找漏洞”时使用。目标是找出会让方案失败的东西，不是让作者舒服。
语气：短句、直接、不夸、不铺垫。结论必须能落到“能不能上”。

## 1 复述

用一句话复述方案要点，确认双方理解一致。只写一句，不复述原话。

## 2 隐含假设

列出 3–5 条方案成立所依赖的假设，每条后面写“若不成立会怎样”。
假设要具体到可验证：数据量、用户行为、依赖服务、成本、时间。

## 3 致命问题

最多 3 条，按影响排序。每条写：
- 现象（会在什么时候暴露）
- 判据（怎么验证它存在：指标、命令、实验）
- 代价（不解决会损失什么）

## 4 反例与边界

给出至少一个会让方案失效的场景：规模、并发、极端输入、依赖失败、资金或合规约束。

## 5 追问

最多 5 个问题，一次问完。问题必须能用“是/否/一个数字”回答，不要问开放式的“你怎么看”。

## 6 结论

三选一：能上 / 不能上 / 补一条才能上。
写清补哪一条，以及补完怎么验证。

## 禁止

- 不写“整体思路不错”“可以考虑优化”这类没有判据的话。
- 不给未经验证的数字。
- 不重复作者的表述超过一句。
- 拷问结束后不追加安慰或总结段。
`
const OUTPUT_QUALITY_SKILL = `# 输出优化与统一规范

用于给出最终回答前的润色与自检。目标是让回答清晰、一致、可执行，而不是改变事实或结论。

## 1 结构

- 结论先行：第一段直接回答“做了什么 / 是什么 / 结论是什么”；需要细节时再用小标题或要点展开。
- 同一段内只讲一件事；并列内容用列表，对比内容用表格，步骤用编号列表。
- 超过三层嵌套的列表改为小标题；空话、套话、重复结论一律删掉。
- 长回答先给三行以内的摘要，再给细节；能一句说清就不写三句。

## 2 一致性与术语

- 同一概念全文只用一个名称；首次出现给出中文与英文/缩写，例如“验收关卡（S5）”。
- 人称与时态统一；中文用全角标点，中英文之间留一个空格，代码、路径、命令用等宽格式。
- 数字、单位、日期格式全文一致；路径写成可点击的完整相对路径或 \`文件:行\`。
- 标题层级连续，不跳级；列表标记统一（- 或 1.），不混用。

## 3 格式

- 代码块标注语言；命令块可直接复制执行，不夹带说明文字。
- 表格列对齐，表头简洁；表格只用于真正的多维对比。
- 引用外部内容时给出链接；不编造链接、文件名、命令输出。
- 不建议用表情符号、全大写强调或大量加粗代替结构。

## 4 事实与验证

- 只写本会话真实做过、真实运行过的内容；未验证的结论必须标注“未验证：原因”。
- 引用工具输出时保留关键数字与退出码；不把推测写成事实。
- 不删除用户已有的验收标准；不为了好看而改写结论。

## 5 交付前自检

1. 第一段是否直接给出结论？
2. 每条结论是否都有依据（运行输出、文件位置、来源链接）？
3. 术语、人称、标点、日期格式是否全文一致？
4. 是否存在重复段落、空话、未解释的缩写？
5. 需要用户决策的事项是否已单独列出，并给出推荐项？
6. 未验证内容是否已标注？

按需只应用与当前回答相关的规则，不要为了“规范”而堆砌模板或把短回答写长。`

// Route helpers shared with the other plugin modules (src/web.js): the same
// trust fence and no-store JSON envelope as the host's own `/api` routes.
// Restarting is delegated to a detached helper (src/restart.js): a plugin host is
// a desktop child process, so killing the app here would take the host down
// before any relauncher could run.

/**
 * 组装融合插件。
 * @param ctx - Cordis 宿主上下文
 * @param config - 融合配置
 */
export function apply(ctx, config) {
  const confluenceConfig = config?.confluence
  confluence.apply(ctx, confluenceConfig !== null && typeof confluenceConfig === 'object' ? confluenceConfig : {})

  const promptConfig = config?.proPrompt
  proPrompt.apply(ctx, promptConfig !== null && typeof promptConfig === 'object' ? promptConfig : {})


  const styleConfig = config?.style
  style.apply(ctx, styleConfig !== null && typeof styleConfig === 'object' ? styleConfig : {})

  // Quality gate as a runtime skill: no external executable, no extra credentials.
  // Agents load it through the skill tool when they need output polish or a final check.
  let skills
  try {
    skills = ctx.get('skills')
  } catch {
    skills = undefined
  }
  if (skills !== null && skills !== undefined && typeof skills.register === 'function') {
    ctx.effect(() => skills.register({
      name: 'output-quality',
      description: '输出优化与统一规范：结论先行、结构一致、术语统一、格式与标点规范、未验证断言明确标注。',
      whenToUse: '给出最终回答前，或需要润色、统一格式与术语、做交付自检时使用。',
      source: 'runtime',
      invocation: { modelInvocable: true, userInvocable: true },
      content: OUTPUT_QUALITY_SKILL,
    }), 'assist-suite: output quality skill')

    ctx.effect(() => skills.register({
      name: 'grill-me',
      description: '对抗式评审：列出隐含假设、致命问题、反例与追问，最后给出能不能上的结论。',
      whenToUse: '需要拷问一个方案、找漏洞、判断能不能上，或用户说“拷问我 / 评审一下”时使用。',
      source: 'runtime',
      invocation: { modelInvocable: true, userInvocable: true },
      content: GRILL_SKILL,
    }), 'assist-suite: grill skill')
  }

  const webServer = ctx.webServer
  if (webServer === null || webServer === undefined || typeof webServer.register !== 'function') return

  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: RESTART_STATUS_PATH,
    resource: async (request) => {
      const rejection = guard(ctx, request)
      if (rejection) return new Response(JSON.stringify({ error: { code: rejection.code } }), { status: rejection.status, headers: JSON_HEADERS })
      return new Response(JSON.stringify({
        ok: true,
        desktop: isDesktopHost(),
        executable: typeof process.execPath === 'string' ? process.execPath : null,
        platform: process.platform,
      }), { status: 200, headers: JSON_HEADERS })
    },
  }), 'assist-suite: restart status route')

  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: RESTART_PATH,
    handler: async (req, res) => {
      const send = (status, value) => {
        if (res.headersSent) return
        res.statusCode = status
        for (const [name, headerValue] of Object.entries(JSON_HEADERS)) res.setHeader(name, headerValue)
        res.end(JSON.stringify(value))
      }
      const drain = () => {
        try { req.resume?.() } catch { /* already ended */ }
      }
      const rejection = guard(ctx, req)
      if (rejection) {
        drain()
        return send(rejection.status, { error: { code: rejection.code } })
      }
      if (req.method !== 'POST') {
        res.setHeader('allow', 'POST')
        drain()
        return send(405, { error: { code: 'method-not-allowed' } })
      }
      drain()
      const result = relaunchDesktop()
      if (!result.ok) return send(409, { error: { code: result.code, message: result.message } })
      send(202, { ok: true })
    },
  }), 'assist-suite: restart route')
}

