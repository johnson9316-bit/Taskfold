# 轨道 01：存量 `review` 验收清零与分支合流（阶段 0）

> **定位与范围**：消化当前全部 **11 张**处于 `review` 状态的存量卡片（`card-86..90`、`card-82..85`、`card-75`、`card-57`），补核缺失的 `verify` 提交关联与当前分支构建门禁，并由人类逐一批准 `done`（或拆卡退回）后将 `feat/agent-guardrails` 合入 `main`，为轨道 02–05 腾出干净基线。
> **对应里程碑**：
> - `Agent 护栏与 CLI 闭环`（UUID：`d767e210-9398-4bac-b443-bccc64f50ce1`，短 ID：`d767e210`）— 5 张
> - `图谱重设计`（UUID：`654a9abf-0b78-49a3-b117-25b17f55a892`，短 ID：`654a9abf`，待审部分）— 5 张
> - `后续调整（二）`（UUID：`1d106956-b3ac-453e-bedb-0e495a8af4c7`，短 ID：`1d106956`，`card-57`）— 1 张
>
> **参考文档**：[版本路线图](../version-roadmap.md) · [12 竞品与替代方案](../12-竞品与替代方案.md) · [25 图谱重设计调研](../25-图谱重设计调研.md) · [21 面板 UI/UX 修复交接](../21-面板UIUX修复交接.md) · [20 面板 UI/UX 评审](../20-面板UIUX评审.md) · [CLAUDE.md](../../../../CLAUDE.md) · [AGENTS.local.md](../../../../AGENTS.local.md) · [docs/format.md](../../../../docs/format.md) · [Antigravity README](../../../../packages/antigravity/README.md)

---

## 一、公共基线、门禁与红线

- **仓库架构与多宿主现状**：单一核心 `@taskfold/core`（`packages/core`）+ 五个入口/包：`packages/openclaw`（OpenClaw 插件）、`packages/vscode`（VS Code 扩展）、`packages/antigravity`（Antigravity MCP App 插件，于 `feat/agent-guardrails` `3596a2f` 新增）、`packages/cli`（`@taskfold/cli` `0.3.0`，AI 写入通道）、`packages/ui`（共享 Lit 看板）。
- **Node 硬门槛**：`>=24.16.0`（`.nvmrc` 为 `24.21.0`；运行前先 `export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"`）。
- **门禁与构建产物**：
  - 静态与测试：`npm run typecheck`、`npm run typecheck:antigravity`（改 `packages/antigravity` 必跑）、`npm run typecheck -w packages/vscode`（改 `packages/vscode/src/extension.ts` 必跑）、`npm run check:public-names`、`npm test`、`npm run pack:check`。
  - 构建产物：`npm run build`（改了 `core` / `openclaw` / `ui` 须随提交带上重建后的 `packages/openclaw/dist/{index.js,control-ui/}`）；`npm run build:antigravity`（改了 `antigravity` / `ui` / `core` 必跑）。
- **看板写入红线**：严禁 AI 直接编辑 `.taskfold/cards/*.md`、`.taskfold/milestones/*.md`、`.taskfold/config.yml`、`.taskfold/documents/*.json`、`.taskfold/.runtime/**`、`.taskfold/.locks/**`。写入必须走 `taskfold` MCP 工具或 `node packages/cli/dist/taskfold.js ... --json`；**AI 完成工作只许 `submit` 附真实 `proof` 进 `review`，严禁擅自改标 `done`**（`card-89` 门禁，包括不得调用直接置 `done` 的 `taskfold_complete` 越过人类审核）。

---

## 二、执行规则（模式 1：单主线 + 按需独立核对子代理）

本轨道**不进行大规模新功能开发**，核心目标是「核实证据 → 人工审批 → 合入 `main`」。采用 **模式 1**：

