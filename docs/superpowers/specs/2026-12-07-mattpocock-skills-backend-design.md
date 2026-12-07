# Taskfold 适配 mattpocock/skills 本地看板后端设计文档

> 日期：2026-12-07  
> 状态：待用户最终确认  
> 目标范围：核心存储兼容层（`@taskfold/core`）、CLI（`@taskfold/cli`）、Antigravity 插件与共享看板面板（`@taskfold/antigravity` / `@taskfold/ui`）

---

## 1. 意图与背景

Taskfold 此前曾设想围绕 GSD 或自建 OpenClaw 后台代理调度构建工作流，但实际演进中积累了一套扎实的多宿主本地基础设施：主 checkout 路径重路由、两层跨进程文件锁与修订号 CAS、自定义状态模型、结构化问答（`ask`/`answer`/`wait`）、交付证据门（`submit`/`verify`）、G6 依赖图谱，以及 Antigravity 面板直连对话桥（`TaskfoldAgentBridge`）。

`mattpocock/skills` 则提供了一套完整的工程方法论与 AI 代理流程（`setup-matt-pocock-skills`、`wayfinder`、`to-spec`、`to-tickets`、`triage`、`implement`、`implement-spec`、`tdd`、`code-review`、`domain-modeling` 等）。在其本地模式下，工作项以纯 Markdown 文件存放在 `.scratch/<feature>/` 中，但缺乏图形看板、依赖/可领边界（frontier）可视化、跨特性总览、结构化问答门、交付核对记录，以及从 IDE 面板一键触发当前运行中代理的入口。

本次改造将 Taskfold 重新定位为 **`mattpocock/skills` 的零侵入本地看板后端与控制面**：

1. **`.scratch/` 由 `mattpocock/skills` 自己管理**：它生成或约定的文件（`.scratch/`、`docs/agents/`、`GLOSSARY.md`、`docs/adr/`、`.out-of-scope/`）保持原生格式与生命周期；Taskfold 不替代它创建、迁移或管理 `.scratch/` 文件，不注入私有标记，也不拦截代理写入。
2. **Taskfold 专注「补充与增加」**：读取 `.scratch/` 呈现可视化看板/列表/依赖图、高亮并查询 Frontier（未阻塞且未认领）、提供结构化问答与交付证据补充、以及 Antigravity 面板的一键技能触发。
3. **保留现有自有机制，优先收口 Antigravity**：Taskfold 现有的 `.taskfold/` 数据模型、多项目注册表、里程碑、问答、交付与状态自定义能力全部保留（前期允许保持粗粒度兼容，遇与 `.scratch/` 冲突之处以兼容 `.scratch/` 原生规则为准）；第一阶段优先将 Antigravity 面板与 CLI/Core 链路打磨稳定，OpenClaw、VS Code 扩展的对话桥及后台自主拉起外部 Codex/subagent 运行时暂缓。

---

## 2. 目标、非目标与反目标

### 目标

1. **零侵入兼容 `.scratch/` 原生工作流**：任何按 `mattpocock/skills` 本地规范维护 `.scratch/<feature>/` 的仓库，无需迁移格式即可在 Antigravity 看板、G6 图谱与 `taskfold` CLI 中查看与推进；代理继续直接读写 `.scratch/`，不被 hook 阻断。
2. **保留 `.taskfold/` 作为自有数据与旁路存储区**：现有 `.taskfold/cards/`、`milestones/`、`config.yml` 继续正常读写；针对 `.scratch/` 条目的补充状态（列内排序、问答、证据/交付、Antigravity 会话指针、CAS 修订号）存放在 `.taskfold/` 旁路中，不污染 `.scratch/` 原文。
3. **面板一键调用当前运行的 Agent**：在 Antigravity 面板中点选动作，可直接向当前所属对话（或按需新开后台对话）派发 `mattpocock/skills` 技能指令（如 `/wayfinder`、`/to-spec`、`/to-tickets`、`/triage`、`/implement`、`/implement-spec`、`/code-review`），并携带精确的 Feature / Ticket / Spec 上下文。
4. **补齐关键控制面能力**：在 CLI 与核心层补齐 `frontier` 查询、`claim`/`release`、兼容 `.scratch/` 的评论追加、以及 `docs/agents/*` 初始化辅助，使代理既可以按原生提示词直接写 `.scratch/`，也可以选用带锁与查边界的 `taskfold` 命令。

