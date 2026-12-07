# 28 竞品调研：Multica

> 调研日期：2026-11-03。Multica 官网当前展示 v0.7.2，GitHub `main` 最新提交为
> `24b54bc09cebc4234af27ddafabd78b9c49626ad`。本文以 Multica 官网、官方中文文档、
> GitHub README、LICENSE 和源码为一手材料；Taskfold 侧以 [README](../../../README.md)、
> [docs/format.md](../../../docs/format.md)、[[2-产品定位与范围]]、[[12-竞品与替代方案]]
> 和 [[8.4-执行调度与Run控制台]] 为准。功能迭代很快，本文只是当前快照。

## 一、结论

**Multica 是 Taskfold 的超级竞品，也是产品目标上的直接竞品。**

两者都想成为“把任务交给不同编码 Agent、跟踪执行、收结果、等人审查、留下证据”的
控制面；Multica 已经把这个目标产品化，且在执行、运行时、并发、成本和自动化上明显领先。
Taskfold 不能把“AI Agent 看板”或“多 Agent 调度”当作尚未被占据的空位。

但两者选择的真相源不同：Multica 用团队工作区服务保存任务、评论、Agent 配置和运行记录；
Taskfold 要让任务、运行摘要和交付证据随仓库文件移动。竞争因此发生在**同一产品目标下的
不同架构路线**，不再是“泛研发管理与 Agent 看板”这种邻近关系。

一句话区分：

> **Multica 以团队工作区调度人类与 Agent；Taskfold 以仓库文件调度可替换的 Agent，
> 并保存随代码移动的工程事实。**

## 二、Multica 的实际边界

### 定位与用户

Multica 官网称其为“面向人类 + Agent 团队的项目管理平台”，把 Agent 当作可分配任务、
发表评论、改变状态的同事；README 的起点则是“已经在多个终端里运行 Claude Code、Codex
等 Agent”的个人或小团队。产品对象包括工作区、成员与角色、项目、任务、Agent、小队、
Skill、运行时、运行、收件箱与自动化，明显按团队工作区设计。

来源：

- https://multica.ai/
- https://multica.ai/docs/zh/concepts
- https://github.com/multica-ai/multica#readme

### 数据与执行架构

Multica 服务端使用 Next.js 前端、Go 后端和 PostgreSQL 17；任务、评论、状态、Agent
配置、运行记录等团队数据在服务端。连接电脑上的 daemon 领取 queued run，调用本机已登录
的 Claude Code、Codex、Cursor 等 CLI。代码目录、CLI 凭据与运行环境留在本机，但任务上下文、
运行记录及 Agent 写回内容会进入服务端。

自托管仍需 Web、API 与 PostgreSQL；本地 daemon 是执行面。Multica 也提供 Cloud。
这不是 Taskfold 那种“数据文件在仓库里，CLI/VS Code 无需服务即可读写”的 local-first
形态。

来源：

- https://github.com/multica-ai/multica#architecture
- https://multica.ai/docs/zh/how-multica-works
- https://multica.ai/docs/zh/self-host-quickstart

### 关键产品语义

Multica 明确区分 **任务** 与 **运行**：任务持续存在，运行只是一次执行；运行结束不等于
任务完成，任务是否完成仍看任务状态与人的判断。任务可重新分配、追加评论再触发运行；每次
运行保留独立记录。

Taskfold 的目标与这一点相同：卡片是持续存在的工作，Run 是某次具体执行；一个 Run 结束
只能产生结果和证据，不能直接替人宣称需求完成。Taskfold 进一步把开发、验证、发布记录与
来源资料拆开，但这属于同一控制面语义，不是另一类产品。

来源：

- https://multica.ai/docs/zh/concepts
- https://multica.ai/docs/zh/tasks

### 对 Taskfold 的直接含义

Multica 不是一个自带模型的“超级 Agent”；它本身是任务与运行控制面。官方文档明确要求
执行电脑至少安装并登录一个 Claude Code、Codex、Cursor 等编码工具，daemon 领取 run 后
调用本机 CLI。Taskfold 想做的能力与这条链路同构：

```text
宿主入口
OpenClaw / VS Code / CLI
        ↓
Taskfold 执行控制面
Card / Run / Claim / Event / Queue / Review / Evidence
        ↓
Runtime Adapter
OpenClaw / Codex CLI / Claude CLI / OpenCode / 其他后端
        ↓
实际编码 Agent
```

因此必须把两个维度分开：

