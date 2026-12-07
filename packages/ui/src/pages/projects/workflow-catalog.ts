/**
 * `mattpocock/skills` 情景流程向导目录、纯状态推导与环境自检文案（双语 `zh-CN` / `en`）。
 * 保持零 Node 依赖与纯函数设计，供浏览器看板与单测直接复用。
 */
import { analyzeCardFrontier, computeTaskfoldFrontier } from "@taskfold/core/board-frontier.js";
import { cardPhase } from "@taskfold/core/card-phase.js";
import { hasOpenQuestions } from "@taskfold/core/card-questions.js";
import type { TaskfoldProjectView } from "@taskfold/core/contract/index.js";
import {
  resolveStatusRegistry,
  type TaskfoldStatusRegistry,
} from "@taskfold/core/status-registry.js";

export type WorkflowLocale = "zh-CN" | "en";

export type WorkflowRouteId = "init" | "clear_goal" | "foggy_goal" | "bug_triage";

export type WorkflowNodeId =
  | "setup"
  | "grill-with-docs"
  | "wayfinder"
  | "diagnosing-bugs"
  | "triage"
  | "prototype"
  | "research"
  | "grilling"
  | "to-spec"
  | "to-tickets"
  | "board"
  | "implement"
  | "implement-spec"
  | "code-review"
  | "pr"
  | "retro"
  | "ask-matt"
  | "domain-modeling"
  | "codebase-design"
  | "improve-arch";

export type WorkflowNodeState = "done" | "active" | "pending";

export type WorkflowSecondaryActionKind =
  | "new_chat"
  | "open_board"
  | "open_graph"
  | "open_documents"
  | "run_skill";

export type WorkflowLocalizedText = {
  readonly "zh-CN": string;
  readonly en: string;
};

export type WorkflowNodeAction = {
  readonly kind: WorkflowSecondaryActionKind;
  readonly label: WorkflowLocalizedText;
  readonly skill?: string;
};

export type WorkflowNodeDefinition = {
  readonly id: WorkflowNodeId;
  readonly cmd: string;
  readonly skillName: string;
  readonly tagline: WorkflowLocalizedText;
  readonly phase: WorkflowLocalizedText;
  readonly desc: WorkflowLocalizedText;
  readonly when: WorkflowLocalizedText;
  readonly contextAdvice: WorkflowLocalizedText;
  readonly files: WorkflowLocalizedText;
  readonly defaultPrompt: WorkflowLocalizedText;
  readonly primaryLabel: WorkflowLocalizedText;
  readonly secondaryAction: WorkflowNodeAction;
  readonly tertiaryAction?: WorkflowNodeAction;
};

export type WorkflowLocalizedAction = {
  readonly kind: WorkflowSecondaryActionKind;
  readonly label: string;
  readonly skill?: string;
};

export type WorkflowLocalizedNode = {
  readonly id: WorkflowNodeId;
  readonly cmd: string;
  readonly skillName: string;
  readonly tagline: string;
  readonly phase: string;
  readonly desc: string;
  readonly when: string;
  readonly contextAdvice: string;
  readonly files: string;
  readonly defaultPrompt: string;
  readonly primaryLabel: string;
  readonly secondaryAction: WorkflowLocalizedAction;
  readonly tertiaryAction?: WorkflowLocalizedAction;
};

export type WorkflowNodeCheck = {
  readonly ok: boolean;
  readonly text: string;
};

export type WorkflowRouteStage = {
  readonly group: WorkflowLocalizedText;
  readonly items?: readonly WorkflowNodeId[];
  readonly stack?: readonly WorkflowNodeId[];
  readonly alt?: WorkflowNodeId;
  readonly side?: {
    readonly label: WorkflowLocalizedText;
    readonly node: WorkflowNodeId;
  };
  readonly milestone?: WorkflowLocalizedText;
  readonly muted?: boolean;
  readonly highlightBox?: boolean;
};

export type WorkflowRouteDefinition = {
  readonly id: WorkflowRouteId;
  readonly firstNode: WorkflowNodeId;
  readonly badge: WorkflowLocalizedText;
  readonly title: WorkflowLocalizedText;
  readonly shortDesc: WorkflowLocalizedText;
  readonly flowTitle: WorkflowLocalizedText;
  readonly flowDesc: WorkflowLocalizedText;
  readonly contextRule: WorkflowLocalizedText;
  readonly stages: readonly WorkflowRouteStage[];
};

export type WorkflowGlobalSkillCheck = {
  readonly totalExpected: number;
  readonly installedCount: number;
  readonly installedSkills: readonly string[];
  readonly missingSkills: readonly string[];
  readonly agentsDirPath: string;
};

export type WorkflowScratchFeatureSummary = {
  readonly feature: string;
  readonly hasSpec: boolean;
  readonly hasMap: boolean;
  readonly issueCount: number;
  readonly frontierCount: number;
  readonly blockedCount: number;
  readonly completedCount: number;
};

export type WorkflowEnvReport = {
  readonly checkedAt: number;
  readonly workspacePath?: string;
  readonly projectKey?: string;
  readonly globalSkills: WorkflowGlobalSkillCheck;
  readonly repo: {
    readonly hasDocsAgentsTracker: boolean;
    readonly hasDocsAgentsTriageLabels: boolean;
    readonly hasDocsAgentsDomain: boolean;
    readonly trackerKind?: "local" | "github" | "gitlab" | "custom";
    readonly hasGlossary: boolean;
    readonly hasAdrDir: boolean;
    readonly hasTaskfoldDir: boolean;
    readonly hasScratchDir: boolean;
  };
  readonly scratch: {
    readonly featureCount: number;
    readonly totalIssues: number;
    readonly frontierCount: number;
    readonly blockedCount: number;
    readonly completedCount: number;
    readonly features: readonly WorkflowScratchFeatureSummary[];
  };
  readonly mcpConnected: boolean;
};

export type WorkflowEnvCheckItem = {
  readonly id: string;
  readonly ok: boolean;
  readonly title: string;
  readonly detail: string;
  readonly node: WorkflowNodeId;
};

export type WorkflowEnvSummary = {
  readonly readyCount: number;
  readonly totalCount: number;
  readonly tone: "success" | "info" | "warn";
  readonly text: string;
};

export type WorkflowBoardPulse = {
  readonly projectName: string;
  readonly activeMilestoneCount: number;
  readonly activeCardCount: number;
  readonly completedCount: number;
  readonly cancelledCount: number;
  readonly openCardCount: number;
  readonly frontierCount: number;
  readonly startedCount: number;
  readonly reviewCount: number;
  readonly questionCount: number;
  readonly blockedCount: number;
  readonly triageCount: number;
};

export type WorkflowNodeBadge = {
  readonly label: string;
  readonly tone: "success" | "accent" | "info" | "warn";
};

export type WorkflowNextStepAction =
  | {
      readonly kind: "open_board_questions";
      readonly label: string;
      readonly hint: string;
    }
  | {
      readonly kind: "open_board";
      readonly label: string;
      readonly hint: string;
    }
  | {
      readonly kind: "select_node";
      readonly routeId: WorkflowRouteId;
      readonly nodeId: WorkflowNodeId;
      readonly label: string;
      readonly hint: string;
    };

function lt(zhCN: string, en: string): WorkflowLocalizedText {
  return { "zh-CN": zhCN, en };
}

export const WORKFLOW_NODE_ORDER: readonly WorkflowNodeId[] = [
  "setup",
  "grill-with-docs",
  "wayfinder",
  "diagnosing-bugs",
  "triage",
  "prototype",
  "research",
  "grilling",
  "to-spec",
  "to-tickets",
  "board",
  "implement",
  "implement-spec",
  "code-review",
  "pr",
  "retro",
  "ask-matt",
  "domain-modeling",
  "codebase-design",
  "improve-arch",
];

export const WORKFLOW_ROUTE_ORDER: readonly WorkflowRouteId[] = [
  "init",
  "clear_goal",
  "foggy_goal",
  "bug_triage",
];

export const SUPPORTING_WORKFLOW_NODE_IDS: readonly WorkflowNodeId[] = [
  "ask-matt",
  "domain-modeling",
  "codebase-design",
  "improve-arch",
];