### 非目标

- **第一阶段不实现** VS Code 扩展或 OpenClaw Control UI 的 `TaskfoldAgentBridge` 对话桥。
- **第一阶段不推进** Track 04 规划的看板后台自主拉起独立子代理 / Codex CLI 进程执行引擎（执行编排由用户在面板调起当前运行的 Antigravity Agent，或由 `mattpocock/skills` 的子代理工作流自身承担）。
- **不替 `mattpocock` 管理 `.scratch/` 生命周期**：Taskfold 不负责在 `.scratch/` 下新建 issue/spec/map 文件，也不负责跨 worktree 同步或改写 `mattpocock` 的特性目录规则。
- **不改名迁仓**（`taskfold` → `kanbanfile` 仍留待后续发布节点），**不移除** OpenClaw / VS Code 已有包（仅保持编译通过与接口兼容）。

### 反目标（即便技术上跑通也算失败的情况）

- **污染 `.scratch/` 文件**：向 `.scratch/<feature>/issues/*.md`、`spec.md`、`map.md` 插入 `<!-- SECTION:TASKFOLD:BEGIN -->` 哨兵块，或在 `.scratch/` 下创建非特性目录（如 `.scratch/Taskfold/`）干扰 `mattpocock/skills` 扫描。
- **破坏原生代理使用**：用 `PreToolUse` hook 拦截代理编辑 `.scratch/`，或强迫用户把所有已有 `.scratch/` 迁移成 `card-N` 才能打开看板；或在 `.scratch/` 卡片上强制用 `card-89` 门禁拦住原生的直接关单。
- **制造双向同步脑裂**：把 `.scratch/` 拷贝一份进 `.taskfold/cards/` 做镜像同步，导致两份正文各自漂移冲突。

---

## 3. 关键约束与既有基础

1. **目录分工与解析规则**：
   - `.scratch/<feature-slug>/` 是 `mattpocock/skills` 的特性工作区，直接子目录名即 `<feature-slug>`（或 `<effort>`），内含 `spec.md`、`map.md` 与 `issues/<NN>-<slug>.md`，完全由 `mattpocock/skills` 自身规则管理。
   - `.taskfold/` 是 Taskfold 唯一数据与旁路根目录，自带 `.taskfold/.gitignore`（忽略 `.runtime/` 与 `.locks/`），经 `file-store-path-resolver.ts` 自动将 git worktree 内的读写重路由到主 checkout。
   - **Worktree 下 `.scratch/` 解析（我方决策）**：优先读取当前工作区（含当前 worktree）已存在的 `.scratch/`，保持与正在运行的 `mattpocock` 代理同一视角；若当前 worktree 中不存在 `.scratch/`（例如项目将其 `.gitignore` 且仅在主 checkout 存在），则回退读取主 checkout 的 `.scratch/`。`.taskfold/` 旁路键按「规范化 `.scratch` 根标识 + 相对路径」隔离，防止不同分支 worktree 的同名文件互踩旁路状态。
2. **`.taskfold/` 惰性创建规则（已确认）**：
   - 纯只读浏览 `.scratch/`、查 `frontier` 或向当前对话发送运行消息时，不强建 `.taskfold/`；
   - 一旦发生需要落盘或加锁的操作（如 `claim`、`dispatch.record`、拖拽排序、提问 `ask`、提交证据 `submit` 或主动创建 `.taskfold/` 卡片），直接按需创建 `.taskfold/`（含 `config.yml`、`.gitignore`、`.runtime/`、`.locks/`）。
