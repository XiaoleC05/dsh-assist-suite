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
// `grilling` is the method; `grill-me` is the user-facing entry that delegates to
// it. Structure mirrors mattpocock/skills (MIT): a design tree walked in rounds,
// where each round asks the whole frontier at once and every question carries a
// recommendation. Adapted to DSH: `ask_user_question` submits a whole round, and
// facts are gathered with file reads or a subagent instead of asking the user.
const GRILLING_SKILL = `# 拷问（grilling）

用途：用户要压测一个方案、决定或想法，或说“grill 我”“拷问我”时使用。
目标：用访谈把一棵设计树走完，直到双方对同一份方案达成一致。

## 设计树与轮次

- 把方案拆成一棵设计树：每个决定下面挂着依赖它的决定。
- “前沿”指前置条件已经确定、现在就能问的决定。
- 每一轮把整个前沿一次问完，然后等回答；依赖未决问题的，留到下一轮。

## 一轮怎么问

每个问题都要有：标题、正文（可以列多个选项）、你的推荐答案。
用 ask_user_question 一次提交整轮（questions 数组），每题 2–4 个选项，推荐项在标签后写“（推荐）”。
把问题写成“回答 yes 就等于接受推荐答案”。

没有工具可用时，纯文本按这个格式：

❓ Q1 - 标题：问题正文
➡️ 建议：xxx

## 事实与决定

- 事实由你去找：读文件、跑命令；跨多个文件时派 subagent（独立上下文）。不要问用户能自己查到的事。
- 决定属于用户：每个决定都摆到用户面前，等回答。

## 结束

前沿为空，表示每个分支都问过、没有默默假设。用户确认达成一致之前，不要动手实现。
`

const GRILL_ME_SKILL = `# grill-me

用户级入口。收到后加载并遵循 grilling 技能：按轮次推进设计树，不要一次性抛出所有问题，也不要在确认前动手实现。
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
      name: 'grilling',
      description: '设计树访谈：按轮次推进，每轮把当前前沿一次问完，每个问题带推荐答案；事实自己查，决定交用户。',
      whenToUse: '要压测一个方案或决定、需要把隐含前提逐条问清时使用。',
      source: 'runtime',
      invocation: { modelInvocable: true, userInvocable: true },
      content: GRILLING_SKILL,
    }), 'assist-suite: grilling skill')

    ctx.effect(() => skills.register({
      name: 'grill-me',
      description: '用户入口：转到 grilling，按轮次拷问方案直到达成一致。',
      whenToUse: '用户说“拷问我 / grill me / 压测这个方案”时使用。',
      source: 'runtime',
      invocation: { modelInvocable: false, userInvocable: true },
      content: GRILL_ME_SKILL,
    }), 'assist-suite: grill-me skill')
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