- **Host（宿主）**：人从哪里使用 Taskfold，例如 OpenClaw、VS Code、CLI；
- **Runtime（执行后端）**：某次 Run 实际由哪个编码 Agent 进程完成，例如 OpenClaw
  subagent/ACP、`codex exec`、`claude -p`。

现有代码把 `PluginRuntime["subagent" | "worktrees"]` 直接带进
`card-execution.ts` 和 `dispatcher.ts`，使“宿主”和“执行后端”仍被 OpenClaw 焊在一起。
目标不是给每个 Agent 写一个 OpenClaw 插件，而是建立一个小的 Runtime Adapter 接口，
让同一套 Card、Run、审查与证据语义可以运行在多个宿主和多个 Agent 之上。

首个代表性适配器应选一个与 OpenClaw 独立的真实 CLI，Codex `exec --json` 是合适候选：
它能提供进程退出、结构化事件和会话恢复入口。Claude、OpenCode 等后续适配器使用同一契约，
不需要先证明所有 Agent 的能力完全一致。

## 三、能力深度对照

| 层 | Multica 当前深度 | Taskfold 当前边界与判断 |
| --- | --- | --- |
| 产品目标 | 人 + Agent 共用工作区，把任务交给可替换 Agent 并跟踪到审查/交付 | 同一目标；Taskfold 的差异是仓库文件为真相源、宿主与 Runtime 均可替换 |
| 任务数据 | PostgreSQL 中的团队工作区；云端和自托管共用产品模型 | 仓库主 checkout 的 `.taskfold/` Markdown；Git 可 diff、可手改、可离线读取 |
| 宿主与入口 | Web、Desktop、移动端、CLI、API；支持 20+ Agent CLI | OpenClaw、VS Code、CLI；OpenClaw 运行，另外两个宿主不以执行层为中心 |
| Agent 与团队 | Agent 是工作区成员；Squad 由 leader 按任务派工 | 当前只承诺个人开发者；没有成员、角色、Squad，也不应为了追功能而引入 |
| Execution | queued/dispatched/running/completed/failed/cancelled，包含排队、心跳、取消、重试、失败分类和恢复 | 已有 dispatch、claim、CAS、worktree、心跳与 reconciler；完整 Run 控制台仍主要是规划/部分落地 |
| Git worktree | 每次运行独立 worktree；按任务续接分支；回放未提交改动；失败时保留或自动提交成果；清理与归属校验很深 | 只支持宿主托管 worktree，不回退主 checkout；安全语义在，但连续分支、WIP 保真和失败交付链尚不如 Multica 完整 |
| 并发 | 每 daemon 默认 20 个运行、每 Agent 默认 6 个；可配置上限并排队 | 单个 repo/单 active run 是当前风险控制，按 owner 占槽；不是同一量级 |
| 成本 | 记录 token、缓存读写、估算费用，可按运行、Agent、模型与项目展示；未找到可证明的执行中美元硬预算 | 计划中有预算字段，当前定位明确不做成本核算；可借统计，不宜先做财务系统 |
| Review | 工作流可把阶段交给 Agent/人；PR 卡片聚合状态、规模、CI、冲突与 mergeability；可配置合并后改状态 | 有 review 阶段、结构化提问/回答、提交证据、人工批准与 git 事实核对；工程证据语义更强，外部 PR/CI 投影较弱 |
| Skill | 工作区 `SKILL.md` + 脚本/模板，可多 Agent 复用，支持 URL、ClawHub、Skills.sh 导入及来源更新 | 主要通过宿主 Skill；卡片只携带建议，不在 Taskfold 建第二套 Skill 真相 |
| 自动化 | cron、Webhook、幂等键、事件过滤、仅运行/创建任务两种模式、运行历史、连续失败暂停 | 当前不用插件直接自造 cron；调度/Automation 规划与宿主能力绑定 |
| 部署与安全 | 服务端是团队真相；daemon 默认继承系统用户权限，官方把沙箱边界交给 OS 用户、容器或 VM | 无独立服务；文件锁与 revision CAS 解决多人/多进程写同一文件。两者威胁模型不同 |

Multica 的价值不只在功能数量。它已经把 **任务 → 排队 → 运行 → 评论/审查 → PR/CI →
合并 → 任务状态** 串成完整产品闭环。Taskfold 已有文件化任务、claim/CAS、worktree 和
人工审查基础，但执行入口仍绑定 OpenClaw，Runtime 选择、运行观测和跨宿主闭环需要继续补齐。

