# 轨道 04：Agent 无关执行底座与 Runtime Adapter（阶段 3）

> **定位与范围**：打通「宿主与执行后端解耦」主线——先核实 OpenClaw `2026.9.4` 工具挂载缺口（`card-55`），再落地高优核心 **Runtime Adapter 与 Codex CLI 第二执行后端**（`card-101`），并对齐收口单 repo 隔离运行、人工接管恢复、并发执行模型与安全停机清理（共 **7 张**开放卡片，全部归属 `开发执行` 里程碑）。
> **对应里程碑**：`开发执行`（UUID：`8576fb77-fff2-4b39-bff0-9306acdd8fce`，短 ID：`8576fb77`）— 7 张
>
> **参考文档**：[版本路线图](../version-roadmap.md) · [28 竞品调研-Multica](../28-竞品调研-Multica.md) · [8.6 问题修复](../8.6-问题修复.md) · [15 上游 2026.9.4 差异评估](../15-上游2026.9.4差异评估.md) · [15.10 并发执行模型调查](../15.10-并发执行模型调查.md) · [15.8 并发与补偿设计](../15.8-并发与补偿设计.md) · [15.7 会话生命周期设计](../15.7-会话生命周期设计.md) · [8.7 待开发一波](../8.7-评审存档/8.7-待开发一波.md) · [8.8 待开发一波 2](../8.8-待开发一波2.md) · [8.4 执行调度与 Run 控制台](../8.4-执行调度与Run控制台.md) · [CLAUDE.md](../../../../CLAUDE.md) · [AGENTS.local.md](../../../../AGENTS.local.md) · [docs/format.md](../../../../docs/format.md)

---

## 一、公共基线、门禁与红线

- **仓库架构与多宿主现状**：`@taskfold/core`（宿主无关领域核心）+ 五个入口/包：`packages/openclaw`（目前唯一实现 `execution` 能力的宿主，核心逻辑耦合于 `src/backend/src/{card-execution.ts,dispatcher.ts,dispatcher-workspace.ts,workspace-access.ts,reconciler.ts,lifecycle.ts}`）、`packages/vscode`、`packages/antigravity`（`feat/agent-guardrails` 新增，提供 `TaskfoldAgentBridge` 对话派发与上下文附着）、`packages/cli`、`packages/ui`。
- **Node 硬门槛**：`>=24.16.0`（`.nvmrc` `24.21.0`）。
- **静态与构建门禁**：
  - `npm run typecheck`、`npm run typecheck:antigravity`、`npm run typecheck -w packages/vscode`（若改 `extension.ts`）、`npm run check:public-names`、`npm test`。
  - 改了 `core` / `openclaw` / `ui` 须跑 `npm run build` 并带上重建后的 `packages/openclaw/dist/{index.js,control-ui/}`；改了 `antigravity` / `ui` / `core` 须跑 `npm run build:antigravity`；改了 `cli` 须跑 `npm run build:cli` 更新 `packages/cli/dist/taskfold.js`。
- **看板写入与安全红线**：
  - 数据真相源始终在主 checkout 的 `.taskfold/`（worktree 内副本过期）；机器高频执行态留在 `.taskfold/.runtime/cards/<uuid>.json`，**不得将完整会话 transcript、密钥或敏感环境信息写入 Git 跟踪的卡片 Markdown**，也不新增第二套中心数据库。
  - **Run 成功 ≠ 任务完成**：任何 Runtime 执行结束最多推进到 `review`，人类仍经 `taskfold submit` / `verify` 与看板「批准完成」门禁审核（`card-89`）。严禁自动 `git merge` / `push` / 改标 `done`。

---

## 二、执行规则（模式 2：`/swarm` 多角色接力）

采用 `/swarm`（`workspace: "inherit"`），按 **主代理定边界派单 → 1 号架构与核心适配器 → 2 号单测/架构守卫/真实进程级冒烟 → 3 号跨宿主契约与安全边界核对** 接力，前棒完成即清理。**1 / 2 / 3 号常规工位优先指定 `Hydrogen (Medium)`；主代理对 `card-101`、`card-11`/`12` 合并划界及 `card-48` 并发定案可用 `XHigh`**。

### 主代理（定边界、消歧与派单，不直接写业务代码）
1. **先做前置核查与划界**：
   - 先派/核查 `card-55`（验证本机 `openclaw@2026.9.4` 是否仍缺 `prepareSandboxWorkspaceAuthority`/subagent 工具挂载能力，给出定论）。
   - 启动 `card-101` 前先向人类确认卡内「实现前待确认」4 项（in-process CLI Runtime、Codex 默认 `--sandbox workspace-write`、项目显式选择 Runtime 优先等），并明确 **`card-101` 与 `card-11`（共享 Git/worktree 执行层）、`card-12`（与 Track 01 已落地的 `card-88` `ask/answer/wait` 及 `card-89` `submit` 门对齐）**的边界，防止重复开发。
   - 在涉及 `card-48`/`49` 前请人类在 [15.10-并发执行模型调查](../15.10-并发执行模型调查.md) 选项 A/B/C/D 拍板。
