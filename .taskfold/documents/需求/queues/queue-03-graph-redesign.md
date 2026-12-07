# 轨道 03：图谱重设计收口（阶段 2）

> **定位与范围**：完成 `图谱重设计` 第一阶段层级导图剩馀能力与可达性收口，裁决归档需求列策略，并在人类对 Q3/Q4 拍板后推进依赖图层与连线重构，共 **6 张**开放卡片（母卡 `card-73` + 5 张子卡/关联卡）；另附同里程碑 **8 张**前序已落盘卡片追踪表以便对齐基线。
> **对应里程碑**：
> - `图谱重设计`（UUID：`654a9abf-0b78-49a3-b117-25b17f55a892`，短 ID：`654a9abf`）— 开放 5 张（`card-73`、`card-76`、`card-78`、`card-79`、`card-77`）
> - `子需求与子看板`（UUID：`1e0b1780-39bc-4df1-b921-aba2c71b28c9`，短 ID：`1e0b1780`，`card-70`）— 开放 1 张
>
> **参考文档**：[版本路线图](../version-roadmap.md) · [25 图谱重设计调研](../25-图谱重设计调研.md) · [24 子需求与子看板](../24-子需求与子看板.md) · [20 面板 UI/UX 评审](../20-面板UIUX评审.md) · [CLAUDE.md](../../../../CLAUDE.md) · [AGENTS.local.md](../../../../AGENTS.local.md) · [docs/format.md](../../../../docs/format.md) · [Antigravity README](../../../../packages/antigravity/README.md)

---

## 一、公共基线、门禁与红线

- **仓库架构与多宿主现状**：`@taskfold/core` + 五个入口/包：`packages/openclaw`、`packages/vscode`、`packages/antigravity`（`feat/agent-guardrails` `3596a2f` 新增）、`packages/cli`、`packages/ui`。图谱源码集中于 `packages/ui/src/pages/projects/{graph-model.ts,graph-mind-tree.ts,graph-mind-canvas.ts,graph-canvas.ts,project-view.ts}` 与 `packages/ui/src/styles/taskfold-project.css`。
- **Node 硬门槛**：`>=24.16.0`（`.nvmrc` `24.21.0`）。
- **静态与构建门禁**：
  - `npm run typecheck`、`npm run typecheck:antigravity`（改 `ui`/`core` 时同步验 Antigravity 接入）、`npm run check:public-names`、`npm test`。
  - 改了 `core` / `openclaw` / `ui` 须跑 `npm run build` 并带上重建后的 `packages/openclaw/dist/{index.js,control-ui/}`；改了 `antigravity` / `ui` / `core` 须跑 `npm run build:antigravity`。
  - 本机实机刷新 Control UI 前必须执行 `openclaw gateway call plugins.controlUi.reload --params '{"pluginId":"taskfold"}'`。
  - **VS Code CSP 约束**：Webview 的 `style-src` 无 `unsafe-inline`，新增节点与主题样式**必须走 DOM API + CSS 类名/变量**，严禁拼内联 `style="..."` 字符串。
- **看板写入红线**：严禁直写 `.taskfold/` 受管文件；必须走 `taskfold` MCP 工具或 `node packages/cli/dist/taskfold.js ... --json`；完成后只许 `taskfold submit` 附真实 `proof` 进 `review`，严禁擅自改标 `done`（`card-89` 门禁）。

---

## 二、执行规则（模式 2：`/swarm` 多角色接力）

采用 `/swarm`（`workspace: "inherit"`），按 **主代理派单 → 1 号主力开发 → 2 号测试与构建产物 → 3 号独立浏览器核对** 顺序接力，前棒收工即清理、严禁跨角色退回兜圈。**1 / 2 / 3 号常规工位优先指定 `Hydrogen (Medium)`；主代理排单与 Q3/Q4 架构边界裁决可用 `XHigh`**。

### 主代理（只管决策边界确认、派单与 `submit` 收口，不直接写业务代码）
1. 开工确认 Track 01 的 `card-75`、`card-82`–`85` 审批基线已清楚；核实待定前置（如 [25-图谱重设计调研](../25-图谱重设计调研.md) §5.1「分组无需求直接展开 ≤12 张」规则、以及进入 `card-77` 前必须先获人类对 Q3/Q4 拍板）。
2. 因图谱多卡高度共用 `graph-mind-canvas.ts`、`graph-canvas.ts`、`graph-model.ts`、`project-view.ts` 与 `taskfold-project.css`，按队列顺位逐单派发 `1 → 2 → 3`（严禁两卡同时修改同一个画布文件）。
3. 3 号验收通过后，由主代理运行 `node packages/cli/dist/taskfold.js submit <card-N> --evidence <ref> --summary "..." --json` 交人类审核。

### 1 号：主力开发（`Hydrogen (Medium)`）
1. 先读取 [25-图谱重设计调研](../25-图谱重设计调研.md) 与当前卡片 `node packages/cli/dist/taskfold.js show <card-N> --json` 详情，在划定文件范围内完成模型、画布、CSS 令牌与 ARIA 改造及纯逻辑单测。
2. 只写当前卡片约定范围，不顺手重写不相干视图；禁止直接改动 `.taskfold/` 受管文件；写完汇报改动文件清单退场。