3. **外部编辑保护与锁**：
   - `.taskfold/` 内写入继续走现有两层文件锁与 CAS；由于外部代理会直接改写 `.scratch/`，核心层沿用 `contentHash` 外部变更探测模型，对 `.scratch/` 外部改动自动重盖运行态 `revision`，防止持旧视图的面板写入覆盖刚落盘的改动。
4. **格式版本门控（我方决策：保持 `format_version: 5`）**：
   - 新增的 `.taskfold/scratch-meta/*.json` 与 `.taskfold/.runtime/scratch/*.json` 各自携带内部 `version: 1`，**不递增** `.taskfold/config.yml` 的 `format_version`（保持为 `5`），以免尚未改造的 VS Code / OpenClaw 客户端在混合仓库中被 `TaskfoldFormatTooNewError` 锁死原生 `.taskfold/cards/` 读写。

---

## 4. 架构方案对比与选型

讨论中评估了三种实现路线：

| 方案 | 做法 | 权衡与结论 |
|---|---|---|
| **方案 A（已选定）：`@taskfold/core` 原生 `.scratch/` 适配器 + `.taskfold/` 旁路层** | 在 core 层直接识别 `.scratch/<feature>/` 并读写原生 Markdown；Taskfold 自有增强字段（列排序、问答、证据、会话、锁、修订号）放 `.taskfold/` 旁路；原有 `.taskfold/cards/` 并行读取。 | 零侵入兼容 `.scratch/`，避免双份正文漂移，且能把看板/图谱/问答/交付平滑叠加到 `.scratch/` 上。代价是核心层需要做原文与旁路合并及改名对账。 |
| 方案 B：Antigravity UI 仅只读聚合 `.scratch/` + 快捷触发 | 核心存储不动，仅在面板前端/RPC 加只读扫描 `.scratch/` 的列表视图和提示词按钮。 | 改动最小，但面板拖拽列、改状态、追加评论无法落回 `.scratch/`，界面会与磁盘脱节。 |
| 方案 C（已淘汰）：将 `.scratch/` 导入并双向同步进 `.taskfold/cards/` | 把 `.scratch/issues/*.md` 镜像成 `.taskfold/cards/*.md` 并定时双向同步。 | 违反「单实体单真相」原则，会产生双写冲突、文件冗余与状态漂移。 |

---

## 5. 架构与核心设计决策

### 5.1 存储模型：`.scratch/` 原生载体 + `.taskfold/` 旁路补充

在 `@taskfold/core` 的存储层（`createTaskfoldFileStores()` 及 `file-store-*.ts` 体系）之上引入双源聚合，使上层 `TaskfoldCoreStore`～`TaskfoldProjectStore` 对接统一的 `TaskfoldCard`、`TaskfoldMilestone` 与 `TaskfoldProjectDocument` 契约，并在混合仓库中将 `.scratch/` 实体默认挂载到当前项目主看板 `boardId`（复用 `defaultBoardFor` 逻辑，纯 `.scratch/` 仓库为 `"default"`，**我方决策**）。

#### A. `.scratch/` 原生目录与实体映射

| `.scratch/` 原生物 | Taskfold 领域映射 | 管理边界 |
|---|---|---|
| `.scratch/<feature-slug>/` | **只读虚拟 Milestone（特性分组）** | 每个直接子目录对应一个分组（`title` 取目录名或 `spec.md`/`map.md` 一级标题）。禁止通过 `milestone update/complete/archive` 修改或删除该目录。 |
| `.scratch/<feature-slug>/spec.md` | **Project Document（规范文档）** | 只读暴露到资料库与特性概览抽屉，支持在面板内直接阅读或一键触发 `/to-tickets`、`/implement-spec`。 |
| `.scratch/<feature-slug>/map.md` | **Project Document（Wayfinder 地图）** | 识别 `wayfinder:map` 语义（`## Destination`、`## Notes`、`## Decisions so far`、`## Not yet specified`、`## Out of scope`），支持查阅与一键继续 `/wayfinder`。 |
| `.scratch/<feature-slug>/issues/<NN>-<slug>.md` | **TaskfoldCard（任务卡）** | 一张 issue 文件对应一张看板卡，保留全部原生 Markdown 正文、验收清单（`- [ ]`）、`## Comments`、`## Answer` 段落，写回时不插任何哨兵块。 |

