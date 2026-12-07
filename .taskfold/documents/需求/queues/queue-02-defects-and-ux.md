# 轨道 02：实测缺陷 B1–B7、缺陷定型与多宿主体验收口（阶段 1）

> **定位与范围**：消化 `缺陷修复与体验收口`（10 张）与跨 UI/M2/M3 遗留验收及体验增强卡（7 张），共 **17 张**开放卡片。先修清阻断日常与缺陷回放的 P0/P1 实测缺陷（B7 → B1–B6），再拍板缺陷产品模型与多宿主/历史基线验收。
> **对应里程碑**：
> - `缺陷修复与体验收口`（UUID：`b412df47-25be-4d4e-b71b-2a6953f17fcf`，短 ID：`b412df47`）— 10 张（`card-91`–`100`）
> - `交付与资料`（UUID：`2261b27d-f6a9-4931-9885-ed685fd2dc7c`，短 ID：`2261b27d`）— 1 张（`card-46`）
> - `后续调整（二）`（UUID：`1d106956-b3ac-453e-bedb-0e495a8af4c7`，短 ID：`1d106956`）— 1 张（`card-71`）
> - `项目看板`（UUID：`b56a1f5f-2d72-4371-9373-9c837cc3d52f`，短 ID：`b56a1f5f`）— 5 张（`card-72`、`card-56`、`card-5`、`card-6`、`card-7`）
>
> **参考文档**：[版本路线图](../version-roadmap.md) · [27 竞品实测-缺陷看板](../27-竞品实测-缺陷看板.md) · [26 竞品调研-Plane](../26-竞品调研-Plane.md) · [21 面板 UI/UX 修复交接](../21-面板UIUX修复交接.md) · [20 面板 UI/UX 评审](../20-面板UIUX评审.md) · [8.3 通用面板改造](../8.3-通用面板改造.md) · [8.2 需求](../8.2-需求.md) · [8.2 看板通用功能 plan](../8.2-看板通用功能plan.md) · [8.6 问题修复](../8.6-问题修复.md) · [CLAUDE.md](../../../../CLAUDE.md) · [AGENTS.local.md](../../../../AGENTS.local.md) · [docs/format.md](../../../../docs/format.md) · [Antigravity README](../../../../packages/antigravity/README.md)

---

## 一、公共基线、门禁与红线

- **仓库架构与多宿主现状**：`@taskfold/core` + 五个入口/包：`packages/openclaw`、`packages/vscode`、`packages/antigravity`（`feat/agent-guardrails` `3596a2f` 新增）、`packages/cli`、`packages/ui`。
- **Node 硬门槛**：`>=24.16.0`（`.nvmrc` `24.21.0`）。
- **静态与构建门禁**：
  - `npm run typecheck`（改 `packages/vscode/src/extension.ts` 加跑 `npm run typecheck -w packages/vscode`；改 `packages/antigravity` 加跑 `npm run typecheck:antigravity`）、`npm run check:public-names`、`npm test`。
  - 改了 `core` / `openclaw` / `ui` 须跑 `npm run build` 并带上重建后的 `packages/openclaw/dist/{index.js,control-ui/}`；改了 `antigravity` / `ui` / `core` 须跑 `npm run build:antigravity`；改了 `cli` 须跑 `npm run build:cli` 更新 `packages/cli/dist/taskfold.js`。
  - 本机实机刷新 Control UI 前必须执行 `openclaw gateway call plugins.controlUi.reload --params '{"pluginId":"taskfold"}'`。
- **看板写入红线**：严禁直写 `.taskfold/` 受管文件；必须走 `taskfold` MCP 工具或 `node packages/cli/dist/taskfold.js ... --json`；完成后只许 `taskfold submit` 附真实 `proof` 进 `review`，严禁擅自改标 `done`（`card-89` 门禁）。

---

## 二、执行规则（模式 1：单主线串行推进 + 独立 `chrome-devtools` 后台核验）

### 为什么必须串行（含唯一例外）
- **文件高度重合**：B1–B6（`card-94`–`99`）、UI 增强与评审复核几乎同时触及 `packages/ui/src/pages/projects/project-view.ts`、`packages/ui/src/styles/taskfold-project.css`、`packages/ui/src/lib/markdown*.ts` 以及 `packages/ui/src/i18n/locales/{en,zh-CN}.ts`，并共享输出 `packages/openclaw/dist/control-ui/` 与 Antigravity MCP App bundle。并行改代码必然产生冲突与产物覆盖，因此 UI 修复**严禁多线并发，必须单主线按表顺位逐张推进**。
- **唯一可独立先行的单**：`card-100`（B7：`show --json` 无 `comments`）首阶段只修改 `packages/cli/src/`（已核实当前 `packages/cli/src/` 对 `comments` 零引用）与根 `test/`，不碰 `packages/ui`，可最先独立完成。