### 2 号：测试与构建产物（`Hydrogen (Medium)`）
1. 补齐并运行 `npm run typecheck`、`npm run typecheck:antigravity`、`npm run check:public-names`、`npm test`（`test/graph-model.test.ts` 等图谱单测必过；遇单测或类型报错自己修到全绿）。
2. 执行 `npm run build` 与 `npm run build:antigravity`，确认 `packages/openclaw/dist/control-ui/` 与 Antigravity 产物更新到位，并在本机执行 `openclaw gateway call plugins.controlUi.reload --params '{"pluginId":"taskfold"}'`。
3. 回报测试断言数、退出码及涉及的构建产物路径退场。

### 3 号：独立浏览器手势/样式/可达性核对（`Hydrogen (Medium)`，严禁由 1/2 号兼任）
1. 仅接验收条件、不看 1 号自述，通过 `chrome-devtools` MCP 后台静默连接本机 Chrome（`new_page` 设 `background: true`、严禁 `select_page` 传 `bringToFront: true`、视口用 `emulate` 禁 `resize_page`），实测 `https://openclaw.local/plugin?plugin=taskfold&id=taskfold` 图谱页（及按需抽检 Antigravity MCP App）：
   - 主题令牌与对比度实测 computed style（浅色/深色主题下节点、边与高亮对比度达标，无硬编码浅色 low-contrast hex）；
   - 键盘导航、节点列表、`canvas` `aria-label`（中英文 i18n）与焦点管理真实按键验证；
   - 搜索/过滤/折叠时不重建画布（缩放、平移、折叠会话态保持），且 `console`/CSP 零报错。
2. 发现样式偏差或交互缺陷时直接小步修妥并重跑第 2 步构建与测试，复验全绿后汇报实测结果退场（绝不擅自改标 `done`）。

---

**新会话启动模板**（直接复制）：

```text
/goal /swarm 严格按 @.taskfold/documents/需求/queues/queue-03-graph-redesign.md 与 @.taskfold/documents/需求/version-roadmap.md 执行阶段 2（模式 2 `/swarm`：1→2→3 接力，常规工位用 Hydrogen (Medium)）：先核查 Track 01 导图 review 基线，从 `card-76`、`card-78`、`card-79`（导图/模型范围）、`card-70` 逐单推进；进入 `card-77` 前必须停下请我拍板 Q3/Q4；3 号使用 chrome-devtools 后台静默实测手势/computed style/可达性，收口只用 `taskfold submit` 进 review。
```

> 状态图例：`⬜ todo` · `📥 triage` · `📦 backlog` · `🔵 running` · `🟡 review` · `✅ done` · `🚫 cancelled`

---

## 三、前序基线追踪表（同里程碑已进 `done` / `review` 的卡片，8 张）

> 以下 8 张卡片为图谱重设计的已完成或待审基线；其中 `review` 卡片的批准收口统一在 [轨道 01](queue-01-review-and-verify.md) 处理，本轨开发须基于其既有产物继续演进，不得退化。

| 卡片 | 里程碑 | 归属与状态 | 核心交付与基线说明 |
| --- | --- | --- | --- |
| `card-74` | `图谱重设计`（`654a9abf`） | ✅ `done` | 图谱技术 Spike：已定案 **Q5=A（继续使用 `@antv/g6` 5.1.1）**，不引入 React Flow / tldraw |
| `card-80` | `图谱重设计`（`654a9abf`） | ✅ `done` | 修复拖拽语义（提交 `473195f`）：按里程碑分组时拖到需求节点改为挂到该需求下，与分组方式无关 |
| `card-81` | `图谱重设计`（`654a9abf`） | ✅ `done` | 回收站（提交 `b8aca9a`）：复用 `metadata.archivedAt`，新增回收站页签（恢复/彻底删除）及图谱 `Delete` 移入回收站 |
| `card-75` | `图谱重设计`（`654a9abf`） | 🟡 `review`（Track 01） | 节点卡片化与语义缩放（提交 `e209c1a`、`3e85f9e`）：G6 HTML 卡片节点 + 远近两档 LOD |
| `card-82` | `图谱重设计`（`654a9abf`） | 🟡 `review`（Track 01） | 导图 P0（提交 `b6f0cc0`）：禁用选字、`translate="no"`、去右侧栏铺满、滚轮平移与 `Ctrl` 缩放 |
| `card-83` | `图谱重设计`（`654a9abf`） | 🟡 `review`（Track 01） | 导图 P1（提交 `b6f0cc0`）：展开到 N 级（1/2/3/全部 + `Alt+数字`）、左右均衡布局、分支配色 |
| `card-84` | `图谱重设计`（`654a9abf`） | 🟡 `review`（Track 01） | 导图 P2（提交 `b6f0cc0`）：方向键导航、`Space` 折叠、`F2` 就地改标题、`Esc`、`+`/`-` |
| `card-85` | `图谱重设计`（`654a9abf`） | 🟡 `review`（Track 01） | 导图 P3（提交 `b6f0cc0`）：拖拽落点高亮、新建后聚焦；小地图因 G6 `minimap` 不画 HTML 节点而放弃 |

