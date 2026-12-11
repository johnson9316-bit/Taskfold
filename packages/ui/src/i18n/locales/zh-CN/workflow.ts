import type { LocaleShape, TranslationMap } from "../../lib/types.ts";
import type { workflow as enWorkflow } from "../en/workflow.ts";

export const workflow = {
  agentBridge: {
    runNextFrontier: "运行下一项 Frontier",
    runWithSkill: "运行 ({skill})",
    dispatchToCurrentChat: "发送到当前对话运行",
    dispatchToNewChat: "在新后台对话运行",
    copyWorkerPrompt: "复制执行 Prompt",
    attachToChatContext: "附着到当前对话",
    requirementHint: "需求卡用于组织工作，请从子任务卡派发执行。",
    working: "正在与 Antigravity 通信...",
    dispatchedCurrent: "已发送到当前正在运行的对话。",
    dispatched: "已派发到新的 Antigravity 对话。",
    dispatchedWithId: "已派发到对话 {id}。",
    promptCopied: "已复制执行 Prompt 到剪贴板。",
    contextAttached: "已将卡片上下文附着到当前对话。",
    sessionsTitle: "历史派发会话",
    noSessions: "暂无已派发会话。",
    copyLink: "复制链接",
    conversationLinkLabel: "对话",
    linkCopied: "已复制会话链接：{link}",
    linkCopyFailed: "无法自动复制，请手动复制：{link}",
  },
  workflowView: {
    overviewCta: "打开流程向导",
    overviewTitle: "工程流程向导",
    overviewDescription:
      "按当前仓库初始化、需求规模或问题类型选择路径，直接调度 /skills 或 Taskfold Frontier。",
    openGuide: "打开流程向导",
    loading: "正在自检工作区与技能环境...",
    refresh: "重新自检",
    loadError: "环境自检失败：{message}",
    envCheckTitle: "环境与初始化自检",
    envReadyCount: "{ready} / {total} 已就绪",
    setupShortcut: "去运行 /setup-matt-pocock-skills",
    askMattShortcut: "拿不准？问 /ask-matt →",
    stagePrompt: "当前处于哪个阶段？点选一种场景查看对应流程：",
    flowHint: "按箭头从左往右执行 · 点击任意节点看右侧操作",
    clickPillHint: "点击胶囊查看详情与 Prompt",
    supportingTitle: "底层支撑 & 常用辅助技能（点选查看说明或调用）",
    supportingDetail: "详情 →",
    or: "或",
    skillDescription: "原技能说明（来自 SKILL.md）",
    whenToUse: "何时使用",
    contextAdvice: "对话窗口建议",
    filesScope: "产出 / 读取",
    repoChecks: "当前仓库自检状态",
    promptLabel: "发送给当前 Agent 的指令",
    targetCurrentHint: "发往当前运行对话",
    copyPrompt: "复制命令 Prompt",
    copyPromptFailed:
      "无法自动复制命令 Prompt，请从上方文本框手动复制。",
    hostNoBridgeHint:
      "直接向 Agent 派发与工作区自检仅在 Antigravity IDE (MCP App) 下可用；可点击下方按钮复制命令 Prompt 手动发送。",
    statusDone: "已完成",
    statusActive: "当前建议",
    statusPending: "待执行",
    inspectNode: "查看 {cmd} 详情",
    closeInspector: "关闭节点详情",
    routes: {
      init: "仓库初始化",
      clear_goal: "目标明确清晰",
      foggy_goal: "目标大而模糊",
      bug_triage: "Bug / 外部 Issue",
    },
  },
  workflowCatalog: {
    nodes: {
      setup: {
        tagline: "仓库初始化：issue tracker / triage labels / domain docs",
        phase: "0 · 前置条件",
        desc: "探测当前仓库状态（git remote、CLAUDE.md / AGENTS.md、GLOSSARY.md、docs/adr/、.scratch/），与你确认 issue tracker（GitHub / GitLab / Local markdown / Other）、triage label vocabulary 及 domain docs 布局，并写入 docs/agents/*.md。",
        when: "每个仓库首次使用工程技能前运行 1 次",
        contextAdvice: "在当前对话内直接探索并逐步确认即可",
        files:
          "docs/agents/{issue-tracker,triage-labels,domain}.md、CLAUDE.md / AGENTS.md",
        defaultPrompt: "/setup-matt-pocock-skills",
        primaryLabel: "▶ 发给当前 Agent 运行 /setup-matt-pocock-skills",
        secondaryActionLabel: "在新对话运行",
        tertiaryActionLabel: "查看仓库资料库",
      },
      "grill-with-docs": {
        tagline:
          "持续 interview 追问以打磨方案，同步沉淀 GLOSSARY.md 与 ADRs",
        phase: "1 · Main Flow 起点",
        desc: "通过持续追问打磨方案或设计，并在过程中同步沉淀文档（ADR 与术语表）。内部联合调用 /grilling 与 /domain-modeling；在工作目录内规划需求时优先使用它（无工作目录才用无状态的 /grill-me）。",
        when: "目标比较清晰、可在 1 个上下文窗口内对齐细节与术语的新需求",
        contextAdvice:
          "保持同一连续上下文窗口不清空，继续往后走 /to-spec 与 /to-tickets",
        files: "GLOSSARY.md、docs/adr/NNNN-*.md",
        defaultPrompt:
          "/grill-with-docs\n我想做一个新功能，请逐轮 interview 追问我以对齐所有边界，并同步沉淀 GLOSSARY.md 与 ADR。",
        primaryLabel: "▶ 发给当前 Agent 运行 /grill-with-docs",
        secondaryActionLabel: "新开后台对话运行",
        tertiaryActionLabel: "去资料库看 GLOSSARY.md",
      },
      wayfinder: {
        tagline: "为超大/模糊项目绘制 shared map 与 decision tickets",
        phase: "1 · 探索地图起点",
        desc: "将单个 Agent 会话装不下的大型工作规划为 issue tracker 上的 shared map 与 decision tickets，逐张拍板消雾直到路线清晰。产物是决策而非交付代码，收口后汇入 /to-spec。",
        when: "绿地冷启动或目标大而模糊、单个 agent 会话装不下的工程",
        contextAdvice:
          "map.md 持久化全局路线；每张 decision ticket 可单独开窗口解决",
        files: ".scratch/<effort>/map.md 与子 decision tickets",
        defaultPrompt:
          "/wayfinder\n这是一个规模较大、方向尚需探索的工作，请帮我建立 shared map 并拆出首批 decision tickets。",
        primaryLabel: "▶ 发给当前 Agent 运行 /wayfinder",
        secondaryActionLabel: "在图谱查看地图关系",
        tertiaryActionLabel: "去资料库看 map.md",
      },
      "diagnosing-bugs": {
        tagline:
          "硬 Bug 诊断循环：先建稳定变红的 tight feedback loop 再定位修复",
        phase: "1 · Bug 入口",
        desc: "面向硬 Bug 与性能回退的诊断循环：先建一条稳定变红的 tight feedback loop（1 条可复现命令）→ 最小化 → 提假设 → 埋点验证 → 修复并补回归测试，收尾推荐运行 /retro。",
        when: "复现困难、偶发抖动或跨版本回退的棘手 Bug",
        contextAdvice: "当前对话直接建环排查并修复；修完趁上下文未清运行 /retro",
        files: "最小复现脚本 / 回归测试",
        defaultPrompt:
          "/diagnosing-bugs\n请先构建一条能稳定变红的 tight feedback loop 复现该故障，不要先猜原因。",
        primaryLabel: "▶ 发给当前 Agent 运行 /diagnosing-bugs",
        secondaryActionLabel: "新开对话排错",
        tertiaryActionLabel: "去看板查看 Bug",
      },
      triage: {
        tagline: "对外部 issue / PR 做分诊状态流转，输出 agent-ready brief",
        phase: "1 · 分诊入口",
        desc: "把外部提交的 issue 或 PR 经过分诊状态机（needs-triage、needs-info、ready-for-agent、ready-for-human、wontfix）归类核实，必要时追问并写就 agent-ready brief（/to-tickets 拆出的票已就绪，不要再 triage）。",
        when: "处理外部 Bug 报告、功能请求或外部 PR 堆积时",
        contextAdvice: "标为 ready-for-agent 后进入 Taskfold Frontier 队列",
        files: ".scratch/<feature>/issues/*.md 或 GitHub/GitLab Issues",
        defaultPrompt:
          "/triage\n请拉取未分诊或等待补充的 issue 列表，帮我逐条归类核实并产出 agent-ready brief。",
        primaryLabel: "▶ 发给当前 Agent 运行 /triage",
        secondaryActionLabel: "去看板查看卡片",
        tertiaryActionLabel: "查看 triage-labels 配置",
      },
      prototype: {
        tagline:
          "构建 throwaway prototype 验证 state model、逻辑或 UI 形态",
        phase: "可选绕道（需实测验证时）",
        desc: "构建 throwaway prototype 回答单个设计问题（state model/逻辑是否顺手，或 UI 该长什么样）。原型代码保存在 prototype/<name> 分支作为一手参考，验证后的结论合回主思路，切会话可用 /handoff 进出。",
        when: "state model、业务规则或 UI 交互只靠对话拿不准时",
        contextAdvice: "可配合 /handoff 在独立会话做完原型后带回结论",
        files: "prototype/<name> 分支（throwaway 原型参考）",
        defaultPrompt:
          "/prototype\n针对当前拿不准的 state model / UI 交互问题，请快速做一个最小 throwaway prototype 来验证。",
        primaryLabel: "▶ 发给当前 Agent 运行 /prototype",
        secondaryActionLabel: "新开独立会话做原型",
        tertiaryActionLabel: "回到 /grill-with-docs",
      },
      research: {
        tagline:
          "派后台 agent 查证 primary sources，输出带引用的 Markdown",
        phase: "可选支撑（探索与需求前期）",
        desc: "基于高可信的一手来源（官方文档、源码、规范与第一方 API）调研问题，并将结论整理为带引用的仓库内 Markdown 文档（由新上下文后台 subagent 执行，不阻塞主对话）。",
        when: "需要核实一手文档、API 限制或历史实现细节时",
        contextAdvice: "后台 subagent 独立运行，不占用主对话上下文窗口",
        files: "仓库内 cited Markdown 调研笔记",
        defaultPrompt:
          "/research\n请派后台 agent 依据 primary sources 调研该问题，并整理成带引用的 Markdown 笔记。",
        primaryLabel: "▶ 派后台运行 /research",
        secondaryActionLabel: "新开后台调研会话",
        tertiaryActionLabel: "去资料库查看",
      },
      grilling: {
        tagline: "沿 design tree frontier 逐轮追问（interview）的底层原语",
        phase: "底层原语（被 /grill-with-docs 等调用）",
        desc: "围绕计划、决策或想法持续追问用户：把方案拆成 design tree 沿 frontier 逐轮推进，事实由 agent 自查、待拍板决策交由用户确认，直到 frontier 清空。",
        when: "只需纯结构化追问、无需 /grill-with-docs 文档包装时",
        contextAdvice: "当前对话直接执行",
        files: "纯对话收敛决策（由上层流程落盘）",
        defaultPrompt:
          "/grilling\n请按 design tree frontier 逐轮 interview 追问我，直到没有隐含假设为止。",
        primaryLabel: "▶ 发给当前 Agent 运行 /grilling",
        secondaryActionLabel: "改用 /grill-with-docs",
        tertiaryActionLabel: "在新对话运行",
      },
      "to-spec": {
        tagline: "综合当前对话生成 spec 与测试 seams（不二次 interview）",
        phase: "2 · Spec 化",
        desc: "将当前已对齐的对话直接合成为 spec 并发布到项目 issue tracker（不再二次追问）。梳理 User Stories、Implementation Decisions 与最少测试接缝（seams）。",
        when: "方案已聊清、且需要跨多个会话分步实施时",
        contextAdvice: "必须与第 1 步在同一个连续上下文窗口内完成",
        files: ".scratch/<feature>/spec.md 或 issue tracker",
        defaultPrompt:
          "/to-spec\n请综合以上对齐的决策与 seams 生成 spec 并发布到配置的 issue tracker（不再二次追问）。",
        primaryLabel: "▶ 发给当前 Agent 运行 /to-spec",
        secondaryActionLabel: "去资料库预览 spec.md",
        tertiaryActionLabel: "下一步 /to-tickets",
      },
      "to-tickets": {
        tagline: "将 spec 拆成带 Blocked by 阻塞边的 tracer-bullet tickets",
        phase: "2 · 拆票上看板",
        desc: "将 spec 或方案垂直切分为可装入单个新上下文窗口的 tracer-bullet tickets（vertical slices），每张票显式声明阻塞边（Blocked by）并写入 .scratch/ 或原生 tracker。",
        when: "spec.md 确认后、准备写代码前",
        contextAdvice: "在当前对话完成拆票；之后每领取一张票开新窗口（/clear）",
        files: ".scratch/<feature>/issues/01..NN.md 或原生 tracker",
        defaultPrompt:
          "/to-tickets\n请把 spec 拆成带 Blocked by 阻塞边的 tracer-bullet tickets，向我确认粒度后写入 tracker。",
        primaryLabel: "▶ 发给当前 Agent 运行 /to-tickets",
        secondaryActionLabel: "去看板看拆出的卡片",
        tertiaryActionLabel: "去图谱看阻塞依赖",
      },
      board: {
        tagline: "读取 .scratch/，筛选无阻塞可领的 Frontier 队列并一键派发",
        phase: "3 · Taskfold 看板中枢",
        desc: "Taskfold 自动解析 .scratch/ 中每张票的 Status 与 Blocked by 依赖边（只读 .scratch/，旁路态存 .taskfold/），实时高亮前置已完成且无阻塞的 ready-for-agent Frontier 卡片。",
        when: "拆票完成后，整个开发期从 Frontier 队列领取下一张可做卡片",
        contextAdvice: "推荐点选可领卡片后派发给干净的新上下文窗口",
        files: "只读 .scratch/，状态旁路存 .taskfold/",
        defaultPrompt:
          "/implement\n请领取下一张可执行的 Frontier 卡片（参照对应 spec.md），按 /tdd 实施并在结束后跑 /code-review。",
        primaryLabel: "▶ 一键运行下一张 Frontier (/implement)",
        secondaryActionLabel: "打开「看板」视图",
        tertiaryActionLabel: "打开「图谱」视图",
      },
      implement: {
        tagline: "基于 spec / tickets 实施（内部驱动 /tdd + /code-review）",
        phase: "3 · 单卡（或小需求直通）",
        desc: "基于 spec 或 ticket 实施：在既定 seams 处驱动红-绿 /tdd，持续跑 typecheck 与测试，提交分支后调用 /code-review（Standards + Spec review）。不需要跨会话拆分的小改动也可从第 1 步直通这里。",
        when: "逐张实施 Frontier ticket，或小改动免拆票一步落地",
        contextAdvice: "多票开发时每张票建议开新窗口（/clear）",
        files: "源码/测试修改 + 提交分支 + 更新 ticket 状态",
        defaultPrompt:
          "/implement\n请基于当前 ticket 与 spec.md 按 /tdd 实施，跑完检查后运行 /code-review。",
        primaryLabel: "▶ 发给当前 Agent 运行 /implement",
        secondaryActionLabel: "新开后台对话执行（推荐）",
        tertiaryActionLabel: "去看板选择具体票",
      },
      "implement-spec": {
        tagline:
          "按 task graph 沿 ready frontier 并行调度 subagents 跑完一整份 spec",
        phase: "3 · 整包并发执行",
        desc: "基于 /to-spec 与 /to-tickets 产物在单一 integration branch 上交付整份 spec：把 tickets 视为 task graph，沿 ready frontier 并行拉起隔离 worktree 的 implementer subagents（各自驱动 /tdd），合并后统一做一次 /code-review。",
        when: "Spec 与 tickets 已清晰，希望全自动并发跑完整个特性时",
        contextAdvice:
          "当前对话担任编排协调者，每张票在独立 subagent 上下文运行",
        files: "integration branch + 临时 worktrees + 全部 tickets 收口",
        defaultPrompt:
          "/implement-spec\n请读取 spec.md 与 tickets 任务图，沿 ready frontier 并行调度 subagents 实现整包特性。",
        primaryLabel: "▶ 发给当前 Agent 运行 /implement-spec",
        secondaryActionLabel: "切到看板观察进度",
        tertiaryActionLabel: "切到图谱看任务图",
      },
      "code-review": {
        tagline: "Standards + Spec review 双轴并行审查代码变更",
        phase: "3.5 · 质量审查",
        desc: "针对指定起点（commit、branch、tag 或 merge-base）派出两个隔离的并行 subagent 开展 Standards + Spec review：Standards 对照仓库规范与代码异味，Spec 核对是否忠实实现原 issue / spec。",
        when: "单卡收尾、集成分支合入前或评审任意分支 diff 时",
        contextAdvice: "当前对话直接执行（/implement 结束也会自动运行）",
        files: "只读审查 git diff 并输出并列报告",
        defaultPrompt:
          "/code-review\n请按 Standards + Spec review 双轴并行审查当前分支相对基准点的变更。",
        primaryLabel: "▶ 发给当前 Agent 运行 /code-review",
        secondaryActionLabel: "用 /pr 生成 PR 正文",
        tertiaryActionLabel: "查看看板卡片",
      },
      pr: {
        tagline:
          "生成 PR body：最小可视化 Summary、Before/After Evidence 与 Merge Danger",
        phase: "3.5 · 提交 PR",
        desc: "按模板生成清晰易审的 PR 正文：用最小视图（伪代码、调用树、diff 或 Mermaid）展示改动 Summary，附带 Before/After 实测 Evidence，并用 GLOSSARY.md 术语给出 Merge Danger（one-way / two-way door 与 Blast Radius）。",
        when: "准备发起或更新 Pull Request 时",
        contextAdvice: "由模型按需触发或在当前会话直接生成",
        files: "结构化 PR 正文（Summary / Evidence / Merge Danger）",
        defaultPrompt:
          "/pr\n请按 /pr 模板为当前分支变更编写 PR body（含最小视图、Before/After Evidence 与 Merge Danger）。",
        primaryLabel: "▶ 发给当前 Agent 运行 /pr",
        secondaryActionLabel: "先跑 /code-review",
        tertiaryActionLabel: "去看板核对交付",
      },
      retro: {
        tagline:
          "复盘会话以升级 agent 环境：navigation 指针、checks 与 coding standards",
        phase: "4 · 闭环改进环境",
        desc: "不直接改业务代码，而是针对本轮会话暴露的问题改进 agent 操作环境（navigation 指针、automated checks、供 /code-review 执行的 coding standards、steering files），让下一轮构建起点更高。",
        when: "一次特性开发或修 Bug 收尾时（尤其经历卡顿或返工后）",
        contextAdvice: "趁当前会话尚未 /clear 时运行效果最佳",
        files: "CLAUDE.md / AGENTS.md、CODING_STANDARDS.md、自动化校验",
        defaultPrompt:
          "/retro\n请复盘这轮会话：哪些摩擦或易犯错可以固化成 automated checks、navigation 指针或 coding standards？",
        primaryLabel: "▶ 发给当前 Agent 运行 /retro",
        secondaryActionLabel: "查看资料库规范",
        tertiaryActionLabel: "开启下一轮 /grill-with-docs",
      },
      "ask-matt": {
        tagline:
          "技能路由器：不确定该走哪条流或如何切换上下文边界时问它",
        phase: "路由参谋",
        desc: "描述你当前手头的局面，它会对照 main flow、on-ramps、standalone 技能、底层词汇以及阶段边界策略（Continue / /clear / /handoff / Subagent / /compact）给出明确建议。",
        when: "任何不确定下一步该用哪个 skill 或是否清上下文的时候",
        contextAdvice: "当前对话直接提问",
        files: "只读路由建议",
        defaultPrompt:
          "/ask-matt\n我现在手头的情况是……，下一步应该运行哪个 skill，上下文窗口该如何处理？",
        primaryLabel: "▶ 发给当前 Agent 运行 /ask-matt",
        secondaryActionLabel: "在新对话提问",
        tertiaryActionLabel: "查看仓库初始化",
      },
      "domain-modeling": {
        tagline: "主动打磨领域模型，维护 GLOSSARY.md 与架构决策 ADR",
        phase: "底层领域词汇",
        desc: "主动构建并打磨领域模型：对照 GLOSSARY.md 识别术语冲突、澄清模糊或过载概念、用具体边缘场景压测关系边界，并在决策确立时更新 GLOSSARY.md 与 docs/adr/NNNN-*.md。",
        when: "讨论业务领域术语、编写或修订 GLOSSARY.md 或记录 ADR 时",
        contextAdvice: "随 /grill-with-docs 自动联合触发，也可随时单独调用",
        files: "GLOSSARY.md（或 GLOSSARY-MAP.md）、docs/adr/NNNN-*.md",
        defaultPrompt:
          "/domain-modeling\n请对照 GLOSSARY.md 梳理当前核心领域术语，并用具体边缘场景核验关键决策与 ADR。",
        primaryLabel: "▶ 发给当前 Agent 运行 /domain-modeling",
        secondaryActionLabel: "去资料库看术语",
        tertiaryActionLabel: "结合 /grill-with-docs",
      },
      "codebase-design": {
        tagline: "深模块（deep modules）与测试 seams 的共享设计词汇",
        phase: "底层架构词汇",
        desc: "统一深模块设计词汇（大量行为收敛在小接口之后并落在干净 seam 处）：严格使用 module、interface、implementation、depth、seam、adapter、leverage、locality 评估模块设计与可测试性。",
        when: "设计或改进模块 interface、决定测试 seam 位置或评估深浅度时",
        contextAdvice: "贯穿 /tdd 与 /improve-codebase-architecture 底层共用",
        files: "架构设计词汇参考",
        defaultPrompt:
          "/codebase-design\n请从 deep modules、interface 与 seams 角度评估当前模块的拆分与可测试性。",
        primaryLabel: "▶ 发给当前 Agent 运行 /codebase-design",
        secondaryActionLabel: "运行架构体检",
        tertiaryActionLabel: "查看设计文档",
      },
      "improve-arch": {
        tagline:
          "扫描代码库寻找 deepening opportunities（可视化 HTML 报告）",
        phase: "架构健康巡检",
        desc: "结合 git 提交热区、GLOSSARY.md 与 /codebase-design 词汇扫描代码库，识别可整合加深的浅模块候选（deepening opportunities），输出带前后对照图的 HTML 报告，挑中候选后进入追问改造。",
        when: "技术债治理、日常架构巡检或重构分散浅模块前",
        contextAdvice: "独立会话扫描；选中候选后可直接送入 /grill-with-docs",
        files: "$TMPDIR/architecture-review-*.html 独立报告",
        defaultPrompt:
          "/improve-codebase-architecture\n请结合近期提交热区与 /codebase-design 词汇扫描当前代码库中的 deepening opportunities。",
        primaryLabel: "▶ 发给当前 Agent 运行 /improve-codebase-architecture",
        secondaryActionLabel: "参考 /codebase-design",
        tertiaryActionLabel: "送入 /grill-with-docs",
      },
    },
    routes: {
      init: {
        badge: "场景 0 · 安装后第一步",
        title: "仓库初始化",
        shortDesc: "新接入项目还没配置 issue tracker 与文档布局",
        flowTitle: "首次安装初始化路线",
        flowDesc:
          "每个仓库只需运行 1 次 /setup-matt-pocock-skills；配置完成后再从右侧 3 种业务场景选入口。",
        contextRule:
          "📌 本步在当前对话直接完成，由 Agent 探索仓库现状并与你逐项确认配置。",
        stages: {
          stage0: {
            group: "0. 初始化（当前必做）",
            sessionScope: "同一会话",
          },
          stage1: {
            group: "1. 之后按需要选 1 个入口",
            sessionScope: "入口选择",
          },
          stage2: {
            group: "2. 产出 Spec 与拆票",
            sessionScope: "Main Flow 同会话",
          },
          stage3: {
            group: "3. Taskfold 执行与收尾",
            sessionScope: "每票新会话",
          },
        },
      },
      clear_goal: {
        badge: "场景 1 · Main flow",
        title: "目标明确清晰",
        shortDesc: "常规新需求，说得清要做什么，需要对齐边界与文档",
        flowTitle:
          "Main Flow：同一会话规划，按票新会话开发",
        flowDesc:
          "用 /grill-with-docs 对齐细节并沉淀 GLOSSARY.md/ADR，随后在同一会话完成 Spec 与拆票；小改动可跳过拆票，直通 /implement。",
        contextRule:
          "✂ /grill-with-docs → /to-spec → /to-tickets 必须保持同一对话，不清空、不 compact；从看板领票进入开发时才开新会话。",
        stages: {
          stage0: {
            group: "1. 同一会话内完成规划与拆票",
            sessionScope: "同一会话 · 禁止 clear/compact",
            breaks: {
              break0: "目标明确",
            },
            sideLabel: "可选旁路：经 /handoff 开新会话并带回结论",
          },
          stage1: {
            group: "2. Taskfold 看板与开发",
            sessionScope: "新执行会话 · 按票或整份 Spec",
          },
          stage2: {
            group: "3. 审查与复盘",
            sessionScope: "交付收尾会话",
          },
        },
      },
      foggy_goal: {
        badge: "场景 2 · Wayfinder",
        title: "目标大而模糊",
        shortDesc: "新项目或超大工程，一个上下文根本装不下",
        flowTitle:
          "探索路线：/wayfinder → [探索工具] → 目标明确 → /to-spec → /to-tickets → 落地",
        flowDesc:
          "先用 /wayfinder 建 shared map 与 decision tickets，借助原型/调研/追问/建模把迷雾推开，目标明确后再汇入 /to-spec 与看板。",
        contextRule:
          "✂ 上下文边界：每张 decision ticket 可独立开窗解决；map 清晰并做完 /to-tickets 拆票后，再按 Frontier 并行或单卡实施。",
        stages: {
          stage0: {
            group: "1. 绘制探索地图",
            sessionScope: "跨多会话",
          },
          stage1: {
            group: "探索工具（按需调用）",
            sessionScope: "按 decision ticket / 子代理",
          },
          stage2: {
            group: "2. 同一会话：目标明确 → Spec → 拆票",
            sessionScope: "同一会话 · 禁止 clear/compact",
            milestone: "目标明确",
          },
          stage3: {
            group: "3. Taskfold 看板与执行",
            sessionScope: "新执行会话 · 按票或整份 Spec",
          },
          stage4: {
            group: "4. 审查与复盘",
            sessionScope: "交付收尾会话",
          },
        },
      },
      bug_triage: {
        badge: "场景 3 · On-ramps",
        title: "Bug / 外部 Issue",
        shortDesc: "线上故障排查，或处理他人提的 Issue / PR",
        flowTitle:
          "问题修复 / 分诊路线：/diagnosing-bugs 或 /triage → Taskfold → /retro",
        flowDesc:
          "硬 Bug 先用 /diagnosing-bugs 锁定最小复现；外部需求池用 /triage 分诊标为 ready-for-agent，之后进看板实施与复盘。",
        contextRule:
          "📌 自己通过 /to-tickets 拆出来的票不要再跑 /triage；修完大 Bug 建议立刻在同一会话跑 /retro 补防呆检查。",
        stages: {
          stage0: {
            group: "1. 诊断或分诊",
            sessionScope: "当前会话",
          },
          stage1: {
            group: "2. 进看板领单实施",
            sessionScope: "每票新会话",
          },
          stage2: {
            group: "3. 审查与补防呆检查",
            sessionScope: "交付收尾会话",
          },
        },
      },
    },
    trackerKind: {
      local: "本地 .scratch/",
      github: "GitHub Issues",
      gitlab: "GitLab Issues",
      custom: "自定义 tracker",
      unspecified: "未识别类型",
    },
    text: {
      noEnv: "尚未完成当前工作区环境检测（可点击右上角刷新）。",
      skillReady: "全局技能 {cmd} 已安装",
      skillMissing: "未在 {agentsDirPath} 检测到 {cmd}",
      trackerReady: "已存在 docs/agents/issue-tracker.md ({kind})",
      trackerMissing:
        "尚未检测到 docs/agents/issue-tracker.md，建议先运行 /setup-matt-pocock-skills",
    },
    checks: {
      setupGlobalOk:
        "全局 {agentsDirPath} 已安装 {installedCount}/{totalExpected} 个 mattpocock/skills",
      setupGlobalMissing:
        "全局技能缺少 {missingCount} 个（已安装 {installedCount}/{totalExpected}）",
      setupTrackerMissing: "未检测到 docs/agents/issue-tracker.md",
      setupDomainOk: "已存在 docs/agents/domain.md 与 GLOSSARY.md",
      setupDomainIncomplete:
        "尚未完整配置 domain docs（domain.md: {domainStatus} · GLOSSARY.md: {glossaryStatus}）",
      statusOk: "✓",
      statusMissing: "缺",
      setupTriageLabelsOk: "已配置 docs/agents/triage-labels.md",
      grillTrackerReady: "工作区初始化已就绪（{tracker}），可直接开始追问",
      glossaryPresent: "已存在 GLOSSARY.md，将在追问中持续校验并更新",
      glossaryMissing:
        "尚未建立 GLOSSARY.md，追问确立首个术语时将自动创建",
      scratchFeaturesActive:
        "当前有 {count} 个 .scratch/ 特性；规划新需求可直接启动",
      wayfinderMapsPresent: "已存在 shared map：{list}",
      wayfinderNoMaps:
        "当前尚无 map.md，适合超大或模糊项目由此建立 shared map",
      diagnoseWorkspaceReady:
        "工作区 {workspacePath} 可随时构建最小红测循环",
      diagnoseWorkspaceMissing:
        "尚未绑定本地工作区目录，请先在项目或宿主中打开仓库",
      diagnoseGlossaryOk: "已检测到 GLOSSARY.md，排错前可先对齐模块概念",
      triageConfigReady: "分诊配置已就绪（{tracker} + triage-labels.md）",
      triageConfigMissing:
        "尚未完成 triage-labels.md 或 tracker 初始化，建议先运行 /setup-matt-pocock-skills",
      triageLocalTickets:
        "本地 .scratch/ 现有 {totalIssues} 张票（{frontierCount} 可领，/to-tickets 产出的票无需再分诊）",
      triageNoLocalTickets:
        "本地 .scratch/ 暂无待分诊卡片，可直接处理外部 Issue / PR",
      toSpecExisting: "已存在 spec.md：{list}",
      toSpecReady: "在当前对齐对话收敛后即可直接合成 spec.md",
      toSpecNeedTracker: "需先初始化 issue tracker 以确定 spec 落盘位置",
      toTicketsSplit:
        "已拆出 {totalIssues} 张 tickets（可领 Frontier: {frontierCount}）",
      toTicketsSpecDetected:
        "已检测到 spec.md（{list}），可立即拆分为 tracer-bullet tickets",
      toTicketsMissing: "尚未检测到 spec.md 或 tickets；建议先运行 /to-spec",
      boardMcpConnected: "Taskfold MCP / 看板桥接已连接",
      boardMcpDisconnected: "Taskfold MCP 服务未连接，仅展示静态指引",
      boardNoTickets:
        "当前无 .scratch/ 任务票；执行 /to-tickets 后自动识别可领 Frontier",
      boardFrontierSummary:
        "Frontier 可领 ({frontierCount}) · 阻塞 ({blockedCount}) · 已完成 ({completedCount}/{totalIssues})",
      boardAllCompleted: "全部 {totalIssues} 张 tickets 已完成",
      boardNoFrontier:
        "当前无可领 Frontier（阻塞 {blockedCount}，已完成 {completedCount}/{totalIssues}）",
      boardActiveFeatures: "活跃特性：{list}",
      implementReady:
        "当前有 {frontierCount} 张无阻塞 Frontier 卡片可直接领取",
      implementNoFrontier:
        "当前无可执行 Frontier（阻塞 {blockedCount}，已完成 {completedCount}/{totalIssues}）",
      implementSmallDirect:
        "未拆票的小改动也可直接从当前会话进入 /implement",
      implementSpecReady:
        "当前有 {frontierCount} 张无阻塞 tickets 可按 task graph 并行调度",
      implementSpecNone:
        "已有 {totalIssues} 张 tickets，当前无待并发 Frontier",
      implementSpecMissing:
        "需要先产出 spec.md 与 .scratch/*/issues/*.md tickets",
      codeReviewWithTickets:
        "已有 {completedCount}/{totalIssues} 张票完成，随时可对分支变更运行 Standards + Spec review",
      codeReviewAnytime:
        "随时可针对任意固定起点运行 Standards + Spec review",
      prWithGlossary:
        "已检测到 GLOSSARY.md，将使用领域术语生成 PR Summary 与 Merge Danger",
      prWithoutGlossary:
        "随时可按 Summary / Evidence / Merge Danger 模板生成 PR 正文",
      retroInitialized:
        "已初始化仓库规范，复盘改进可直接沉淀到 CLAUDE.md / AGENTS.md 与自动校验",
      retroUninitialized: "完成本轮工作或修完 Bug 后可随时运行 /retro",
      domainGlossaryFound: "已检测到 GLOSSARY.md",
      domainGlossaryMissing:
        "尚未创建 GLOSSARY.md（首个领域术语确立时创建）",
      domainAdrFound: "已检测到 docs/adr/ 目录",
      domainAdrMissing: "尚未创建 docs/adr/（首个 ADR 确立时创建）",
      archWithGlossary:
        "已检测到 GLOSSARY.md，架构分析将复用领域词汇定位 seams",
      archDefault: "通用架构词表与热区扫描随时可用",
      readyAnytime: "随时可用",
      liveBoard:
        "实时看板：{frontierCount} 可领 Frontier · {startedCount} 进行中 · {blockedCount} 阻塞",
      liveImplement:
        "实时看板：{startedCount} 张进行中 · {frontierCount} 张可领单",
      liveImplementSpec:
        "实时看板：{frontierCount} 张可并行 Frontier 卡片",
      liveCodeReviewPending:
        "实时看板：{reviewCount} 张卡片处于待审核（Review）阶段",
      liveCodeReviewCompleted:
        "实时看板：已完成 {completedCount}/{activeCardCount} 张卡片",
      liveTriage: "实时看板：{triageCount} 张卡片处于待分诊 / 待补充阶段",
    },
    badges: {
      ready: "{count} 可领",
      blocked: "{count} 阻塞",
      done: "{count} 完成",
      active: "{count} 进行中",
      review: "{count} 待审",
      triage: "{count} 待分诊",
    },
    nextStep: {
      setup: {
        label: "推荐下一步：初始化 /setup-matt-pocock-skills",
        hint: "当前仓库尚未完成初始化且看板为空，建议先运行一次仓库初始化向导。",
      },
      questions: {
        label: "推荐下一步：回答 {count} 个待答问题",
        hint: "有 Agent 正在等待你回答卡片问题，跳到看板「等你回答」视图即可解除卡点。",
      },
      review: {
        label: "推荐下一步：审查 {count} 张待审核卡片 (/code-review)",
        hint: "看板已有卡片进入 Review 阶段，建议运行双轴代码审查确认交付。",
      },
      frontier: {
        label: "推荐下一步：领取 {count} 张可领 Frontier",
        hint: "已识别到无阻塞的可领卡片，可直接一键派发 Frontier 或切到看板查看队列。",
      },
      started: {
        label: "推荐下一步：推进 {count} 张进行中卡片 (/implement)",
        hint: "当前有进行中任务，可继续执行 /implement 或在收尾后触发 /code-review。",
      },
      triage: {
        label: "推荐下一步：分诊 {count} 张待处理卡片 (/triage)",
        hint: "存在待分诊或待补充信息的卡片，运行 /triage 整理为可执行队列。",
      },
      blocked: {
        label: "推荐下一步：去看板处理 {count} 张阻塞卡片",
        hint: "当前活跃卡片均被阻塞且暂无可领 Frontier，建议前往看板排查阻塞依赖。",
      },
      allDone: {
        label: "推荐下一步：收尾审查与复盘 (/code-review)",
        hint: "全部 {count} 张卡片已完成，建议运行 /code-review、/pr 或 /retro 收口。",
      },
      toTickets: {
        label: "推荐下一步：拆分任务票 (/to-tickets)",
        hint: "检测到已有 spec.md 但看板尚无卡片，运行 /to-tickets 即可拆票上板。",
      },
      wayfinder: {
        label: "推荐下一步：推进探索地图 (/wayfinder)",
        hint: "检测到 map.md 探索草图，继续拍板 decision tickets 后再汇总成 spec。",
      },
      grillWithDocs: {
        label: "推荐下一步：规划首个需求 (/grill-with-docs)",
        hint: "当前看板尚无卡片，可从 /grill-with-docs 对齐边界或选上方场景开始。",
      },
    },
    envItems: {
      pendingGlobalSkillsTitle: "全局 mattpocock/skills 状态待检测",
      pendingMcpBridgeTitle: "Taskfold MCP 连接状态待检测",
      pendingRepoTrackerTitle: "工作区初始化状态待检测",
      pendingScratchFeaturesTitle: ".scratch/ 特性目录待检测",
      pendingDomainDocsTitle: "领域术语表待检测",
      pendingTaskfoldDirTitle: ".taskfold/ 看板存储待检测",
      globalSkillsOkTitle: "全局 mattpocock/skills 已安装",
      globalSkillsIncompleteTitle: "全局 mattpocock/skills 未完整安装",
      mcpConnectedTitle: "Taskfold MCP 服务已连接",
      mcpDisconnectedTitle: "Taskfold MCP 服务未连接",
      mcpReadyDetail: "Antigravity 面板与技能派发可用",
      mcpOfflineDetail: "当前处于离线或无 MCP 桥接环境",
      repoInitializedTitle: "工作区已初始化",
      repoNotInitializedTitle: "工作区尚未初始化",
      missingTrackerDetail: "缺少 docs/agents/issue-tracker.md",
      scratchActiveTitle: "活跃特性 .scratch/ ({count})",
      scratchDirPresentTitle: "已存在 .scratch/ 目录",
      scratchNoneTitle: "尚未发现 .scratch/ 特性目录",
      scratchCountsDetail:
        "{totalIssues} 张 tickets · {frontierCount} Frontier · {completedCount} 已完成",
      scratchEmptyDetail: "运行 /to-tickets 或 /wayfinder 后自动创建",
      domainReadyTitle: "领域术语表已就绪",
      domainMissingTitle: "尚未建立 GLOSSARY.md",
      domainMissingDetail: "可在初始化或 /grill-with-docs 时创建",
      taskfoldEnabledTitle: ".taskfold/ 已启用",
      taskfoldMissingTitle: "尚未创建 .taskfold/",
      taskfoldEnabledDetail: "看板状态与工作区配置就绪",
      taskfoldMissingDetail: "保持只读探测；需要看板时再初始化",
      summaryAllReady: "{ready} / {total} 全部就绪",
      summaryPartial: "{ready} / {total} 已就绪",
    },
  },
} as const satisfies LocaleShape<typeof enWorkflow> & TranslationMap;