### 1. 主代理（总控与汇报；常规 `Hydrogen (Medium)`，分支合流裁决可用 `XHigh`）
1. 开工先跑 `node packages/cli/dist/taskfold.js brief --json` 与 `node packages/cli/dist/taskfold.js verify --json` 获取最新交付状态，同时运行 `git status -sb` 与 `git log --oneline main..HEAD` 核实未合流范围。
2. 逐批次向用户清晰呈现 11 张 `review` 卡的真实提交记录、测试覆盖与遗留限制，**等待人类批准**（绝不代用户将 `review` 卡片标 `done`）。
3. 若人类明确要求退回修补或拆卡：通过 `taskfold` CLI 对问题点新建任务卡（或将原卡退回 `todo`/`running`），修改完成后重新走 `submit`；不得带病批 `done`。

### 2. 独立核对子代理（按需单派，`Hydrogen (Medium)`）
在合入 `main` 前或人类点名复验 UI 时单派：
1. **构建与回归门禁复验**：在当前分支（含 `0a771e5` 与 `3596a2f`）完整跑通 `typecheck`、`typecheck:antigravity`、`typecheck -w packages/vscode`、`check:public-names`、`npm test`、`npm run build`、`npm run build:antigravity`、`npm run pack:check` 与 `git diff --exit-code -- packages/openclaw/dist packages/openclaw/openclaw.plugin.json`。
2. **浏览器 / 宿主实机抽检（如有 UI 复查需要）**：通过 `chrome-devtools` MCP 后台静默连接本机 Chrome（`new_page` 传 `background: true`、严禁 `select_page` 传 `bringToFront: true`、视口测试用 `emulate` 不用 `resize_page`），核对 `https://openclaw.local/plugin?plugin=taskfold&id=taskfold` 上的交付徽标（`card-90`）、问答面板（`card-88`）与导图（`card-75`/`82`–`85`）无报错；若需更新本机面板产物，先跑 `openclaw gateway call plugins.controlUi.reload --params '{"pluginId":"taskfold"}'`。

---

## 三、关键验收机制与合流退出门

### 1. `taskfold verify` 核对方法与现状对照
- 运行只读核对命令：`node packages/cli/dist/taskfold.js verify --json`（可加 `--base main` 或指定卡号 `verify card-89 --json`）。
- **已核实的当前输出现状**（对照 `main` `166a73e`）：
  - `card-86`–`card-90`：当前 `verify` 报告 `state: "unmerged"`，匹配提交 `695d791`、`edd0b09`、`8ecb99b`、`138c8fe`、`cf4b2d4`、`64d5926`（均在 `feat/agent-guardrails` 上、尚未合入 `main`）。
  - `card-75`、`card-82`–`85`、`card-57`：当前 `verify` 报告 `state: "none"`（历史提交在 `card-89`/`90` 落地之前完成，commit subject 未按 `card-N` 前缀命名且未带 `submit` proof），但代码已实落入分支历史：
    - `card-75`：`e209c1a`、`229223c`、`3e85f9e`
    - `card-82`–`85`：`b6f0cc0`
    - `card-57`（首轮 UX-001–009）：`c8423f1`、`eb63e51`

### 2. 何时只由人类批准 `done`
- **全部 11 张 `review` 卡的 `done` 标记权完全属于人类**：在看板点击「批准完成」，或由人类明确审批意见后按指定操作收口；AI 不得自行批准。
- **`card-57` 特别裁决**：UX-001–009 已落 `c8423f1`，剩余 63 条（大改 12 / 令牌层 18 / 区域层 33）及 P-1–P-13 拍板题详见 [21 面板 UI/UX 修复交接](../21-面板UIUX修复交接.md)，VS Code 实机与窄屏补测已拆至 Track 02 的 `card-71`。人类需决定：**是按首轮交付批准 `card-57` 为 `done` 并把后续挑选出的大改/小改另建卡，还是将 `card-57` 继续挂在待裁决**。

### 3. 分支收口合入 `main` 的退出门（Exit Gate）
满足以下全部条件方可合入 `main`（合入方式与是否先理清工作区未提交的 `.taskfold/` 对账修改须先请人类确认）：
1. 独立核对子代理在最新 HEAD 跑通全部静态、单测、构建产物一致性与 `pack:check` 门禁；
2. 11 张 `review` 卡均获人类明确验收结论；
3. 合入 `main` 后再次运行 `node packages/cli/dist/taskfold.js verify --base main --json`，确认已批复卡片无遗漏在分支外的 `unmerged` 提交；
4. 检查本机 `~/.openclaw/openclaw.json` 加载路径与 `openclaw plugins inspect taskfold --runtime`、`antigravity` 插件（如启用）运行正常。

