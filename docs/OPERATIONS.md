# 运维与备份

仓库被覆盖过一次：2026-12-07 16:11，`D:\05_Code\dsh-assist-suite` 只剩 5 个文件，`.git`、`index.js`、`src`、`client.js` 全部消失；同一时间 `D:\05_Code\Confluence` 与 `D:\05_Code\pro-prompt` 被重新解包出来。从 GitHub 重新克隆后恢复，测试 506 通过。

## 三条规则

1. **不要在 `D:\05_Code\` 下还原旧插件仓库。** 旧仓库（Confluence、pro-prompt）已经并入本仓库，还原它们只会把同名目录塞回来，和本仓库抢路径。
2. **恢复只从 GitHub 克隆。** `git clone https://github.com/XiaoleC05/dsh-assist-suite.git`，克隆后先 `pnpm install`（`@deepseek-ai/schemastery` 是唯一依赖），再 `npm test` 确认 510 条通过，最后才替换工作目录。
3. **替换前先备份。** 把当前目录整体移到 `D:\05_Code\_assist-suite-partial-<日期>`，不要删；确认新目录能跑通再删备份。

## 判断仓库是否被破坏

```sh
git rev-parse --is-inside-work-tree   # 不是 true 就说明 .git 没了
ls index.js src client.js             # 三个都不在 = 被覆盖
git log --oneline -1                  # 应能看到最新提交
```

三项任一异常，按上面第 2、3 条恢复。

## 备份习惯

- 每次改动后 `git push`，远端就是唯一可信副本。
- 本地重要快照：`git bundle create D:\05_Code\_backup\assist-suite-<日期>.bundle --all`。
