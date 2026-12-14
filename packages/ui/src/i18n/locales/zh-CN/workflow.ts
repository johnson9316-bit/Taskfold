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
    overviewCta: "打开 Matt 向导",
    overviewTitle: "Matt 向导",
    overviewDescription:
      "按当前仓库初始化、需求规模或问题类型选择路径，直接调度 /skills。",
    openGuide: "打开 Matt 向导",
    loading: "正在自检工作区与技能环境...",
    refresh: "重新自检",
    loadError: "环境自检失败：{message}",
    envCheckTitle: "环境与初始化自检",
    envReadyCount: "{ready} / {total} 已就绪",
    setupShortcut: "去运行 /setup-matt-pocock-skills",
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
      small_change: "小需求 · 直接做",
      foggy_goal: "目标大而模糊",
      triage: "外部 Issue 分诊",
      bug_diagnosis: "Bug 诊断",
      arch_health: "架构体检",
      ask_matt: "不确定走哪条路",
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
        secondaryActionLabel: "新开对话解决 decision ticket",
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
      },
      triage: {
        tagline: "对外部 issue / PR 做分诊状态流转，输出 agent-ready brief",
        phase: "1 · 分诊入口",
        desc: "把外部提交的 issue 或 PR 经过分诊状态机（needs-triage、needs-info、ready-for-agent、ready-for-human、wontfix）归类核实，必要时追问并写就 agent-ready brief（/to-tickets 拆出的票已就绪，不要再 triage）。",
        when: "处理外部 Bug 报告、功能请求或外部 PR 堆积时",
        contextAdvice: "标为 ready-for-agent 后即可由 /implement 领取实施",
        files: ".scratch/<feature>/issues/*.md 或 GitHub/GitLab Issues",
        defaultPrompt:
          "/triage\n请拉取未分诊或等待补充的 issue 列表，帮我逐条归类核实并产出 agent-ready brief。",
        primaryLabel: "▶ 发给当前 Agent 运行 /triage",
        secondaryActionLabel: "在新对话分诊",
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
        secondaryActionLabel: "下一步 /to-tickets",
      },
      "to-tickets": {
        tagline: "将 spec 拆成带 Blocked by 阻塞边的 tracer-bullet tickets",
        phase: "2 · 拆票",
        desc: "将 spec 或方案垂直切分为可装入单个新上下文窗口的 tracer-bullet tickets（vertical slices），每张票显式声明阻塞边（Blocked by）并写入 .scratch/ 或原生 tracker。",
        when: "spec.md 确认后、准备写代码前",
        contextAdvice: "在当前对话完成拆票；之后每领取一张票开新窗口（/clear）",
        files: ".scratch/<feature>/issues/01..NN.md 或原生 tracker",
        defaultPrompt:
          "/to-tickets\n请把 spec 拆成带 Blocked by 阻塞边的 tracer-bullet tickets，向我确认粒度后写入 tracker。",
        primaryLabel: "▶ 发给当前 Agent 运行 /to-tickets",
        secondaryActionLabel: "进入 /implement 逐票实施",
        tertiaryActionLabel: "改用 /implement-spec 整包执行",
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
        secondaryActionLabel: "新开对话编排整份 spec",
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
        secondaryActionLabel: "开启下一轮 /grill-with-docs",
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
        secondaryActionLabel: "结合 /grill-with-docs",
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
        badge: "/setup-matt-pocock-skills",
        title: "仓库初始化",
        shortDesc: "新接入项目还没配置 issue tracker 与文档布局",
        flowTitle: "首次安装初始化路线",
        flowDesc:
          "每个仓库只需运行 1 次 /setup-matt-pocock-skills；配置完成后再从其余场景选入口。",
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
            group: "3. 逐票开发与收尾",
            sessionScope: "每票新会话",
          },
        },
      },
      clear_goal: {
        badge: "/grill-with-docs",
        title: "目标明确清晰",
        shortDesc: "常规新需求，说得清要做什么，需要对齐边界与文档",
        flowTitle:
          "Main Flow：同一会话规划，按票新会话开发",
        flowDesc:
          "用 /grill-with-docs 对齐细节并沉淀 GLOSSARY.md/ADR，随后在同一会话完成 Spec 与拆票；小改动可跳过拆票，直通 /implement。",
        contextRule:
          "✂ /grill-with-docs → /to-spec → /to-tickets 必须保持同一对话，不清空、不 compact；进入开发（/implement）时才开新会话。",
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
            group: "2. 开发实施",
            sessionScope: "新执行会话 · 按票或整份 Spec",
          },
          stage2: {
            group: "3. 审查与复盘",
            sessionScope: "交付收尾会话",
          },
        },
      },
      small_change: {
        badge: "/implement",
        title: "小需求 · 直接做",
        shortDesc: "几行到几十行的小改动：不建票、不走完整流程",
        flowTitle: "小需求：不建票、不走 Main flow，直接 /implement",
        flowDesc:
          "/implement 的输入是 spec 或票二选一，都没有时以你的口述为准——票是可选的，小改动建票反而是滥用。名词有两种读法 → 先 /grill-with-docs 问清；能拆成 ≥3 个各自可演示的单元 → 走 Main flow 拆票；范围未定 → /wayfinder。",
        contextRule:
          "📌 直接告诉 Agent 要改什么：读相关代码（先 grep 全部调用方）→ 改 → 跑验证 → 收尾前问是否 /code-review，提交需先确认。",
        stages: {
          stage0: {
            group: "1. 说明要改什么，直接实现",
            sessionScope: "当前会话",
          },
          stage1: {
            group: "2. 收尾（按需）",
            sessionScope: "同一会话",
          },
          stage2: {
            group: "3. 不够小？改走这些入口",
            sessionScope: "入口选择",
          },
        },
      },
      foggy_goal: {
        badge: "/wayfinder",
        title: "目标大而模糊",
        shortDesc: "新项目或超大工程，一个上下文根本装不下",
        flowTitle:
          "探索路线：/wayfinder → [探索工具] → 目标明确 → /to-spec → /to-tickets → 落地",
        flowDesc:
          "先用 /wayfinder 建 shared map 与 decision tickets，借助原型/调研/追问/建模把迷雾推开，目标明确后再汇入 /to-spec 与 /to-tickets。",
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
            group: "3. 开发实施",
            sessionScope: "新执行会话 · 按票或整份 Spec",
          },
          stage4: {
            group: "4. 审查与复盘",
            sessionScope: "交付收尾会话",
          },
        },
      },
      triage: {
        badge: "/triage",
        title: "外部 Issue 分诊",
        shortDesc: "他人提的 Issue / PR / 需求堆积，需要分诊成可领取的票",
        flowTitle: "分诊路线：/triage → /implement → 审查",
        flowDesc:
          "/triage 让外部 Issue 经分诊角色流转，产出 ready-for-agent 的票，之后由 /implement 领取实施。",
        contextRule:
          "📌 只分诊你自己没创建的 Issue；/to-tickets 拆出来的票已是 agent-ready，不要再跑 /triage。",
        stages: {
          stage0: {
            group: "1. 分诊外部 Issue",
            sessionScope: "当前会话",
          },
          stage1: {
            group: "2. 领取并实施",
            sessionScope: "每票新会话",
          },
          stage2: {
            group: "3. 审查与复盘",
            sessionScope: "交付收尾会话",
          },
        },
      },
      bug_diagnosis: {
        badge: "/diagnosing-bugs",
        title: "Bug 诊断",
        shortDesc: "自己遇到的硬 Bug、偶发 flake 或回归，先复现再修",
        flowTitle: "诊断路线：/diagnosing-bugs → /retro →（可选）架构体检",
        flowDesc:
          "先构建一条稳定变红的反馈回路，再带回归测试修复；修完在同一会话跑 /retro，若发现缺少可锁定的 seam，再转 /improve-codebase-architecture。",
        contextRule:
          "📌 诊断、修复与 /retro 保持同一会话；/retro 若发现根因是缺少可测试的 seam，转架构体检而不是硬补测试。",
        stages: {
          stage0: {
            group: "1. 构建反馈回路并修复",
            sessionScope: "当前会话",
          },
          stage1: {
            group: "2. 同会话复盘",
            sessionScope: "同一会话 · 先别 clear",
            sideLabel: "可选：缺少可锁定的 seam → 架构体检",
          },
          stage2: {
            group: "3. 审查与提交",
            sessionScope: "交付收尾会话",
          },
        },
      },
      arch_health: {
        badge: "/improve-codebase-architecture",
        title: "架构体检",
        shortDesc: "没有具体需求，有空时让代码库更适合 Agent 操作",
        flowTitle:
          "体检路线：/improve-codebase-architecture → /grill-with-docs → /to-spec → /to-tickets → 落地",
        flowDesc:
          "扫描 deepening opportunities，选中一个候选后作为新想法汇入 Main flow 的 /grill-with-docs；/codebase-design 是设计该模块形状的词汇工作台。",
        contextRule:
          "✂ 体检扫描单独开会话；选定候选后，在新会话从 /grill-with-docs 起走 Main flow，规划到拆票保持同一会话。",
        stages: {
          stage0: {
            group: "1. 扫描 deepening 候选",
            sessionScope: "独立会话",
            sideLabel: "设计所选模块时参考",
          },
          stage1: {
            group: "2. 汇入 Main flow 规划拆票",
            sessionScope: "同一会话 · 禁止 clear/compact",
          },
          stage2: {
            group: "3. 开发实施",
            sessionScope: "新执行会话 · 按票或整份 Spec",
          },
          stage3: {
            group: "4. 审查与复盘",
            sessionScope: "交付收尾会话",
          },
        },
      },
      ask_matt: {
        badge: "/ask-matt",
        title: "不确定走哪条路",
        shortDesc: "说不清属于哪种场景，让 /ask-matt 当路由器帮你选",
        flowTitle: "路由：/ask-matt → 选择对应场景",
        flowDesc:
          "/ask-matt 只做分流、不产出代码或文档：按你的处境推荐流程，并给出 continue / clear / handoff / subagent / compact 的上下文处理建议。",
        contextRule:
          "📌 本步只问路、不改动仓库；拿到推荐后，切换到上方对应场景执行。",
        stages: {
          stage0: {
            group: "1. 描述现状并询问",
            sessionScope: "当前会话",
          },
          stage1: {
            group: "2. 按推荐进入场景（按需）",
            sessionScope: "入口选择",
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
    },
    envItems: {
      pendingGlobalSkillsTitle: "全局 mattpocock/skills 状态待检测",
      pendingRepoTrackerTitle: "工作区初始化状态待检测",
      pendingScratchFeaturesTitle: ".scratch/ 特性目录待检测",
      pendingDomainDocsTitle: "领域术语表待检测",
      globalSkillsOkTitle: "全局 mattpocock/skills 已安装",
      globalSkillsIncompleteTitle: "全局 mattpocock/skills 未完整安装",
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
      summaryAllReady: "{ready} / {total} 全部就绪",
      summaryPartial: "{ready} / {total} 已就绪",
    },
  },
} as const satisfies LocaleShape<typeof enWorkflow> & TranslationMap;