#### B. 新建卡片与操作权限边界（已确认）

- **新建卡片归属**：看板点击 `+` 或调用 `taskfold create` / `taskfold_create` 时，卡片统一新建为标准 `.taskfold/cards/card-N - ....md`；`.scratch/<feature>/issues/*.md` 完全由 `mattpocock/skills`（`/to-tickets`、`/wayfinder`）创建和管理，Taskfold 不代生成新 issue 文件。
- **跨里程碑拖拽（我方决策）**：将 `.scratch/` 卡片拖入其他里程碑列仅在旁路 `scratch-meta.milestoneId` 记录展示归属，不移动物理 `.scratch/` 目录中的文件。
- **删除/归档边界（我方决策）**：看板归档 `.scratch/` 卡片仅在旁路写 `archivedAt`（进入看板回收站隐藏），不删除物理 `.scratch/` 文件。

#### C. 稳定 ID、旁路结构与外部改名对账

因为 `mattpocock/skills` 原生文件没有 UUID，且文件名使用序号前缀（`<NN>-<slug>.md`）：

- **记录来源与展示 ID**：内存卡片携带来源标记（`.taskfold` 原生卡 vs `.scratch` 映射卡）；`.scratch/` 卡片使用可读展示引用 `<feature>#<NN>`（CLI/MCP 同时兼容完整内部 UUID 与 `<feature>#<NN>` 查找）。
- **稳定键与对账（我方决策）**：以「规范化 `.scratch` 根 + `<feature-slug>/issues/<fileName>`」作为主定位键，分配稳定内部 UUID（供 `attachments/<uuid>/` 与会话关联复用），并在旁路记录 `contentHash` 与序号 `NN`；文件被外部重命名但正文未大改时按哈希尽力延续既有旁路，未命中时安全新建旁路。
- **旁路拆分**（沿用 `file-store-card-runtime.ts` 思路）：
  1. **运行时旁路**（`.taskfold/.runtime/scratch/<encoded-key>.json`，不入 Git）：`revision`、`contentHash`、`claim`、`execution` / Antigravity 会话记录、`events`。
  2. **持久增强旁路**（`.taskfold/scratch-meta/<encoded-key>.json`，随 `.taskfold/` 可选入库）：列排序 `position`、里程碑分组覆盖 `milestoneId`、`questions`（`card-88` 问答）、`delivery`/`proof`（`card-89`/`90` 补充证据）、`priority`、`archivedAt`、`statusOverride`（仅当使用了 `.scratch/` 原生无法表达的状态时记录，如 `review`）。

---

### 5.2 状态、标签、依赖与 `mattpocock/skills` 语义映射

#### A. 原生文件字段解析与回写规则

针对 `.scratch/<feature>/issues/<NN>-<slug>.md`，解析器兼容 `issue-tracker-local.md`、`to-tickets`、`wayfinder` 实际生成的格式（同时识别加粗 `**Status:**` 与普通 `Status:`）：

| 原生 Markdown 字段 / 段落 | 读取映射（→ Taskfold 视图） | 看板写回规则（← Taskfold 操作） |
|---|---|---|
| 一级标题 `# <NN>: <title>` 或 `# <title>` | `title` 与序号 | 修改标题时更新一级标题并保留 `<NN>:` 前缀，**不重命名文件名**。 |
| `Status:` / `**Status:**` | 转为 Taskfold `status` 与 `category` | 在标准状态间流转时原地更新该行（原文件无该行时插在标题后元信息区）；已完成统一回写 **`Status: resolved`**（**我方决策**）。 |
| `Blocked by:` / `**Blocked by:**` | 解析同特性 `NN`（或 `<feature>/NN`、`None`）生成 `blocked_by` 边 | 更新依赖时改写该行（空依赖写 `None (can start immediately)`）。 |
| `Type:`（`research` / `prototype` / `grilling` / `task`） | 转为卡片上的 `wayfinder:<type>` 只读标签，驱动图标与技能推荐 | 原样保留，不在面板改写。 |
| `- [ ]` / `- [x]` 与 `**What to build:**` / `## Question` | 保留为卡片正文 `notes`（渲染勾选进度） | 正文编辑仅替换对应内容，**原样保留未识别段落与排版**。 |
| `## Comments` / `## Answer` | 解析进卡片评论列表与展示正文 | 追加评论/答案时按原生格式追加到对应段落末尾。 |