---

**新会话启动模板**（直接复制）：

```text
严格按 @.taskfold/documents/需求/queues/queue-01-review-and-verify.md 与 @.taskfold/documents/需求/version-roadmap.md 执行阶段 0（模式 1）：先运行 `node packages/cli/dist/taskfold.js verify --json` 与 `brief --json` 核实 11 张 review 卡片及当前分支构建门禁状态，逐批整理验收证据提交给我批准 done，经我确认后再推进 feat/agent-guardrails 合流 main（严禁擅自将任何卡标为 done 或直改 .taskfold/ 受管文件）。
```

> 状态图例：`⬜ todo` · `📥 triage` · `📦 backlog` · `🔵 running` · `🟡 review`（待人类验收/批准） · `✅ done` · `🚫 cancelled`

---

## 四、按建议推进顺位排列的队列清单（共 11 张）

### 批次 1A：`Agent 护栏与 CLI 闭环`（5 张 · 分支 `feat/agent-guardrails` `695d791..64d5926`）

| 卡片 | 里程碑 | 做什么与完成门槛 | 依据与前置 | 当前状态 |
| --- | --- | --- | --- | --- |
| `card-89` | `Agent 护栏与 CLI 闭环`（`d767e210`） | **完成需要证据，agent 只能申请完成**：核验 `taskfold submit --evidence` 进 `review`、`update`/`create` 直改 `done`/`review` 被拒、看板「批准完成」及提示修复命令；**补核已知边界**：`statuses remove/edit` 改类别与 `OpenClaw`/`Antigravity` 的 `taskfold_complete` 直写通道需知悉或决定是否同批收口 | 提交 `8ecb99b`、`64d5926`；[12-竞品与替代方案](../12-竞品与替代方案.md)；`verify` 现为 `unmerged` | 🟡 `review`（normal） |
| `card-90` | `Agent 护栏与 CLI 闭环`（`d767e210`） | **用 git 事实核对交付（`taskfold verify`）**：核验无 `gh` 降级仅用 git 不报错、识别未合入 `main` 分支提交输出 `unmerged`、看板交付徽标正常；待随分支合入 `main` 后复核由 `unmerged` 转为 `merged` | 提交 `138c8fe`、`64d5926`；依赖 `card-89` 证据链 | 🟡 `review`（normal） |
| `card-88` | `Agent 护栏与 CLI 闭环`（`d767e210`） | **提问 / 回答 / 等待闭环（`ask / answer / wait`）**：核验 `format_version` 惰性升至 `5`（`metadata.questions`）、未答问题禁止 claim、看板「等你回答」筛选与回答交互；确认与 Track 04 `card-12`（`awaiting_human`）分工 | 提交 `695d791`、`64d5926`；[docs/format.md](../../../../docs/format.md) | 🟡 `review`（normal） |
| `card-87` | `Agent 护栏与 CLI 闭环`（`d767e210`） | **`taskfold brief`：会话开头的看板摘要**：核验本仓库 98 张活跃卡输出不超过约 25 行、`--agent` 与 `--json` 结构正确、使用 `cardPhase` 不硬编码状态名 | 提交 `edd0b09`、`64d5926` | 🟡 `review`（normal） |
| `card-86` | `Agent 护栏与 CLI 闭环`（`d767e210`） | **CLI 安装 hook**：核验 `taskfold hooks install/status/uninstall` 幂等、Claude Code `PreToolUse` 拦直写 `.taskfold/`、`SessionStart` 吐 `brief`、`Stop` 提醒补进展且人手改文件不受阻（已知限制：Bash 重定向暂拦不住） | 提交 `cf4b2d4`、`64d5926` | 🟡 `review`（normal） |

### 批次 1B：`图谱重设计` 已提交导图/卡片化验收（5 张 · 提交 `e209c1a`、`b6f0cc0`、`3e85f9e`）

