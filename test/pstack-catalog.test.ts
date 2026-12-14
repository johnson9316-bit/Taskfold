import { describe, expect, it } from "vitest";
import {
  PSTACK_ENTRY_SKILL,
  PSTACK_NODES,
  PSTACK_NODE_ORDER,
  PSTACK_ROUTES,
  PSTACK_ROUTE_ORDER,
  PSTACK_SUPPORTING_NODE_IDS,
  isPstackNodeId,
  isPstackRouteId,
  type PstackNodeId,
} from "../packages/ui/src/pages/projects/pstack-catalog.ts";
import {
  localizeWorkflowNode,
  pickLocalizedText,
  type WorkflowLocale,
  type WorkflowRouteStage,
} from "../packages/ui/src/pages/projects/workflow-catalog.ts";

/** `cursor/plugins` pstack 0.15.51 的 22 个 playbook（`skills/poteto-mode/playbooks/*.md`）。 */
const UPSTREAM_PLAYBOOKS = [
  "authoring-a-skill",
  "autonomous-run",
  "autopilot-full",
  "autopilot-stack",
  "babysit",
  "bug-fix",
  "eval",
  "feature",
  "hillclimb",
  "investigation",
  "multi-phase-plan",
  "opening-a-pr",
  "pause-safely",
  "perf-issue",
  "prototype",
  "refactoring",
  "runtime-forensics",
  "session-pickup",
  "shipping",
  "trace-forensics",
  "visual-parity",
  "worktree-cleanup",
];

/** 同一版本 `skills/` 下不属于 `principle-*` 的技能目录名。 */
const UPSTREAM_SKILLS = [
  "architect",
  "arena",
  "automate-me",
  "benchmark-checklist",
  "blast-radius",
  "bro",
  "correct",
  "create-formal-verification-skill",
  "create-verification-skill",
  "figure-it-out",
  "how",
  "in-your-own-words",
  "interrogate",
  "ketchup-video",
  "ketchup",
  "maintain-formal-verification-skill",
  "maintain-verification-skill",
  "make-bot-ui",
  "no-comments",
  "no-prose",
  "poteto-help",
  "poteto-mode",
  "recall",
  "reflect",
  "reframe",
  "setup-pstack",
  "sharpen",
  "show-me-your-work",
  "statechart",
  "swarm",
  "tdd",
  "teach",
  "technical-writing",
  "typescript-best-practices",
  "unslop",
  "why",
];

const LOCALES: readonly WorkflowLocale[] = ["en", "zh-CN"];

function stageNodeIds(stage: WorkflowRouteStage<string>): string[] {
  return [
    ...(stage.items ?? []),
    ...(stage.stack ?? []),
    ...(stage.alt ? [stage.alt] : []),
    ...(stage.side ? [stage.side.node] : []),
  ];
}

