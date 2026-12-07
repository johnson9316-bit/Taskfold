# 轨道 05：开源化改名 `kanbanfile` 与远期能力 M7/M9（阶段 4）

> **定位与范围**：包含开源品牌锁定与推出前全量改名迁仓（`card-58`、`card-59`）以及 M7 流程规划（`card-13`–`15`）、M9 智能与复盘（`card-16`–`18`），共 **8 张**开放卡片。其中 `card-58` 可随时由人类先行占位，`card-59` 按既定决定推迟至公开发布前总收口，`card-13`–`18` 需在轨道 02–04 稳定且清除旧 SQLite 假设后推进。
> **对应里程碑**：
> - `开源化与改名`（UUID：`950ba6a1-3fd1-4c48-97f5-502fc7d15222`，短 ID：`950ba6a1`）— 2 张（`card-58`、`card-59`）
> - `流程与规划`（UUID：`491bd47e-b1f6-49b6-a414-6ceef81b1fb4`，短 ID：`491bd47e`）— 3 张（`card-13`–`15`）
> - `智能与复盘`（UUID：`fc3f16eb-0058-4886-8dd5-96f847cab93e`，短 ID：`fc3f16eb`）— 3 张（`card-16`–`18`）
>
> **参考文档**：[版本路线图](../version-roadmap.md) · [23 开源化改造](../23-开源化改造.md) · [19 ClawHub 发布流程](../19-ClawHub发布流程.md) · [8.5 流程规划与 Skills 增强](../8.5-流程规划与Skills增强.md) · [8.4 AI 自动化与度量](../8.4-AI自动化与度量.md) · [16 文件存储改造](../16-文件存储改造.md) · [18 多宿主架构](../18-多宿主架构.md) · [CLAUDE.md](../../../../CLAUDE.md) · [AGENTS.local.md](../../../../AGENTS.local.md) · [docs/format.md](../../../../docs/format.md) · [Antigravity README](../../../../packages/antigravity/README.md)

---

## 一、公共基线、门禁与红线

- **仓库架构与多宿主现状**：`@taskfold/core` + 五个入口/包：`packages/openclaw`（`@johnson9316-bit/taskfold`）、`packages/vscode`（`taskfold`）、`packages/antigravity`（`@taskfold/antigravity`，stdio MCP server + MCP App 看板）、`packages/cli`（`@taskfold/cli`）、`packages/ui`（`@taskfold/ui`）。
- **Node 硬门槛**：`>=24.16.0`（`.nvmrc` `24.21.0`）。
- **全量回归与改名门禁**：
  - `npm run typecheck`、`npm run typecheck:antigravity`、`npm run typecheck -w packages/vscode`、`npm run check:public-names`、`npm test`、`npm run build`、`npm run build:antigravity`、`npm run build:cli`、`npm run pack:check`、`git diff --exit-code -- packages/openclaw/dist packages/openclaw/openclaw.plugin.json`。
  - `.github/workflows/ci.yml` 七步流水线全绿验证（推 GitHub 后）。
- **安全与写入红线**：
  - **凭据严禁经由 AI**：`card-58` 账号登录、npm/GitHub/ClawHub/域名注册操作均须由人类本人完成；AI 不得索取或写入任何 Token/密码。
  - **看板写入红线**：严禁直写 `.taskfold/` 受管文件；完成后只许 `taskfold submit` 附真实 `proof` 进 `review`，严禁擅自改标 `done`（`card-89` 门禁）。

---

## 二、执行规则（混合模式：模式 1 人工/轻量核对 + 模式 2 `/swarm` 多角色接力）

本轨道跨越「外部人工占位」、「旧规划前提修订」与「全仓级重构/迁仓」三类性质迥异的工作，采用**混合模式**：

### 模式 1：人工操作与范围重划（`Hydrogen (Medium)`）
适用卡片：`card-58`（占位注册）以及 `card-13`–`18` 开工前的「**文档与边界修订**」阶段。
1. **`card-58`**：AI 只协助提供 RDAP 域名复核命令（避开本机 Clash fake-ip DNS 误报）与占位核对清单；所有平台注册登录动作完全交由人类执行，完成后经人类确认再推进结单。
2. **M7/M9 前提修订（必做前置）**：原 [8.5-流程规划与Skills增强](../8.5-流程规划与Skills增强.md) 与 [8.4-AI自动化与度量](../8.4-AI自动化与度量.md) 撰写于文件存储改造与 `packages/antigravity` 落地之前，仍残留 SQLite（`SearchPort` / FTS5 / SQLite 账本）与早年「不做 MCP」的旧假设。开工任何 M7/M9 卡片前，须由主代理先按现行多宿主/文件存储/Runtime Adapter 现实更新范围边界并请人类确认，尤其是：
   - **`card-16`（MCP server）须结合已落地的 `packages/antigravity` 重新划界**：`packages/antigravity`（提交 `3596a2f`）已在仓内实现 stdio MCP server，提供 `open_board`、`taskfold_list`、`taskfold_read`、`taskfold_create`、`taskfold_update`、`taskfold_move`、`taskfold_claim`、`taskfold_complete` 8 个模型工具（与 `app_taskfold_*` 2 个 UI RPC 工具）。启动 `card-16` 前必须明确：**是在 `@taskfold/antigravity` 现有 MCP server 上抽取/扩展面向 Codex/Claude/Cursor 的通用只读与受控 MCP 能力（补齐 run 查询、脱敏边界、审计日志、人工确认及与 `card-89` submit 门对齐，避免 `taskfold_complete` 绕过 `review`），还是独立封装 CLI/MCP 入口**。
   - **`card-14`（统一检索）**：去 SQLite FTS5，改为基于主 checkout `.taskfold/` 的本地可重建索引/增量扫描方案（不得把索引缓存写入 Git）。

