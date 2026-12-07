# Taskfold 版本路线图与多轨推进规范

> 更新时间：2026-12-05（五轨并行规划基线：Track 01 `review` 清零与合流 → Track 02 实测缺陷与体验收口 → Track 03 图谱重设计收口 → Track 04 Agent 无关执行底座 → Track 05 开源化改名 `kanbanfile` 与远期 M7/M9）
> 当前分支基线：`feat/agent-guardrails`（`3596a2f`），领先 `docs/openclaw-2026.9.4-enable-and-upstream-diff`（`2accc03`）与 `main`（`166a73e`）；工作区存在尚未提交的 `.taskfold/cards/`、`milestones/`、`documents/*.json` 看板对账整理，任何后续会话严禁盲目覆盖或 `git add -A`。
> 配套文档：[规划入口](README.md) · [仓库开发规范](../../../CLAUDE.md) · [本机环境事实](../../../AGENTS.local.md) · [磁盘格式规范](../../../docs/format.md) · [Antigravity 插件说明](../../../packages/antigravity/README.md) · [轨道 01](queues/queue-01-review-and-verify.md) · [轨道 02](queues/queue-02-defects-and-ux.md) · [轨道 03](queues/queue-03-graph-redesign.md) · [轨道 04](queues/queue-04-execution-runtime.md) · [轨道 05](queues/queue-05-open-source-and-m7.md)

---

## 1. 产品定位与演进原则

Taskfold 已确立为 **「Agent 无关、仓库原生的执行控制面」**（见 [[28-竞品调研-Multica]]、[[18-多宿主架构]]）：

1. **仓库主 checkout 是唯一真相源**：所有卡片、里程碑、状态模型、资料登记与交付记录都留在项目主 checkout 的 `.taskfold/`（Markdown + frontmatter + `TASKFOLD` 哨兵块），经两层跨进程文件锁、整数 `revision` CAS 与 `contentHash` 保护；任何 git worktree 中的 `.taskfold/` 副本均视为过期快照（`file-store-path-resolver.ts` 自动重路由到主 checkout）。
2. **宿主（Host）与运行时（Runtime）解耦**：OpenClaw、VS Code、Antigravity、CLI 是人与 AI 进入看板的宿主入口；实际执行任务的编码 Agent（OpenClaw subagent/ACP、Codex CLI 等）通过宿主无关的执行抽象接入，Run 的结束只产生事实与摘要，不等于 Card 完成。
3. **格式版本单向门控**：`.taskfold/config.yml` 的 `format_version` 当前为 **`5`**（v1 基础文件存储 → v2 里程碑独立文件 → v3 卡片图片 `attachments/<uuid>/` → v4 固定 4 类别 + 自定义 `statuses` → v5 结构化问答 `metadata.questions`）。旧版 core 遇到更高版本一律转为只读（`FORMAT_TOO_NEW`）；凡会让旧版 core 写坏数据的结构变更必须递增版本号并采用惰性升级。
4. **状态语义不硬编码（[[22-状态模型]]）**：引擎只依据 `.taskfold/config.yml` 中的 `category`（`unstarted` / `started` / `completed` / `cancelled`）与 `role`（如 `intake` / `review`）及卡片标记判断阶段（`cardPhase` / `phasePatch`），严禁比较具体状态名称。
5. **完成门与人类审批权（`card-89` 门禁）**：AI 代理完成任务后**只允许**通过 `node packages/cli/dist/taskfold.js submit <card-N> --evidence <ref> --summary "..." --json` 附真实证据进入 `review`；严禁直接将卡片标为 `done`（包括不得绕过 CLI 用可直接置 `done` 的 MCP 工具或直改 `.taskfold/cards/*.md`）。

---

## 2. 当前基线与里程碑盘点（全仓 99 张卡）

以 `node packages/cli/dist/taskfold.js list --include-archived --json` 与 `milestone list --json` 核实，全仓共 **99** 张卡片（活跃 98 张 + 已归档取消 1 张 `card-4`），分布于 **13** 个里程碑（另有已归档空里程碑 `后续调整（一）` `1c9bead7`）：