---

## 四、按建议推进顺位排列的开放队列（共 6 张）

| 卡片 | 里程碑 | 做什么与完成门槛 | 依据与前置 | 当前状态 |
| --- | --- | --- | --- | --- |
| `card-73` | `图谱重设计`（`654a9abf`） | **母卡总单（节点即卡片、默认可读、依赖图层）**：维护 Q1–Q5 决策落地与各子卡进度汇总；**全程保持 `running`**，待阶段 1（`card-76`/`78`/`79` 导图部分 + `card-70`）及经人类拍板后的阶段 2（`card-77`）全部收口后由 `submit` 提交整卡验收（或经人类确认将第一阶段结单、依赖视图独立拆卡） | [25-图谱重设计调研](../25-图谱重设计调研.md)；Q1=C（先导图后依赖）、Q2=B、Q5=A 已定；Q3/Q4 待定 | 🔵 `running`（high） |
| `card-76` | `图谱重设计`（`654a9abf`） | **图谱：展开折叠、聚焦子树与不重建画布**：① 模型层全面复用 `requirement-tree.ts`，支持 `boardView.filter.requirementId`（对齐 [24-子需求与子看板](../24-子需求与子看板.md) P4/P5 多命名视图）及空里程碑可见；② 核实并固化 Q2 补充规则（无需求分组直接展开 ≤12 张 +「还有 k 张」）；③ 搜索、过滤或折叠仅局部重排、会话级记忆折叠状态且**不销毁重建整张画布、不丢视角** | [25-图谱重设计调研](../25-图谱重设计调研.md) §2 P5/P7、§5.1；依赖 `card-64`/`65`（已 `done`）与 `card-75` | ⬜ `todo`（normal） |
| `card-78` | `图谱重设计`（`654a9abf`） | **图谱：主题令牌与可达性（UX-011/032/034/043）**：① 节点与边颜色全走 CSS 令牌（消除硬编码浅色 low-contrast hex，满足 VS Code 无 `unsafe-inline` CSP）；② 补齐节点列表与读屏/键盘无障碍导航（含核查 `F1` 居中键位）；③ `canvas` `aria-label` 走中英文 i18n；④ 流程图无关系边时**不再退化为低可读 2 列网格**（给出引导态） | [25-图谱重设计调研](../25-图谱重设计调研.md) §2 P4/P5；[20-面板UIUX评审](../20-面板UIUX评审.md)；接续 `card-75`、`card-84` | ⬜ `todo`（normal） |
| `card-79` | `图谱重设计`（`654a9abf`） | **图谱：图里新增 / 删除节点（对应建卡 / 删卡文件）**：导图侧就地输入（`Tab`/回车）与 `Delete` 移入回收站已随 `e209c1a`/`b8aca9a` 落地；**本卡须补齐**：① 导图侧多选删除（如支持）或边界复验 + `execution` 运行中卡进回收站的行为定案；② **流程图侧**拖线落空白处输入标题建卡并建关系（`relatedCardId` + `relation`）与删节点进回收站（**删边 ≠ 删卡**），与 `card-77` 流程图引擎选型同步收口 | [25-图谱重设计调研](../25-图谱重设计调研.md) §5.2、§9.5；导图已完成部分在 `e209c1a`/`b8aca9a`，流程图部分衔接 `card-77` | ⬜ `todo`（high） |
| `card-70` | `子需求与子看板`（`1e0b1780`） | **归档需求的看板列策略**：面向已落地的 `card-61`（8 层嵌套）与 `card-62`（按需求分列列内树），拍板「灰显列（保留归档需求列默认收起） vs 子项移入未归属」，将定案写回 [24-子需求与子看板](../24-子需求与子看板.md) §6 并完成看板与图谱同步行为（避免归档父需求导致未归档子项整体失踪） | [24-子需求与子看板](../24-子需求与子看板.md) §6；前置 `card-61`/`62` 已 `done` | 📥 `triage`（normal） |
| `card-77` | `图谱重设计`（`654a9abf`） | **后置依赖图层与画布直接连线**：① 流程图改造为依赖图层（只画有依赖的卡、孤立卡进「未连线」托盘、`blocks`/`parent` 实线箭头、违规依赖高亮、`relates_to` 默认关）；② 支持从节点把手拖线建关系、点边删除（区分删线与删卡）、落点高亮与失败反馈；**前置硬门**：必须先完成第一阶段导图收口，并由人类对 **Q3**（流程图默认画什么）与 **Q4**（是否存坐标并升 `TASKFOLD_FORMAT_VERSION`）拍板后才可进入开发 | [25-图谱重设计调研](../25-图谱重设计调研.md) §4 Q1/Q3/Q4、§5；前置 `card-76`/`78` 及 Q3/Q4 拍板 | 📦 `backlog`（low） |