2. 每张卡（或经预先定义好签名接口的独立模块切面）划清接口签名与文件归属，按 `1 → 2 → 3` 派单；收口后统一走 `node packages/cli/dist/taskfold.js submit <card-N> --evidence <ref> --summary "..." --json` 进 `review`。

### 1 号：架构与核心适配器开发（`Hydrogen (Medium)`）
1. 严格遵循测试先行/契约先行：在 `packages/core` 定义宿主无关的 Runtime Adapter 接口（`inspect`、`prepare`、`start`、`observe`/`events`、`steer`、`stop`、`resume`、`collect`）与能力矩阵，**严禁在 `packages/core` 导入任何 `openclaw` 类型或模块**。
2. 抽离共享 Git/worktree 准入、命名、基线与成果收集层；把 `packages/openclaw/src/backend/src/{card-execution.ts,dispatcher.ts}` 的 OpenClaw 调用收敛为第一个兼容适配器，不得破坏现有启动/观测/reconciler 行为。
3. 落地 Codex CLI 适配器（`codex exec --json --sandbox workspace-write -C <worktree>`，不伪造 `steer`/`resume` 等不支持能力）及 `packages/cli` 最小执行入口（如 `run start/inspect/stop`）与 `packages/ui` 按能力矩阵显式渲染控制按钮的契约适配。
4. 不顺手扩写团队工作区、Squad、RBAC 或复制完整 PTY/transcript 循环；写完汇报改动文件退场。

### 2 号：单测、架构守卫与真实进程级冒烟（`Hydrogen (Medium)`）
1. 编写并跑绿 `packages/core` 禁导入 `openclaw` 的架构守卫测试、能力矩阵测试（`unsupported` 明确返回且不伪装成超时/失败）、双后端 fake runtime 契约测试、失败不漏锁/不泄漏 worktree/不置 `done` 测试、多进程锁与 owner slot 竞争测试。
2. **至少运行 1 次真实进程级 Codex CLI 冒烟**（在临时 Git 仓库隔离 worktree 执行真实修改，核对退出码、耗时、分支/diff 与归一化事件记录，不能只跑 mock 子进程）。
3. 跑通全量 `typecheck`、`typecheck:antigravity`、`typecheck -w packages/vscode`、`check:public-names`、`npm test`、`npm run build`、`npm run build:antigravity`、`npm run build:cli`，遇红自己修绿后退场。

### 3 号：跨宿主契约与安全边界核对（`Hydrogen (Medium)`，严禁由 1/2 号兼任）
对照 [28 竞品调研-Multica](../28-竞品调研-Multica.md) 第七节 6 项验收判据与 `card-101` 验收清单逐条核验：
1. **解耦验证**：核查 `packages/core` 零 `openclaw` 依赖；假设移除 OpenClaw adapter 后 `core`/Codex/CLI 仍能独立构建运行，移除 Codex adapter 后 OpenClaw 不受影响。
2. **能力与降级**：`unsupported` 动作不在 UI 渲染按钮、不静默切换 Agent；CLI/VS Code/Antigravity 在无 OpenClaw 时仍可正常读写、人工接管与交付审核。
3. **证据与人工门**：Run 成功最多推进到 `review`，绝不自动 merge/push/标 `done`；运行摘要与 `.runtime/` 事件不污染 `.taskfold/cards/*.md`、不泄露凭据或完整 transcript；`awaiting_human` 永不被自动化跨过。
4. 复核文档（README / Runtime 接入手册）与工作区构建产物一致性，全部通过后退场。

---

**新会话启动模板**（直接复制）：

```text
/goal /swarm 严格按 @.taskfold/documents/需求/queues/queue-04-execution-runtime.md 与 @.taskfold/documents/需求/version-roadmap.md 执行阶段 3（模式 2 `/swarm`：1→2→3 接力，常规工位用 Hydrogen (Medium)）：先核查 `card-55` 在 openclaw@2026.9.4 的工具挂载现状并向我确认 `card-101` 实现前 4 项及 `card-11/12` 边界；再按 1 号架构适配器→2 号架构守卫与真实进程级 Codex 冒烟→3 号跨宿主安全核对顺序推进，严禁自动 merge/标 done，收口走 `taskfold submit` 进 review。
```

> 状态图例：`⬜ todo` · `📥 triage` · `📦 backlog` · `🔵 running` · `🟡 review` · `✅ done` · `🚫 cancelled`

---

## 三、按建议推进顺位排列的队列清单（共 7 张）