| 里程碑（短 ID） | 状态 | 已完成 / 已取消 | 开放卡片数 | 现状说明 |
| --- | --- | --- | --- | --- |
| `插件基线`（`715bbd46`） | `completed` | 4 `done` + 1 `cancelled(arch)` | 0 | M1 基线：`card-1/2/3/21` 已收口；`card-4` 已归档取消 |
| `多宿主改造`（`dc058a67`） | `completed` | 23 `done` + 1 `cancelled` | 0 | 核心切分、文件锁、CAS、CLI、VS Code、OpenClaw 切文件后端与 2026.9.4 对齐全部完成；`card-54` 经信任门证实不可行已取消 |
| `子需求与子看板`（`1e0b1780`） | `active` | 6 `done` | 1 | **主体已落地**（`card-61`–`66`：8 层嵌套防环、列内树、列表树、需求聚焦、多命名视图、`R1–R4` 定案）；仅剩 `card-70` 归入 Track 03 |
| `项目看板`（`b56a1f5f`） | `active` | 6 `done` + 1 `cancelled` | 5 | 剩余 M2 补验（`card-5`–`7`）、UI 入口评估（`card-56`）、看板/列表增强候选（`card-72`）归入 Track 02 |
| `交付与资料`（`2261b27d`） | `active` | 2 `done` | 1 | 基础能力与阅读器已完成（`card-44`–`45`）；剩余 `card-46` 完整验收归入 Track 02 |
| `后续调整（二）`（`1d106956`） | `active` | 3 `done` | 2 | `card-67`–`69`（CLI 里程碑/来源/资料库）已 `done`；`card-57`（`review`）归 Track 01，`card-71` 归 Track 02 |
| `Agent 护栏与 CLI 闭环`（`d767e210`） | `active` | 0 | 5 | `card-86`–`90` 全数实现并进入 `review`（在 `feat/agent-guardrails` 分支待合入 `main`），归 Track 01 |
| `缺陷修复与体验收口`（`b412df47`） | `active` | 0 | 10 | 实测缺陷 B1–B7（`card-94`–`100`）与缺陷产品设计/竞品参考（`card-91`–`93`），归 Track 02 |
| `图谱重设计`（`654a9abf`） | `active` | 3 `done` | 10 | `card-74`/`80`/`81` 已 `done`；`card-75`/`82`–`85`（5 张 `review`）归 Track 01；`card-73`/`76`/`77`/`78`/`79`（5 张开放）归 Track 03 |
| `开发执行`（`8576fb77`） | `active` | 0 | 7 | 宿主工具缺口、Runtime Adapter + Codex CLI、单 repo run、人工接管、并发定案与运行时关闭（`card-55`/`101`/`11`/`12`/`48`/`49`/`50`），归 Track 04 |
| `开源化与改名`（`950ba6a1`） | `active` | 0 | 2 | `kanbanfile` 占位（`card-58`）与全量改名迁仓（`card-59`），归 Track 05 |
| `流程与规划`（`491bd47e`） | `active` | 0 | 3 | M7 规划视图、文件存储检索、Skill/受控并行（`card-13`–`15`），归 Track 05 |
| `智能与复盘`（`fc3f16eb`） | `active` | 0 | 3 | M9 MCP、AI 建议与 YAML 自动化、可追溯度量与报告（`card-16`–`18`），归 Track 05 |
| **合计** | — | **47 `done` + 2 `cancelled` (+1 归档)** | **49 开放** | **`11 + 17 + 6 + 7 + 8 = 49`** |

### 当前分支增量（尚未合入 `main`）

- `docs/openclaw-2026.9.4-enable-and-upstream-diff`（`2accc03`）：包含状态模型（v4）、子需求与子看板（`b6f0cc0`）、图谱 G6 节点卡片化与导图 P0–P3（`e209c1a`、`b6f0cc0`）、回收站（`b8aca9a`）、CLI 里程碑/来源/资料库三组命令（`3e85f9e`）与 CI 流水线（`0d23768`）等已提交成果。
- `feat/agent-guardrails`（`3596a2f`）：在上述提交之上新增：
  1. `card-86`–`90` 护栏与 CLI `0.3.0` 闭环（`695d791..64d5926`）；
  2. 编辑器自动链接与 `https\:` 还原（`0a771e5`）；
  3. 第四个图形化宿主包 `packages/antigravity`（`3596a2f`）：stdio MCP server + 单文件 MCP App 看板 + 多仓库注册表。