export const WORKFLOW_NODES: Readonly<Record<WorkflowNodeId, WorkflowNodeDefinition>> = {
  setup: {
    id: "setup",
    cmd: "/setup-matt-pocock-skills",
    skillName: "/setup-matt-pocock-skills",
    tagline: lt(
      "仓库初始化：issue tracker / triage labels / domain docs",
      "Configure repo issue tracker, triage label vocabulary, and domain docs",
    ),
    phase: lt("0 · 前置条件", "0 · Precondition"),
    desc: lt(
      "探测当前仓库状态（git remote、CLAUDE.md / AGENTS.md、GLOSSARY.md、docs/adr/、.scratch/），与你确认 issue tracker（GitHub / GitLab / Local markdown / Other）、triage label vocabulary 及 domain docs 布局，并写入 docs/agents/*.md。",
      "Configure this repo for the engineering skills: explore repo state (git remote, CLAUDE.md / AGENTS.md, GLOSSARY.md, docs/adr/, .scratch/), confirm the issue tracker, triage label vocabulary, and domain doc layout, then write docs/agents/*.md.",
    ),
    when: lt(
      "每个仓库首次使用工程技能前运行 1 次",
      "Run once per repo before first use of the engineering skills",
    ),
    contextAdvice: lt(
      "在当前对话内直接探索并逐步确认即可",
      "Confirm directly in the current conversation",
    ),
    files: lt(
      "docs/agents/{issue-tracker,triage-labels,domain}.md、CLAUDE.md / AGENTS.md",
      "docs/agents/{issue-tracker,triage-labels,domain}.md, CLAUDE.md / AGENTS.md",
    ),
    defaultPrompt: lt(
      "/setup-matt-pocock-skills",
      "/setup-matt-pocock-skills",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /setup-matt-pocock-skills",
      "▶ Run /setup-matt-pocock-skills in current chat",
    ),
    secondaryAction: {
      kind: "new_chat",
      label: lt("在新对话运行", "Run in new chat"),
    },
    tertiaryAction: {
      kind: "open_documents",
      label: lt("查看仓库资料库", "Open Documents"),
    },
  },
  "grill-with-docs": {
    id: "grill-with-docs",
    cmd: "/grill-with-docs",
    skillName: "/grill-with-docs",
    tagline: lt(
      "持续 interview 追问以打磨方案，同步沉淀 GLOSSARY.md 与 ADRs",
      "Relentless interview to sharpen a plan or design while writing GLOSSARY.md and ADRs",
    ),
    phase: lt("1 · Main Flow 起点", "1 · Main Flow Entry"),
    desc: lt(
      "A relentless interview to sharpen a plan or design, which also creates docs (ADRs and glossary) as we go。内部联合调用 /grilling 与 /domain-modeling；在工作目录内规划需求时优先使用它（无工作目录才用无状态的 /grill-me）。",
      "A relentless interview to sharpen a plan or design, which also creates docs (ADRs and glossary) as we go. Runs both /grilling and /domain-modeling; prefer it over stateless /grill-me whenever working inside a repo.",
    ),
    when: lt(
      "目标比较清晰、可在 1 个上下文窗口内对齐细节与术语的新需求",
      "Well-scoped idea that fits in one session and needs design and terminology alignment",
    ),
    contextAdvice: lt(
      "保持同一连续上下文窗口不清空，继续往后走 /to-spec 与 /to-tickets",
      "Keep in one unbroken context window through /to-spec and /to-tickets",
    ),
    files: lt(
      "GLOSSARY.md、docs/adr/NNNN-*.md",
      "GLOSSARY.md, docs/adr/NNNN-*.md",
    ),
    defaultPrompt: lt(
      "/grill-with-docs\n我想做一个新功能，请逐轮 interview 追问我以对齐所有边界，并同步沉淀 GLOSSARY.md 与 ADR。",
      "/grill-with-docs\nI want to build a new feature—interview me relentlessly to align all boundaries and record GLOSSARY.md and ADRs as we go.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /grill-with-docs",
      "▶ Run /grill-with-docs in current chat",
    ),
    secondaryAction: {
      kind: "new_chat",
      label: lt("新开后台对话运行", "Run in new chat"),
    },
    tertiaryAction: {
      kind: "open_documents",
      label: lt("去资料库看 GLOSSARY.md", "View GLOSSARY.md in Docs"),
    },
  },
  wayfinder: {
    id: "wayfinder",
    cmd: "/wayfinder",
    skillName: "/wayfinder",
    tagline: lt(
      "为超大/模糊项目绘制 shared map 与 decision tickets",
      "Chart a shared map of decision tickets for huge, foggy work",
    ),
    phase: lt("1 · 探索地图起点", "1 · Foggy Work Entry"),
    desc: lt(
      "Plan a huge chunk of work (more than one agent session can hold) as a shared map of decision tickets on your issue tracker，逐张拍板消雾直到目的地清晰。产物是决策而非代码，收口后汇入 /to-spec。",
      "Plan a huge chunk of work (more than one agent session can hold) as a shared map of decision tickets on your issue tracker, resolving them one at a time until the route is clear. Produces decisions, not deliverables, then hands off to /to-spec.",
    ),
    when: lt(
      "绿地冷启动或目标大而模糊、单个 agent 会话装不下的工程",
      "Greenfield project or huge, foggy effort too big for one agent session",
    ),
    contextAdvice: lt(
      "map.md 持久化全局路线；每张 decision ticket 可单独开窗口解决",
      "map.md persists decisions; each decision ticket can run in its own 100K-token session",
    ),
    files: lt(
      ".scratch/<effort>/map.md 与子 decision tickets",
      ".scratch/<effort>/map.md & child decision tickets",
    ),
    defaultPrompt: lt(
      "/wayfinder\n这是一个规模较大、方向尚需探索的工作，请帮我建立 shared map 并拆出首批 decision tickets。",
      "/wayfinder\nThis effort is too big and foggy for one session—chart a shared map and draft the first decision tickets.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /wayfinder",
      "▶ Run /wayfinder in current chat",
    ),
    secondaryAction: {
      kind: "open_graph",
      label: lt("在图谱查看地图关系", "View map in Graph"),
    },
    tertiaryAction: {
      kind: "open_documents",
      label: lt("去资料库看 map.md", "View map.md in Docs"),
    },
  },
  "diagnosing-bugs": {
    id: "diagnosing-bugs",
    cmd: "/diagnosing-bugs",
    skillName: "/diagnosing-bugs",
    tagline: lt(
      "硬 Bug 诊断循环：先建稳定变红的 tight feedback loop 再定位修复",
      "Diagnosis loop for hard bugs: tight red feedback loop first, then fix",
    ),
    phase: lt("1 · Bug 入口", "1 · Bug On-Ramp"),
    desc: lt(
      "面向硬 Bug 与性能回退的诊断循环：先建一条稳定变红的 tight feedback loop（1 条可复现命令）→ 最小化 → 提假设 → 埋点验证 → 修复并补回归测试，收尾推荐运行 /retro。",
      "Diagnosis loop for hard bugs and performance regressions: build a tight feedback loop (one command that goes red on this bug), minimize, hypothesize, instrument/verify, and fix with a regression test. Follow up with /retro.",
    ),
    when: lt(
      "复现困难、偶发抖动或跨版本回退的棘手 Bug",
      "Hard bugs, intermittent flakes, or regressions resisting a first glance",
    ),
    contextAdvice: lt(
      "当前对话直接建环排查并修复；修完趁上下文未清运行 /retro",
      "Diagnose and fix in the current session, then run /retro before clearing",
    ),
    files: lt(
      "最小复现脚本 / 回归测试",
      "Minimal repro script / failing regression test",
    ),
    defaultPrompt: lt(
      "/diagnosing-bugs\n请先构建一条能稳定变红的 tight feedback loop 复现该故障，不要先猜原因。",
      "/diagnosing-bugs\nBuild a tight feedback loop that reliably goes red on this bug before theorizing.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /diagnosing-bugs",
      "▶ Run /diagnosing-bugs in current chat",
    ),
    secondaryAction: {
      kind: "new_chat",
      label: lt("新开对话排错", "Debug in new chat"),
    },
    tertiaryAction: {
      kind: "open_board",
      label: lt("去看板查看 Bug", "Open Board"),
    },
  },
  triage: {
    id: "triage",
    cmd: "/triage",
    skillName: "/triage",
    tagline: lt(
      "对外部 issue / PR 做分诊状态流转，输出 agent-ready brief",
      "Move issues and external PRs through triage roles to write agent-ready briefs",
    ),
    phase: lt("1 · 分诊入口", "1 · Triage On-Ramp"),
    desc: lt(
      "把外部提交的 issue 或 PR 经过分诊状态机（needs-triage、needs-info、ready-for-agent、ready-for-human、wontfix）归类核实，必要时追问并写就 agent-ready brief（/to-tickets 拆出的票已就绪，不要再 triage）。",
      "Move issues and external PRs through a state machine of triage roles (needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix), categorise, verify, grill if needed, and write agent-ready briefs. Do NOT triage tickets produced by /to-tickets.",
    ),
    when: lt(
      "处理外部 Bug 报告、功能请求或外部 PR 堆积时",
      "Incoming bug reports, feature requests, or external PR backlog",
    ),
    contextAdvice: lt(
      "标为 ready-for-agent 后进入 Taskfold Frontier 队列",
      "Once labeled ready-for-agent, pick up via Taskfold Frontier or /implement",
    ),
    files: lt(
      ".scratch/<feature>/issues/*.md 或 GitHub/GitLab Issues",
      ".scratch/<feature>/issues/*.md or GitHub/GitLab Issues",
    ),
    defaultPrompt: lt(
      "/triage\n请拉取未分诊或等待补充的 issue 列表，帮我逐条归类核实并产出 agent-ready brief。",
      "/triage\nShow issues needing triage or more info so we can categorise, verify, and write agent-ready briefs.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /triage",
      "▶ Run /triage in current chat",
    ),
    secondaryAction: {
      kind: "open_board",
      label: lt("去看板查看卡片", "Open Board"),
    },
    tertiaryAction: {
      kind: "open_documents",
      label: lt("查看 triage-labels 配置", "View triage-labels in Docs"),
    },
  },
  prototype: {
    id: "prototype",
    cmd: "/prototype",
    skillName: "/prototype",
    tagline: lt(
      "构建 throwaway prototype 验证 state model、逻辑或 UI 形态",
      "Build a throwaway prototype to check a state model, logic, or UI",
    ),
    phase: lt("可选绕道（需实测验证时）", "Optional Detour"),
    desc: lt(
      "构建 throwaway prototype 回答单个设计问题（state model/逻辑是否顺手，或 UI 该长什么样）。原型代码保存在 prototype/<name> 分支作为一手参考，验证后的结论合回主思路，切会话可用 /handoff 进出。",
      "Build a throwaway prototype to answer a design question (\"Does this logic/state model feel right?\" or \"What should this look like?\"). Commit the throwaway code to a prototype/<name> branch as a primary source, fold validated decisions back, and bridge sessions with /handoff.",
    ),
    when: lt(
      "state model、业务规则或 UI 交互只靠对话拿不准时",
      "When a state model, logic rule, or UI interaction cannot be settled on paper",
    ),
    contextAdvice: lt(
      "可配合 /handoff 在独立会话做完原型后带回结论",
      "Optionally detour with /handoff out and /handoff back into the main thread",
    ),
    files: lt(
      "prototype/<name> 分支（throwaway 原型参考）",
      "prototype/<name> branch (throwaway primary source)",
    ),
    defaultPrompt: lt(
      "/prototype\n针对当前拿不准的 state model / UI 交互问题，请快速做一个最小 throwaway prototype 来验证。",
      "/prototype\nBuild a minimal throwaway prototype to answer our open state-model or UI design question.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /prototype",
      "▶ Run /prototype in current chat",
    ),
    secondaryAction: {
      kind: "new_chat",
      label: lt("新开独立会话做原型", "Prototype in new chat"),
    },
    tertiaryAction: {
      kind: "run_skill",
      label: lt("回到 /grill-with-docs", "Back to /grill-with-docs"),
      skill: "/grill-with-docs",
    },
  },
  research: {
    id: "research",
    cmd: "/research",
    skillName: "/research",
    tagline: lt(
      "派后台 agent 查证 primary sources，输出带引用的 Markdown",
      "Spin up a background agent to investigate primary sources into cited Markdown",
    ),
    phase: lt("可选支撑（探索与需求前期）", "Supporting Exploration"),
    desc: lt(
      "Investigate a question against high-trust primary sources (official docs, source code, specs, first-party APIs) and capture findings as a cited Markdown file in the repo（由新上下文后台 subagent 执行，不阻塞主对话）。",
      "Investigate a question against high-trust primary sources (official docs, source code, specs, first-party APIs) with a fresh-context background agent, and capture the cited findings as a Markdown file in the repo.",
    ),
    when: lt(
      "需要核实一手文档、API 限制或历史实现细节时",
      "When docs, API constraints, or codebase facts need primary-source verification",
    ),
    contextAdvice: lt(
      "后台 subagent 独立运行，不占用主对话上下文窗口",
      "Runs in a background subagent with a fresh context window without blocking the main thread",
    ),
    files: lt(
      "仓库内 cited Markdown 调研笔记",
      "Cited Markdown research notes in the repo",
    ),
    defaultPrompt: lt(
      "/research\n请派后台 agent 依据 primary sources 调研该问题，并整理成带引用的 Markdown 笔记。",
      "/research\nSpin up a background agent to investigate this against primary sources and save cited findings in Markdown.",
    ),
    primaryLabel: lt(
      "▶ 派后台运行 /research",
      "▶ Run /research in background",
    ),
    secondaryAction: {
      kind: "new_chat",
      label: lt("新开后台调研会话", "Research in new chat"),
    },
    tertiaryAction: {
      kind: "open_documents",
      label: lt("去资料库查看", "Open Documents"),
    },
  },
  grilling: {
    id: "grilling",
    cmd: "/grilling",
    skillName: "/grilling",
    tagline: lt(
      "沿 design tree frontier 逐轮追问（interview）的底层原语",
      "Core interview primitive working a design tree frontier round by round",
    ),
    phase: lt("底层原语（被 /grill-with-docs 等调用）", "Interview Primitive"),
    desc: lt(
      "Interview the user relentlessly about a plan, decision, or idea：把方案拆成 design tree 沿 frontier 逐轮推进，事实由 agent 自查、待拍板决策交由用户确认，直到 frontier 清空。",
      "Interview the user relentlessly about a plan, decision, or idea as a design tree worked in rounds along the frontier. Facts are looked up by the agent; decisions are put to the user until the frontier is empty.",
    ),
    when: lt(
      "只需纯结构化追问、无需 /grill-with-docs 文档包装时",
      "When you want the pure structured interview primitive without /grill-with-docs wrappers",
    ),
    contextAdvice: lt(
      "当前对话直接执行",
      "Runs directly in the current conversation",
    ),
    files: lt(
      "纯对话收敛决策（由上层流程落盘）",
      "Conversational alignment (persisted by caller flows)",
    ),
    defaultPrompt: lt(
      "/grilling\n请按 design tree frontier 逐轮 interview 追问我，直到没有隐含假设为止。",
      "/grilling\nInterview me round by round along the design tree frontier until no silent assumptions remain.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /grilling",
      "▶ Run /grilling in current chat",
    ),
    secondaryAction: {
      kind: "run_skill",
      label: lt("改用 /grill-with-docs", "Use /grill-with-docs instead"),
      skill: "/grill-with-docs",
    },
    tertiaryAction: {
      kind: "new_chat",
      label: lt("在新对话运行", "Run in new chat"),
    },
  },
  "to-spec": {
    id: "to-spec",
    cmd: "/to-spec",
    skillName: "/to-spec",
    tagline: lt(
      "综合当前对话生成 spec 与测试 seams（不二次 interview）",
      "Synthesize the current conversation into a spec with testing seams (no interview)",
    ),
    phase: lt("2 · Spec 化", "2 · Specification"),
    desc: lt(
      "Turn the current conversation into a spec and publish it to the project issue tracker: no interview, just synthesis of what you've already discussed。梳理 User Stories、Implementation Decisions 与最少测试接缝（seams）。",
      "Turn the current conversation into a spec and publish it to the project issue tracker: no interview, just synthesis of what you've already discussed, including User Stories, Implementation Decisions, and minimal Testing Decisions (seams).",
    ),
    when: lt(
      "方案已聊清、且需要跨多个会话分步实施时",
      "After the plan is clear and the build spans multiple sessions",
    ),
    contextAdvice: lt(
      "必须与第 1 步在同一个连续上下文窗口内完成",
      "Must stay in the same unbroken context window as step 1",
    ),
    files: lt(
      ".scratch/<feature>/spec.md 或 issue tracker",
      ".scratch/<feature>/spec.md or tracker issue",
    ),
    defaultPrompt: lt(
      "/to-spec\n请综合以上对齐的决策与 seams 生成 spec 并发布到配置的 issue tracker（不再二次追问）。",
      "/to-spec\nSynthesize our conversation into a spec with testing seams and publish it to the issue tracker (no interview).",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /to-spec",
      "▶ Run /to-spec in current chat",
    ),
    secondaryAction: {
      kind: "open_documents",
      label: lt("去资料库预览 spec.md", "Preview spec.md in Docs"),
    },
    tertiaryAction: {
      kind: "run_skill",
      label: lt("下一步 /to-tickets", "Next: /to-tickets"),
      skill: "/to-tickets",
    },
  },
  "to-tickets": {
    id: "to-tickets",
    cmd: "/to-tickets",
    skillName: "/to-tickets",
    tagline: lt(
      "将 spec 拆成带 Blocked by 阻塞边的 tracer-bullet tickets",
      "Break spec into vertical tracer-bullet tickets with Blocked by edges",
    ),
    phase: lt("2 · 拆票上看板", "2 · Task Graph Split"),
    desc: lt(
      "将 spec 或方案垂直切分为可装入单个新上下文窗口的 tracer-bullet tickets（vertical slices），每张票显式声明阻塞边（Blocked by）并写入 .scratch/ 或原生 tracker。",
      "Break a plan, spec, or conversation into tracer-bullet tickets (narrow vertical slices sized for one fresh context window), each declaring its blocking edges (Blocked by), published to .scratch/ or native tracker links.",
    ),
    when: lt(
      "spec.md 确认后、准备写代码前",
      "Once spec.md is confirmed and before starting implementation",
    ),
    contextAdvice: lt(
      "在当前对话完成拆票；之后每领取一张票开新窗口（/clear）",
      "Finish splitting in the current session; /clear between each ticket afterward",
    ),
    files: lt(
      ".scratch/<feature>/issues/01..NN.md 或原生 tracker",
      ".scratch/<feature>/issues/<NN>-<slug>.md or native tracker issues",
    ),
    defaultPrompt: lt(
      "/to-tickets\n请把 spec 拆成带 Blocked by 阻塞边的 tracer-bullet tickets，向我确认粒度后写入 tracker。",
      "/to-tickets\nBreak the spec into tracer-bullet tickets with Blocked by edges, quiz me on granularity, then publish.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /to-tickets",
      "▶ Run /to-tickets in current chat",
    ),
    secondaryAction: {
      kind: "open_board",
      label: lt("去看板看拆出的卡片", "View tickets on Board"),
    },
    tertiaryAction: {
      kind: "open_graph",
      label: lt("去图谱看阻塞依赖", "View blockers in Graph"),
    },
  },
  board: {
    id: "board",
    cmd: "Taskfold Frontier",
    skillName: "__frontier__",
    tagline: lt(
      "读取 .scratch/，筛选无阻塞可领的 Frontier 队列并一键派发",
      "Inspect .scratch/ tickets, surface unblocked Frontier queue, and dispatch",
    ),
    phase: lt("3 · Taskfold 看板中枢", "3 · Taskfold Frontier Hub"),
    desc: lt(
      "Taskfold 自动解析 .scratch/ 中每张票的 Status 与 Blocked by 依赖边（只读 .scratch/，旁路态存 .taskfold/），实时高亮前置已完成且无阻塞的 ready-for-agent Frontier 卡片。",
      "Taskfold parses ticket Status and Blocked by dependencies in .scratch/ (read-only on .scratch/, runtime state in .taskfold/) to surface unblocked, ready-for-agent Frontier cards.",
    ),
    when: lt(
      "拆票完成后，整个开发期从 Frontier 队列领取下一张可做卡片",
      "After tickets are published, use Frontier to pick and dispatch unblocked work",
    ),
    contextAdvice: lt(
      "推荐点选可领卡片后派发给干净的新上下文窗口",
      "Recommended: dispatch each Frontier ticket to a clean context window",
    ),
    files: lt(
      "只读 .scratch/，状态旁路存 .taskfold/",
      "Reads .scratch/ (read-only), stores Taskfold state in .taskfold/",
    ),
    defaultPrompt: lt(
      "/implement\n请领取下一张可执行的 Frontier 卡片（参照对应 spec.md），按 /tdd 实施并在结束后跑 /code-review。",
      "/implement\nPick the next eligible Frontier ticket (with its spec.md), build it via /tdd, and close with /code-review.",
    ),
    primaryLabel: lt(
      "▶ 一键运行下一张 Frontier (/implement)",
      "▶ Dispatch next Frontier ticket (/implement)",
    ),
    secondaryAction: {
      kind: "open_board",
      label: lt("打开「看板」视图", "Open Board"),
    },
    tertiaryAction: {
      kind: "open_graph",
      label: lt("打开「图谱」视图", "Open Graph"),
    },
  },
  implement: {
    id: "implement",
    cmd: "/implement",
    skillName: "/implement",
    tagline: lt(
      "基于 spec / tickets 实施（内部驱动 /tdd + /code-review）",
      "Implement spec or ticket slice via /tdd and close with /code-review",
    ),
    phase: lt("3 · 单卡（或小需求直通）", "3 · Ticket Execution"),
    desc: lt(
      "基于 spec 或 ticket 实施：在既定 seams 处驱动红-绿 /tdd，持续跑 typecheck 与测试，提交分支后调用 /code-review（Standards + Spec review）。不需要跨会话拆分的小改动也可从第 1 步直通这里。",
      "Implement work based on a spec or tickets: drive /tdd (red-green slices) at pre-agreed seams, run typechecking and tests, commit to the branch, and run /code-review (Standards + Spec review). Small changes can skip /to-spec and /to-tickets and come straight here.",
    ),
    when: lt(
      "逐张实施 Frontier ticket，或小改动免拆票一步落地",
      "Working one ticket per fresh session, or implementing a small scoped change directly",
    ),
    contextAdvice: lt(
      "多票开发时每张票建议开新窗口（/clear）",
      "Use a fresh context window (/clear) for each ticket in a multi-session build",
    ),
    files: lt(
      "源码/测试修改 + 提交分支 + 更新 ticket 状态",
      "Source/test edits, git commits, and resolved ticket status",
    ),
    defaultPrompt: lt(
      "/implement\n请基于当前 ticket 与 spec.md 按 /tdd 实施，跑完检查后运行 /code-review。",
      "/implement\nImplement this ticket against its spec.md using /tdd, verify checks, and run /code-review.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /implement",
      "▶ Run /implement in current chat",
    ),
    secondaryAction: {
      kind: "new_chat",
      label: lt("新开后台对话执行（推荐）", "Run in new chat (recommended)"),
    },
    tertiaryAction: {
      kind: "open_board",
      label: lt("去看板选择具体票", "Pick ticket on Board"),
    },
  },
  "implement-spec": {
    id: "implement-spec",
    cmd: "/implement-spec",
    skillName: "/implement-spec",
    tagline: lt(
      "按 task graph 沿 ready frontier 并行调度 subagents 跑完一整份 spec",
      "Orchestrate parallel worktree subagents across the ticket task graph frontier",
    ),
    phase: lt("3 · 整包并发执行", "3 · Spec-Wide Orchestration"),
    desc: lt(
      "基于 /to-spec 与 /to-tickets 产物在单一 integration branch 上交付整份 spec：把 tickets 视为 task graph，沿 ready frontier 并行拉起隔离 worktree 的 implementer subagents（各自驱动 /tdd），合并后统一做一次 /code-review。",
      "Implement the result of /to-spec and /to-tickets on one integration branch: reads tickets as a task graph, dispatches fresh implementer subagents in parallel worktrees across the ready frontier (each driving /tdd), merges them in, and runs /code-review.",
    ),
    when: lt(
      "Spec 与 tickets 已清晰，希望全自动并发跑完整个特性时",
      "When spec and tickets are ready and you want automated parallel execution",
    ),
    contextAdvice: lt(
      "当前对话担任编排协调者，每张票在独立 subagent 上下文运行",
      "Current session acts as orchestrator; each ticket runs in an isolated subagent",
    ),
    files: lt(
      "integration branch + 临时 worktrees + 全部 tickets 收口",
      "Integration branch + temporary worktrees + resolved tickets",
    ),
    defaultPrompt: lt(
      "/implement-spec\n请读取 spec.md 与 tickets 任务图，沿 ready frontier 并行调度 subagents 实现整包特性。",
      "/implement-spec\nRead the spec and ticket task graph, orchestrate parallel implementer subagents across the ready frontier, and close with /code-review.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /implement-spec",
      "▶ Run /implement-spec in current chat",
    ),
    secondaryAction: {
      kind: "open_board",
      label: lt("切到看板观察进度", "Watch progress on Board"),
    },
    tertiaryAction: {
      kind: "open_graph",
      label: lt("切到图谱看任务图", "View task graph"),
    },
  },
  "code-review": {
    id: "code-review",
    cmd: "/code-review",
    skillName: "/code-review",
    tagline: lt(
      "Standards + Spec review 双轴并行审查代码变更",
      "Two-axis parallel review: Standards + Spec review since a fixed point",
    ),
    phase: lt("3.5 · 质量审查", "3.5 · Quality Review"),
    desc: lt(
      "针对指定起点（commit、branch、tag 或 merge-base）派出两个隔离的并行 subagent 开展 Standards + Spec review：Standards 对照仓库规范与代码异味，Spec 核对是否忠实实现原 issue / spec。",
      "Review changes since a fixed point (commit, branch, tag, or merge-base) along two axes in parallel fresh-context subagents: Standards (repo coding standards + smell baseline) and Spec (faithful match to originating issue/spec).",
    ),
    when: lt(
      "单卡收尾、集成分支合入前或评审任意分支 diff 时",
      "Reviewing a branch, PR, or work-in-progress diff against a fixed point",
    ),
    contextAdvice: lt(
      "当前对话直接执行（/implement 结束也会自动运行）",
      "Runs directly in the current session (also invoked automatically by /implement)",
    ),
    files: lt(
      "只读审查 git diff 并输出并列报告",
      "Read-only diff review + side-by-side Standards & Spec report",
    ),
    defaultPrompt: lt(
      "/code-review\n请按 Standards + Spec review 双轴并行审查当前分支相对基准点的变更。",
      "/code-review\nRun a parallel Standards + Spec review of the changes on this branch since the merge-base.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /code-review",
      "▶ Run /code-review in current chat",
    ),
    secondaryAction: {
      kind: "run_skill",
      label: lt("用 /pr 生成 PR 正文", "Draft PR with /pr"),
      skill: "/pr",
    },
    tertiaryAction: {
      kind: "open_board",
      label: lt("查看看板卡片", "View cards on Board"),
    },
  },
  pr: {
    id: "pr",
    cmd: "/pr",
    skillName: "/pr",
    tagline: lt(
      "生成 PR body：最小可视化 Summary、Before/After Evidence 与 Merge Danger",
      "Write a concise PR body: Summary visual, Before/After Evidence, Merge Danger",
    ),
    phase: lt("3.5 · 提交 PR", "3.5 · Pull Request"),
    desc: lt(
      "按模板生成清晰易审的 PR 正文：用最小视图（伪代码、调用树、diff 或 Mermaid）展示改动 Summary，附带 Before/After 实测 Evidence，并用 GLOSSARY.md 术语给出 Merge Danger（one-way / two-way door 与 Blast Radius）。",
      "Use when writing a PR body: pick the smallest visual that makes the key point clear (pseudocode, call tree, diff, Mermaid), attach before/after Evidence, and assess Merge Danger (one-way vs two-way door and Blast Radius) using GLOSSARY.md terminology.",
    ),
    when: lt(
      "准备发起或更新 Pull Request 时",
      "When opening or updating a Pull Request",
    ),
    contextAdvice: lt(
      "由模型按需触发或在当前会话直接生成",
      "Model-invoked or explicitly run in the current session",
    ),
    files: lt(
      "结构化 PR 正文（Summary / Evidence / Merge Danger）",
      "Structured PR body (Summary / Evidence / Merge Danger)",
    ),
    defaultPrompt: lt(
      "/pr\n请按 /pr 模板为当前分支变更编写 PR body（含最小视图、Before/After Evidence 与 Merge Danger）。",
      "/pr\nWrite the PR body for this branch with a minimal Summary visual, Before/After Evidence, and Merge Danger.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /pr",
      "▶ Run /pr in current chat",
    ),
    secondaryAction: {
      kind: "run_skill",
      label: lt("先跑 /code-review", "Run /code-review first"),
      skill: "/code-review",
    },
    tertiaryAction: {
      kind: "open_board",
      label: lt("去看板核对交付", "Open Board"),
    },
  },
  retro: {
    id: "retro",
    cmd: "/retro",
    skillName: "/retro",
    tagline: lt(
      "复盘会话以升级 agent 环境：navigation 指针、checks 与 coding standards",
      "Session retrospective to upgrade agent environment, checks, and standards",
    ),
    phase: lt("4 · 闭环改进环境", "4 · Close the Loop"),
    desc: lt(
      "不直接改业务代码，而是针对本轮会话暴露的问题改进 agent 操作环境（navigation 指针、automated checks、供 /code-review 执行的 coding standards、steering files），让下一轮构建起点更高。",
      "Conduct a retrospective on a coding session: inspect navigation pointers, automated checks, coding standards (for review), steering files, and tool economy so the next build starts from a better agent environment.",
    ),
    when: lt(
      "一次特性开发或修 Bug 收尾时（尤其经历卡顿或返工后）",
      "After finishing a feature build or bug fix—especially if the session hit friction",
    ),
    contextAdvice: lt(
      "趁当前会话尚未 /clear 时运行效果最佳",
      "Run in the same session before /clear (or point it at a past session log)",
    ),
    files: lt(
      "CLAUDE.md / AGENTS.md、CODING_STANDARDS.md、自动化校验",
      "CLAUDE.md / AGENTS.md, CODING_STANDARDS.md, automated checks",
    ),
    defaultPrompt: lt(
      "/retro\n请复盘这轮会话：哪些摩擦或易犯错可以固化成 automated checks、navigation 指针或 coding standards？",
      "/retro\nRun a retrospective on this session: what checks, navigation pointers, or coding standards should we upgrade?",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /retro",
      "▶ Run /retro in current chat",
    ),
    secondaryAction: {
      kind: "open_documents",
      label: lt("查看资料库规范", "View docs & standards"),
    },
    tertiaryAction: {
      kind: "run_skill",
      label: lt("开启下一轮 /grill-with-docs", "Start next /grill-with-docs"),
      skill: "/grill-with-docs",
    },
  },
  "ask-matt": {
    id: "ask-matt",
    cmd: "/ask-matt",
    skillName: "/ask-matt",
    tagline: lt(
      "技能路由器：不确定该走哪条流或如何切换上下文边界时问它",
      "Skill router: ask which flow, skill, or phase boundary fits your situation",
    ),
    phase: lt("Router", "Router"),
    desc: lt(
      "描述你当前手头的局面，它会对照 main flow、on-ramps、standalone 技能、底层词汇以及阶段边界策略（Continue / /clear / /handoff / Subagent / /compact）给出明确建议。",
      "Ask which skill or flow fits your situation. A router over the main flow, on-ramps, standalone skills, vocabulary layers, and phase-boundary choices (Continue, /clear, /handoff, Subagent, /compact).",
    ),
    when: lt(
      "任何不确定下一步该用哪个 skill 或是否清上下文的时候",
      "Whenever unsure which skill to run next or how to manage context boundaries",
    ),
    contextAdvice: lt(
      "当前对话直接提问",
      "Ask directly in the current conversation",
    ),
    files: lt("只读路由建议", "Read-only routing advice"),
    defaultPrompt: lt(
      "/ask-matt\n我现在手头的情况是……，下一步应该运行哪个 skill，上下文窗口该如何处理？",
      "/ask-matt\nHere is my current situation: ... Which skill and phase-boundary choice fits best?",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /ask-matt",
      "▶ Run /ask-matt in current chat",
    ),
    secondaryAction: {
      kind: "new_chat",
      label: lt("在新对话提问", "Ask in new chat"),
    },
    tertiaryAction: {
      kind: "run_skill",
      label: lt("查看仓库初始化", "Check repo setup"),
      skill: "/setup-matt-pocock-skills",
    },
  },
  "domain-modeling": {
    id: "domain-modeling",
    cmd: "/domain-modeling",
    skillName: "/domain-modeling",
    tagline: lt(
      "主动打磨领域模型，维护 GLOSSARY.md 与架构决策 ADR",
      "Actively build and sharpen GLOSSARY.md and ADRs as domain decisions crystallise",
    ),
    phase: lt("Vocabulary underneath", "Vocabulary Underneath"),
    desc: lt(
      "主动构建并打磨领域模型：对照 GLOSSARY.md 识别术语冲突、澄清模糊或过载概念、用具体边缘场景压测关系边界，并在决策确立时更新 GLOSSARY.md 与 docs/adr/NNNN-*.md。",
      "Actively build and sharpen the project's domain model: challenge terms against GLOSSARY.md, sharpen overloaded language, probe edge-case scenarios, and record architecture decisions in docs/adr/NNNN-*.md.",
    ),
    when: lt(
      "讨论业务领域术语、编写或修订 GLOSSARY.md 或记录 ADR 时",
      "When discussing codebase terminology, writing or editing GLOSSARY.md, or recording an ADR",
    ),
    contextAdvice: lt(
      "随 /grill-with-docs 自动联合触发，也可随时单独调用",
      "Engaged automatically during /grill-with-docs or invoked directly anytime",
    ),
    files: lt(
      "GLOSSARY.md（或 GLOSSARY-MAP.md）、docs/adr/NNNN-*.md",
      "GLOSSARY.md (or GLOSSARY-MAP.md), docs/adr/NNNN-*.md",
    ),
    defaultPrompt: lt(
      "/domain-modeling\n请对照 GLOSSARY.md 梳理当前核心领域术语，并用具体边缘场景核验关键决策与 ADR。",
      "/domain-modeling\nReview our domain terminology against GLOSSARY.md, test boundaries with concrete scenarios, and record any ADRs.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /domain-modeling",
      "▶ Run /domain-modeling in current chat",
    ),
    secondaryAction: {
      kind: "open_documents",
      label: lt("去资料库看术语", "View glossary in Docs"),
    },
    tertiaryAction: {
      kind: "run_skill",
      label: lt("结合 /grill-with-docs", "Combine with /grill-with-docs"),
      skill: "/grill-with-docs",
    },
  },
  "codebase-design": {
    id: "codebase-design",
    cmd: "/codebase-design",
    skillName: "/codebase-design",
    tagline: lt(
      "深模块（deep modules）与测试 seams 的共享设计词汇",
      "Shared vocabulary for deep modules, interfaces, and test seams",
    ),
    phase: lt("Vocabulary underneath", "Vocabulary Underneath"),
    desc: lt(
      "统一深模块设计词汇（大量行为收敛在小接口之后并落在干净 seam 处）：严格使用 module、interface、implementation、depth、seam、adapter、leverage、locality 评估模块设计与可测试性。",
      "Shared vocabulary for designing deep modules (lots of behaviour behind a small interface at a clean seam): module, interface, implementation, depth, seam, adapter, leverage, locality.",
    ),
    when: lt(
      "设计或改进模块 interface、决定测试 seam 位置或评估深浅度时",
      "When designing or improving a module's interface, deciding where a seam goes, or reviewing depth",
    ),
    contextAdvice: lt(
      "贯穿 /tdd 与 /improve-codebase-architecture 底层共用",
      "Shared vocabulary referenced by /tdd and /improve-codebase-architecture",
    ),
    files: lt("架构设计词汇参考", "Architecture design vocabulary"),
    defaultPrompt: lt(
      "/codebase-design\n请从 deep modules、interface 与 seams 角度评估当前模块的拆分与可测试性。",
      "/codebase-design\nEvaluate this module design using deep-module, interface, and seam principles.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /codebase-design",
      "▶ Run /codebase-design in current chat",
    ),
    secondaryAction: {
      kind: "run_skill",
      label: lt("运行架构体检", "Scan architecture"),
      skill: "/improve-codebase-architecture",
    },
    tertiaryAction: {
      kind: "open_documents",
      label: lt("查看设计文档", "Open Documents"),
    },
  },
  "improve-arch": {
    id: "improve-arch",
    cmd: "/improve-codebase-architecture",
    skillName: "/improve-codebase-architecture",
    tagline: lt(
      "扫描代码库寻找 deepening opportunities（可视化 HTML 报告）",
      "Scan codebase for deepening opportunities as a visual HTML report",
    ),
    phase: lt("Codebase health", "Codebase Health"),
    desc: lt(
      "结合 git 提交热区、GLOSSARY.md 与 /codebase-design 词汇扫描代码库，识别可整合加深的浅模块候选（deepening opportunities），输出带前后对照图的 HTML 报告，挑中候选后进入追问改造。",
      "Scan a codebase (prioritising recent hot spots) for deepening opportunities that turn shallow modules into deep ones using /codebase-design vocabulary and GLOSSARY.md, present a visual HTML report, then grill through whichever candidate you pick.",
    ),
    when: lt(
      "技术债治理、日常架构巡检或重构分散浅模块前",
      "Periodic codebase health upkeep or before refactoring tangled shallow modules",
    ),
    contextAdvice: lt(
      "独立会话扫描；选中候选后可直接送入 /grill-with-docs",
      "Run in a standalone session; feed a picked candidate into /grill-with-docs",
    ),
    files: lt(
      "$TMPDIR/architecture-review-*.html 独立报告",
      "Self-contained HTML report in $TMPDIR/architecture-review-*.html",
    ),
    defaultPrompt: lt(
      "/improve-codebase-architecture\n请结合近期提交热区与 /codebase-design 词汇扫描当前代码库中的 deepening opportunities。",
      "/improve-codebase-architecture\nScan recent hot spots in this codebase for deepening opportunities and build an HTML report.",
    ),
    primaryLabel: lt(
      "▶ 发给当前 Agent 运行 /improve-codebase-architecture",
      "▶ Run /improve-codebase-architecture in current chat",
    ),
    secondaryAction: {
      kind: "run_skill",
      label: lt("参考 /codebase-design", "See /codebase-design"),
      skill: "/codebase-design",
    },
    tertiaryAction: {
      kind: "run_skill",
      label: lt("送入 /grill-with-docs", "Take candidate to /grill-with-docs"),
      skill: "/grill-with-docs",
    },
  },
};

