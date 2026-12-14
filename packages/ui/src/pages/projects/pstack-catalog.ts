/**
 * pstack（Lauren Tan / poteto）教程向导目录：情景路由、节点与折叠辅助区。
 * 纯静态数据，不依赖环境探测；文案全部由 i18n `taskfoldProject.pstackCatalog.*` / `pstackView.*` 提供。
 * 与 Matt 向导共用 `workflow-catalog.ts` 的类型与路由构建器。
 */
import {
  buildWorkflowRoute,
  type WorkflowNodeDefinition,
  type WorkflowRouteDefinition,
  type WorkflowRouteStageSpec,
} from "./workflow-catalog.ts";

export type PstackNodeKind = "entry" | "playbook" | "skill";

export type PstackNodeId =
  // 入口与配置
  | "setup-pstack"
  | "poteto-mode"
  // /poteto-mode 内置的 playbook（不是斜杠命令）
  | "bug-fix"
  | "feature"
  | "refactoring"
  | "perf-issue"
  | "runtime-forensics"
  | "trace-forensics"
  | "hillclimb"
  | "investigation"
  | "prototype"
  | "babysit"
  | "shipping"
  | "autopilot-stack"
  | "autonomous-run"
  | "pause-safely"
  | "session-pickup"
  | "opening-a-pr"
  // 可单独调用的技能
  | "architect"
  | "arena"
  | "interrogate"
  | "blast-radius"
  | "tdd"
  | "no-comments"
  | "benchmark-checklist"
  | "how"
  | "why"
  | "show-me-your-work"
  | "poteto-help"
  | "figure-it-out"
  | "unslop"
  | "bro";

export type PstackRouteId =
  | "setup"
  | "any_task"
  | "bug_fix"
  | "feature"
  | "refactor"
  | "perf"
  | "investigate"
  | "ship"
  | "overnight";

export type PstackNodeDefinition = WorkflowNodeDefinition<PstackNodeId> & {
  readonly kind: PstackNodeKind;
};

export type PstackRouteDefinition = WorkflowRouteDefinition<PstackRouteId, PstackNodeId>;

const NODE_PREFIX = "taskfoldProject.pstackCatalog.nodes";
const VIEW_PREFIX = "taskfoldProject.pstackView";

/** 入口技能的目录名；playbook 节点一律通过它派发。 */
export const PSTACK_ENTRY_SKILL = "/poteto-mode";

export const PSTACK_ROUTE_ORDER: readonly PstackRouteId[] = [
  "setup",
  "any_task",
  "bug_fix",
  "feature",
  "refactor",
  "perf",
  "investigate",
  "ship",
  "overnight",
];

export const PSTACK_SUPPORTING_NODE_IDS: readonly PstackNodeId[] = [
  "poteto-help",
  "figure-it-out",
  "prototype",
  "bro",
];

/** 节点 id → 种类。顺序即在 `PSTACK_NODE_ORDER` 里的顺序。 */
const NODE_KINDS: Readonly<Record<PstackNodeId, PstackNodeKind>> = {
  "setup-pstack": "skill",
  "poteto-mode": "entry",
  "bug-fix": "playbook",
  feature: "playbook",
  refactoring: "playbook",
  "perf-issue": "playbook",
  "runtime-forensics": "playbook",
  "trace-forensics": "playbook",
  hillclimb: "playbook",
  investigation: "playbook",
  prototype: "playbook",
  babysit: "playbook",
  shipping: "playbook",
  "autopilot-stack": "playbook",
  "autonomous-run": "playbook",
  "pause-safely": "playbook",
  "session-pickup": "playbook",
  "opening-a-pr": "playbook",
  architect: "skill",
  arena: "skill",
  interrogate: "skill",
  "blast-radius": "skill",
  tdd: "skill",
  "no-comments": "skill",
  "benchmark-checklist": "skill",
  how: "skill",
  why: "skill",
  "show-me-your-work": "skill",
  "poteto-help": "skill",
  "figure-it-out": "skill",
  unslop: "skill",
  bro: "skill",
};

export const PSTACK_NODE_ORDER = Object.keys(NODE_KINDS) as readonly PstackNodeId[];

function sourcePath(id: PstackNodeId, kind: PstackNodeKind): string {
  return kind === "playbook"
    ? `skills/poteto-mode/playbooks/${id}.md`
    : `skills/${id}/SKILL.md`;
}

