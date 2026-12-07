# Taskfold 规划总入口

> **现行总入口（2026-12-05 重整）**：Taskfold 是**多宿主、仓库原生的任务看板与执行控制面**，当前覆盖 **OpenClaw 插件 / VS Code 扩展 / Antigravity MCP App / 独立 CLI**（未来扩展含 `dsh`、`pi`，见 [[18-多宿主架构]]）。数据真相源为项目主 checkout 的 `.taskfold/` 本地 Markdown 文件存储（`format_version = 5`，见 [docs/format.md](../../../docs/format.md)）。未来开源化拟定改名为 **`kanbanfile`** 并迁移至新仓库（见 [[23-开源化改造]]）。

## 当前产品基线

- **多宿主共核**：`@taskfold/core` 与 `@taskfold/ui` 由 OpenClaw、VS Code、Antigravity MCP App 与独立 CLI 共用；OpenClaw 仅是宿主适配层之一，Gateway 不再是必需组件（[[18-多宿主架构]]）。
- **仓库文件为唯一真相源**：全部卡片、里程碑与状态配置存放在项目主 checkout 的 `.taskfold/`（`.runtime/` 与 `.locks/` 不入 Git），跨进程写入通过两层文件锁与卡片 `revision` CAS 保护；SQLite 运行时后端已下线（[[16-文件存储改造]]、[docs/format.md](../../../docs/format.md)）。
- **状态模型与写入通道**：固定 4 个状态类别（`unstarted` / `started` / `completed` / `cancelled`）+ `.taskfold/config.yml` 项目自定义状态；引擎不比较状态名（[[22-状态模型]]）。AI 代理读写卡片统一走锁定 `taskfold` CLI（或宿主工具），禁止直接手改 `TASKFOLD` 哨兵块、`milestones/*.md`、`config.yml` 与 `documents/*.json`。
- **执行路线转向**：Agent 调度向「Agent 无关、仓库原生的执行控制面」与 Host/Runtime Adapter 分层演进（[[28-竞品调研-Multica]]）。

## 轨道列队列总览（1 个轨道列 = 1 个 `queues/queue-*.md`）

| 轨道列 | 阶段 | 队列文档 | 推进模式 | 卡片规模 | 范围摘要 |
| --- | --- | --- | --- | --- | --- |
| **轨道 1** | 阶段 0 | [queues/queue-01-review-and-verify.md](queues/queue-01-review-and-verify.md) | 模式 1 | 11 张卡 | 存量 `review` 验收清零与分支合流 |
| **轨道 2** | 阶段 1 | [queues/queue-02-defects-and-ux.md](queues/queue-02-defects-and-ux.md) | 模式 1 | 17 张卡 | 实测缺陷 B1–B7 与体验收口 |
| **轨道 3** | 阶段 2 | [queues/queue-03-graph-redesign.md](queues/queue-03-graph-redesign.md) | 模式 2 `/swarm` | 6 张开放卡 + 已交付基线 | 图谱重设计收口 |
| **轨道 4** | 阶段 3 | [queues/queue-04-execution-runtime.md](queues/queue-04-execution-runtime.md) | 模式 2 `/swarm` | 7 张卡 | Agent 无关执行底座与 Runtime Adapter |
| **轨道 5** | 阶段 4 | [queues/queue-05-open-source-and-m7.md](queues/queue-05-open-source-and-m7.md) | 混合模式 | 8 张卡 | 开源化改名 `kanbanfile` 与远期规划 |

- **版本与多宿主路线图**：[version-roadmap.md](version-roadmap.md)（`[[version-roadmap]]`）

## 仓内权威工程文件

| 文件 | 维护内容 |
| --- | --- |
| [CLAUDE.md](../../../CLAUDE.md) | 仓库架构、包边界、格式版本门控、命名隔离及构建 / 测试命令 |
| [AGENTS.local.md](../../../AGENTS.local.md) | 本机开发环境事实（Node `>=24.16.0`、Gateway 重载、Control UI / VS Code / Playwright 验证要点；不入 Git） |
| [docs/format.md](../../../docs/format.md) | `.taskfold/` 磁盘格式规范（当前 v5）与手改边界 |
| [README.md](../../../README.md) | 对外安装、功能总览、Control UI 安全开关与多宿主说明 |
| [packages/cli/README.md](../../../packages/cli/README.md) | `@taskfold/cli` 命令清单、JSON 输出契约与错误码 |