export const WORKFLOW_ROUTES: Readonly<Record<WorkflowRouteId, WorkflowRouteDefinition>> = {
  init: {
    id: "init",
    firstNode: "setup",
    badge: lt("场景 0 · 安装后第一步", "Route 0 · First-time Setup"),
    title: lt("仓库初始化", "Repository Setup"),
    shortDesc: lt(
      "新接入项目还没配置 issue tracker 与文档布局",
      "Repo has not configured its issue tracker or domain docs yet",
    ),
    flowTitle: lt(
      "首次安装初始化路线",
      "First-Time Repository Setup Route",
    ),
    flowDesc: lt(
      "每个仓库只需运行 1 次 /setup-matt-pocock-skills；配置完成后再从右侧 3 种业务场景选入口。",
      "Run /setup-matt-pocock-skills once per repo; afterward, enter one of the 3 engineering routes.",
    ),
    contextRule: lt(
      "📌 本步在当前对话直接完成，由 Agent 探索仓库现状并与你逐项确认配置。",
      "📌 Complete this step in the current conversation: the agent inspects your repo and confirms tracker, labels, and domain doc layout.",
    ),
    stages: [
      {
        group: lt("0. 初始化（当前必做）", "0. Setup (Required once)"),
        items: ["setup"],
      },
      {
        group: lt("1. 之后按需要选 1 个入口", "1. Then pick 1 entry"),
        stack: ["grill-with-docs", "wayfinder", "triage"],
        muted: true,
      },
      {
        group: lt("2. Spec & Tickets", "2. Spec & Tickets"),
        items: ["to-spec", "to-tickets"],
        muted: true,
      },
      {
        group: lt("3. Taskfold 执行与收尾", "3. Taskfold Execution & Close"),
        items: ["board", "implement", "retro"],
        muted: true,
      },
    ],
  },
  clear_goal: {
    id: "clear_goal",
    firstNode: "grill-with-docs",
    badge: lt("场景 1 · Main flow", "Route 1 · Main Flow"),
    title: lt("目标明确清晰", "Clear, Scoped Goal"),
    shortDesc: lt(
      "常规新需求，说得清要做什么，需要对齐边界与文档",
      "Well-scoped feature idea ready for interview, spec, and tickets",
    ),
    flowTitle: lt(
      "Main Flow：/grill-with-docs → /to-spec → /to-tickets → 开发与闭环",
      "Main Flow: /grill-with-docs → /to-spec → /to-tickets → Build & Retro",
    ),
    flowDesc: lt(
      "先用 /grill-with-docs 对齐细节并沉淀 GLOSSARY.md/ADR，小改动可直通 /implement；跨会话大改动走完整拆分进 Taskfold。",
      "Align details and docs via /grill-with-docs (or prototype a question), synthesize a spec and tracer-bullet tickets, then work the Taskfold Frontier.",
    ),
    contextRule: lt(
      "✂ 上下文边界：/grill-with-docs → /to-spec → /to-tickets 保持同一对话不清空；从看板领每张票时开新对话 (/clear)。",
      "✂ Context hygiene: keep /grill-with-docs → /to-spec → /to-tickets in one unbroken session; /clear or use a fresh chat per ticket.",
    ),
    stages: [
      {
        group: lt("1. 对齐需求与文档", "1. Align Idea & Docs"),
        items: ["grill-with-docs"],
        side: {
          label: lt("拿不准手感？", "Need to test feel?"),
          node: "prototype",
        },
      },
      {
        group: lt("2. Spec & Tickets（小改动可跳过）", "2. Spec & Tickets (skip for small edits)"),
        items: ["to-spec", "to-tickets"],
        milestone: lt("目标明确", "Clear goal"),
      },
      {
        group: lt("3. Taskfold 看板 & 开发", "3. Taskfold Board & Build"),
        items: ["board", "implement"],
        alt: "implement-spec",
        highlightBox: true,
      },
      {
        group: lt("4. Review & Retro", "4. Review & Retro"),
        items: ["code-review", "pr", "retro"],
      },
    ],
  },
  foggy_goal: {
    id: "foggy_goal",
    firstNode: "wayfinder",
    badge: lt("场景 2 · Wayfinder", "Route 2 · Wayfinder"),
    title: lt("目标大而模糊", "Huge & Foggy Goal"),
    shortDesc: lt(
      "新项目或超大工程，一个上下文根本装不下",
      "Greenfield or multi-session effort shrouded in fog",
    ),
    flowTitle: lt(
      "探索路线：/wayfinder → {探索工具} → 目标明确 → /to-spec → /to-tickets → 落地",
      "Exploration Route: /wayfinder → {Tools} → Clear Goal → /to-spec → /to-tickets → Ship",
    ),
    flowDesc: lt(
      "先用 /wayfinder 建 shared map 与 decision tickets，借助原型/调研/追问/建模把迷雾推开，目标明确后再汇入 /to-spec 与看板。",
      "Chart a shared map of decision tickets with /wayfinder, use prototype/research/grilling/domain-modeling to clear the fog, then collapse into /to-spec and tickets.",
    ),
    contextRule: lt(
      "✂ 上下文边界：每张 decision ticket 可独立开窗解决；map 清晰并做完 /to-tickets 拆票后，再按 Frontier 并行或单卡实施。",
      "✂ Context boundary: resolve each decision ticket in its own window; once the map clears, merge at /to-spec and /to-tickets before Frontier dispatch.",
    ),
    stages: [
      {
        group: lt("1. 绘制探索地图", "1. Chart Shared Map"),
        items: ["wayfinder"],
      },
      {
        group: lt("探索工具（按需调用）", "Exploration Tools (as needed)"),
        stack: ["prototype", "research", "grilling", "domain-modeling"],
      },
      {
        group: lt("2. 目标明确 → Spec & 拆票", "2. Clear Goal → Spec & Tickets"),
        items: ["to-spec", "to-tickets"],
        milestone: lt("目标明确", "Clear goal"),
      },
      {
        group: lt("3. Taskfold 看板 & 执行", "3. Taskfold Board & Execute"),
        items: ["board", "implement-spec"],
        alt: "implement",
        highlightBox: true,
      },
      {
        group: lt("4. Review & Retro", "4. Review & Retro"),
        items: ["code-review", "pr", "retro"],
      },
    ],
  },
  bug_triage: {
    id: "bug_triage",
    firstNode: "diagnosing-bugs",
    badge: lt("场景 3 · On-ramps", "Route 3 · On-Ramps"),
    title: lt("Bug / 外部 Issue", "Bug / Incoming Issue"),
    shortDesc: lt(
      "线上故障排查，或处理他人提的 Issue / PR",
      "Hard bug diagnosis or triaging external issues and PRs",
    ),
    flowTitle: lt(
      "问题修复 / 分诊路线：/diagnosing-bugs 或 /triage → Taskfold → /retro",
      "On-Ramp Route: /diagnosing-bugs or /triage → Taskfold → /retro",
    ),
    flowDesc: lt(
      "硬 Bug 先用 /diagnosing-bugs 锁定最小复现；外部需求池用 /triage 分诊标为 ready-for-agent，之后进看板实施与复盘。",
      "Build a tight red feedback loop with /diagnosing-bugs for hard bugs, or use /triage to turn raw external issues/PRs into ready-for-agent briefs.",
    ),
    contextRule: lt(
      "📌 自己通过 /to-tickets 拆出来的票不要再跑 /triage；修完大 Bug 建议立刻在同一会话跑 /retro 补防呆检查。",
      "📌 Do NOT triage tickets produced by /to-tickets; after fixing a hard bug, run /retro in the same session to lock in preventive checks.",
    ),
    stages: [
      {
        group: lt("1. 诊断或分诊", "1. Diagnose or Triage"),
        items: ["diagnosing-bugs"],
        alt: "triage",
      },
      {
        group: lt("2. 进看板领单实施", "2. Pick & Implement on Board"),
        items: ["board", "implement"],
        highlightBox: true,
      },
      {
        group: lt("3. 审查与补防呆检查", "3. Review & Retro"),
        items: ["code-review", "retro"],
      },
    ],
  },
};