### 角色与模型建议
1. **主代理（串行主线执行；常规 `Hydrogen (Medium)`，涉及 `card-91`/`card-56` 产品拍板与格式边界裁决可用 `XHigh`）**：
   - 修复 B1–B7 前，**先在真实浏览器/CLI 复现**：这批现象最初来自 AI 扩展回放，部分可能被自动化放大；若真实环境已不可复现，记录核实过程后提交裁决，不盲写代码。
   - **修 `card-99`（B6）前务必先核查 `0a771e5`**：已核查 `0a771e5` 修改了 `markdown-editor.ts` / `markdown.ts`（自动链接与还原旧 `https\:` 转义），而 `packages/ui/src/lib/markdown.ts` 中的 `plainTextFromMarkdown` 目前仍只移除图片和多余空行，未剥离 `## `、`*`、`<br />` 等标记。
   - 每修完一张卡：在 `test/` 补真实单测（DOM 测试文件顶部写 `// @vitest-environment jsdom`，勿用 `happy-dom`），跑通门禁并重建 `openclaw` / `antigravity` / `cli` 产物，待独立核验通过后再 `node packages/cli/dist/taskfold.js submit <card-N> --evidence <ref> --summary "..." --json` 推进至 `review`。
2. **独立核验子代理（`Hydrogen (Medium)`，仅给验收标准、不给实现结论）**：
   - 涉及 UI 样式或交互修复时，在后台单独派发核验子代理，用 `chrome-devtools` MCP 直连本机 Chrome 实测 `https://openclaw.local/plugin?plugin=taskfold&id=taskfold`（及按需抽检 Antigravity MCP App）。
   - **后台静默铁律**：`new_page` 始终传 `background: true`；`select_page` 严禁传 `bringToFront: true`；视口尺寸测试使用 `emulate(viewport)`，严禁使用 `resize_page`；读 localStorage 不泛搜密钥，只读界面设置键；不代填登录凭据；切看板分组后须复原。

---

**新会话启动模板**（直接复制）：

```text
严格按 @.taskfold/documents/需求/queues/queue-02-defects-and-ux.md 与 @.taskfold/documents/需求/version-roadmap.md 执行阶段 1（模式 1 串行）：从 2A 顺位第一张未完成卡开始，先在真实环境核实复现再修复，补 jsdom 单测、跑全套 typecheck/test/check:public-names 并重建 openclaw/antigravity/cli 产物；涉及 UI 改动时另派后台 chrome-devtools 核验子代理实测（background: true、禁 bringToFront、用 emulate 禁 resize_page），通过后用 `taskfold submit` 附真实 proof 推进至 review（严禁擅自标 done）。
```

> 状态图例：`⬜ todo` · `📥 triage` · `📦 backlog` · `🔵 running` · `🟡 review` · `✅ done` · `🚫 cancelled`

---

## 三、按建议推进顺位排列的队列清单（共 17 张）

### 2A：实测缺陷 P0/P1（7 张 `todo` · 先独立修 CLI `card-100`，再串行修 UI `card-94`–`99`）