### 模式 2：`/swarm` 多角色接力 + 全量回归门禁（常规 `Hydrogen (Medium)`；`card-59` 迁仓总控与复杂架构裁决可用 `XHigh`）
适用卡片：`card-13`–`18` 的代码实现与 **`card-59` 全量改名 `kanbanfile` 并迁移到新仓库**。
1. **主代理（总控与派单）**：确认 `card-58` 已占位完成且拟开源版本的前序轨道已全数收口；划定各包/脚本改动范围（含 `packages/antigravity`、`packages/openclaw`、`packages/vscode`、`packages/cli`、`packages/ui`、`packages/core`、`scripts/check-public-names.mjs`），按 `1 → 2 → 3` 派发，严禁倒转「先 `archive` 旧仓、新仓发布验证后再 `delete` 旧仓」顺序。
2. **1 号：全量实施 / 特性开发（`Hydrogen (Medium)`）**：按清单执行 M7/M9 实现或 `card-59` 全量标识符替换（`Taskfold`/`taskfold` → `Kanbanfile`/`kanbanfile`，`TASKFOLD_*` → `KANBANFILE_*`，保留 `card-` 编号前缀不改；更新 `check:public-names` 守门规则拦住 `taskfold` 与 `workboard` 残留；核查本机路径与内部信息去敏）。
3. **2 号：全量回归与打包验证（`Hydrogen (Medium)`）**：在节点切换后跑通全部包 `typecheck`（含 `vscode` 与 `antigravity`）、`check:public-names`、全量 `npm test`、三宿主 + CLI 全量构建、`npm run pack:check` 与 VS Code `.vsix` 打包。
4. **3 号：独立清仓与边界核对（`Hydrogen (Medium)`，严禁由 1/2 号兼任）**：
   - 对 `card-59`：全仓 `rg` 核查无遗漏旧标识与本机硬路径（`/home/john`、`openclaw.local`）；核对新仓库只有一个初始 commit 且保留 `archive/pre-rename` 本地历史参考分支；监督三个自有项目 `.taskfold → .kanbanfile` 先停写、备份、再统一升级，防止旧客户端重造空 `.taskfold/` 导致数据分裂；核查 `config.yml` `format_version` 按 `file-store-format.ts` 门控原则递增。
   - 对 M7/M9：核对跨宿主无强依赖（禁用 AI/自动化时核心看板完整可用）、所有写操作/执行操作/超时超预算均受确认与审计拦截、指标回溯到真实工作项/run 事件。

---

**新会话启动模板**（直接复制）：

```text
严格按 @.taskfold/documents/需求/queues/queue-05-open-source-and-m7.md 与 @.taskfold/documents/需求/version-roadmap.md 执行阶段 4（混合模式）：
- 若执行 `card-58`：走模式 1，只提供 RDAP 域名复核命令与占位核对清单，所有账号注册由我本人执行。
- 若启动 M7/M9（`card-13..18`）：先走模式 1 清除 SQLite 旧前提并结合 `packages/antigravity` 重划边界待我确认，再按 `/swarm` 1→2→3（常规工位 Hydrogen (Medium)）实施。
- 若执行 `card-59`：确认全部前置轨道收口与 `card-58` 完成后，走模式 2 `/swarm` 按卡片正文清单执行全量改名 `kanbanfile` 与新仓迁移，严守停写备份、三端同升与先 archive 后 delete 顺序。
```

> 状态图例：`⬜ todo` · `📥 triage` · `📦 backlog` · `🔵 running` · `🟡 review` · `✅ done` · `🚫 cancelled`

---

## 三、按建议推进顺位排列的队列清单（共 8 张）