## 四、真正重叠之处

1. **看到工作、交给 Agent、观察结果**：两者都覆盖。
2. **worktree 隔离与人工验收**：两者都承认 Agent 运行不能直接等同交付。
3. **单个 Agent 之外的协作**：Multica 用 Squad；Taskfold 还没有，但 Taskfold 用
   父子卡、阻塞、结构化提问和人工完成门处理同一类协调问题。
4. **Skill 与自动化**：Taskfold 当前更多委托宿主；Multica 自建了一层工作区产品。

真正不同的不是“有没有看板”或“是否管理 Agent”，而是 **System of Record 在哪里**，
以及执行控制面是否独立于具体宿主与编码 Agent：

- Multica：团队服务是真相，仓库是执行资源。
- Taskfold：项目仓库是真相，宿主与 Runtime 都是可替换的执行入口。

## 五、值得借鉴的能力（按优先级）

### P0：先建立 Agent 无关的 Runtime 接缝

这是当前最重要的架构决策。第一版只定义较小的 Runtime Adapter 接口，并把当前 OpenClaw
行为作为第一个适配器：

```text
inspect   发现可用性、版本、模型和能力
prepare   生成执行计划
start     创建一次 Run
events    读取归一化状态与摘要事件
steer     向运行中的 Agent 补充指令（能力可选）
stop      请求终止
resume    恢复或继续同一任务（能力可选）
collect   收集退出结果、分支和证据
```

接口必须位于宿主无关的核心层，不导入 OpenClaw 类型。第二个适配器应接一个可直接启动的
编码 CLI（推荐 Codex 的 `codex exec --json`），用来证明同一套控制面不依赖 OpenClaw。
能力差异通过 capability matrix 显式表达，不能伪造 steering、resume 或实时事件。

### P0：让执行成果不丢、连续、可验收

优先学 Multica 的三条执行语义，而不是它的整套运行平台：

1. **Issue 级连续分支**：同一卡片后续运行承接上一轮分支，不让补充意见变成另一个孤岛。
2. **WIP 保真**：运行前明确捕获用户未提交状态，或明确拒绝；失败时自动提交可保存成果，
   无法保存则保留 worktree 并给出位置。
3. **可证明的交付基线**：分支拥有者、基线 commit、本轮 diff、失败残留都可追溯；Taskfold
   现有 `submit`/`verify` 可继续作为人可读事实层。

这与 Taskfold 的 managed worktree、foreground confirm、review gate 和 `.taskfold/`
事实源兼容。它解决的是“Agent 干完后能否可信接手”，也能形成与 Multica 不同的卖点：
不只是运行成功，还能从仓库恢复决策和证据。

### P1：扩展可核验的交付事实

借鉴 PR/CI/mergeability 的 **只读投影**，把 Taskfold `verify` 从“commit 是否在 main”
扩展为 commit、PR、CI、分支状态的可选来源。PR/CI 可以来自宿主或 `gh`，但不得成为
是否完成的唯一真相，也不要把所有 Webhook 状态写入每张卡而破坏 Git diff 的可读性。

Multica 在这里也有边界：GitHub 集成只读 PR、CI、冲突与合并状态，并不等于独立代码评审
引擎。Taskfold 不必追赶“什么都能看”，可以聚焦“证据是否足以支撑完成”。

### P1：Run 摘要与人工关注队列

借“运行记录不等于任务”的表达，保留一个短时间线：触发、开始、阻塞、错误类别、最后摘要、
重试、接手位置。不要复制完整 transcript；这既符合现有占用边界，也避免把会话秘密和
高频输出写进仓库。

### P2：成本与并发观测

先从宿主事件投影 token 与费用，展示“本次/本卡/本项目”趋势；不要先承诺美元硬预算。
并发也应以可观测、可排队、可取消为前提，按 repo 和 Agent 配置而不是直接追 Multica 的
默认上限。

### P2：Skill 清单与自动化语义

只学习 manifest、来源、版本/可用性和缺失原因；不托管 Skill 内容，不复制执行循环。
自动化可以借幂等、事件过滤、仅运行/建卡和失败暂停这些语义，触发仍由 OpenClaw 等宿主
提供。

### 不应照搬

- 不把中心云工作区变成第二份任务真相。
- 不引入成员、角色、多租户、移动协作和社交通知体系。
- 不在插件内复制 PTY、session manager、完整 transcript 或模型调用循环。
- 不让 Squad/Agent leader 默认无限递归开工。
- 不把 PR merge 自动解释成验证、发布和需求完成都成立。
- 不复制 Multica 代码：其 LICENSE 是带附加条件的 Multica License，不是纯 Apache-2.0；
  Taskfold 是 MIT，引用设计与行为即可。