| 卡片 | 里程碑 | 做什么与完成门槛 | 依据与前置 | 当前状态 |
| --- | --- | --- | --- | --- |
| `card-100` | `缺陷修复与体验收口`（`b412df47`） | **实测缺陷 B7：面板发的评论 CLI 读不到**：让 `taskfold show --json` 及文本输出包含 `metadata.comments`（对齐 `packages/core/src/store-core.ts` 评论结构）；补齐单测并重建 CLI `dist`（是否同卡补 `comment add/list` 视与 `card-91`/27 号文档 P1-4 衔接而定，至少修通「读得到」） | [27-竞品实测-缺陷看板](../27-竞品实测-缺陷看板.md) §5 P0/P1；可独立于 UI 先行 | ⬜ `todo`（high） |
| `card-94` | `缺陷修复与体验收口`（`b412df47`） | **实测缺陷 B1：上传不支持文件静默丢弃且连累新建弹窗**：先复现新建弹窗/详情编辑/评论区传 `.mp4` 等非图片文件；改为在选择/拖入/粘贴阶段即明确报错拒绝并保留同批合法图片，修复建卡成功但弹窗不关的异常（是否支持视频另归 `card-91` 分叉 3 定案） | [27-竞品实测-缺陷看板](../27-竞品实测-缺陷看板.md) §5 P0；串行 UI 第 1 棒 | ⬜ `todo`（high） |
| `card-95` | `缺陷修复与体验收口`（`b412df47`） | **实测缺陷 B2：新建弹窗负责人不按 Enter 提交丢值**：先复现输入框值未同步进表单提交态的根因；确保点击「创建卡片」直接读取输入框当前值（不依赖 Enter 或 blur）并补测 | [27-竞品实测-缺陷看板](../27-竞品实测-缺陷看板.md) §5 P0；串行在 `card-94` 后 | ⬜ `todo`（high） |
| `card-96` | `缺陷修复与体验收口`（`b412df47`） | **实测缺陷 B3：图片异步插入完成时抢焦点串字丢图**：修复编辑器异步插图完成后强夺焦点的行为（保留用户正在输入的外部控件焦点，并提供上传中占位/进度反馈），防止描述串字与丢图 | [27-竞品实测-缺陷看板](../27-竞品实测-缺陷看板.md) §5 P0；串行在 `card-95` 后 | ⬜ `todo`（high） |
| `card-97` | `缺陷修复与体验收口`（`b412df47`） | **实测缺陷 B4：标签连续添加丢一个；长标签撑破详情弹窗**：修复详情页回车添加标签重渲染丢焦点导致连添漏项；为右侧栏标签容器加折行/截断约束（`min-width: 0` / `overflow-wrap`），消除长标签引起的弹窗横向滚动与左侧裁切 | [27-竞品实测-缺陷看板](../27-竞品实测-缺陷看板.md) §5 P0；串行在 `card-96` 后 | ⬜ `todo`（normal） |
| `card-98` | `缺陷修复与体验收口`（`b412df47`） | **实测缺陷 B5：交付事实「验证 = 部分完成」保存后不落盘**：先核查 `project-view.ts` 交付表单提交字段（`verificationState: "partial"`）与 `core`/`file-store-cards.ts`/`store-normalizers.ts` 读写链路，修通持久化与刷新回显（若含不适用字段则明晰规则） | [27-竞品实测-缺陷看板](../27-竞品实测-缺陷看板.md) §5 P0；串行在 `card-97` 后 | ⬜ `todo`（normal） |
| `card-99` | `缺陷修复与体验收口`（`b412df47`） | **实测缺陷 B6：看板摘要露原始 Markdown；空行存成字面 `<br />`**：**先核查提交 `0a771e5`**（该提交已改 `markdown-editor.ts` 与 `markdown.ts`）；完善 `plainTextFromMarkdown` 剥离标题/列表/粗体/行内标签等语法，修复编辑器连敲回车序列化出字面 `<br />` 的问题并补 `jsdom` 单测 | 提交 `0a771e5`；[27-竞品实测-缺陷看板](../27-竞品实测-缺陷看板.md) §5 P0；串行在 `card-98` 后 | ⬜ `todo`（normal） |

### 2B：缺陷管理产品定型与竞品对照（3 张 `todo`）

| 卡片 | 里程碑 | 做什么与完成门槛 | 依据与前置 | 当前状态 |
| --- | --- | --- | --- | --- |
| `card-91` | `缺陷修复与体验收口`（`b412df47`） | **缺陷管理的产品设计**：结合 [27-竞品实测-缺陷看板](../27-竞品实测-缺陷看板.md) 第五、六节，逐一敲定 4 个产品问题与 3 个分叉点（① 卡片类型 `kind=bug` vs 约定标签+前缀分组；② 提测/打回双角色自动交接 vs 单负责人提示；③ 是否支持 mp4 附件；④ 人工复测按钮/打回次数徽标/看板信息密度/新建模板），定案写入设计文档并按需拆出 P1/P2 开发卡（注意评估是否影响 `TASKFOLD_FORMAT_VERSION`） | 依赖 `card-94`–`100`、`card-92`、`card-93` 调研结论；关联 Track 01 `card-89` 人工复测衔接 | ⬜ `todo`（normal） |
| `card-92` | `缺陷修复与体验收口`（`b412df47`） | **竞品项目：Plane**（本地自托管 `/home/john/src/demo/plane-selfhost`，`http://plane.local`）：作为对标基准环境按需启动复核 Cycles / Modules / Intake / 筛选保存视图 / Plane AI 社区版边界（**用完即停**，结果汇总进 `26`/`27` 号文档以支撑 `card-91` 与 `card-72`） | [26-竞品调研-Plane](../26-竞品调研-Plane.md)；非代码功能卡，完成后由人类确认结单 | ⬜ `todo`（normal） |
| `card-93` | `缺陷修复与体验收口`（`b412df47`） | **竞品项目：TAPD**（SaaS 演练参考）：对照需求/缺陷/迭代对象模型、仪表盘模板与状态/流转交接机制以支撑 `card-91`；**红线：凭据不入卡、严禁将真实公司项目/客户/成员数据写入任何 Git 文件** | [27-竞品实测-缺陷看板](../27-竞品实测-缺陷看板.md)；需浏览器登录态查看时请示用户 | ⬜ `todo`（normal） |

