import type { LocaleShape, TranslationMap } from "../../lib/types.ts";
import type { pstack as enPstack } from "../en/pstack.ts";

export const pstack = {
  pstackView: {
    intro:
      "pstack（poteto 的严谨 agent 工作流技能集）阅读向导。只读本向导不需要安装任何东西——把示例提示词复制到你的 agent 里即可。要真正运行，请安装不依赖 Cursor 的 mirror：npx skills add backnotprop/pstack。",
    prefixNote:
      "插件方式安装时技能名带前缀（/pstack:poteto-mode），独立技能安装则不带。这里的“运行”发送的是不带前缀的名字，装了插件请先改提示词。",
    skillDescription: "它做什么",
    promptLabel: "示例提示词",
    dispatchCurrent: "在当前对话运行",
    dispatchNew: "在新对话运行",
    phase: {
      entry: "入口",
      playbook: "Playbook · 经 /poteto-mode",
      skill: "技能",
    },
    advice: {
      entry: "每个新任务都在新对话里以 /poteto-mode 开头；繁重的活它会交给子代理。",
      playbook:
        "它不是斜杠命令：发送 /poteto-mode 加上你的目标，它会根据你的描述匹配到这个 playbook。",
      skill: "想只执行这一步时，直接以斜杠命令输入。",
    },
  },
  pstackCatalog: {
    nodes: {
      "setup-pstack": {
        tagline: "选择推理预算并为每个角色选模型，写入模型规则",
        desc: "探测你可用的模型，询问推理预算，为 pstack 的各角色（代码委派、文字与判断、arena 参赛者、swarm 工人、interrogate 评审）分配模型，并写入一份常驻规则文件。在 Antigravity 下 mirror 写到 ~/.agents/pstack-models.md。完成后会询问一次是否为项目生成验证技能。",
        when: "安装后运行一次；想换预算或模型组合时再跑",
        defaultPrompt: "/setup-pstack",
      },
      "poteto-mode": {
        tagline: "主入口：把任务匹配到 playbook，并按步骤调用其他技能",
        desc: "先复述你的目标和满足它的最小改动，再从内置的 22 个 playbook 里选一个，把步骤抄进待办清单，按需调用其余技能。24 条 principle-* 原则（fix-root-causes、prove-it-works、subtract-before-you-add 等）约束它的决策，回复里会点名每个选择背后的原则。",
        when: "任何需要严谨的任务：缺陷、功能、重构、性能、交付",
        defaultPrompt: "/poteto-mode\n<目标>。完成标准是：<一个能通过或失败的检查>。",
      },
      "bug-fix": {
        tagline: "复现、找根因、用运行时证据修复",
        desc: "你当主导，调查和修复交给子代理。亲自在真实环境复现缺陷，用排除假设的方式二分定位原因，只提交运行时证据能证明的最小改动。“也许有用”的防御代码只是假设，不是修复。",
        when: "有可观察症状的缺陷",
        defaultPrompt: "/poteto-mode\n这里有个 bug：<症状>。先复现，再修复并验证。",
      },
      feature: {
        tagline: "新增或变更行为，从命名好的数据形状出发",
        desc: "先追踪受影响的子系统，用 architect 定形状，写下吞吐检查点（阻塞的前置步骤、可并行的工作流、共享可变状态、最小安全拆分），然后委派实现，你留在主导位置。",
        when: "还不存在、或需要改变的行为",
        defaultPrompt: "/poteto-mode\n在功能开关后面实现 <功能>，并验证它真的可用。",
      },
      refactoring: {
        tagline: "只改结构不改行为——先钉住契约",
        desc: "动结构之前，先用特征测试、快照或等价性测试钉住当前行为，指出代码缺失的结构，重塑时删分支、删非法状态，而不是加间接层。途中发现的 bug 或缺失功能会拆出去单独处理。",
        when: "保持行为不变、规模从小到中等的改动",
        defaultPrompt: "/poteto-mode\n把 <模块> 重构成 <目标形状>，行为不变。先钉住当前行为。",
      },
      "perf-issue": {
        tagline: "每个修复都对着基线测量",
        desc: "先抓基线 trace，用 benchmark-checklist 审每个数字，再按从便宜到贵的顺序尝试性能口诀：不做、别重复做、少做、晚做、不被看见时做、并发做、做得更便宜。第一个达标的口诀就停。",
        when: "有测量数据支撑的变慢",
        defaultPrompt: "/poteto-mode\n<操作> 要 <N> 秒，尽管 <背景>。跑一次 CPU trace，告诉我原因。",
      },
      "runtime-forensics": {
        tagline: "给运行中的进程插桩，诊断现场症状",
        desc: "只读：交付物是带引用的诊断，不是修复。抓真实产物（CPU profile、堆快照、CDP trace），提炼出关键证据，用注入的插桩证明机制，再映射回具体文件和行。",
        when: "内存泄漏、空闲时 CPU 空转、线上界面异常",
        defaultPrompt: "/poteto-mode\n应用在空闲时 CPU 空转。从运行中的进程诊断原因，先不要修。",
      },
      "trace-forensics": {
        tagline: "从已抓取的性能产物里做诊断",
        desc: "与 runtime forensics 不同：产物已经存在，是固定的数据集。先识别格式（cpuprofile、trace、spindump、堆快照），转成 sqlite 等可查询的形态再读，然后收敛到原因：热路径、到 GC 根的保留链，或卡住的线程。",
        when: "你手里有性能文件，想知道它说明了什么",
        defaultPrompt: "/poteto-mode\n这是一个 profile：<路径>。找出 <症状> 的原因。",
      },
      hillclimb: {
        tagline: "围绕一个指标循环假设：一次改动、一次测量、保留或回退",
        desc: "针对一个可测量的指标朝目标持续改进。先摸清工作负载，再循环：一次改动、一次测量、保留或回退。不堆叠未验证的改动，也不靠读代码宣布胜利；每个被接受的改进一个提交。",
        when: "你有指标和目标。一次性修复请用 bug-fix 或 perf-issue",
        defaultPrompt: "/poteto-mode\n在 <工作负载> 上把 <指标> 从 <当前值> 爬到 <目标值>。",
      },
      investigation: {
        tagline: "只读问题：带引用的解释或建议",
        desc: "产出 Overview / Key Concepts / How It Works / Where Things Live / Gotchas，或在多个方案间抉择时给出带取舍表的建议。不改代码、不开 PR；动机类问题还会经过 why，回复会过一遍 unslop。",
        when: "X 是怎么工作的、Y 为什么这样做、我们确定吗",
        defaultPrompt: "/poteto-mode\n<X> 是怎么工作的，放在哪里？只读回答。",
      },
      prototype: {
        tagline: "用一次性草图低成本做设计或实证上的取舍",
        desc: "你拥有的是设计决策，不是代码。速度优先于打磨：先界定要做的决策（没有决策就不用做原型），设计空间开放时先收集参考，做若干变体（包括你没要求的），随时扔掉某个方案。正式实现之后走 feature playbook。",
        when: "一个靠运行点东西就能定下来、不必去问的分叉",
        defaultPrompt: "/poteto-mode\n给 <东西> 做两个原型方便对比，每个原型派一个 agent。",
      },
      babysit: {
        tagline: "把 PR 或堆叠推到可合并：冲突、评审线程、CI",
        desc: "第一行先声明模式：drive 循环推到可合并，threads-only 只处理评审线程，check 只做一次状态检查。顺序是冲突、线程、CI。冲突只报告（哪条分支需要变基）不解决；从不变基、改基线或强推。默认用 gh。",
        when: "已有 PR 或堆叠，需要有人盯着",
        defaultPrompt: "/poteto-mode\n看一下 PR <编号>，还有什么没处理的？",
      },
      shipping: {
        tagline: "独立验证绿色的堆叠，再自底向上合入已验证的部分",
        desc: "每个 PR 一个验证者，以用户的方式运行改动。只合入从最底部开始连续验证通过的那一段，遇到第一个没有 PASS 或 PASS+NOTES 的 PR 就停，之后不再碰这个堆叠。默认用 gh。",
        when: "堆叠已经变绿，想合入",
        defaultPrompt: "/poteto-mode\n合入 <分支> 的堆叠，先独立验证每个 PR。",
      },
      "autopilot-stack": {
        tagline: "构建并验证 PR 供你评审——不合并",
        desc: "就是不含合并的 autopilot-full：每个 PR 一个负责人，由一组 swarm 验证每个代码就绪的 head，此后对补丁的任何改动都要重新检查。验证通过就停，把 PR 交给你。只有当一个 PR 建立在另一个 PR 之上时才堆叠；交接之后没你的指令谁都不推送。",
        when: "若干彼此独立的改动，你想自己评审并合入",
        defaultPrompt: "/poteto-mode\n把 <改动清单> 做成 PR 并验证。不要合并，我来评审和合入。",
      },
      "autonomous-run": {
        tagline: "驱动长任务一路做完，不中途停",
        desc: "你负责退出条件：第一轮迭代前把它写成可检验的谓词（测试变绿、N 个 PR 合入、像素差为零），选定唤醒机制（Cursor 用 /loop，Antigravity 经 mirror 适配器用 schedule），然后迭代：做证据所能证明的最小改动、验证、推进了就提交、没帮助的就丢弃。",
        when: "你稍后才回来查看的长时间或无人值守任务",
        defaultPrompt: "/poteto-mode\n我要去睡了。即使 CI 不稳定也要把堆叠合入，早上我要看到全部合并。",
      },
      "pause-safely": {
        tagline: "干净地挂起进行中的工作，之后可恢复",
        desc: "只在你明确要求时才用：“继续干”不会触发。在安全边界停下，不做任何不可逆操作（没有已存在的就不开 PR、不推送），把改动提交成一个 wip: 提交，并写一份冷启动 agent 能接上的恢复说明。",
        when: "必须现在停下、之后再继续",
        defaultPrompt: "/poteto-mode\n安全地暂停这项工作，留一个我能恢复的检查点。",
      },
      "session-pickup": {
        tagline: "恢复或接手前一个 agent 做到一半的工作",
        desc: "读前一次留下的轨迹（本地对话记录、云端 agent 链接或已推送的分支）而不是重做：还原分支、已落地的内容、未完成的待办和已做的决定，对比已完成与待办，指出恢复点。不会重新跑旧的复现。",
        when: "另一个会话留下了半成品",
        defaultPrompt: "/poteto-mode\n接手上个会话在 <分支> 上的工作，读它的轨迹，从停下的地方继续。",
      },
      "opening-a-pr": {
        tagline: "小而有序的提交，以及简报式的 PR 正文",
        desc: "每个其他 playbook 的收尾步骤。在从主干拉出的 worktree 里工作，变基成小而可合入的提交，标题用 type(scope): subject，正文不超过 40 行，依次有 ## Why、What changed、Scope、Tradeoffs、Blast Radius、Verification 等标题，并以就绪（非草稿）状态开 PR。",
        when: "改动已完成并验证",
        defaultPrompt: "/poteto-mode\n为 <分支> 开 PR：小而有序的提交，简报式描述。",
      },
      architect: {
        tagline: "写代码前先草拟类型、签名和模块形状",
        desc: "追踪改动触及的每个系统，草拟两种不同的形状（类型、签名、模块边界），选出每份状态只有一个所有者、调用方需要知道得最少的那个。如果补丁式绕路反复出现就重新设计；设计很大或有争议时改用 arena。",
        when: "非平凡的工作，直接写代码会把错误的形状固化下来",
        defaultPrompt: "/architect\n先设计 <功能>：两种候选形状，再选一个。",
      },
      arena: {
        tagline: "N 个并行候选做同一件事；选一个做底，嫁接其他的精华",
        desc: "阶段：Frame、Fan out、Cross-judge、Pick、Graft、Verify。所有候选拿到同一份提示词，所以提示词就是契约；交叉评审者来自与父代理不同的厂商。",
        when: "对非平凡产物只做一次尝试会固化错误的形状",
        defaultPrompt: "/arena\n把 <任务> 原样拿去 arena。我想把他们的方案和你的对比一下。",
      },
      interrogate: {
        tagline: "对抗者试图搞坏改动；只有经运行证实的发现才算数",
        desc: "一组评审者攻击一项改动或设计，每个模型条目一个子代理，只有运行后能证实的发现才保留。",
        when: "对抗式或多模型评审、“压测一下”、“找盲点”",
        defaultPrompt: "/interrogate\n把它拆开看看：<改动或设计>。只报告你能运行证实的问题。",
      },
      "blast-radius": {
        tagline: "找出改动在别处会弄坏什么，用运行真实代码来证明",
        desc: "不是列调用方（grep 就能做），而是 grep 看不出来的破坏。用运行真实代码、而不是写文字，证明“改动安全”所依赖的那个事实。与 how（它做什么）和 why（为何这样设计）配套。",
        when: "“这会弄坏什么”，或一份你还不放心的小 diff",
        defaultPrompt: "/blast-radius\n<这个改动> 会在别处弄坏什么？",
      },
      tdd: {
        tagline: "先写失败的回归测试，再修复",
        desc: "改生产代码前，先把坏掉的行为变成可执行的。只在你要求 TDD 或回归测试、或缺陷有明显廉价的本地测试目标时使用；测试路径不清晰、昂贵或偏集成时跳过。",
        when: "有廉价本地测试路径的缺陷",
        defaultPrompt: "/tdd\n修复 <缺陷>：先写一个失败的回归测试。",
      },
      "no-comments": {
        tagline: "评审前去掉注释",
        desc: "派出 Comment Sicko 删注释，再审查它的报告和 diff，修复被接受的发现，并为注释只是“声称”的约束提供用类型、测试、命名表达的方案。对业务代码的改动会被拒绝。",
        when: "评审之前",
        defaultPrompt: "/no-comments\n范围：<diff 或路径>。",
      },
      "benchmark-checklist": {
        tagline: "在报告或据此行动前，审查你测到的数字",
        desc: "每个问题都要用运行得到的证据回答，而不是猜代码：限制因素、调优、上限、错误、可重复性、相关性，以及活到底有没有真的做。你被要求给出的粗略估算一次运行就够；在方案之间做选择永远不算粗略估算。",
        when: "你跑了基准测试，或测到了加速或回退",
        defaultPrompt: "/benchmark-checklist\n我对 <改动> 测到了 <数字>。在我汇报之前先审一遍。",
      },
      how: {
        tagline: "X 是怎么工作的：架构、运行流程、放置位置",
        desc: "探索代码库回答“怎么工作”类问题、改动前的代码走读，以及放置与归属问题（这个该放哪、哪个包负责）。范围含糊时会说明它的理解并继续探索。动机问题用 why。",
        when: "上手熟悉，或改动一个你还不了解的东西之前",
        defaultPrompt: "/how\n我们怎么 <X>？<Y> 应该放在哪？",
      },
      why: {
        tagline: "为什么这样做：依据提交与 PR 记录",
        desc: "从记录而不是代码回答：读引入目标的提交和 PR 讨论以及之后每次改动，引用作者写下的话，把自己的推断标为推断，并说明记录里没有答案的部分。",
        when: "设计动机、回归、复盘、有数据支撑的阈值",
        defaultPrompt: "/why\n为什么 <功能> 是这个样子？",
      },
      "show-me-your-work": {
        tagline: "以 TSV 日志留下可评审的决策轨迹",
        desc: "一个 TSV 文件，每个决策一行（做了什么、为什么、证据指针、结果）。默认只在本地；评审者需要靠这份轨迹信任结果时再提交。",
        when: "之后要由人评审的长时间、无人值守或多阶段工作",
        defaultPrompt: "/show-me-your-work\n把这次运行里的每个决策都记下来。",
      },
      "poteto-help": {
        tagline: "问怎么用 pstack，拿到一段可以直接发的提示词",
        desc: "回答关于安装配置、如何开始任务、某种情形该选哪个技能、以及运行出错后怎么办的问题，给你一段提示词，并附上答案所依据的文件。它不会开始干活，因为 pstack 的一次运行要花真金白银的 token。",
        when: "你卡住了，或不确定哪个技能合适",
        defaultPrompt: "/poteto-help\n<你关于 pstack 的问题>",
      },
      "figure-it-out": {
        tagline: "没有现成 playbook 时，设计一份可审计的",
        desc: "适合大型迁移、雄心勃勃的多部分改动，或你走开后由人再评审的工作。动代码之前的交付物是工作流本身：按任务调整严谨度的阶段、假设循环和决策日志。",
        when: "内置 playbook 都不合适",
        defaultPrompt:
          "/figure-it-out\n把所有 <旧 API> 调用方迁移到 <新 API>，行为保持一致。我回来时要能信任它做对了。",
      },
      unslop: {
        tagline: "去掉文字里的 AI 腔",
        desc: "按编号的模式扫描文字（例如：不要没有新增事实的“-ing”结尾短语，不要含糊的归因），在保持含义和语气的前提下重写。其他技能会引用它的规则编号。",
        when: "你在润色文字",
        defaultPrompt: "/unslop\n<粘贴文字>",
      },
      bro: {
        tagline: "用人话重述上一条消息",
        desc: "不带术语地重述上一条消息，更简单更简短，像人对人说话那样。",
        when: "上一条回答太密了",
        defaultPrompt: "/bro",
      },
    },
    routes: {
      setup: {
        badge: "/setup-pstack",
        title: "安装与配置",
        shortDesc: "第一次接触 pstack（本向导不要求安装）",
        flowTitle: "首次安装配置",
        flowDesc:
          "pstack 就是一个由普通 Agent Skills 组成的目录，所以不装也能读这份向导。要在 Antigravity 里使用，请安装 mirror（npx skills add backnotprop/pstack，或 agy plugin install https://github.com/backnotprop/pstack），运行一次 /setup-pstack，之后用 /poteto-mode 开始任务。",
        contextRule:
          "📌 安装本身不改变任何东西，直到你调用某个技能。插件安装会给名字加前缀（/pstack:poteto-mode），独立技能安装则不会。",
        stages: {
          stage0: { group: "1. 配置模型（一次）", sessionScope: "当前对话" },
          stage1: { group: "2. 开始任务", sessionScope: "每个任务一个新对话" },
        },
      },
      any_task: {
        badge: "/poteto-mode",
        title: "任何需要严谨的任务",
        shortDesc: "不确定用哪个 playbook？描述目标，让它来挑",
        flowTitle: "一个入口，22 个 playbook",
        flowDesc:
          "说清目标，以及你怎么判断做完了。/poteto-mode 会复述它、挑一个 playbook，并按步骤调用其余技能。不要自己列步骤：手写的顺序往往会漏掉或打乱 playbook 里已有的步骤。",
        contextRule: "📌 每个新任务都在新对话里以 /poteto-mode 开头，这样它会匹配新的 playbook。",
        stages: {
          stage0: { group: "1. 描述任务", sessionScope: "一条消息" },
          stage1: { group: "2. 它挑一个 playbook（示例）", sessionScope: "自动" },
          stage2: { group: "3. 收尾", sessionScope: "同一对话" },
        },
      },
      bug_fix: {
        badge: "bug-fix",
        title: "修 bug",
        shortDesc: "需要复现、找根因并带证据修复的缺陷",
        flowTitle: "修 bug：先复现，只提交证明过的最小改动",
        flowDesc:
          "/poteto-mode 会根据你的描述匹配 bug-fix playbook。有廉价的本地测试路径？再加 /tdd 先写失败的回归测试。",
        contextRule: "✂ 给出症状和怎样算修好；它会在改代码之前自己先复现。",
        stages: {
          stage0: {
            group: "1. 复现并修复",
            sessionScope: "当前对话",
            sideLabel: "可选：先写失败测试",
          },
          stage1: { group: "2. 评审与 PR", sessionScope: "同一对话" },
        },
      },
      feature: {
        badge: "feature",
        title: "新功能",
        shortDesc: "尚不存在的行为，从命名好的数据形状出发",
        flowTitle: "新功能：先定形状，再委派实现",
        flowDesc:
          "feature playbook 会用 architect 定形状。设计很大或有争议时，可先用 arena（候选竞赛）或 interrogate（对抗评审）。",
        contextRule: "📌 一开始就说清数据形状和一个通过/失败的检查，并在功能开关后验证。",
        stages: {
          stage0: { group: "1. Playbook", sessionScope: "当前对话" },
          stage1: { group: "2. 设计技能（按需）", sessionScope: "按需选用" },
          stage2: { group: "3. 评审与 PR", sessionScope: "同一对话" },
        },
      },
      refactor: {
        badge: "refactoring",
        title: "重构",
        shortDesc: "改结构，保持行为不变",
        flowTitle: "重构：先钉住契约，再重塑",
        flowDesc: "先钉住当前行为，再重塑。大范围或跨模块的结构改动请交给 /figure-it-out。",
        contextRule: "📌 类型检查或 lint 通过不算钉住：需要特征测试、快照或等价性测试。",
        stages: {
          stage0: {
            group: "1. 钉住并重塑",
            sessionScope: "当前对话",
            sideLabel: "大范围或跨模块：",
          },
          stage1: { group: "2. 影响面与 PR", sessionScope: "同一对话" },
        },
      },
      perf: {
        badge: "perf-issue",
        title: "性能",
        shortDesc: "有测量数据的变慢，或要朝目标推进的某个指标",
        flowTitle: "性能：先有基线，一次改动一次测量",
        flowDesc:
          "perf-issue 对着基线追踪一次实测的变慢。要诊断时：活的进程选 runtime forensics，已抓好的文件选 trace forensics。hillclimb 是朝目标的长循环。",
        contextRule: "📌 每个数字在汇报或据此行动前，都先过一遍 benchmark-checklist。",
        stages: {
          stage0: {
            group: "1. 基线与修复",
            sessionScope: "当前对话",
            sideLabel: "审每个数字：",
          },
          stage1: { group: "2. 诊断（二选一）", sessionScope: "按需" },
          stage2: { group: "3. 持续改进", sessionScope: "另开长时间对话" },
          stage3: { group: "4. PR", sessionScope: "同一对话" },
        },
      },
      investigate: {
        badge: "investigation",
        title: "读懂代码",
        shortDesc: "只读问题：怎么做的、为什么、我们确定吗",
        flowTitle: "调查：带引用的回答，不改代码",
        flowDesc: "how 用来问东西怎么工作、放在哪里；why 用来问某个决定背后的动机。",
        contextRule: "📌 这些都是只读的。如果答案引出改动，请新开任务走修 bug 或新功能路线。",
        stages: {
          stage0: { group: "1. 提问", sessionScope: "当前对话" },
          stage1: { group: "2. 选问题类型", sessionScope: "可选" },
          stage2: { group: "3. 润色回答", sessionScope: "同一对话" },
        },
      },
      ship: {
        badge: "babysit",
        title: "合入 PR",
        shortDesc: "把 PR 或堆叠推到可合并，再合入",
        flowTitle: "交付：一次清一个 PR，停在需要你拍板的地方",
        flowDesc:
          "babysit 清冲突、线程和 CI。shipping 独立验证每个 PR，并自底向上合入已验证的部分。autopilot-stack 构建并验证 PR，但把合并留给你。",
        contextRule: "📌 babysit 从不变基或强推：它只报告冲突，以及哪条分支需要变基。",
        stages: {
          stage0: { group: "1. 盯 PR", sessionScope: "当前对话" },
          stage1: { group: "2. 合入", sessionScope: "当前对话" },
        },
      },
      overnight: {
        badge: "autonomous-run",
        title: "长时间 / 无人值守",
        shortDesc: "让它一直跑，回来时能相信它做对了",
        flowTitle: "无人值守：定义完成、留下轨迹、安全停下",
        flowDesc:
          "autonomous-run 朝一个可检验的退出条件持续推进。要主动停下用 pause-safely，之后用 session-pickup 接手。",
        contextRule:
          "📌 说清“完成”是什么、什么不能发生（例如“只有 CI 绿了才合并”）。mirror 会把 Cursor 的 /loop 映射为 Antigravity 的 schedule。",
        stages: {
          stage0: {
            group: "1. 运行",
            sessionScope: "长时间对话",
            sideLabel: "留下可评审的轨迹：",
          },
          stage1: { group: "2. 暂停 / 恢复", sessionScope: "按需" },
        },
      },
    },
  },
} as const satisfies LocaleShape<typeof enPstack> & TranslationMap;
