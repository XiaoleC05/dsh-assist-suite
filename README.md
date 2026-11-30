# dsh-assist-suite · 对话助手

**一个插件、一个仓库、一个安装项、一份清单、一个浏览器模块。** 三个功能都是这个插件内部的模块，没有各自的 `package.json`、`cordis.patch.yml` 或图标。

## 界面

- 侧栏「对话助手」→ 入口页：页内标签「概览」「高级记忆」「输入增强」。
- 输入增强页顶部「连接与密钥」：粘贴 SiliconFlow 密钥 → 保存并验证；密钥写入 DSH 凭据存储（`~/.dsh/.credentials.yaml`），保存前用 `/v1/models` 校验，清除后回落到 profile 配置 / `.env` / 环境变量。
- 输入框左侧两个按钮：语音输入（转写）与提示词优化（直接替换输入）。
- 设置 → 通用 → 「重启应用」：Windows 桌面端唯一的重启入口。
- 运行时技能 `output-quality`：交付前做输出优化与统一规范，随插件注册。

## 结构

| 路径 | 作用 |
|---|---|
| `index.js` | 唯一 Host 入口：挂载三个模块、重启路由、输出质量技能 |
| `src/confluence/` | 长期记忆模块（`lib/` 宿主实现、`client.js` 面板、8 个工具 + 7 条只读路由） |
| `src/pro-prompt/` | 输入增强模块（`lib/` 宿主实现、`client.js` 输入框按钮、密钥路由） |
| `src/crisp/` | 质量门禁模块（默认不加载，`config.crisp.enabled` 打开才生效） |
| `src/style/` | 风格预设模块：15 种风格目录、4 个场景槽位、系统提示段与选择路由 |
| `src/client/` | bundle 自有界面：入口页 `hub-assist.js`、风格页 `style-tab.js`、设置页重启行 `restart-row.js` |
| `client.js` | 合并后的浏览器模块，由 `scripts/build-client.mjs` 生成 |
| `cordis.patch.yml` | 唯一 loader 行 `assist-core` 与融合配置 |
| `locale/` | bundle 级语言资源 |
| `docs/` | 说明文档；`docs/confluence/`、`docs/pro-prompt/` 是模块的设计文档 |

## 配置

```yaml
confluence: {}     # 缺省用模块默认值
proPrompt: {}      # 缺省用模块默认值
crisp:
  enabled: false   # 设为 true 才加载质量门禁
style:
  selections:      # 四类产物各选一种风格；页面上改，写回这里
    reply: im-peer
    code: senior-engineer
    docs: manual
    webCopy: plain-product
```

## 维护

- 安装：`plugin_manager install_bundle target=D:/05_Code/dsh-assist-suite`
- 改界面：改 `src/<module>/client.js` 或 `src/client/*.js`，运行 `node scripts/build-client.mjs`，再刷新页面 / 重载 bundle。
- 改宿主：重载 bundle 或重启应用。
- 验证：`npm test`（Node 测试运行器跑全部模块测试）、`npm run check`（全量语法检查）。
- 整体停用：`set_bundle target=dsh-assist-suite enabled=false`。

## 注意

- 插件列表只有一行 `assist-core`；三个功能不能分别整行停用，Crisp 用配置开关。
- 唯一的清单、图标、入口与浏览器产物都在仓库根；模块目录只放代码、测试与设计文档。
- Confluence 的存储路径与数据格式不变，历史数据继续可用。