## 新会话通用开局指引

1. **先读实时看板状态，不轻信静态数字**：看板与卡片的实时真相以 CLI 为准，开工前先运行（需 Node `>=24.16.0`，未全局安装时使用仓库内构建产物；缺 `dist/` 先跑 `npm run build:cli`）：
   ```bash
   node packages/cli/dist/taskfold.js brief
   node packages/cli/dist/taskfold.js list --json
   git status
   ```
2. **按轨道定位当前批次**：对照上表进入目标轨道的 `queues/queue-*.md` 与 [version-roadmap.md](version-roadmap.md)，再用 `taskfold show card-N` 查看具体卡片正文、前置依赖与待回答问题。
3. **严格走受控写入通道**：AI 更改卡片字段、状态、里程碑或问答必须使用 `taskfold` CLI（`update` / `submit` / `ask` / `milestone` 等）或宿主工具，禁止直接编辑 `.taskfold/cards/*.md` 的 `TASKFOLD` 哨兵块、`.taskfold/milestones/*.md`、`.taskfold/config.yml` 或 `.taskfold/documents/*.json`。
4. **验证与合流收尾**：代码与交付验证按 [CLAUDE.md](../../../CLAUDE.md) 执行 `npm run typecheck`、`npm test`、`npm run check:public-names`、`npm run build`，并用 `taskfold verify` 核对主分支提交事实。

## 现行有效专题与调研文档索引

### 架构、存储与上游对齐

| 文档 | 状态 / 作用 |
| --- | --- |
| [[18-多宿主架构]] | **已定**：多宿主架构定案（`@taskfold/core` + 两层文件锁 + revision CAS；OpenClaw 降为适配层之一，AI 写操作走 CLI） |
| [[16-文件存储改造]] | **已定**：去 SQLite，改项目主 checkout `.taskfold/` 本地 Markdown 文件存储（兼容 Backlog.md 卡片子集） |
| [[17-规划文件目录规范调研]] | **调研结论**：AI 规划文件目录无业界统一标准，作为存储目录与多宿主选型输入 |
| [[22-状态模型]] | **已定并落地**：固定 4 类别 + `config.yml` 项目自定义状态 + 卡片标记（格式版本 4 起点） |
| [[15-上游2026.9.4差异评估]] | **已定**：上游 OpenClaw Workboard `2026.9.4` 对齐清单、已落地项与「信任门」筛选规则 |
| [[15.7-会话生命周期设计]] | **已定**：执行会话生命周期三段式设计（盖在本地证据判活之上）与 7 步拆分 |
| [[15.8-并发与补偿设计]] | **已定**：并发与补偿三子项定性（revision CAS、补偿回滚、owner slot；其中 owner slot 随 15.10 挂起） |
| [[15.9-ControlUI注入调查]] | **已定并落地**：Control UI 宿主原生注入迁移调查与验证前提（依赖 `customPlugins: true`） |
| [[15.10-并发执行模型调查]] | **有意挂起**：并行执行方案四选一调研；挂起期间可通过区分 `agentId` 实现零代码并行 |

### 现行特性、UI/UX 与开源化规划

| 文档 | 状态 / 作用 |
| --- | --- |
| [[19-ClawHub发布流程]] | **已定**：面向 `packages/openclaw` 的 ClawHub monorepo 发布流程（英文） |
| [[20-面板UIUX评审]] | **已定**：面板 UI/UX 静态审计与浏览器评审合并问题清单（107 条合并为 72 条） |
| [[21-面板UIUX修复交接]] | **参考交接**：UI/UX 修复剩余条目、拍板项 P-1~P-13 与 VS Code / 浏览器实测方法 |
| [[23-开源化改造]] | **已定（对接轨道 5）**：开源化治理与改名 `kanbanfile`（新开仓库、CI、社区文件与阶段 0–8 计划） |
| [[24-子需求与子看板]] | **评审已通过待实施**：子需求放开至 8 层防环 + 看板列内树 + 子看板多命名视图（P1–P5） |
| [[25-图谱重设计调研]] | **Q1/Q2/Q5 已定（对接轨道 3）**：保留 G6、节点即卡片、默认可读、图内增删节点；Q3/Q4 暂缓 |
| [8.9-卡片/概述.md](8.9-卡片/概述.md) | **基线规格**：8.9 卡片图谱（导图 / 流程图）与可配置看板原始需求与验收（§3 由 `25` 修订，层级上限由 `24` 修订） |