#### B. 状态与 `triage` 角色映射（我方决策：复用现有状态注册表）

不强制修改项目既有的 `.taskfold/config.yml` 状态表，避免破坏已有列布局或产生孤立列：

| `mattpocock/skills` 状态/角色 | Taskfold 落点（默认） | `category` / `role` | 说明 |
|---|---|---|---|
| `needs-triage` | `triage`（若项目无该状态则落首个 `unstarted`） | `unstarted` (`role: intake`) | 待分诊 |
| `needs-info` | `triage`（或 `todo`）+ 标签 `needs-info` | `unstarted` | 等待回复，与 `questions` 互补 |
| `ready-for-agent`（或缺失 `Status:` 的 `wayfinder` 票） | `todo` + 标签 `ready-for-agent`（缺失行时不强制加标签） | `unstarted` (`default: true`) | 代理可执行队列 |
| `ready-for-human` | `todo` + 标签 `ready-for-human` | `unstarted` | 需人工执行，**排除出代理 Frontier** |
| `claimed`（`wayfinder`） | `running` | `started` | 已被认领推进中 |
| Taskfold `review`（若使用） | `review`（记入旁路 `statusOverride`，不污染 `.scratch/` 原文） | `started` (`role: review`) | 可选待审环节 |
| `resolved` / `done` / `closed` | `done` | `completed` | 已完成（解除 `Blocked by`） |
| `wontfix` | `cancelled` | `cancelled` | 拒绝/超出范围（解除 `Blocked by`） |

> 若仓库存在 `docs/agents/triage-labels.md`，解析器读取其中的默认 Markdown 表格（`Label in mattpocock/skills` → `Label in our tracker`）覆盖上述映射；若文件不存在或非表格自由文本，则静默回退默认表（**我方决策**）。

#### C. 完成门禁与依赖阻断语义（已确认 + 我方决策）

- **完成门禁区分对待**：
  - `.taskfold/cards/` 原生卡片维持 `card-89` 门禁（CLI 禁止直接改 `done`，必须 `taskfold submit` 进 `review`）。
  - `.scratch/` 卡片遵循 `mattpocock/skills` 自身习惯，**放开直接流转**（允许直接改 `done` / `resolved`，不因缺 `submit` 证据报错拦截；但用户仍可自愿在面板或 CLI 为其附加 `proof` / `verify` 记录）。
- **`Blocked by` 语义（我方决策）**：`.scratch/` 解析出的 `blocked_by` 边用于 **Frontier 排除、界面阻塞徽标提示和 G6 依赖连线**（`completed` 与 `cancelled`/`wontfix` 均视为已解除阻塞），不阻断用户或代理在看板/CLI 显式手动覆盖状态；Taskfold 原有 `parent` 边既有约束保持不变。

#### D. `frontier`（当前可领且未阻塞队列）计算规则

一张卡片属于 **Frontier（可立即领单）** 当且仅当同时满足：
1. 未归档（`archivedAt` 为空）；
2. 状态类别为 `unstarted` 且不属于人工/缺信息阻塞（排除含 `needs-info`、`ready-for-human` 标签，以及处于 `intake`/`triage` 且未带 `wayfinder:*` 或 `ready-for-agent` 的卡）；
3. **无未解除的阻塞依赖**：所有 `blocked_by` 目标卡均处于 `completed` 或 `cancelled`（若引用的阻塞编号无法解析，保守视为未解除并提示警告）；
4. **未处于有效认领中**（`claim` 为空或已过期）且**无未回答的 `open` 阻塞提问**；
5. **排序**：`.scratch/` 卡片按 `<NN>` 序号升序优先，其余卡片按列内 `position` 升序。