> 以下 5 张代码已落在分支祖先链中，目前 `taskfold verify` 返回 `state: "none"`（提交先于 `card-89`/`90`），验收时须对照提交与真实 Control UI / Antigravity 画面核查；VS Code 实机归入 Track 02 `card-71` 补测。

| 卡片 | 里程碑 | 做什么与完成门槛 | 依据与前置 | 当前状态 |
| --- | --- | --- | --- | --- |
| `card-75` | `图谱重设计`（`654a9abf`） | **图谱：节点卡片化与语义缩放**：核验 G6 HTML 节点卡片化、远近两档 LOD、不直接全图 `fitView`、DOM API + 类名样式满足 VS Code CSP、旧导图分支已清；主题/可达性剩余项已拆归 Track 03 `card-78` | 提交 `e209c1a`、`229223c`、`3e85f9e`；[25-图谱重设计调研](../25-图谱重设计调研.md) §11；前序 `card-74` 已 `done` | 🟡 `review`（high） |
| `card-82` | `图谱重设计`（`654a9abf`） | **导图 P0：修复操作性硬伤**：核验 `user-select: none`、`translate="no"`、去掉导图右侧信息栏并铺满画布、滚轮平移与 `Ctrl/⌘` 缩放、`Ctrl+0` 复位；注意当年工具仅用合成滚轮事件测试，**本轮需人工或真鼠标补充体感确认真实滚轮** | 提交 `b6f0cc0`；[25-图谱重设计调研](../25-图谱重设计调研.md) §13–14 | 🟡 `review`（high） |
| `card-83` | `图谱重设计`（`654a9abf`） | **导图 P1：展开到 N 级、两侧布局、分支配色、可读概览**：核验工具条「默认 / 1 / 2 / 3 级 / 全部」及 `Alt+1/2/3/0`、左右均衡布局、里程碑分支配色与可读缩放 | 提交 `b6f0cc0`；[25-图谱重设计调研](../25-图谱重设计调研.md) §14 | 🟡 `review`（high） |
| `card-84` | `图谱重设计`（`654a9abf`） | **导图 P2：键盘导航与编辑**：核验方向键节点间移动、`Space` 折叠、`F2` 就地改标题、`Esc` 取消、`+`/`-` 缩放与 `Ctrl+0` 复位（同时核查 `F1` 居中键位是否已齐或纳入 `card-78`） | 提交 `b6f0cc0`；[25-图谱重设计调研](../25-图谱重设计调研.md) §14 | 🟡 `review`（high） |
| `card-85` | `图谱重设计`（`654a9abf`） | **导图 P3：拖拽落点高亮、新建后聚焦、小地图**：核验拖拽落点虚线高亮与新建自动聚焦；确认接受「小地图因 G6 `minimap` 不画 HTML 节点而放弃（概览已由展开到 N 级替代）」的既定裁剪 | 提交 `b6f0cc0`；[25-图谱重设计调研](../25-图谱重设计调研.md) §14 | 🟡 `review`（high） |

### 批次 1C：`后续调整（二）` 首轮 UI/UX 交接裁决（1 张）

| 卡片 | 里程碑 | 做什么与完成门槛 | 依据与前置 | 当前状态 |
| --- | --- | --- | --- | --- |
| `card-57` | `后续调整（二）`（`1d106956`） | **面板 UI/UX 评审与优化**：评审（72 条清单）与第 1 轮 UX-001–009 已落盘提交（`c8423f1`、`eb63e51`）；人工复查交接文档中第 1 轮遗留（danger hover 边框、UX-006 读屏、VS Code `modal-dialog.ts` 兜底等）并裁决：**按首轮交付批准 `done` 并为待选 63 条/12 大改/13 拍板题另立卡**，或继续挂起待拍板；VS Code 实机与窄屏补测见 Track 02 `card-71` | 提交 `c8423f1`、`eb63e51`；[21-面板UIUX修复交接](../21-面板UIUX修复交接.md)；[20-面板UIUX评审](../20-面板UIUX评审.md) | 🟡 `review`（normal） |
