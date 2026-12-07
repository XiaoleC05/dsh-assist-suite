# dsh-assist-suite

DeepSeek Harness 的一个插件包：侧栏对话助手。它把工作区长期记忆、输入增强和表达风格预设装进同一个安装项，装一次就有四个页面级能力，不需要分别安装三个插件。

当前版本 0.4.0，要求 DSH `>= 0.2.2-rc.5`、Node `>= 22`。重启按钮只在 Windows 桌面端可用。

## 安装

| 方式 | 命令 | 说明 |
|---|---|---|
| npm | `dsh plugin add dsh-assist-suite` | 发布后可用；预构建，装完不需要构建 |
| GitHub | `dsh plugin add github:XiaoleC05/dsh-assist-suite` | 立即可用，从源码装 |
| 本地开发 | `plugin_manager install_bundle target=D:/05_Code/dsh-assist-suite` | 指向开发目录，改完重载即可 |

市场（dshmarket）里的条目来自 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 列表，收录 PR 已提交，合并后一天内出现。

## 功能

| 模块 | 提供什么 | 界面位置 |
|---|---|---|
| 长期记忆 | 工作区总线、长期记忆候选、用户画像、风格卡；8 个工具 + 只读面板 | 侧栏「对话助手 → 高级记忆」 |
| 输入增强 | 语音转写、提示词结构优化、密钥管理（写入 DSH 凭据存储，保存前用 `/v1/models` 校验）；卡片上附官方站点/控制台/文档链接与余额（接口可用时） | 「输入增强」标签 + 输入框左侧两个按钮 |
| 风格预设 | 15 种风格分 5 类，给聊天回复 / 代码注释 / 文档 / 网页文案各选一种，注入系统提示；回复落地时统计禁用词命中 | 「风格」标签 |
| 拷问技能 | 两个运行时技能：`grilling`（设计树 + 轮次，一次问完当前前沿，每题带推荐答案，事实自己查）与 `grill-me`（用户入口，转到 grilling）。方法改编自 [mattpocock/skills](https://github.com/mattpocock/skills)（MIT） | 输入框「预设提问 → 拷问我」 |
| 重启应用 | 两步确认；宿主把重启交给独立助手进程，等旧实例退出再拉起 | 设置 → 通用 |

三种模块都挂在同一个宿主入口下，共用一份 `client.js`。产物是 5 个界面模块。

## 配置

配置放在 profile 的 loader 行里，缺省值来自模块内部默认值。

```yaml
confluence: {}          # 长期记忆
proPrompt:              # 输入增强
  polish: auto          # auto：识别文本已通顺就不再调润色；true/false 强制开关
  review: auto          # auto：结构优化只在出现占位符时才做第二轮复查
  quickPrompts:         # 输入框「预设提问」按钮里的条目，点一下直接发送
    - { label: 没看懂，重讲, text: 没有看懂你的回答，用大白话直观的语言再讲一遍。 }
    - { label: 给个例子, text: 给一个具体例子，说明它怎么用。 }
style:                  # 风格预设；页面改，写回这里
  selections:
    reply: im-peer      # 聊天回复
    code: senior-engineer   # 代码注释
    docs: manual        # 文档
    webCopy: plain-product  # 网页文案
```

风格目录、每个场景的默认值和禁用词由 `src/style/catalog.js` 与 `src/style/config.js` 决定；页面上的保存按钮直接写 `style.selections`，宿主随即换掉系统提示段，下一次回复生效。

## 目录

| 路径 | 作用 |
|---|---|
| `index.js` | 唯一宿主入口：挂载模块、重启路由、输出质量技能 |
| `src/confluence/` | 长期记忆模块 |
| `src/pro-prompt/` | 输入增强模块 |
| `src/style/` | 风格预设模块（目录、配置、系统提示段、禁用词检查） |
| `src/client/` | 包自有界面：入口页、风格页、设置页重启行 |
| `src/kit.js` | 两个模块共用的服务查找与日志 |
| `src/web.js` | 路由共用的鉴权与 JSON 响应 |
| `client.js` | 合并后的浏览器模块，由 `scripts/build-client.mjs` 生成 |
| `cordis.patch.yml` | 唯一 loader 行 `assist-core` 与融合配置 |
| `locale/` | 插件列表用的显示名与描述 |
| `docs/` | 详情页与设计文档（模块文档为归档） |

## 开发

```sh
node scripts/build-client.mjs   # 改界面后重建 client.js
npm test                        # 496 个用例
npm run check                   # 全量语法检查，81 个文件
```

改宿主代码后重载 bundle 或重启应用；改界面后重建并刷新页面。

## 限制

- 插件列表里只有一行 `assist-core`，模块不能分别整行停用；风格开关是 `style.enabled`。
- 所有界面在同一个 `client.js` 里，任一界面报错会影响整块界面加载。
- 系统提示段是宿主级贡献，同一 profile 的所有会话共用一份；Claude Code / Codex 这类外部子代理收不到。
- 禁用词检查只统计命中，不改写回复，也不保存原文。

## 文档

- [docs/DETAIL.md](docs/DETAIL.md)：插件详情页内容。
- [docs/README.md](docs/README.md)：文档索引。
- [docs/OPERATIONS.md](docs/OPERATIONS.md)：恢复与备份规则（仓库被覆盖过一次）。