const TEXT = {
  noEnv: lt(
    "尚未完成当前工作区环境检测（可点击右上角刷新）。",
    "Workspace environment check has not run yet (click Refresh).",
  ),
  skillReady: (cmd: string) =>
    lt(
      `全局技能 ${cmd} 已安装`,
      `Global skill ${cmd} is installed`,
    ),
  skillMissing: (cmd: string, agentsDirPath: string) =>
    lt(
      `未在 ${agentsDirPath} 检测到 ${cmd}`,
      `Skill ${cmd} not found in ${agentsDirPath}`,
    ),
  trackerReady: (kind: string) =>
    lt(
      `已存在 docs/agents/issue-tracker.md (${kind})`,
      `Found docs/agents/issue-tracker.md (${kind})`,
    ),
  trackerMissing: lt(
    "尚未检测到 docs/agents/issue-tracker.md，建议先运行 /setup-matt-pocock-skills",
    "Missing docs/agents/issue-tracker.md; run /setup-matt-pocock-skills first",
  ),
} as const;

export function resolveWorkflowLocale(locale?: string | null): WorkflowLocale {
  return locale === "zh-CN" ? "zh-CN" : "en";
}

export function pickLocalizedText(
  text: WorkflowLocalizedText,
  locale: WorkflowLocale,
): string {
  return text[locale];
}