### 2C：遗留验收与多宿主 UX 补测（7 张）

| 卡片 | 里程碑 | 做什么与完成门槛 | 依据与前置 | 当前状态 |
| --- | --- | --- | --- | --- |
| `card-46` | `交付与资料`（`2261b27d`） | **历史资料回填与完整验收**：对照 [8.3-通用面板改造](../8.3-通用面板改造.md) §验收五项逐条留证（交付状态与来源资料独立于状态轴、Documents 按 ID 安全读取及权限/符号链接/超大文件拦截、固定目录兼容、中英文文案完整、无证据不误写为已验证/已发布） | `card-44`、`card-45` 已 `done`；可在 `card-98`（B5）修通后验证交付事实 | ⬜ `todo`（normal） |
| `card-71` | `后续调整（二）`（`1d106956`） | **面板复核补测**：按 [21-面板UIUX修复交接](../21-面板UIUX修复交接.md) §二/§六完成 4 类补测留证——① VS Code 装 `.vsix` 实机测 UX-001/005/009 与列表视图持久化（及图谱卡片化在 VS Code CSP 下表现）；② Chrome 取消最大化测 `820`/`560` 窄屏与 `1280` 真实侧栏；③ 系统级深色下 `warn`/`info`/`success` 配色；④ 缺样本场景补齐（注意若遇 UX 缺陷新开卡不顺手大改） | 承接 Track 01 `card-57` 与 `card-75` VS Code 未测项 | 📦 `backlog`（normal） |
| `card-72` | `项目看板`（`b56a1f5f`） | **看板/列表增强候选（待点名）**：对 7 项候选（隐藏已完成、列表搜索、多维过滤、分组分段、行内编辑、标签列、归档里程碑列隐藏）由人类点名拆卡，并与 [24-子需求与子看板](../24-子需求与子看板.md) 已落地的多命名视图（`card-64`/`65`）及 `card-91` 建议 7–8 整合，避免重复开发 | `card-64`、`card-65` 已 `done`；先由人类点名后再拆卡开发 | 📦 `backlog`（normal） |
| `card-56` | `项目看板`（`b56a1f5f`） | **评估是否补人工入口**：**先按现行多宿主源码重新核查**（`metadata.comments` 评论框已在 `project-view.ts` 落地，原 83/42 数字为 2026-07-29 统计已过期），梳理剩余 claim、心跳、release、附件、通知、导出以及 Antigravity/VS Code 的人工能力边界，交人类拍板是否补入口后拆卡或收口 | [8.6-问题修复](../8.6-问题修复.md)；衔接 `card-91` 与 `card-100` | 📥 `triage`（normal） |
| `card-5` | `项目看板`（`b56a1f5f`） | **多项目、里程碑与卡片结构验收**：对照 [8.2-需求](../8.2-需求.md) 补齐 M2 项目归属、里程碑列操作、跨项目移动与列内排序不改变执行状态 `status` 的逐项实机留证（覆盖 OpenClaw / Antigravity / VS Code 对应能力） | [8.2-需求](../8.2-需求.md)；先核验既有自动化测试已覆盖部分 | 📥 `triage`（high） |
| `card-6` | `项目看板`（`b56a1f5f`） | **项目设置与资料库浏览器验收**：对照 [8.2-需求](../8.2-需求.md) 逐项核验设置持久化、四资料区（项目/代码库/环境与发布/知识沉淀）、五载体、隐藏恢复与敏感信息不回显边界，补全跨宿主证据 | [8.2-需求](../8.2-需求.md)；与 `card-46` 可合并策划浏览验收 | 📥 `triage`（high） |
| `card-7` | `项目看板`（`b56a1f5f`） | **迁移、归档与兼容复验**：仅针对尚未留证项复核——未归属列处理、项目/里程碑归档限制与运行中二次确认、与 OpenClaw 原生 `workboard` 并存隔离、干净 clone 初始化与 `openclaw taskfold migrate-sqlite`（旧 Git 分发项已作废） | [8.2-看板通用功能 plan](../8.2-看板通用功能plan.md)；[AGENTS.local.md](../../../../AGENTS.local.md) | 📥 `triage`（high） |