## 六、三个可选定位

### 方案 A：仓库里的 AI 任务与交付账本

卖点：每次 Agent 执行都能在 Git 中回答“谁要求、做了什么、证据在哪、是否进入主线”。
优先做执行证据、分支续接、`submit`/`verify` 和低摩擦人工交接。适合把 Taskfold 定位
在“工程事实层”，避开团队工作区竞争。

### 方案 B：个人开发者的离线 Agent 工作台

卖点：任务不注册、不上传，clone 后就能用；CLI、VS Code、OpenClaw 同一份文件。适合
强调零服务、可迁移、多宿主和单人工坊。要接受不追 Squad、企业权限和云端多设备协作。

### 方案 C：带交付事实的项目看板

卖点：需求、运行摘要、commit/PR/CI、验证与发布分别记录，系统绝不替人宣称质量已通过。
适合重视审计、回溯和离线可读的个人开发者。要接受外部集成不如 Multica 广，PR 投影也
不是完整代码评审。

原先把三种定位并列的目的，是避免在直接竞争中被功能数量压住。现在产品目标已经明确，
不再需要把它们当作互斥选项。建议主叙事定为：

> **Taskfold —— Agent 无关、仓库原生的执行控制面。**

它把任务交给 Claude Code、Codex、OpenClaw 等不同 Agent，保持运行、审查和证据语义一致；
任务与交付事实留在仓库，可以随 Git 克隆、审阅和迁移。

方案 A、B、C 分别作为产品支柱：

- A「仓库里的任务与交付账本」：说明数据所有权和证据链；
- B「个人开发者的离线 Agent 工作台」：说明零服务与多宿主；
- C「带交付事实的项目看板」：说明完成不由 Agent 自述或 Run 成功推断。

## 七、验收这条判断

真正应验证的问题不是“Taskfold 功能是否全部追平 Multica”，而是：

1. 一个已有 Agent 的用户，在没有任何 Agent 的机器上执行 `git clone` 后，能否立即读到
   完整任务、决策和交付证据？
2. 同一个任务第二轮交给另一个 Agent 时，是否仍能从仓库和 Git 恢复上一轮的处理现场？
3. 人能否只看卡片和 `git diff` 判断成果、未完成项与风险，不需要登录中心服务？
4. 不安装 OpenClaw 时，CLI 与 VS Code 是否仍能承担任务整理和人工验收；执行层缺席是否
   有清晰降级？
5. 同一张卡能否分别经 OpenClaw 和独立编码 CLI 产生 Run，而 Card、状态、证据和人类
   审查入口保持一致？
6. Runtime Adapter 的核心接口能否在没有 OpenClaw、没有 VS Code 的进程中工作，并明确
   暴露各后端的 steering、resume、事件流等能力差异？

如果这些问题都能回答“能”，Taskfold 与 Multica 就是在同一目标下竞争的产品路线：前者以
仓库文件和可替换 Runtime 为核心，后者以团队工作区和深度运行治理为核心。若只做到“也能
分配 Agent”，Taskfold 在正面对比中没有优势。

## 八、资料来源

官方产品与文档：

- https://multica.ai/
- https://multica.ai/docs/zh/concepts
- https://multica.ai/docs/zh/how-multica-works
- https://multica.ai/docs/zh/tasks
- https://multica.ai/docs/zh/daemon-runtimes
- https://multica.ai/docs/zh/analytics
- https://multica.ai/docs/zh/squads
- https://multica.ai/docs/zh/skills
- https://multica.ai/docs/zh/autopilots
- https://multica.ai/docs/zh/github-integration
- https://multica.ai/docs/zh/workflows
- https://multica.ai/docs/zh/security-model

源码、许可证与规模：

- https://github.com/multica-ai/multica
- https://github.com/multica-ai/multica/blob/main/LICENSE
- https://github.com/multica-ai/multica/blob/main/server/internal/daemon/execenv/local_worktree.go
- https://github.com/multica-ai/multica/blob/main/server/internal/agentconfig/concurrency.go
- GitHub API，2026-11-03 快照：54,669 stars / 7,194 forks / 1,031 open issues /
  857 open pull requests；创建于 2026-01-13，最新 release v0.7.2 发布于 2026-10-30。