---

### 5.3 Antigravity 面板与一键触发正在运行的 Agent

#### A. 项目发现与只读打开（`packages/antigravity`）

扩展 `project_registry.ts` 的 `registerWorkspaceIfInitialized()` 与 `open_board`：
1. 工作区只要存在 `.taskfold/` **或** `.scratch/` 即被识别为有效项目；
2. 仅有 `.scratch/` 尚无 `.taskfold/` 时，允许以无 `.taskfold/` 态打开并完整展示特性分组、文档、卡片、依赖图与「一键调用当前 Agent」；发生任何需要旁路/锁的写入时再惰性初始化 `.taskfold/`。

#### B. `TaskfoldAgentBridge` 与一键调用当前运行 Agent（协议已核实）

经核对 Antigravity MCP App 规范：
- `app.sendMessage({ role: "user", content: [{ type: "text", text }] })` **不传 `_meta`** 时直接将消息发给**当前所属对话（正在运行的 Agent）**；
- 携带 `_meta: { "com.google.antigravity/message": { target: "new" } }` 时在同项目新开后台对话；
- 在无会话能力的 `global` 侧边栏全局视图中，`message` 与 `updateModelContext` 能力缺失，面板隐藏或自动降级为复制 Prompt 到剪贴板。

据此升级 `antigravity-host.ts` 与 `dispatch_prompt.ts`：

1. **默认一键行为**：面板主按钮（如「运行 (`/implement`)」「运行下一项」）默认调用不带 `target: "new"` 的 `app.sendMessage()`，**直接驱动当前正在运行的 Agent 开干**；同时保留「在新后台对话运行」（`target: "new"` + `dispatch.record`）和「仅附着上下文」（`updateModelContext`）作为次级按钮。
2. **情景化一键技能菜单**：
   - **Feature / Spec 分组头**：仅有想法/地图时触发 `/wayfinder` 或 `/to-spec`；已有 `spec.md` 无 `issues/` 时触发 `/to-tickets`；已有 `issues/` 时触发 `/implement-spec`。
   - **单张卡片**：`needs-triage` 触发 `/triage`；`ready-for-agent` / `frontier` 触发 `/implement`；进行中或待审卡提供 `/code-review` 或 `taskfold verify` 触发。
   - **顶部主动作**：「**运行下一项 Frontier**」自动取当前队列第一张可执行卡并派发对应技能。
3. **精简指针式 Prompt**：对 `.scratch/` 卡片组装的 Prompt 只传递目标文件相对路径（`issues/<NN>-<slug>.md`、`spec.md`、`GLOSSARY.md`）、技能斜杠指令与一句话说明，不再注入旧版 `taskfold_claim`/`taskfold_complete` 长流程模板。

#### C. 面板视图增强（`packages/ui`）

1. **Frontier 高亮与筛选**：看板/列表新增 `Frontier` 快捷筛选开关，卡片明确展示「可领」「被 #XX 阻塞」「需人工（`ready-for-human`）」徽标。
2. **Feature 分组与快速阅读**：支持按 `.scratch/<feature>/` 虚拟里程碑分列/分组，分组头直接打开对应 `spec.md` / `map.md` 阅读抽屉。
3. **G6 图谱直连 `.scratch/`**：`Blocked by` 自动渲染为图谱依赖连线，图中高亮当前 Frontier 节点。
4. **资料库自动收录 `mattpocock` 文档**：安全只读发现根目录 `GLOSSARY.md` / `GLOSSARY-MAP.md`、`docs/adr/*.md`、`docs/agents/*.md`、`.out-of-scope/*.md` 及 `.scratch/<feature>/{spec,map}.md`。

---

### 5.4 CLI、MCP 与 Hook 兼容调整（`packages/cli` & `packages/antigravity`）