| 卡片 | 里程碑 | 做什么与完成门槛 | 依据与前置 | 当前状态 |
| --- | --- | --- | --- | --- |
| `card-58` | `开源化与改名`（`950ba6a1`） | **注册 `kanbanfile` 占位（人工执行，凭据不经 AI）**：人类登录锁定 npm 无 scope 名 `kanbanfile`（发 0.0.1 占位包）、npm 组织 `kanbanfile`、GitHub 组织 `kanbanfile`、ClawHub 占位包及可选域名（`.io`/`.dev`/`.com`，须用 RDAP 复查避免 Clash fake-ip DNS 误报）；**不改当前仓库任何代码** | [23-开源化改造](../23-开源化改造.md) §3 D4/D6、§4.5；可随时独立提前完成 | 📦 `backlog`（normal） |
| `card-13` | `流程与规划`（`491bd47e`） | **实现流程、路线图、当前重点和跨项目视图**：按多宿主与文件存储重划范围（复用 `24` 号多命名视图与 Track 02 `card-72` 筛选增强），提供可追溯的流程门、路线图、当前重点与表格/跨项目只读总览 | [8.5-流程规划与Skills增强](../8.5-流程规划与Skills增强.md)；建议在 Track 02 `card-72` 与 Track 04 `card-101` 稳定后启动 | 📦 `backlog`（normal） |
| `card-14` | `流程与规划`（`491bd47e`） | **统一检索与来源标注（文件存储，`需重设计`）**：淘汰原 SQLite FTS5 假设，重新设计基于主 checkout `.taskfold/` 文件的跨项目卡片/评论/允许索引文档检索机制，结果必须标注来源、项目、实体类型与索引时间且索引滞后不伪装实时 | [8.5-流程规划与Skills增强](../8.5-流程规划与Skills增强.md)；[16-文件存储改造](../16-文件存储改造.md) | 📦 `backlog`（normal） |
| `card-15` | `流程与规划`（`491bd47e`） | **实现 Skill profile、`taskflow`、`diagram-maker` 与受控并行**：落地显式 allowlist/版本检查/审计（不将外部 Skill 当真相源）、`taskflow` / `diagram-maker` 可选映射，以及基于多 worktree 显式合并确认的受控并行开关 | [8.5-流程规划与Skills增强](../8.5-流程规划与Skills增强.md)；**强依赖 Track 04 `card-48`（并发定案）与 `card-101`/`11`** | 📦 `backlog`（normal） |
| `card-16` | `智能与复盘`（`fc3f16eb`） | **提供权限与审计边界内的 MCP server**：**必须结合已落地的 `packages/antigravity`（`3596a2f`）MCP server 能力重新划界**，清除 [8.4-AI自动化与度量](../8.4-AI自动化与度量.md) 中的 SQLite 旧前提；统一面向外部助手（Codex/Claude/Cursor）的稳定查询、run 观测、受控写操作（对齐 `card-89` submit 门）、审计日志与脱敏边界，绝不暴露 transcript、密钥或未授权工作区 | [8.4-AI自动化与度量](../8.4-AI自动化与度量.md)；`packages/antigravity/src/mcp_server.ts`；[12-竞品与替代方案](../12-竞品与替代方案.md) 分叉再审 | 📦 `backlog`（normal） |
| `card-17` | `智能与复盘`（`fc3f16eb`） | **提供人工确认的 AI 建议与 YAML 自动化**：先更新 `8.4` 旧前提，提供需求澄清/AC/拆解/重复检测草稿建议与三段式 YAML 自动化（含 `dry_run`、超时/预算/注入防护），写操作、改状态与启动 run 须人工确认且永不跨过 `awaiting_human` | [8.4-AI自动化与度量](../8.4-AI自动化与度量.md)；前置 `card-101`、`card-12`、`card-16` | 📦 `backlog`（normal） |
| `card-18` | `智能与复盘`（`fc3f16eb`） | **提供可追溯的度量、复盘、日报与周报**：按 `.taskfold/` 事件历史与 `.runtime/` run 事件（去 SQLite 旧口径）计算交付周期、阻塞时长、返工率、run 成功率与人工介入率，每项指标可定位来源与计算时间 | [8.4-AI自动化与度量](../8.4-AI自动化与度量.md)；前置 `card-101`、`card-11`/`12` | 📦 `backlog`（normal） |
| `card-59` | `开源化与改名`（`950ba6a1`） | **全量改名 `kanbanfile` 并迁移到新仓库（推出前总收口）**：按卡内完整清单把产品名/包名（`kanbanfile` + `@kanbanfile/*`）/CLI/插件 id/网关与工具前缀/环境变量/`.taskfold → .kanbanfile`（含 `packages/antigravity` 与 `check:public-names`）全量改名；三个自有项目停写备份三端同升且按规则升 `format_version`；新开 `kanbanfile/kanbanfile` 仓库单初始 commit（含完整 CI 与去敏校验）；旧仓库先 `archive` 再于首版发布确认后 `delete` | [23-开源化改造](../23-开源化改造.md) §3–4；**强依赖 `card-58`** 及公开发布前已定轨道退出门 | 📦 `backlog`（normal） |