function definePstackNode(id: PstackNodeId): PstackNodeDefinition {
  const kind = NODE_KINDS[id];
  const prefix = `${NODE_PREFIX}.${id}`;
  const path = sourcePath(id, kind);
  return {
    id,
    kind,
    // playbook 不是斜杠命令，胶囊上只显示名字；其余显示 `/技能名`。
    cmd: kind === "playbook" ? id : `/${id}`,
    skillName: kind === "playbook" ? PSTACK_ENTRY_SKILL : `/${id}`,
    tagline: `${prefix}.tagline`,
    phase: `${VIEW_PREFIX}.phase.${kind}`,
    desc: `${prefix}.desc`,
    when: `${prefix}.when`,
    contextAdvice: `${VIEW_PREFIX}.advice.${kind}`,
    files: { "zh-CN": path, en: path },
    defaultPrompt: `${prefix}.defaultPrompt`,
    primaryLabel: `${VIEW_PREFIX}.dispatchCurrent`,
    secondaryAction: { kind: "new_chat", label: `${VIEW_PREFIX}.dispatchNew` },
  };
}

export const PSTACK_NODES: Readonly<Record<PstackNodeId, PstackNodeDefinition>> =
  Object.fromEntries(
    PSTACK_NODE_ORDER.map((id) => [id, definePstackNode(id)]),
  ) as Record<PstackNodeId, PstackNodeDefinition>;

const ROUTE_PREFIX = "taskfoldProject.pstackCatalog";

function defineRoute(
  id: PstackRouteId,
  firstNode: PstackNodeId,
  stages: readonly WorkflowRouteStageSpec<PstackNodeId>[],
): PstackRouteDefinition {
  return buildWorkflowRoute(ROUTE_PREFIX, id, firstNode, stages);
}

export const PSTACK_ROUTES: Readonly<Record<PstackRouteId, PstackRouteDefinition>> = {
  setup: defineRoute("setup", "setup-pstack", [
    { items: ["setup-pstack"] },
    { items: ["poteto-mode"] },
  ]),
  any_task: defineRoute("any_task", "poteto-mode", [
    { items: ["poteto-mode"] },
    { stack: ["bug-fix", "feature", "refactoring", "perf-issue", "investigation"] },
    { items: ["opening-a-pr"] },
  ]),
  bug_fix: defineRoute("bug_fix", "bug-fix", [
    { items: ["bug-fix"], sideNode: "tdd" },
    { items: ["no-comments", "opening-a-pr"] },
  ]),
  feature: defineRoute("feature", "feature", [
    { items: ["feature"] },
    { stack: ["architect", "arena", "interrogate"] },
    { items: ["no-comments", "opening-a-pr"] },
  ]),
  refactor: defineRoute("refactor", "refactoring", [
    { items: ["refactoring"], sideNode: "figure-it-out" },
    { items: ["blast-radius", "no-comments", "opening-a-pr"] },
  ]),
  perf: defineRoute("perf", "perf-issue", [
    { items: ["perf-issue"], sideNode: "benchmark-checklist" },
    { stack: ["runtime-forensics", "trace-forensics"] },
    { items: ["hillclimb"] },
    { items: ["opening-a-pr"] },
  ]),
  investigate: defineRoute("investigate", "investigation", [
    { items: ["investigation"] },
    { stack: ["how", "why"] },
    { items: ["unslop"] },
  ]),
  ship: defineRoute("ship", "babysit", [
    { items: ["babysit"] },
    { items: ["shipping"], alt: "autopilot-stack" },
  ]),
  overnight: defineRoute("overnight", "autonomous-run", [
    { items: ["autonomous-run"], sideNode: "show-me-your-work" },
    { stack: ["pause-safely", "session-pickup"] },
  ]),
};

export function isPstackNodeId(value: string): value is PstackNodeId {
  return Object.hasOwn(PSTACK_NODES, value);
}

export function isPstackRouteId(value: string): value is PstackRouteId {
  return Object.hasOwn(PSTACK_ROUTES, value);
}

/** 新开页签时的默认情景：`/poteto-mode` 是 pstack 的主入口。 */
export const PSTACK_DEFAULT_ROUTE: PstackRouteId = "any_task";