1. **Hook 边界更新（`packages/cli/src/hooks.ts`）**：
   - `PreToolUse` **绝不拦截 `.scratch/**`** 以及 `docs/agents/*`、`GLOSSARY.md`、`docs/adr/*`、`.out-of-scope/*`；仅拦截对 `.taskfold/` 内部受管文件（`cards/*.md`、`milestones/*.md`、`config.yml`、`documents/*.json`、`.runtime/**`、`.locks/**`、`scratch-meta/**`）的直写。
   - `SessionStart`（`brief`）与 `Stop` 提醒同步识别 `.scratch/`（哪怕仓库尚未建 `.taskfold/`，`brief` 也能直接汇总 `.scratch/` 状态，且本会话写过 `.scratch/` 视作已更新进度）。
2. **CLI 补齐命令（`packages/cli`）**：
   - `taskfold frontier [--feature <slug>] [--json]`：查询可领未阻塞队列（无 `.taskfold/` 的纯 `.scratch/` 仓库亦可直接运行）；
   - `taskfold claim <id> [--owner <name>] [--ttl <sec>] [--json]` 与 `taskfold release <id>`：写入运行时旁路认领（必要时按需建 `.taskfold/`）；
   - `taskfold comment <id> "<text>" [--json]`：对 `.scratch/` 卡追加进 `## Comments`，对原生卡追加评论；
   - `taskfold setup-skills [--json]`：非破坏性地检查并生成/更新 `docs/agents/{issue-tracker,triage-labels,domain}.md` 与 `CLAUDE.md`/`AGENTS.md` 中的指南区块（在 `issue-tracker.md` 中指明 `.scratch/` 原生写与可选的 `taskfold frontier` / `claim` / `verify` 增强用法）。
3. **Antigravity MCP 工具对齐（`packages/antigravity/src/mcp_server.ts`）**：
   - 保留现有 8 个模型工具；遇到 `.scratch/` 卡引用（UUID 或 `<feature>#<NN>`）时自动路由到 `.scratch/` 适配链路；
   - `taskfold_list` 新增 `frontierOnly?: boolean` 参数，便于代理一次获取可领边界。

---

## 6. 留给实施阶段 / Builder 自主决定的边界

- `.scratch/` Markdown 解析器与写回器的具体正则 / 分段算法细节（须保证未识别段落与格式往返无损）。
- `<feature>#<NN>` 编号歧义处理与旁路文件名哈希截断实现。
- UI 新增筛选按钮、徽标与情景技能菜单的具体样式、DOM 结构与中英文 i18n 文案键名。
- `TaskfoldHostCapabilities` 新增能力开关字段名及测试替身实现。

---

## 7. 测试与验证门槛

1. **`.scratch/` 往返零破坏测试**：覆盖 `to-spec`、`to-tickets`、`wayfinder` 样例（含 checkbox、代码块、尾部自定义段落、`Blocked by` 多依赖、缺失 `Status:` 行），验证状态/评论/依赖写回后无关正文不失真且无任何 `TASKFOLD` 哨兵块。
2. **混合源、惰性建目录与 Worktree 测试**：纯 `.scratch/` 只读打开不产生 `.taskfold/`；发生 `claim`/`questions`/`submit` 时惰性创建 `.taskfold/` 且 `format_version` 保持为 `5`；混合库中原生卡保留 `card-89` 门禁而 `.scratch/` 卡放开直接流转。
3. **Hook 与 CLI 契约测试**：`PreToolUse` 放行 `.scratch/` 写入并拦截 `.taskfold/` 受管文件；`taskfold frontier` / `claim` / `comment` / `setup-skills` 的 `--json` 契约全绿。
4. **Antigravity 宿主与全仓构建门禁**：模拟 `AppTransportClient` 验证默认 `sendMessage` 不带 `target: "new"` 发往当前对话、`target: "new"` 发往后台对话、`global` 视图降级剪贴板，以及 `typecheck`（含 `typecheck:antigravity`）、`npm test`、`npm run build:antigravity`、`npm run build:cli`、`npm run check:public-names` 全绿。