export function isWorkflowNodeId(value: string): value is WorkflowNodeId {
  return Object.hasOwn(WORKFLOW_NODES, value);
}

export function isWorkflowRouteId(value: string): value is WorkflowRouteId {
  return Object.hasOwn(WORKFLOW_ROUTES, value);
}

export function resolveWorkflowNodeId(
  value: string,
  fallback: WorkflowNodeId = "setup",
): WorkflowNodeId {
  return isWorkflowNodeId(value) ? value : fallback;
}

function stageContainsNode(stage: WorkflowRouteStage, nodeId: WorkflowNodeId): boolean {
  return Boolean(
    stage.items?.includes(nodeId) ||
      stage.stack?.includes(nodeId) ||
      stage.alt === nodeId ||
      stage.side?.node === nodeId,
  );
}

/**
 * 判断指定情景路由的流程图阶段中是否包含目标节点。
 */
export function routeContainsNode(
  routeId: WorkflowRouteId,
  nodeId: WorkflowNodeId,
): boolean {
  return WORKFLOW_ROUTES[routeId].stages.some((stage) => stageContainsNode(stage, nodeId));
}

/**
 * 查找包含目标节点的最佳情景路由：若当前路由已包含则保留当前路由，否则优先匹配非弱化（non-muted）阶段。
 */
export function findRouteContainingNode(
  nodeId: WorkflowNodeId,
  currentRouteId?: WorkflowRouteId,
): WorkflowRouteId | undefined {
  if (currentRouteId && isWorkflowRouteId(currentRouteId) && routeContainsNode(currentRouteId, nodeId)) {
    return currentRouteId;
  }
  for (const routeId of WORKFLOW_ROUTE_ORDER) {
    if (WORKFLOW_ROUTES[routeId].stages.some((stage) => !stage.muted && stageContainsNode(stage, nodeId))) {
      return routeId;
    }
  }
  for (const routeId of WORKFLOW_ROUTE_ORDER) {
    if (routeContainsNode(routeId, nodeId)) {
      return routeId;
    }
  }
  return undefined;
}

/**
 * 将单个流程节点解析为指定语言的展平视图模型，便于面板渲染。
 */
export function getWorkflowNodeCopy(
  nodeId: WorkflowNodeId,
  locale: WorkflowLocale,
): WorkflowLocalizedNode {
  const node = WORKFLOW_NODES[nodeId];
  return {
    id: node.id,
    cmd: node.cmd,
    skillName: node.skillName,
    tagline: pickLocalizedText(node.tagline, locale),
    phase: pickLocalizedText(node.phase, locale),
    desc: pickLocalizedText(node.desc, locale),
    when: pickLocalizedText(node.when, locale),
    contextAdvice: pickLocalizedText(node.contextAdvice, locale),
    files: pickLocalizedText(node.files, locale),
    defaultPrompt: pickLocalizedText(node.defaultPrompt, locale),
    primaryLabel: pickLocalizedText(node.primaryLabel, locale),
    secondaryAction: {
      kind: node.secondaryAction.kind,
      label: pickLocalizedText(node.secondaryAction.label, locale),
      ...(node.secondaryAction.skill ? { skill: node.secondaryAction.skill } : {}),
    },
    ...(node.tertiaryAction
      ? {
          tertiaryAction: {
            kind: node.tertiaryAction.kind,
            label: pickLocalizedText(node.tertiaryAction.label, locale),
            ...(node.tertiaryAction.skill ? { skill: node.tertiaryAction.skill } : {}),
          },
        }
      : {}),
  };
}

function isSkillInstalled(env: WorkflowEnvReport, skillFolderName: string): boolean {
  if (env.globalSkills.missingSkills.includes(skillFolderName)) {
    return false;
  }
  if (env.globalSkills.installedSkills.length > 0) {
    return env.globalSkills.installedSkills.includes(skillFolderName);
  }
  return (
    env.globalSkills.installedCount > 0 &&
    env.globalSkills.installedCount >= env.globalSkills.totalExpected
  );
}

function formatTrackerKind(
  trackerKind: WorkflowEnvReport["repo"]["trackerKind"],
  locale: WorkflowLocale,
): string {
  switch (trackerKind) {
    case "local":
      return "Local .scratch/";
    case "github":
      return "GitHub Issues";
    case "gitlab":
      return "GitLab Issues";
    case "custom":
      return locale === "zh-CN" ? "自定义 tracker" : "Custom tracker";
    default:
      return locale === "zh-CN" ? "未识别类型" : "Unspecified";
  }
}

function skillFolderForNode(nodeId: WorkflowNodeId): string | undefined {
  const skillName = WORKFLOW_NODES[nodeId].skillName;
  if (!skillName.startsWith("/")) {
    return undefined;
  }
  return skillName.slice(1);
}

function checkSkillPresence(
  nodeId: WorkflowNodeId,
  env: WorkflowEnvReport,
  locale: WorkflowLocale,
): WorkflowNodeCheck | null {
  const folder = skillFolderForNode(nodeId);
  if (!folder) {
    return null;
  }
  const ok = isSkillInstalled(env, folder);
  const cmd = WORKFLOW_NODES[nodeId].cmd;
  return {
    ok,
    text: pickLocalizedText(
      ok ? TEXT.skillReady(cmd) : TEXT.skillMissing(cmd, env.globalSkills.agentsDirPath),
      locale,
    ),
  };
}

function formatFeatureList(features: readonly WorkflowScratchFeatureSummary[]): string {
  const names = features.slice(0, 3).map((item) => item.feature);
  return features.length > 3 ? `${names.join(", ")} +${features.length - 3}` : names.join(", ");
}

/**
 * 基于环境探测报告与实时看板状态为指定流程节点生成自检项（`ok` + 双语文案）。
 */