| 卡片 | 里程碑 | 做什么与完成门槛 | 依据与前置 | 当前状态 |
| --- | --- | --- | --- | --- |
| `card-55` | `开发执行`（`8576fb77`） | **worker 拿不到 `taskfold` 工具：宿主能力缺口与 43 个工具冒烟**：对照本机 `openclaw@2026.9.4` 真实源码（`tpm/openclaw-3a9d69d-workboard-source/` 与已安装 SDK），复核 `2026.7.1-2` 记录的 `prepareSandboxWorkspaceAuthority` / `subagent.run` 无法动态挂载 `taskfold_*` 工具缺口是否仍在（并核查 `finishExecutionForRun` 在无工具调用时仍收口 `review` 的保护）；若可配置/挂载则完成 43 个工具冒烟，若确属宿主 SDK 缺口则形成可验证结论，为 `card-101` 独立 CLI Runtime 提供直接动机 | [8.6-问题修复](../8.6-问题修复.md)；[AGENTS.local.md](../../../../AGENTS.local.md)；先查再定 | ⬜ `todo`（high） |
| `card-101` | `开发执行`（`8576fb77`） | **实现 Agent 无关的 Runtime Adapter 与 Codex CLI 第二执行后端（核心）**：在 `packages/core` 建立无 `openclaw` 导入的 Runtime Adapter 接口与能力矩阵、抽取共享 Git/worktree 底座、将 `card-execution.ts`/`dispatcher.ts` 包装为 OpenClaw adapter（无回归）、新增 `codex exec --json --sandbox workspace-write` 第二后端与 CLI 最小 `run` 命令、统一 UI 能力渲染与文档；须过架构守卫 + 真实进程级 Codex 临时仓冒烟 | [28-竞品调研-Multica](../28-竞品调研-Multica.md)；本机 `codex exec`；实现前与人类确认 4 个问题 | 📦 `backlog`（high） |
| `card-11` | `开发执行`（`8576fb77`） | **实现隔离 worktree 的 coding-agent 单 repo run**：建受控上下文、单 repo 单 active run 准入、Git 基线校验、Issue 级连续分支与 WIP 保真/失败保留、归一化事件归集；**须与 `card-101` 共享 Git/worktree 层与 Run 契约对齐**（明确分工或同批合并验收，避免双套执行账本） | [8.7-待开发一波](../8.7-评审存档/8.7-待开发一波.md)；[28-竞品调研-Multica](../28-竞品调研-Multica.md) §5 P0；紧接或对齐 `card-101` | 📦 `backlog`（high） |
| `card-12` | `开发执行`（`8576fb77`） | **实现 `awaiting_human`、接管、恢复和复盘档案**：保证人工卡点与异常永不自动跨过，提供终端接管、reconciliation 与运行复盘摘要；**必须先对齐 Track 01 已落地的 `card-88`（`ask`/`answer`/`wait`）与 `card-89`（`submit` 证据门）**，划清「卡级结构化提问」与「运行异常人工接管」的边界 | [8.7-待开发一波](../8.7-评审存档/8.7-待开发一波.md)；[8.8-待开发一波 2](../8.8-待开发一波2.md)；关联 `card-88`/`89`/`101` | 📦 `backlog`（high） |
| `card-48` | `开发执行`（`8576fb77`） | **并行执行模型定案（待决）**：在 [15.10-并发执行模型调查](../15.10-并发执行模型调查.md) 第七节四个选项（A 手工不同 `agentId` / B 按规范化 repo 根路径分桶 / C 不建议放宽默认桶 / D 维持单 repo 串行）中由人类拍板，明确同 repo 默认串行、scratch 卡策略与验证范围（另须补齐缺失的 `dispatcher*.test.ts` 回归基准） | [15.10-并发执行模型调查](../15.10-并发执行模型调查.md)；决策定案前置 `card-49` 与 Track 05 `card-15` | 📥 `triage`（normal） |
| `card-49` | `开发执行`（`8576fb77`） | **owner slot 跨进程保护**：依 `card-48` 定案的 owner key，在文件存储层补齐等价于原 SQLite `claimIfOwnerAvailable` 的跨进程原子占位检查（两层文件锁下校验同 owner 活跃占用），并编写并发 dispatch 竞争测试防止超发 | [15.8-并发与补偿设计](../15.8-并发与补偿设计.md) 子项 3；[15.10-并发执行模型调查](../15.10-并发执行模型调查.md)；**强依赖 `card-48` 定案** | 📥 `triage`（normal） |
| `card-50` | `开发执行`（`8576fb77`） | **插件运行时安全关闭与清理**：按现行 `.taskfold/` 文件存储架构（原 SQLite `db.close()` 描述已过时）重新核查 OpenClaw `api.lifecycle.registerRuntimeLifecycle`（`dispose`/`cleanup`）、`reconciler.ts` 定时器停机、MCP server 关闭及在飞写入锁释放；确认仍有缺口则补优雅停机与 teardown 测试，无缺口则附核查证据提交裁决 | [15-上游2026.9.4差异评估](../15-上游2026.9.4差异评估.md) §独立待办；[15.7-会话生命周期设计](../15.7-会话生命周期设计.md) §7 步骤 6 | 📥 `triage`（normal） |