---

## 3. 仓库结构与四宿主覆盖矩阵

仓库采用 **单一核心 `@taskfold/core` + 五个入口/包** 的 npm workspaces monorepo 架构：

| 包目录 / 包名 | 角色与运行形态 | 核心能力开关（`TaskfoldHostCapabilities`） | 构建与产物入库要求 |
| --- | --- | --- | --- |
| `packages/core`<br>（`@taskfold/core`） | 宿主无关存储与领域层（两层文件锁、CAS、Markdown 格式、状态注册表、问答/证据/git 交付核对）；不单独构建，供各入口以 `@taskfold/core/<文件>.js` 直接引用 | — | 改源码后随宿主构建；测试走 `npm run typecheck` + `npm test` |
| `packages/openclaw`<br>（`@johnson9316-bit/taskfold`） | OpenClaw 插件入口：Gateway RPC、`43` 个 `taskfold_*` 工具、执行调度/reconciler、Control UI 原生注入 | `execution: true`, `cardRevisionCheck: false`, `cardEditing: true`, `projectManagement: true`, `documents: true`, `openCardFile: false`, `cardFlow: true` | **产物入库**：`npm run build` 更新 `packages/openclaw/dist/{index.js,control-ui/}`；CI 校验 `git diff --exit-code` |
| `packages/vscode`<br>（`taskfold`） | VS Code 扩展：扩展进程直调 `@taskfold/core`，WebviewPanel 运行 `@taskfold/ui` | `execution: false`, `cardRevisionCheck: true`, `cardEditing: true`, `projectManagement: false`, `documents: true`, `openCardFile: true`, `cardFlow: false` | `dist/`、`media/`、`*.vsix` **不入库**；改 `extension.ts` 加跑 `npm run typecheck -w packages/vscode`；打包 `npm run package -w packages/vscode` |
| `packages/antigravity`<br>（`@taskfold/antigravity`） | Antigravity MCP App 插件：stdio MCP server（8 个模型可见工具 + 2 个 UI RPC 隐藏工具）+ 单文件 MCP App + `TaskfoldAgentBridge` 对话派发与上下文附着 | `execution: false`, `cardRevisionCheck: true`, `cardEditing: true`, `projectManagement: true`, `documents: true`, `openCardFile: (surface !== "global")`, `cardFlow: true` | `dist/` **不入库**；改包或 `ui`/`core` 时跑 `npm run typecheck:antigravity` 与 `npm run build:antigravity`（按需 `npm run install:antigravity`） |
| `packages/cli`<br>（`@taskfold/cli` `0.3.0`） | AI 写卡片主通道与守卫工具（`brief`、`ask`/`answer`/`wait`、`submit`、`verify`、`hooks` 等，只用到 `Project` 层） | — | `dist/` **不入库**；改 CLI 后须跑 `npm run build:cli` 更新 `packages/cli/dist/taskfold.js` |
| `packages/ui`<br>（`@taskfold/ui`） | 共享 Lit 看板前端（看板 / 列表 / G6 图谱 / 回收站 / 资料库 / 状态设置），经 `TaskfoldHost` 适配三端图形宿主 | 随宿主能力开关动态裁剪界面 | 改 UI 须同步触发 `npm run build`（更新 `openclaw/dist/control-ui/`）与 `npm run build:antigravity`，并兼顾 OpenClaw / Antigravity / VS Code 无 `unsafe-inline` CSP |

> **多宿主验收基线**：凡修改 `packages/core` 或 `packages/ui` 的公共逻辑，均须同步评估 OpenClaw Control UI、Antigravity MCP App、VS Code Webview 与 CLI 的兼容影响，避免在单一宿主修复后破坏另一宿主的 CSP、CAS 或能力开关。

---

## 4. 五轨道版本节奏与退出门（Track 01 → Track 05）