### 竞品对比与实测调研

| 文档 | 状态 / 作用 |
| --- | --- |
| [[12-竞品与替代方案]] | **持续增补调研**：竞品与替代路径总览（含 2026-10-14 DSH/ClawHub 扫描与 2026-10-22 个人工作台创意增补） |
| [[26-竞品调研-Plane]] | **调研记录**：本机自托管 Plane v1.4.2 实测与对比记录 |
| [[27-竞品实测-缺陷看板]] | **实测 + 建议（对接轨道 2）**：TAPD / Plane / Taskfold 10 个真实缺陷对比实测，沉淀 B1–B7 缺陷与 14 条建议 |
| [[28-竞品调研-Multica]] | **调研 + 路线输入（对接轨道 4）**：Multica 竞品对照，确立「Agent 无关、仓库原生的执行控制面」与 Runtime Adapter 路线 |

## 已归档历史基线索引

> 以下文档为早期 M1–M9 / 单一 OpenClaw 插件时期规划存档，**路径保留以兼容既有卡片、代码注释与 `.taskfold/documents/*.json` 资料库登记引用，不再作为当前排期或架构依据**；现行排期以 `queues/queue-*.md` 与 [version-roadmap.md](version-roadmap.md) 为准。

| 文档 | 原定位与当前处理说明 |
| --- | --- |
| [[规划文档]] | 早期拆分子文档索引页，已更新转向现行总入口与轨道队列体系 |
| [[1-规划评审]] | 2026-07-27 v0.8 桌面评审与早期阶段门（历史基线归档） |
| [[2-产品定位与范围]] | 早期「唯一形态为 OpenClaw 插件」时期定位与范围（核心定位已并入现行总入口与 `18`/`28`） |
| [[4-执行调度与AI]] | 早期模块⑥与 OpenClaw ACP 调度设想（历史基线归档） |
| [[5-技术架构与选型]] | 早期 SQLite + 单一 OpenClaw 插件技术选型（已被 `16`/`18` 推翻，历史基线归档） |
| [[6-OpenClaw集成]] | 早期 M1 OpenClaw 插件集成与安装验收（历史基线归档） |
| [[8-路线图与验收]] | 早期 M1–M9 里程碑总览（已由轨道队列与 [version-roadmap.md](version-roadmap.md) 接替） |
| [[8.1-Taskfold看板插件]] | 早期 M1 规格（历史基线归档） |
| [[8.2-需求]] | 早期 M2 需求（历史基线归档；默认工作区必填等局部变更已在 `16`/`22` 中完成演进） |
| [[8.2-看板通用功能plan]] | 早期 M2 SQLite 时期实施计划（历史基线归档） |
| [[8.3-通用面板改造]] | 早期 M3 交付事实与 Documents 阅读器规格（历史基线归档） |
| [[8.4-执行调度与Run控制台]] | 早期 M4 Run 控制台评审稿（历史基线归档；Run/Card 状态分离等局部技术细节仍可作参考） |
| [[8.4-AI自动化与度量]] | 早期 M9 AI、自动化与度量规格（历史基线归档） |
| [[8.5-流程规划与Skills增强]] | 早期 M7 流程、检索与 Skills 规格（历史基线归档） |
| [[8.6-问题修复]] | 2026-07-29 实机验证遗留与宿主 SDK 缺口记录（历史基线归档；`card-55`/`card-56` 等局部背景仍可作参考） |
| [[8.8-待开发一波2]] | 早期执行视图与并发草稿笔记（历史基线归档） |
| [[9-风险与取舍]] | 早期风险登记册（历史基线归档） |
| [[10-历史现状与迁移]] | 早期 Hermes v0.1 脚手架与 v0.8 迁移记录（历史基线归档） |
| [[11-交接与待决]] | 早期 M1 时期交接摘要与待决项（历史基线归档） |
| [[13-参考资料]] | 早期 Hermes / OpenClaw 参考链接汇总（历史基线归档） |
| [[14-OpenClaw技能策略]] | 早期 M4 `@openclaw/acpx` 执行策略（历史基线归档） |