describe("pstack-catalog structure", () => {
  it("maps every playbook node to a real upstream playbook and every skill node to a real upstream skill", () => {
    for (const id of PSTACK_NODE_ORDER) {
      const node = PSTACK_NODES[id];
      expect(node.id).toBe(id);
      if (node.kind === "playbook") {
        expect(UPSTREAM_PLAYBOOKS, id).toContain(id);
        // playbook 不是斜杠命令：胶囊只显示名字，派发统一走 /poteto-mode
        expect(node.cmd).toBe(id);
        expect(node.skillName).toBe(PSTACK_ENTRY_SKILL);
      } else {
        expect(UPSTREAM_SKILLS, id).toContain(id);
        expect(node.cmd).toBe(`/${id}`);
        expect(node.skillName).toBe(`/${id}`);
      }
    }
    expect(PSTACK_NODES["poteto-mode"].kind).toBe("entry");
  });

  it("points every route, stage, and supporting entry to existing nodes and leaves no orphan node", () => {
    const reachable = new Set<string>(PSTACK_SUPPORTING_NODE_IDS);
    for (const routeId of PSTACK_ROUTE_ORDER) {
      expect(isPstackRouteId(routeId)).toBe(true);
      const route = PSTACK_ROUTES[routeId];
      expect(route.id).toBe(routeId);
      const nodesInRoute = route.stages.flatMap(stageNodeIds);
      expect(nodesInRoute, `${routeId} contains its first node`).toContain(route.firstNode);
      for (const nodeId of nodesInRoute) {
        expect(isPstackNodeId(nodeId), `${routeId} -> ${nodeId}`).toBe(true);
        reachable.add(nodeId);
      }
      for (const stage of route.stages) {
        for (const brk of stage.breaks ?? []) {
          expect(nodesInRoute).toContain(brk.afterNode);
        }
      }
    }
    for (const nodeId of PSTACK_SUPPORTING_NODE_IDS) {
      expect(isPstackNodeId(nodeId)).toBe(true);
    }
    expect([...reachable].toSorted()).toEqual([...PSTACK_NODE_ORDER].toSorted());
    expect(new Set(PSTACK_ROUTE_ORDER).size).toBe(Object.keys(PSTACK_ROUTES).length);
  });

  it("exposes safe type guards", () => {
    expect(isPstackNodeId("poteto-mode")).toBe(true);
    expect(isPstackNodeId("setup")).toBe(false);
    expect(isPstackNodeId("__proto__")).toBe(false);
    expect(isPstackRouteId("any_task")).toBe(true);
    expect(isPstackRouteId("init")).toBe(false);
  });
});

describe("pstack-catalog copy in zh-CN and en", () => {
  it("resolves every node field to real text in both locales", () => {
    for (const locale of LOCALES) {
      for (const id of PSTACK_NODE_ORDER) {
        const copy = localizeWorkflowNode(PSTACK_NODES[id], locale);
        for (const [field, value] of Object.entries(copy)) {
          if (typeof value !== "string") {
            continue;
          }
          expect(value.trim(), `${locale} ${id}.${field}`).not.toBe("");
          expect(value, `${locale} ${id}.${field} is an unresolved key`).not.toMatch(
            /^taskfoldProject\./,
          );
        }
        // 示例提示词以实际要派发的技能开头，经派发层也不会被重复拼前缀
        expect(copy.defaultPrompt.startsWith(copy.skillName), `${locale} ${id}`).toBe(true);
        expect(copy.secondaryAction.kind).toBe("new_chat");
      }
    }
  });

  it("resolves every route and stage text in both locales", () => {
    for (const locale of LOCALES) {
      for (const routeId of PSTACK_ROUTE_ORDER) {
        const route = PSTACK_ROUTES[routeId];
        const texts = [
          route.badge,
          route.title,
          route.shortDesc,
          route.flowTitle,
          route.flowDesc,
          route.contextRule,
          ...route.stages.flatMap((stage) => [
            stage.group,
            stage.sessionScope,
            ...(stage.side ? [stage.side.label] : []),
            ...(stage.breaks ?? []).map((brk) => brk.label),
            ...(stage.milestone ? [stage.milestone] : []),
          ]),
        ];
        for (const text of texts) {
          const resolved = pickLocalizedText(text, locale);
          expect(resolved.trim(), `${locale} ${routeId}`).not.toBe("");
          expect(resolved, `${locale} ${routeId} is an unresolved key`).not.toMatch(
            /^taskfoldProject\./,
          );
        }
      }
    }
  });

  it("uses the same source path for a node in both locales", () => {
    const id: PstackNodeId = "bug-fix";
    expect(localizeWorkflowNode(PSTACK_NODES[id], "en").files).toBe(
      "skills/poteto-mode/playbooks/bug-fix.md",
    );
    expect(localizeWorkflowNode(PSTACK_NODES["architect"], "zh-CN").files).toBe(
      "skills/architect/SKILL.md",
    );
  });
});