| 轨道 | 阶段 | 队列文档 | 覆盖里程碑 | 开放卡数 | 工作流模式 | 核心目标 |
| --- | --- | --- | --- | --- | --- | --- |
| **Track 01** | 阶段 0 | [queue-01-review-and-verify.md](queues/queue-01-review-and-verify.md) | `Agent 护栏与 CLI 闭环`、`图谱重设计`（待审）、`后续调整（二）`（`card-57`） | **11** | **模式 1**（单主线 + 按需独立核对子代理） | 清零存量 11 张 `review` 卡片并合流 `feat/agent-guardrails` 至 `main` |
| **Track 02** | 阶段 1 | [queue-02-defects-and-ux.md](queues/queue-02-defects-and-ux.md) | `缺陷修复与体验收口`、`交付与资料`、`后续调整（二）`、`项目看板` | **17** | **模式 1**（单主线串行 + 后台 `chrome-devtools` 核验） | 修复实测缺陷 B1–B7、拍板缺陷模型与补齐多宿主 UI/M2/M3 验收 |
| **Track 03** | 阶段 2 | [queue-03-graph-redesign.md](queues/queue-03-graph-redesign.md) | `图谱重设计`（开放部分）、`子需求与子看板`（`card-70`） | **6**（+8 基线） | **模式 2**（`/swarm` 1→2→3 多角色接力） | 补齐层级导图展开/焦点/无障碍收口，裁决 Q3/Q4 后推进依赖图层与连线 |
| **Track 04** | 阶段 3 | [queue-04-execution-runtime.md](queues/queue-04-execution-runtime.md) | `开发执行` | **7** | **模式 2**（`/swarm` 1→2→3 多角色接力） | 核实宿主工具缺口、落地 Runtime Adapter + Codex CLI 第二后端、并发定案与关停清理 |
| **Track 05** | 阶段 4 | [queue-05-open-source-and-m7.md](queues/queue-05-open-source-and-m7.md) | `开源化与改名`、`流程与规划`、`智能与复盘` | **8** | **混合模式**（占位/定案走模式 1；迁仓与 M7/M9 走模式 2） | 锁名 `kanbanfile`、推进 M7/M9（结合 Antigravity MCP 重划界）、正式推出前全量改名迁仓 |

### 跨轨道依赖与执行节奏

```text
Track 01（11 张 review 验收 + feat/agent-guardrails 合入 main）
   ├──▶ Track 02（`card-100` CLI 评论可先行；UI B1–B6 串行；`card-91`/`56` 拍板影响工作流）
   │       └──▶ 与 Track 03 衔接：`card-72` 筛选与 `card-76` 聚焦视图共用；`card-71` 补测覆盖导图 VS Code 实机
   ├──▶ Track 03（阶段 1 层级导图 `76/78/70` 先行 → Q3/Q4 拍板 → 依赖视图 `77/79` → 母卡 `73`）
   ├──▶ Track 04（`card-55` 核查 `2026.9.4` → `card-101` Runtime Adapter & Codex CLI → `11/12` → `48/49/50`）
   │       └──▶ 衔接 Track 01 `card-88`/`89`（问答与完成门）及 Track 02 `card-100`/`91`（人工流转/评论）
   └──▶ Track 05（`card-58` 可由人类随时先行锁名；`card-13..18` 依赖 Track 04 底座；`card-59` 最终改名迁仓收口）
```

### 各轨退出门（Exit Gates）