export function computeChecksForNode(
  nodeId: WorkflowNodeId | string,
  env: WorkflowEnvReport | null | undefined,
  locale: WorkflowLocale,
  pulse?: WorkflowBoardPulse | null,
): WorkflowNodeCheck[] {
  if (!isWorkflowNodeId(nodeId)) {
    return [];
  }
  const pick = (text: WorkflowLocalizedText) => pickLocalizedText(text, locale);
  const liveCheck = computeLiveBoardCheckForNode(nodeId, pulse, locale);
  if (!env) {
    return liveCheck
      ? [liveCheck, { ok: false, text: pick(TEXT.noEnv) }]
      : [{ ok: false, text: pick(TEXT.noEnv) }];
  }

  const { globalSkills, repo, scratch } = env;
  const specFeatures = scratch.features.filter((feature) => feature.hasSpec);
  const mapFeatures = scratch.features.filter((feature) => feature.hasMap);
  const trackerLabel = formatTrackerKind(repo.trackerKind, locale);
  const appendLive = (checks: WorkflowNodeCheck[]): WorkflowNodeCheck[] =>
    liveCheck ? [liveCheck, ...checks] : checks;

  switch (nodeId) {
    case "setup": {
      const allGlobalOk =
        globalSkills.totalExpected > 0 &&
        globalSkills.installedCount >= globalSkills.totalExpected &&
        globalSkills.missingSkills.length === 0;
      const missingCount = Math.max(
        globalSkills.missingSkills.length,
        globalSkills.totalExpected - globalSkills.installedCount,
      );
      const checks: WorkflowNodeCheck[] = [
        {
          ok: allGlobalOk,
          text: allGlobalOk
            ? pick(
                lt(
                  `全局 ${globalSkills.agentsDirPath} 已安装 ${globalSkills.installedCount}/${globalSkills.totalExpected} 个 mattpocock/skills`,
                  `Global ${globalSkills.agentsDirPath} has ${globalSkills.installedCount}/${globalSkills.totalExpected} mattpocock/skills installed`,
                ),
              )
            : pick(
                lt(
                  `全局技能缺少 ${missingCount} 个（已安装 ${globalSkills.installedCount}/${globalSkills.totalExpected}）`,
                  `Missing ${missingCount} global skills (${globalSkills.installedCount}/${globalSkills.totalExpected} installed)`,
                ),
              ),
        },
        {
          ok: repo.hasDocsAgentsTracker,
          text: repo.hasDocsAgentsTracker
            ? pick(TEXT.trackerReady(trackerLabel))
            : pick(lt("未检测到 docs/agents/issue-tracker.md", "Missing docs/agents/issue-tracker.md")),
        },
        {
          ok: repo.hasDocsAgentsDomain && repo.hasGlossary,
          text:
            repo.hasDocsAgentsDomain && repo.hasGlossary
              ? pick(
                  lt(
                    "已存在 docs/agents/domain.md 与 GLOSSARY.md",
                    "Found docs/agents/domain.md and GLOSSARY.md",
                  ),
                )
              : pick(
                  lt(
                    `尚未完整配置 domain docs（domain.md: ${repo.hasDocsAgentsDomain ? "✓" : "缺"} · GLOSSARY.md: ${repo.hasGlossary ? "✓" : "缺"}）`,
                    `Domain docs incomplete (domain.md: ${repo.hasDocsAgentsDomain ? "ok" : "missing"}, GLOSSARY.md: ${repo.hasGlossary ? "ok" : "missing"})`,
                  ),
                ),
        },
      ];
      if (repo.hasDocsAgentsTriageLabels) {
        checks.push({
          ok: true,
          text: pick(
            lt(
              "已配置 docs/agents/triage-labels.md",
              "Configured docs/agents/triage-labels.md",
            ),
          ),
        });
      }
      return checks;
    }

    case "grill-with-docs": {
      const checks: WorkflowNodeCheck[] = [
        {
          ok: repo.hasDocsAgentsTracker,
          text: repo.hasDocsAgentsTracker
            ? pick(
                lt(
                  `工作区初始化已就绪（${trackerLabel}），可直接开始追问`,
                  `Repo setup ready (${trackerLabel}); ready for interview`,
                ),
              )
            : pick(TEXT.trackerMissing),
        },
        {
          ok: repo.hasGlossary,
          text: repo.hasGlossary
            ? pick(
                lt(
                  "已存在 GLOSSARY.md，将在追问中持续校验并更新",
                  "GLOSSARY.md present; terms will be checked and updated during interview",
                ),
              )
            : pick(
                lt(
                  "尚未建立 GLOSSARY.md，追问确立首个术语时将自动创建",
                  "GLOSSARY.md not yet created; will be created lazily on first settled term",
                ),
              ),
        },
      ];
      if (scratch.featureCount > 0) {
        checks.push({
          ok: true,
          text: pick(
            lt(
              `当前有 ${scratch.featureCount} 个 .scratch/ 特性；规划新需求可直接启动`,
              `${scratch.featureCount} .scratch/ feature(s) active; safe to start another feature`,
            ),
          ),
        });
      }
      return checks;
    }

    case "wayfinder": {
      return [
        {
          ok: repo.hasDocsAgentsTracker,
          text: repo.hasDocsAgentsTracker
            ? pick(TEXT.trackerReady(trackerLabel))
            : pick(TEXT.trackerMissing),
        },
        {
          ok: true,
          text:
            mapFeatures.length > 0
              ? pick(
                  lt(
                    `已存在 shared map：${formatFeatureList(mapFeatures)}`,
                    `Existing shared map(s): ${formatFeatureList(mapFeatures)}`,
                  ),
                )
              : pick(
                  lt(
                    "当前尚无 map.md，适合超大或模糊项目由此建立 shared map",
                    "No map.md yet; ready to chart a shared map for large foggy work",
                  ),
                ),
        },
      ];
    }

    case "diagnosing-bugs": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      checks.push({
        ok: Boolean(env.workspacePath),
        text: env.workspacePath
          ? pick(
              lt(
                `工作区 ${env.workspacePath} 可随时构建最小红测循环`,
                `Ready to build a tight red feedback loop in ${env.workspacePath}`,
              ),
            )
          : pick(
              lt(
                "尚未绑定本地工作区目录，请先在项目或宿主中打开仓库",
                "No local workspace path bound; open a repository workspace first",
              ),
            ),
      });
      if (repo.hasGlossary) {
        checks.push({
          ok: true,
          text: pick(
            lt(
              "已检测到 GLOSSARY.md，排错前可先对齐模块概念",
              "GLOSSARY.md available for module mental model alignment",
            ),
          ),
        });
      }
      return checks;
    }

    case "triage": {
      return appendLive([
        {
          ok: repo.hasDocsAgentsTracker && repo.hasDocsAgentsTriageLabels,
          text:
            repo.hasDocsAgentsTracker && repo.hasDocsAgentsTriageLabels
              ? pick(
                  lt(
                    `分诊配置已就绪（${trackerLabel} + triage-labels.md）`,
                    `Triage config ready (${trackerLabel} + triage-labels.md)`,
                  ),
                )
              : pick(
                  lt(
                    "尚未完成 triage-labels.md 或 tracker 初始化，建议先运行 /setup-matt-pocock-skills",
                    "Missing triage-labels.md or tracker setup; run /setup-matt-pocock-skills first",
                  ),
                ),
        },
        {
          ok: true,
          text:
            scratch.totalIssues > 0
              ? pick(
                  lt(
                    `本地 .scratch/ 现有 ${scratch.totalIssues} 张票（${scratch.frontierCount} 可领，/to-tickets 产出的票无需再分诊）`,
                    `${scratch.totalIssues} local .scratch/ ticket(s) (${scratch.frontierCount} frontier; do not triage /to-tickets output)`,
                  ),
                )
              : pick(
                  lt(
                    "本地 .scratch/ 暂无待分诊卡片，可直接处理外部 Issue / PR",
                    "No local .scratch/ issues queued; ready to triage external issues or PRs",
                  ),
                ),
        },
      ]);
    }

    case "to-spec": {
      return [
        {
          ok: repo.hasDocsAgentsTracker,
          text: repo.hasDocsAgentsTracker
            ? pick(TEXT.trackerReady(trackerLabel))
            : pick(TEXT.trackerMissing),
        },
        {
          ok: specFeatures.length > 0 || repo.hasDocsAgentsTracker,
          text:
            specFeatures.length > 0
              ? pick(
                  lt(
                    `已存在 spec.md：${formatFeatureList(specFeatures)}`,
                    `Existing spec.md: ${formatFeatureList(specFeatures)}`,
                  ),
                )
              : repo.hasDocsAgentsTracker
                ? pick(
                    lt(
                      "在当前对齐对话收敛后即可直接合成 spec.md",
                      "Ready to synthesize spec.md once the current interview converges",
                    ),
                  )
                : pick(
                    lt(
                      "需先初始化 issue tracker 以确定 spec 落盘位置",
                      "Configure issue tracker first so /to-spec knows where to publish",
                    ),
                  ),
        },
      ];
    }

    case "to-tickets": {
      const hasSpecOrIssues = specFeatures.length > 0 || scratch.totalIssues > 0;
      return [
        {
          ok: repo.hasDocsAgentsTracker,
          text: repo.hasDocsAgentsTracker
            ? pick(TEXT.trackerReady(trackerLabel))
            : pick(TEXT.trackerMissing),
        },
        {
          ok: hasSpecOrIssues,
          text:
            scratch.totalIssues > 0
              ? pick(
                  lt(
                    `已拆出 ${scratch.totalIssues} 张 tickets（可领 Frontier: ${scratch.frontierCount}）`,
                    `${scratch.totalIssues} tickets split (Frontier ready: ${scratch.frontierCount})`,
                  ),
                )
              : specFeatures.length > 0
                ? pick(
                    lt(
                      `已检测到 spec.md（${formatFeatureList(specFeatures)}），可立即拆分为 tracer-bullet tickets`,
                      `Detected spec.md (${formatFeatureList(specFeatures)}); ready to split into tracer-bullet tickets`,
                    ),
                  )
                : pick(
                    lt(
                      "尚未检测到 spec.md 或 tickets；建议先运行 /to-spec",
                      "No spec.md or tickets found yet; run /to-spec first",
                    ),
                  ),
        },
      ];
    }

    case "board": {
      const checks: WorkflowNodeCheck[] = [
        {
          ok: env.mcpConnected,
          text: env.mcpConnected
            ? pick(
                lt(
                  "Taskfold MCP / 看板桥接已连接",
                  "Taskfold MCP / board bridge connected",
                ),
              )
            : pick(
                lt(
                  "Taskfold MCP 服务未连接，仅展示静态指引",
                  "Taskfold MCP bridge disconnected",
                ),
              ),
        },
        {
          ok: scratch.totalIssues > 0 && (scratch.frontierCount > 0 || scratch.completedCount === scratch.totalIssues),
          text:
            scratch.totalIssues === 0
              ? pick(
                  lt(
                    "当前无 .scratch/ 任务票；执行 /to-tickets 后自动识别可领 Frontier",
                    "No .scratch/ tickets yet; run /to-tickets to populate the Frontier queue",
                  ),
                )
              : scratch.frontierCount > 0
                ? pick(
                    lt(
                      `Frontier 可领 (${scratch.frontierCount}) · 阻塞 (${scratch.blockedCount}) · 已完成 (${scratch.completedCount}/${scratch.totalIssues})`,
                      `Frontier ready (${scratch.frontierCount}) · blocked (${scratch.blockedCount}) · done (${scratch.completedCount}/${scratch.totalIssues})`,
                    ),
                  )
                : scratch.completedCount === scratch.totalIssues
                  ? pick(
                      lt(
                        `全部 ${scratch.totalIssues} 张 tickets 已完成`,
                        `All ${scratch.totalIssues} tickets completed`,
                      ),
                    )
                  : pick(
                      lt(
                        `当前无可领 Frontier（阻塞 ${scratch.blockedCount}，已完成 ${scratch.completedCount}/${scratch.totalIssues}）`,
                        `No unblocked Frontier right now (blocked: ${scratch.blockedCount}, done: ${scratch.completedCount}/${scratch.totalIssues})`,
                      ),
                    ),
        },
      ];
      if (scratch.features.length > 0) {
        checks.push({
          ok: true,
          text: pick(
            lt(
              `活跃特性：${formatFeatureList(scratch.features)}`,
              `Active feature(s): ${formatFeatureList(scratch.features)}`,
            ),
          ),
        });
      }
      return appendLive(checks);
    }

    case "implement": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      checks.push({
        ok:
          (pulse?.activeCardCount ?? 0) > 0
            ? (pulse!.frontierCount > 0 || pulse!.startedCount > 0)
            : scratch.frontierCount > 0 || scratch.totalIssues === 0,
        text:
          scratch.frontierCount > 0
            ? pick(
                lt(
                  `当前有 ${scratch.frontierCount} 张无阻塞 Frontier 卡片可直接领取`,
                  `${scratch.frontierCount} unblocked Frontier ticket(s) ready to implement`,
                ),
              )
            : scratch.totalIssues > 0
              ? pick(
                  lt(
                    `当前无可执行 Frontier（阻塞 ${scratch.blockedCount}，已完成 ${scratch.completedCount}/${scratch.totalIssues}）`,
                    `No eligible Frontier tickets (blocked: ${scratch.blockedCount}, done: ${scratch.completedCount}/${scratch.totalIssues})`,
                  ),
                )
              : pick(
                  lt(
                    "未拆票的小改动也可直接从当前会话进入 /implement",
                    "Small scoped changes can run /implement directly without splitting tickets",
                  ),
                ),
      });
      return appendLive(checks);
    }

    case "implement-spec": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      const hasReadySpecTickets = specFeatures.some((feature) => feature.issueCount > 0) || scratch.totalIssues > 0;
      checks.push({
        ok:
          (pulse?.activeCardCount ?? 0) > 0
            ? pulse!.frontierCount > 1
            : hasReadySpecTickets && scratch.frontierCount > 0,
        text:
          scratch.frontierCount > 0
            ? pick(
                lt(
                  `当前有 ${scratch.frontierCount} 张无阻塞 tickets 可按 task graph 并行调度`,
                  `${scratch.frontierCount} unblocked ticket(s) ready for parallel task-graph dispatch`,
                ),
              )
            : hasReadySpecTickets
              ? pick(
                  lt(
                    `已有 ${scratch.totalIssues} 张 tickets，当前无待并发 Frontier`,
                    `${scratch.totalIssues} ticket(s) present, but 0 unblocked Frontier tickets remain`,
                  ),
                )
              : pick(
                  lt(
                    "需要先产出 spec.md 与 .scratch/*/issues/*.md tickets",
                    "Requires spec.md and .scratch/*/issues/*.md tickets first",
                  ),
                ),
      });
      return appendLive(checks);
    }

    case "code-review": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      checks.push({
        ok: true,
        text:
          scratch.totalIssues > 0
            ? pick(
                lt(
                  `已有 ${scratch.completedCount}/${scratch.totalIssues} 张票完成，随时可对分支变更运行 Standards + Spec review`,
                  `${scratch.completedCount}/${scratch.totalIssues} tickets done; ready for Standards + Spec review`,
                ),
              )
            : pick(
                lt(
                  "随时可针对任意固定起点运行 Standards + Spec review",
                  "Ready anytime to run Standards + Spec review since a fixed point",
                ),
              ),
      });
      return appendLive(checks);
    }

    case "pr": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      checks.push({
        ok: true,
        text: repo.hasGlossary
          ? pick(
              lt(
                "已检测到 GLOSSARY.md，将使用领域术语生成 PR Summary 与 Merge Danger",
                "GLOSSARY.md found; PR Summary and Merge Danger will use domain terminology",
              ),
            )
          : pick(
              lt(
                "随时可按 Summary / Evidence / Merge Danger 模板生成 PR 正文",
                "Ready to draft PR body with Summary / Evidence / Merge Danger",
              ),
            ),
      });
      return checks;
    }

    case "retro": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      checks.push({
        ok: repo.hasDocsAgentsTracker,
        text: repo.hasDocsAgentsTracker
          ? pick(
              lt(
                "已初始化仓库规范，复盘改进可直接沉淀到 CLAUDE.md / AGENTS.md 与自动校验",
                "Repo initialized; retrospective improvements can update CLAUDE.md / AGENTS.md and checks",
              ),
            )
          : pick(
              lt(
                "完成本轮工作或修完 Bug 后可随时运行 /retro",
                "Run /retro after completing a build or hard bug fix",
              ),
            ),
      });
      return checks;
    }

    case "domain-modeling": {
      return [
        {
          ok: repo.hasGlossary,
          text: repo.hasGlossary
            ? pick(lt("已检测到 GLOSSARY.md", "GLOSSARY.md detected"))
            : pick(
                lt(
                  "尚未创建 GLOSSARY.md（首个领域术语确立时创建）",
                  "GLOSSARY.md not yet created (created lazily on first term)",
                ),
              ),
        },
        {
          ok: repo.hasAdrDir,
          text: repo.hasAdrDir
            ? pick(lt("已检测到 docs/adr/ 目录", "docs/adr/ directory detected"))
            : pick(
                lt(
                  "尚未创建 docs/adr/（首个 ADR 确立时创建）",
                  "docs/adr/ not yet created (created lazily on first ADR)",
                ),
              ),
        },
      ];
    }

    case "codebase-design":
    case "improve-arch": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      checks.push({
        ok: repo.hasGlossary || Boolean(env.workspacePath),
        text: repo.hasGlossary
          ? pick(
              lt(
                "已检测到 GLOSSARY.md，架构分析将复用领域词汇定位 seams",
                "GLOSSARY.md present; architecture analysis will align seams with domain language",
              ),
            )
          : pick(
              lt(
                "通用架构词表与热区扫描随时可用",
                "Ready to inspect module depth and seams across the repo",
              ),
            ),
      });
      return checks;
    }

    case "prototype":
    case "research":
    case "grilling":
    case "ask-matt": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      return skillCheck
        ? [skillCheck]
        : [{ ok: true, text: pick(lt("随时可用", "Ready anytime")) }];
    }
  }
}