| 轨道 | 必须满足的退出门 |
| --- | --- |
| **Track 01** | ① 全套门禁通过（`typecheck`、`typecheck:antigravity`、`typecheck -w packages/vscode`、`check:public-names`、`npm test`、`npm run build`、`npm run build:antigravity`、`npm run pack:check`）；② 11 张 `review` 卡逐一经人类批复（批准 `done` 或明确拆卡/打回）；③ `feat/agent-guardrails` 合入 `main` 后复跑 `taskfold verify --base main --json` 无意外 `unmerged`。 |
| **Track 02** | ① B1–B7 全部经真实 DOM/CLI 复现与修复验证，并通过 `submit` 交人类审批；② `card-91` 与 [[27-竞品实测-缺陷看板]] §6 三大分叉点及 `card-56` 完成人类拍板；③ `card-46`、`card-71`、`card-5/6/7` 逐条留证，OpenClaw / Antigravity / VS Code（含 `.vsix`）三端图形宿主无回归。 |
| **Track 03** | ① `card-76`（折叠记忆与不重建画布）、`card-78`（主题令牌与 UX-011/032/034/043 可达性）、`card-70`（归档需求列策略）完成多宿主验证；② 人类对 [[25-图谱重设计调研]] Q3/Q4 拍板；③ `card-77`（依赖图层与连线）及 `card-79`（流程图新增/删除节点）收口，母卡 `card-73` 提交验收并可将 `图谱重设计` 里程碑收尾。 |
| **Track 04** | ① `card-55` 在 `openclaw@2026.9.4` 核实定论；② `card-101` 通过架构守卫（`packages/core` 零 `openclaw` 导入）与真实进程级 Codex CLI 冒烟，证明同一 Card 可由 OpenClaw 与 Codex CLI 双后端运行且受同一 `submit`/`verify` 人工门管控；③ `card-11`/`12` 对齐 `card-88`/`89` 收口；④ `card-48` 并发定案、`card-49` 跨进程 owner slot 与 `card-50` 关停清理完成。 |
| **Track 05** | ① 人类完成 `card-58` 外部注册锁名（凭据不经 AI）；② 若在推出前推进 M7/M9（`card-13`–`18`），须先清除 SQLite 旧前提并结合已落地的 `packages/antigravity` MCP 重划 `card-16` 边界；③ `card-59` 全量改名 `kanbanfile`、三个自有项目 `.taskfold → .kanbanfile` 平滑切换、新仓库单初始 commit 推送且旧仓先 `archive` 后 `delete`。 |

---

## 5. 开发、验证与分支收口纪律

### 5.1 环境与硬门禁命令

```bash
export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"   # Node >=24.16.0（.nvmrc 24.21.0）
npm run typecheck                                         # 根 TypeScript 检查
npm run typecheck -w packages/vscode                      # 改 packages/vscode/src/extension.ts 时必跑
npm run typecheck:antigravity                             # 改 packages/antigravity 时必跑
npm run check:public-names                                # 公共命名隔离 + manifest 工具面一致性
npm test                                                  # Vitest 全量单测（缺 Playwright venv 等环境可选项跳过属预期）
npm run build                                             # 构建 @johnson9316-bit/taskfold 后端 + Control UI + CLI
npm run build:antigravity                                 # 构建 @taskfold/antigravity MCP server 与 MCP App
npm run pack:check                                        # 校验 ClawHub 发布包文件清单
```

### 5.2 工作流模式与模型选用标准

- **模式 1（单主线 + 按需独立核对子代理）**：适用于验收清零（Track 01）与高度集中修改 `project-view.ts` / `taskfold-project.css` 的 UI 串行修复（Track 02）。修改样式与交互后须在后台派发独立 `chrome-devtools` 核验子代理，并遵守全局后台禁令（`new_page` 传 `background: true`、严禁 `select_page` 传 `bringToFront: true`、视口测试用 `emulate` 不用 `resize_page`）。
- **模式 2（`/swarm` 多角色接力）**：适用于职责与文件边界可清晰切分的体系化开发（Track 03 图谱重设计、Track 04 执行底座、Track 05 `card-59` 迁仓与 M7/M9），按「**主代理派单 → 1 号主力开发 → 2 号测试与构建产物 → 3 号独立核对**」接力。
- **模型指定**：常规执行/核验工位统一优先指定 `Hydrogen (Medium)`；主代理总控或涉及复杂架构边界裁决（如 Track 01 合流判断、Track 04 `card-101`/`48` 接口与并发定案、Track 05 改名迁仓总控）可用 `XHigh`。

### 5.3 写入与分支纪律

1. **写入通道红线**：AI 严禁直接创建、编辑或删除 `.taskfold/cards/*.md`、`.taskfold/milestones/*.md`、`.taskfold/config.yml`、`.taskfold/documents/*.json`、`.taskfold/.runtime/**`、`.taskfold/.locks/**`。
2. **完成门红线**：单卡完成编码与全部验证后，只许执行 `node packages/cli/dist/taskfold.js submit <card-N> --evidence <ref> --summary "..." --json` 推进至 `review`，严禁擅自标 `done`。
3. **局部暂存提交**：并行或多会话协作下禁止 `git add -A`、`git commit -a`、`git commit --amend`；仅 `git add <明确路径>`，注意保护未提交的工作区现状，并在每次合并 `main` 前向用户明确确认合流策略。