/**
 * 从当前已加载的项目看板计算实时脉搏统计（复用 core 的状态注册表、阶段、Frontier 与问题判断）。
 */
export function computeWorkflowBoardPulse(
  project: TaskfoldProjectView,
  registry: TaskfoldStatusRegistry = resolveStatusRegistry(
    project.statuses.length > 0 ? project.statuses : undefined,
  ),
  now: number = Date.now(),
): WorkflowBoardPulse {
  const cardsById = new Map(project.cards.map((card) => [card.id, card]));
  const frontierIds = new Set(
    computeTaskfoldFrontier(project.cards, registry, { now }).map((entry) => entry.card.id),
  );

  let activeCardCount = 0;
  let completedCount = 0;
  let cancelledCount = 0;
  let openCardCount = 0;
  let frontierCount = 0;
  let startedCount = 0;
  let reviewCount = 0;
  let questionCount = 0;
  let blockedCount = 0;
  let triageCount = 0;

  for (const card of project.cards) {
    if (card.metadata?.archivedAt) {
      continue;
    }
    activeCardCount += 1;
    if (hasOpenQuestions(card)) {
      questionCount += 1;
    }
    const phase = cardPhase(card, registry, now);
    if (phase === "done") {
      completedCount += 1;
      continue;
    }
    if (phase === "cancelled") {
      cancelledCount += 1;
      continue;
    }
    openCardCount += 1;
    const frontierStatus = analyzeCardFrontier(card, cardsById, registry, now);
    if (frontierIds.has(card.id)) {
      frontierCount += 1;
    }
    if (phase === "running") {
      startedCount += 1;
    } else if (phase === "review") {
      reviewCount += 1;
    }
    if (phase === "blocked" || frontierStatus.reason === "blocked") {
      blockedCount += 1;
    }
    if (
      phase === "triage" ||
      frontierStatus.reason === "intake" ||
      frontierStatus.reason === "needs_info"
    ) {
      triageCount += 1;
    }
  }

  const activeMilestoneCount = project.milestones.filter(
    (milestone) => milestone.state === "active" && !milestone.archivedAt,
  ).length;

  return {
    projectName: project.board.name || project.board.id,
    activeMilestoneCount,
    activeCardCount,
    completedCount,
    cancelledCount,
    openCardCount,
    frontierCount,
    startedCount,
    reviewCount,
    questionCount,
    blockedCount,
    triageCount,
  };
}

function computeLiveBoardCheckForNode(
  nodeId: WorkflowNodeId,
  pulse: WorkflowBoardPulse | null | undefined,
  locale: WorkflowLocale,
): WorkflowNodeCheck | null {
  if (!pulse || pulse.activeCardCount === 0) {
    return null;
  }
  const pick = (text: WorkflowLocalizedText) => pickLocalizedText(text, locale);
  switch (nodeId) {
    case "board":
      return {
        ok: pulse.frontierCount > 0 || pulse.openCardCount === 0,
        text: pick(
          lt(
            `实时看板：${pulse.frontierCount} 可领 Frontier · ${pulse.startedCount} 进行中 · ${pulse.blockedCount} 阻塞`,
            `Live board: ${pulse.frontierCount} Frontier ready · ${pulse.startedCount} started · ${pulse.blockedCount} blocked`,
          ),
        ),
      };
    case "implement":
      return {
        ok: pulse.frontierCount > 0 || pulse.startedCount > 0,
        text: pick(
          lt(
            `实时看板：${pulse.startedCount} 张进行中 · ${pulse.frontierCount} 张可领单`,
            `Live board: ${pulse.startedCount} started · ${pulse.frontierCount} ready to pick`,
          ),
        ),
      };
    case "implement-spec":
      return {
        ok: pulse.frontierCount > 1,
        text: pick(
          lt(
            `实时看板：${pulse.frontierCount} 张可并行 Frontier 卡片`,
            `Live board: ${pulse.frontierCount} unblocked Frontier card(s) for parallel run`,
          ),
        ),
      };
    case "code-review":
      return {
        ok: pulse.reviewCount > 0 || pulse.completedCount > 0,
        text:
          pulse.reviewCount > 0
            ? pick(
                lt(
                  `实时看板：${pulse.reviewCount} 张卡片处于待审核（Review）阶段`,
                  `Live board: ${pulse.reviewCount} card(s) waiting in Review`,
                ),
              )
            : pick(
                lt(
                  `实时看板：已完成 ${pulse.completedCount}/${pulse.activeCardCount} 张卡片`,
                  `Live board: ${pulse.completedCount}/${pulse.activeCardCount} card(s) completed`,
                ),
              ),
      };
    case "triage":
      return {
        ok: pulse.triageCount > 0,
        text: pick(
          lt(
            `实时看板：${pulse.triageCount} 张卡片处于待分诊 / 待补充阶段`,
            `Live board: ${pulse.triageCount} card(s) in intake / triage`,
          ),
        ),
      };
    default:
      return null;
  }
}

/**
 * 为流程图节点计算实时数字徽标（仅在看板存在活跃数据且对应节点有待处理计数时返回）。
 */
export function computeWorkflowNodeBadges(
  pulse: WorkflowBoardPulse | null | undefined,
  locale: WorkflowLocale,
): Partial<Record<WorkflowNodeId, WorkflowNodeBadge>> {
  if (!pulse || pulse.activeCardCount === 0) {
    return {};
  }
  const pick = (text: WorkflowLocalizedText) => pickLocalizedText(text, locale);
  const badges: Partial<Record<WorkflowNodeId, WorkflowNodeBadge>> = {};

  if (pulse.frontierCount > 0) {
    badges.board = {
      label: pick(lt(`${pulse.frontierCount} 可领`, `${pulse.frontierCount} ready`)),
      tone: "success",
    };
  } else if (pulse.blockedCount > 0) {
    badges.board = {
      label: pick(lt(`${pulse.blockedCount} 阻塞`, `${pulse.blockedCount} blocked`)),
      tone: "warn",
    };
  } else if (pulse.openCardCount === 0 && pulse.completedCount > 0) {
    badges.board = {
      label: pick(lt(`${pulse.completedCount} 完成`, `${pulse.completedCount} done`)),
      tone: "success",
    };
  }

  if (pulse.startedCount > 0) {
    badges.implement = {
      label: pick(lt(`${pulse.startedCount} 进行中`, `${pulse.startedCount} active`)),
      tone: "accent",
    };
  } else if (pulse.frontierCount > 0) {
    badges.implement = {
      label: pick(lt(`${pulse.frontierCount} 可领`, `${pulse.frontierCount} ready`)),
      tone: "success",
    };
  }

  if (pulse.frontierCount > 1) {
    badges["implement-spec"] = {
      label: pick(lt(`${pulse.frontierCount} 可领`, `${pulse.frontierCount} ready`)),
      tone: "success",
    };
  }

  if (pulse.reviewCount > 0) {
    badges["code-review"] = {
      label: pick(lt(`${pulse.reviewCount} 待审`, `${pulse.reviewCount} review`)),
      tone: "info",
    };
  }

  if (pulse.triageCount > 0) {
    badges.triage = {
      label: pick(lt(`${pulse.triageCount} 待分诊`, `${pulse.triageCount} triage`)),
      tone: "warn",
    };
  }

  return badges;
}

/**
 * 判断工作区环境检查是否整体健康（用于决定首屏自检区默认折叠状态）。
 */
export function isWorkflowEnvHealthy(env: WorkflowEnvReport | null | undefined): boolean {
  if (!env) {
    return false;
  }
  return (
    env.repo.hasDocsAgentsTracker &&
    env.mcpConnected &&
    env.globalSkills.missingSkills.length === 0
  );
}

/**
 * 结合实时看板脉搏与环境探测状态，给出单一高信号「推荐下一步」主 CTA。
 */
export function recommendWorkflowNextStep(
  pulse: WorkflowBoardPulse,
  env: WorkflowEnvReport | null | undefined,
  currentRouteId: WorkflowRouteId,
  locale: WorkflowLocale,
): WorkflowNextStepAction {
  const pick = (text: WorkflowLocalizedText) => pickLocalizedText(text, locale);
  const baseRoute = currentRouteId === "init" ? "clear_goal" : currentRouteId;
  const routeFor = (nodeId: WorkflowNodeId, fallback: WorkflowRouteId = "clear_goal"): WorkflowRouteId =>
    findRouteContainingNode(nodeId, baseRoute) ?? fallback;

  if (pulse.activeCardCount === 0 && env && !env.repo.hasDocsAgentsTracker) {
    return {
      kind: "select_node",
      routeId: "init",
      nodeId: "setup",
      label: pick(lt("推荐下一步：初始化 /setup-matt-pocock-skills", "Next: Run /setup-matt-pocock-skills")),
      hint: pick(
        lt(
          "当前仓库尚未完成初始化且看板为空，建议先运行一次仓库初始化向导。",
          "Repository is not initialized and the board is empty—start with setup once.",
        ),
      ),
    };
  }

  if (pulse.questionCount > 0) {
    return {
      kind: "open_board_questions",
      label: pick(
        lt(
          `推荐下一步：回答 ${pulse.questionCount} 个待答问题`,
          `Next: Answer ${pulse.questionCount} question(s) on Board`,
        ),
      ),
      hint: pick(
        lt(
          "有 Agent 正在等待你回答卡片问题，跳到看板「等你回答」视图即可解除卡点。",
          "Agents are waiting on open card questions—jump to Board with the question filter.",
        ),
      ),
    };
  }

  if (pulse.reviewCount > 0) {
    return {
      kind: "select_node",
      routeId: routeFor("code-review"),
      nodeId: "code-review",
      label: pick(
        lt(
          `推荐下一步：审查 ${pulse.reviewCount} 张待审核卡片 (/code-review)`,
          `Next: Review ${pulse.reviewCount} card(s) (/code-review)`,
        ),
      ),
      hint: pick(
        lt(
          "看板已有卡片进入 Review 阶段，建议运行双轴代码审查确认交付。",
          "Cards are waiting in Review—run /code-review along Standards + Spec axes.",
        ),
      ),
    };
  }

  if (pulse.frontierCount > 0) {
    return {
      kind: "select_node",
      routeId: routeFor("board"),
      nodeId: "board",
      label: pick(
        lt(
          `推荐下一步：领取 ${pulse.frontierCount} 张可领 Frontier`,
          `Next: Pick from ${pulse.frontierCount} Frontier`,
        ),
      ),
      hint: pick(
        lt(
          "已识别到无阻塞的可领卡片，可直接一键派发 Frontier 或切到看板查看队列。",
          "Unblocked Frontier tickets are ready—dispatch the next card or view them on Board.",
        ),
      ),
    };
  }

  if (pulse.startedCount > 0) {
    return {
      kind: "select_node",
      routeId: routeFor("implement"),
      nodeId: "implement",
      label: pick(
        lt(
          `推荐下一步：推进 ${pulse.startedCount} 张进行中卡片 (/implement)`,
          `Next: Continue ${pulse.startedCount} started (/implement)`,
        ),
      ),
      hint: pick(
        lt(
          "当前有进行中任务，可继续执行 /implement 或在收尾后触发 /code-review。",
          "Work is in progress—continue via /implement or close with /code-review.",
        ),
      ),
    };
  }

  if (pulse.triageCount > 0) {
    return {
      kind: "select_node",
      routeId: routeFor("triage", "bug_triage"),
      nodeId: "triage",
      label: pick(
        lt(
          `推荐下一步：分诊 ${pulse.triageCount} 张待处理卡片 (/triage)`,
          `Next: Triage ${pulse.triageCount} card(s) (/triage)`,
        ),
      ),
      hint: pick(
        lt(
          "存在待分诊或待补充信息的卡片，运行 /triage 整理为可执行队列。",
          "Intake cards need triage—run /triage to turn them into ready briefs.",
        ),
      ),
    };
  }

  if (pulse.blockedCount > 0) {
    return {
      kind: "open_board",
      label: pick(
        lt(
          `推荐下一步：去看板处理 ${pulse.blockedCount} 张阻塞卡片`,
          `Next: Inspect ${pulse.blockedCount} blocked card(s) on Board`,
        ),
      ),
      hint: pick(
        lt(
          "当前活跃卡片均被阻塞且暂无可领 Frontier，建议前往看板排查阻塞依赖。",
          "Remaining active cards are blocked with no ready Frontier—inspect blockers on Board.",
        ),
      ),
    };
  }

  if (pulse.activeCardCount > 0 && pulse.openCardCount === 0 && pulse.completedCount > 0) {
    return {
      kind: "select_node",
      routeId: routeFor("code-review"),
      nodeId: "code-review",
      label: pick(
        lt(
          "推荐下一步：收尾审查与复盘 (/code-review)",
          "Next: Final review & close (/code-review)",
        ),
      ),
      hint: pick(
        lt(
          `全部 ${pulse.completedCount} 张卡片已完成，建议运行 /code-review、/pr 或 /retro 收口。`,
          `All ${pulse.completedCount} card(s) completed—close out with /code-review, /pr, or /retro.`,
        ),
      ),
    };
  }

  const scratch = env?.scratch;
  if (scratch?.features.some((feature) => feature.hasSpec)) {
    return {
      kind: "select_node",
      routeId: "clear_goal",
      nodeId: "to-tickets",
      label: pick(lt("推荐下一步：拆分任务票 (/to-tickets)", "Next: Split tickets (/to-tickets)")),
      hint: pick(
        lt(
          "检测到已有 spec.md 但看板尚无卡片，运行 /to-tickets 即可拆票上板。",
          "Detected spec.md with an empty board—run /to-tickets to populate cards.",
        ),
      ),
    };
  }

  if (scratch?.features.some((feature) => feature.hasMap)) {
    return {
      kind: "select_node",
      routeId: "foggy_goal",
      nodeId: "wayfinder",
      label: pick(lt("推荐下一步：推进探索地图 (/wayfinder)", "Next: Continue /wayfinder")),
      hint: pick(
        lt(
          "检测到 map.md 探索草图，继续拍板 decision tickets 后再汇总成 spec。",
          "Detected a shared map—resolve decision tickets with /wayfinder before /to-spec.",
        ),
      ),
    };
  }

  return {
    kind: "select_node",
    routeId: "clear_goal",
    nodeId: "grill-with-docs",
    label: pick(lt("推荐下一步：规划首个需求 (/grill-with-docs)", "Next: Plan a feature (/grill-with-docs)")),
    hint: pick(
      lt(
        "当前看板尚无卡片，可从 /grill-with-docs 对齐边界或选上方场景开始。",
        "Board is empty—start with /grill-with-docs or pick a scenario below.",
      ),
    ),
  };
}

/**
 * 依据环境报告与可选实时看板脉搏推导 20 个工作流节点的当前状态（`done` / `active` / `pending`）。
 */
export function computeWorkflowNodeStates(
  env: WorkflowEnvReport | null | undefined,
  pulse?: WorkflowBoardPulse | null,
): Record<WorkflowNodeId, WorkflowNodeState> {
  const states: Record<WorkflowNodeId, WorkflowNodeState> = {
    setup: "pending",
    "grill-with-docs": "pending",
    wayfinder: "pending",
    "diagnosing-bugs": "pending",
    triage: "pending",
    prototype: "pending",
    research: "pending",
    grilling: "pending",
    "to-spec": "pending",
    "to-tickets": "pending",
    board: "pending",
    implement: "pending",
    "implement-spec": "pending",
    "code-review": "pending",
    pr: "pending",
    retro: "pending",
    "ask-matt": "pending",
    "domain-modeling": "pending",
    "codebase-design": "pending",
    "improve-arch": "pending",
  };

  const hasLiveCards = Boolean(pulse && pulse.activeCardCount > 0);

  if (env?.repo.hasDocsAgentsTracker) {
    states.setup = "done";
  } else if (!hasLiveCards) {
    states.setup = "active";
    return states;
  } else if (env && !env.repo.hasDocsAgentsTracker) {
    states.setup = "active";
  }

  const hasAnyMap = Boolean(env?.scratch.features.some((feature) => feature.hasMap));
  const hasAnySpec = Boolean(env?.scratch.features.some((feature) => feature.hasSpec));

  if (pulse && hasLiveCards) {
    states["grill-with-docs"] = "done";
    if (hasAnyMap) {
      states.wayfinder = "done";
    }
    states["to-spec"] = "done";
    states["to-tickets"] = "done";

    if (pulse.triageCount > 0) {
      states.triage = "active";
    }

    if (pulse.openCardCount === 0 && pulse.completedCount > 0) {
      states.board = "done";
      states.implement = "done";
      states["implement-spec"] = "done";
      states["code-review"] = "active";
      states.pr = "active";
      states.retro = "active";
    } else {
      states.board = pulse.frontierCount > 0 || pulse.openCardCount > 0 ? "active" : "pending";
      states.implement =
        pulse.frontierCount > 0 || pulse.startedCount > 0 ? "active" : "pending";
      if (pulse.frontierCount > 1) {
        states["implement-spec"] = "active";
      }
      if (pulse.reviewCount > 0 || pulse.completedCount > 0) {
        states["code-review"] = "active";
      }
    }
    return states;
  }

  if (!env) {
    states.setup = "active";
    return states;
  }

  const { scratch } = env;

  if (scratch.totalIssues > 0) {
    states["grill-with-docs"] = "done";
    if (hasAnyMap) {
      states.wayfinder = "done";
    }
    if (hasAnySpec || scratch.totalIssues > 0) {
      states["to-spec"] = "done";
    }
    states["to-tickets"] = "done";

    if (scratch.completedCount >= scratch.totalIssues) {
      states.board = "done";
      states.implement = "done";
      states["implement-spec"] = "done";
      states["code-review"] = "active";
      states.pr = "active";
      states.retro = "active";
    } else {
      states.board = "active";
      states.implement = scratch.frontierCount > 0 ? "active" : "pending";
      if (scratch.frontierCount > 1) {
        states["implement-spec"] = "active";
      }
      if (scratch.completedCount > 0) {
        states["code-review"] = "active";
      }
    }
    return states;
  }

  if (hasAnySpec) {
    states["grill-with-docs"] = "done";
    if (hasAnyMap) {
      states.wayfinder = "done";
    }
    states["to-spec"] = "done";
    states["to-tickets"] = "active";
    return states;
  }

  if (hasAnyMap) {
    states.wayfinder = "active";
    return states;
  }

  states["grill-with-docs"] = "active";
  return states;
}

/**
 * 依据仓库探测结果推荐初始情景路由。
 */
export function recommendedRouteForEnv(
  env: WorkflowEnvReport | null | undefined,
): WorkflowRouteId {
  if (!env || !env.repo.hasDocsAgentsTracker) {
    return "init";
  }
  const { scratch } = env;
  if (scratch.totalIssues === 0 && scratch.features.some((feature) => feature.hasMap && !feature.hasSpec)) {
    return "foggy_goal";
  }
  return "clear_goal";
}

/**
 * 依据仓库探测结果推荐默认选中的工作流节点。
 */
export function recommendedNodeForEnv(
  env: WorkflowEnvReport | null | undefined,
): WorkflowNodeId {
  if (!env || !env.repo.hasDocsAgentsTracker) {
    return "setup";
  }
  const { scratch } = env;
  if (scratch.totalIssues > 0) {
    return scratch.completedCount >= scratch.totalIssues ? "code-review" : "board";
  }
  if (scratch.features.some((feature) => feature.hasSpec)) {
    return "to-tickets";
  }
  if (scratch.features.some((feature) => feature.hasMap)) {
    return "wayfinder";
  }
  return "grill-with-docs";
}

/**
 * 构建环境与初始化自检条目的 6 项精简概览（对应原型环境检查卡片）。
 */
export function buildEnvCheckItems(
  env: WorkflowEnvReport | null | undefined,
  locale: WorkflowLocale,
): WorkflowEnvCheckItem[] {
  const pick = (text: WorkflowLocalizedText) => pickLocalizedText(text, locale);

  if (!env) {
    return [
      {
        id: "global-skills",
        ok: false,
        title: pick(lt("全局 mattpocock/skills 状态待检测", "Global mattpocock/skills pending")),
        detail: "~/.agents/skills/",
        node: "setup",
      },
      {
        id: "mcp-bridge",
        ok: false,
        title: pick(lt("Taskfold MCP 连接状态待检测", "Taskfold MCP bridge pending")),
        detail: "inspectWorkflowEnv",
        node: "board",
      },
      {
        id: "repo-tracker",
        ok: false,
        title: pick(lt("工作区初始化状态待检测", "Workspace initialization pending")),
        detail: "docs/agents/issue-tracker.md",
        node: "setup",
      },
      {
        id: "scratch-features",
        ok: false,
        title: pick(lt(".scratch/ 特性目录待检测", ".scratch/ features pending")),
        detail: ".scratch/*/issues/*.md",
        node: "to-tickets",
      },
      {
        id: "domain-docs",
        ok: false,
        title: pick(lt("领域术语表待检测", "Domain glossary pending")),
        detail: "GLOSSARY.md",
        node: "domain-modeling",
      },
      {
        id: "taskfold-dir",
        ok: false,
        title: pick(lt(".taskfold/ 看板存储待检测", ".taskfold/ store pending")),
        detail: ".taskfold/",
        node: "board",
      },
    ];
  }

  const { globalSkills, repo, scratch } = env;
  const globalOk =
    globalSkills.totalExpected > 0 &&
    globalSkills.installedCount >= globalSkills.totalExpected &&
    globalSkills.missingSkills.length === 0;
  const trackerLabel = formatTrackerKind(repo.trackerKind, locale);
  const scratchActive = scratch.featureCount > 0 || repo.hasScratchDir;

  return [
    {
      id: "global-skills",
      ok: globalOk,
      title: globalOk
        ? pick(lt("全局 mattpocock/skills 已安装", "Global mattpocock/skills installed"))
        : pick(lt("全局 mattpocock/skills 未完整安装", "Global mattpocock/skills incomplete")),
      detail: `${globalSkills.agentsDirPath} (${globalSkills.installedCount}/${globalSkills.totalExpected})`,
      node: "setup",
    },
    {
      id: "mcp-bridge",
      ok: env.mcpConnected,
      title: env.mcpConnected
        ? pick(lt("Taskfold MCP 服务已连接", "Taskfold MCP bridge connected"))
        : pick(lt("Taskfold MCP 服务未连接", "Taskfold MCP bridge disconnected")),
      detail: env.mcpConnected
        ? pick(lt("Antigravity 面板与技能派发可用", "Panel bridge & skill dispatch ready"))
        : pick(lt("当前处于离线或无 MCP 桥接环境", "Offline or MCP bridge unavailable")),
      node: "board",
    },
    {
      id: "repo-tracker",
      ok: repo.hasDocsAgentsTracker,
      title: repo.hasDocsAgentsTracker
        ? pick(lt("工作区已初始化", "Workspace initialized"))
        : pick(lt("工作区尚未初始化", "Workspace not initialized")),
      detail: repo.hasDocsAgentsTracker
        ? `docs/agents/issue-tracker.md (${trackerLabel})`
        : pick(lt("缺少 docs/agents/issue-tracker.md", "Missing docs/agents/issue-tracker.md")),
      node: "setup",
    },
    {
      id: "scratch-features",
      ok: scratchActive,
      title:
        scratch.featureCount > 0
          ? pick(
              lt(
                `活跃特性 .scratch/ (${scratch.featureCount})`,
                `Active .scratch/ features (${scratch.featureCount})`,
              ),
            )
          : repo.hasScratchDir
            ? pick(lt("已存在 .scratch/ 目录", ".scratch/ directory present"))
            : pick(lt("尚未发现 .scratch/ 特性目录", "No .scratch/ features yet")),
      detail:
        scratch.totalIssues > 0
          ? pick(
              lt(
                `${scratch.totalIssues} 张 tickets · ${scratch.frontierCount} Frontier · ${scratch.completedCount} 已完成`,
                `${scratch.totalIssues} tickets · ${scratch.frontierCount} Frontier · ${scratch.completedCount} done`,
              ),
            )
          : pick(
              lt(
                "运行 /to-tickets 或 /wayfinder 后自动创建",
                "Created when running /to-tickets or /wayfinder",
              ),
            ),
      node: scratch.totalIssues > 0 ? "board" : "to-tickets",
    },
    {
      id: "domain-docs",
      ok: repo.hasGlossary,
      title: repo.hasGlossary
        ? pick(lt("领域术语表已就绪", "Domain glossary ready"))
        : pick(lt("尚未建立 GLOSSARY.md", "GLOSSARY.md not found")),
      detail: repo.hasGlossary
        ? repo.hasAdrDir
          ? "GLOSSARY.md · docs/adr/"
          : "GLOSSARY.md"
        : pick(
            lt(
              "可在初始化或 /grill-with-docs 时创建",
              "Created during setup or /grill-with-docs",
            ),
          ),
      node: "domain-modeling",
    },
    {
      id: "taskfold-dir",
      ok: repo.hasTaskfoldDir,
      title: repo.hasTaskfoldDir
        ? pick(lt(".taskfold/ 已启用", ".taskfold/ enabled"))
        : pick(lt("尚未创建 .taskfold/", ".taskfold/ not created")),
      detail: repo.hasTaskfoldDir
        ? pick(lt("看板状态与工作区配置就绪", "Board state & config ready"))
        : pick(
            lt(
              "保持只读探测；需要看板时再初始化",
              "Read-only check; created on demand",
            ),
          ),
      node: "board",
    },
  ];
}

/**
 * 汇总环境自检完成比例与语义色调。
 */
export function summarizeEnvCheckItems(
  items: readonly WorkflowEnvCheckItem[],
  env: WorkflowEnvReport | null | undefined,
  locale: WorkflowLocale,
): WorkflowEnvSummary {
  const readyCount = items.filter((item) => item.ok).length;
  const totalCount = items.length;
  const allReady = totalCount > 0 && readyCount === totalCount;
  const tone: WorkflowEnvSummary["tone"] =
    !env || !env.repo.hasDocsAgentsTracker
      ? "warn"
      : allReady
        ? "success"
        : "info";

  const text =
    locale === "zh-CN"
      ? allReady
        ? `${readyCount} / ${totalCount} 全部就绪`
        : `${readyCount} / ${totalCount} 已就绪`
      : allReady
        ? `${readyCount} / ${totalCount} all ready`
        : `${readyCount} / ${totalCount} ready`;

  return { readyCount, totalCount, tone, text };
}
