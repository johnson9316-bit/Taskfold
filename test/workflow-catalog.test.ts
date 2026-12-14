import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  SUPPORTING_WORKFLOW_NODE_IDS,
  WORKFLOW_NODES,
  WORKFLOW_NODE_ORDER,
  WORKFLOW_ROUTES,
  WORKFLOW_ROUTE_ORDER,
  buildEnvCheckItems,
  computeChecksForNode,
  computeWorkflowNodeStates,
  findRouteContainingNode,
  getWorkflowNodeCopy,
  isWorkflowEnvHealthy,
  isWorkflowNodeId,
  isWorkflowRouteId,
  pickLocalizedText,
  recommendedNodeForEnv,
  recommendedRouteForEnv,
  resolveWorkflowLocale,
  routeContainsNode,
  summarizeEnvCheckItems,
  type WorkflowEnvReport,
  type WorkflowLocale,
  type WorkflowNodeId,
} from "../packages/ui/src/pages/projects/workflow-catalog.ts";

function makeEnv(overrides?: Partial<WorkflowEnvReport>): WorkflowEnvReport {
  return {
    checkedAt: 1700000000000,
    workspacePath: "/tmp/example-repo",
    globalSkills: {
      totalExpected: 27,
      installedCount: 27,
      installedSkills: [
        "ask-matt",
        "code-review",
        "codebase-design",
        "diagnosing-bugs",
        "domain-modeling",
        "grill-me",
        "grill-with-docs",
        "grilling",
        "handoff",
        "implement",
        "implement-spec",
        "improve-codebase-architecture",
        "pr",
        "prototype",
        "research",
        "retro",
        "setup-matt-pocock-skills",
        "tdd",
        "teach",
        "to-questionnaire",
        "to-spec",
        "to-tickets",
        "triage",
        "wait-what",
        "wayfinder",
        "wizard",
        "writing-for-agents",
      ],
      missingSkills: [],
      agentsDirPath: "~/.agents/skills/",
    },
    repo: {
      hasDocsAgentsTracker: false,
      hasDocsAgentsTriageLabels: false,
      hasDocsAgentsDomain: false,
      hasGlossary: false,
      hasAdrDir: false,
      hasTaskfoldDir: false,
      hasScratchDir: false,
    },
    scratch: {
      featureCount: 0,
      totalIssues: 0,
      frontierCount: 0,
      blockedCount: 0,
      completedCount: 0,
      features: [],
    },
    mcpConnected: true,
    ...overrides,
  };
}

describe("workflow-catalog structure", () => {
  it("contains all 19 expected nodes with valid bilingual metadata and actions", () => {
    const expectedIds: WorkflowNodeId[] = [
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

    expect(WORKFLOW_NODE_ORDER).toEqual(expectedIds);
    expect(Object.keys(WORKFLOW_NODES)).toEqual(expectedIds);

    const validActionKinds = new Set(["new_chat", "run_skill"]);

    for (const id of expectedIds) {
      const node = WORKFLOW_NODES[id];
      expect(node.id).toBe(id);
      expect(node.cmd.startsWith("/")).toBe(true);
      expect(node.skillName).toBe(node.cmd);
      expect(validActionKinds.has(node.secondaryAction.kind)).toBe(true);
      if (node.secondaryAction.kind === "run_skill") {
        expect(node.secondaryAction.skill?.startsWith("/")).toBe(true);
      }
      if (node.tertiaryAction) {
        expect(validActionKinds.has(node.tertiaryAction.kind)).toBe(true);
        if (node.tertiaryAction.kind === "run_skill") {
          expect(node.tertiaryAction.skill?.startsWith("/")).toBe(true);
        }
      }

      const [zhLocale, enLocale]: readonly [WorkflowLocale, WorkflowLocale] = ["zh-CN", "en"];
      const zhCopy = getWorkflowNodeCopy(id, zhLocale);
      const enCopy = getWorkflowNodeCopy(id, enLocale);
      for (const copy of [zhCopy, enCopy]) {
        expect(copy.cmd.length).toBeGreaterThan(0);
        expect(copy.tagline.length).toBeGreaterThan(0);
        expect(copy.phase.length).toBeGreaterThan(0);
        expect(copy.desc.length).toBeGreaterThan(0);
        expect(copy.when.length).toBeGreaterThan(0);
        expect(copy.contextAdvice.length).toBeGreaterThan(0);
        expect(copy.files.length).toBeGreaterThan(0);
        expect(copy.defaultPrompt.length).toBeGreaterThan(0);
        expect(copy.primaryLabel.length).toBeGreaterThan(0);
        expect(copy.secondaryAction.label.length).toBeGreaterThan(0);
        if (node.tertiaryAction) {
          expect(copy.tertiaryAction?.label.length ?? 0).toBeGreaterThan(0);
        }

        for (const value of [
          copy.tagline,
          copy.phase,
          copy.desc,
          copy.when,
          copy.contextAdvice,
          copy.files,
          copy.defaultPrompt,
          copy.primaryLabel,
          copy.secondaryAction.label,
          copy.tertiaryAction?.label ?? "",
        ]) {
          expect(value.startsWith("taskfoldProject.")).toBe(false);
        }
      }
      expect(zhCopy.tagline).not.toBe(enCopy.tagline);
      expect(zhCopy.desc).not.toBe(enCopy.desc);
      expect(zhCopy.when).not.toBe(enCopy.when);
      expect(zhCopy.contextAdvice).not.toBe(enCopy.contextAdvice);
      expect(zhCopy.primaryLabel).not.toBe(enCopy.primaryLabel);
      expect(zhCopy.secondaryAction.label).not.toBe(enCopy.secondaryAction.label);
      if (node.tertiaryAction) {
        expect(zhCopy.tertiaryAction?.label).not.toBe(enCopy.tertiaryAction?.label);
      }
    }
  });

  it("ensures every route, stage, supporting skill, and env check points to existing nodes", () => {
    expect(WORKFLOW_ROUTE_ORDER).toEqual([
      "init",
      "clear_goal",
      "small_change",
      "foggy_goal",
      "triage",
      "bug_diagnosis",
      "arch_health",
      "ask_matt",
    ]);

    for (const routeId of WORKFLOW_ROUTE_ORDER) {
      const route = WORKFLOW_ROUTES[routeId];
      expect(route.id).toBe(routeId);
      expect(isWorkflowNodeId(route.firstNode)).toBe(true);
      expect(route.stages.length).toBeGreaterThan(0);
      for (const text of [
        route.badge,
        route.title,
        route.shortDesc,
        route.flowTitle,
        route.flowDesc,
        route.contextRule,
      ]) {
        const zh = pickLocalizedText(text, "zh-CN");
        const en = pickLocalizedText(text, "en");
        expect(zh.length).toBeGreaterThan(0);
        expect(en.length).toBeGreaterThan(0);
        expect(zh.startsWith("taskfoldProject.")).toBe(false);
        expect(en.startsWith("taskfoldProject.")).toBe(false);
        // badge 是 slash 命令，两种语言一致
        if (text === route.badge) {
          expect(zh).toMatch(/^\//);
        } else {
          expect(zh).not.toBe(en);
        }
      }

      for (const stage of route.stages) {
        const zhGroup = pickLocalizedText(stage.group, "zh-CN");
        const enGroup = pickLocalizedText(stage.group, "en");
        expect(zhGroup.length).toBeGreaterThan(0);
        expect(enGroup.length).toBeGreaterThan(0);
        expect(zhGroup.startsWith("taskfoldProject.")).toBe(false);
        expect(enGroup.startsWith("taskfoldProject.")).toBe(false);
        const zhScope = pickLocalizedText(stage.sessionScope, "zh-CN");
        const enScope = pickLocalizedText(stage.sessionScope, "en");
        expect(zhScope.length).toBeGreaterThan(0);
        expect(enScope.length).toBeGreaterThan(0);
        expect(zhScope).not.toBe(enScope);
        if (stage.milestone) {
          const zhMilestone = pickLocalizedText(stage.milestone, "zh-CN");
          const enMilestone = pickLocalizedText(stage.milestone, "en");
          expect(zhMilestone.startsWith("taskfoldProject.")).toBe(false);
          expect(enMilestone.startsWith("taskfoldProject.")).toBe(false);
          expect(zhMilestone).not.toBe(enMilestone);
        }
        if (stage.side) {
          const zhSide = pickLocalizedText(stage.side.label, "zh-CN");
          const enSide = pickLocalizedText(stage.side.label, "en");
          expect(zhSide.startsWith("taskfoldProject.")).toBe(false);
          expect(enSide.startsWith("taskfoldProject.")).toBe(false);
          expect(zhSide).not.toBe(enSide);
        }
        expect(Boolean(stage.items?.length || stage.stack?.length)).toBe(true);
        for (const id of stage.items ?? []) {
          expect(isWorkflowNodeId(id)).toBe(true);
        }
        for (const id of stage.stack ?? []) {
          expect(isWorkflowNodeId(id)).toBe(true);
        }
        if (stage.alt) {
          expect(isWorkflowNodeId(stage.alt)).toBe(true);
        }
        if (stage.side) {
          expect(isWorkflowNodeId(stage.side.node)).toBe(true);
        }
        for (const itemBreak of stage.breaks ?? []) {
          expect(stage.items).toContain(itemBreak.afterNode);
          const zhBreak = pickLocalizedText(itemBreak.label, "zh-CN");
          const enBreak = pickLocalizedText(itemBreak.label, "en");
          expect(zhBreak.length).toBeGreaterThan(0);
          expect(enBreak.length).toBeGreaterThan(0);
          expect(zhBreak).not.toBe(enBreak);
        }
      }
    }

    for (const id of SUPPORTING_WORKFLOW_NODE_IDS) {
      expect(isWorkflowNodeId(id)).toBe(true);
    }

    // Spot-check exact stage topology matches approved v3 prototype
    expect(WORKFLOW_ROUTES.init.stages.map((s) => s.muted ?? false)).toEqual([
      false,
      true,
      true,
      true,
    ]);
    expect(WORKFLOW_ROUTES.clear_goal.stages).toHaveLength(3);
    expect(WORKFLOW_ROUTES.clear_goal.stages[0]?.items).toEqual([
      "grill-with-docs",
      "to-spec",
      "to-tickets",
    ]);
    expect(WORKFLOW_ROUTES.clear_goal.stages[0]?.breaks?.map((itemBreak) => itemBreak.afterNode)).toEqual([
      "grill-with-docs",
    ]);
    expect(WORKFLOW_ROUTES.clear_goal.stages[0]?.side?.node).toBe("prototype");
    expect(WORKFLOW_ROUTES.clear_goal.stages[1]?.alt).toBe("implement-spec");
    expect(WORKFLOW_ROUTES.foggy_goal.stages[1]?.stack).toEqual([
      "prototype",
      "research",
      "grilling",
      "domain-modeling",
    ]);
    expect(WORKFLOW_ROUTES.foggy_goal.stages[3]?.items).toEqual(["implement-spec"]);
    expect(WORKFLOW_ROUTES.foggy_goal.stages[3]?.alt).toBe("implement");
    expect(WORKFLOW_ROUTES.triage.stages[0]?.items).toEqual(["triage"]);
    expect(WORKFLOW_ROUTES.bug_diagnosis.stages[0]?.items).toEqual(["diagnosing-bugs"]);
    expect(WORKFLOW_ROUTES.bug_diagnosis.stages[1]?.side?.node).toBe("improve-arch");
    expect(WORKFLOW_ROUTES.arch_health.stages[0]?.items).toEqual(["improve-arch"]);
    expect(WORKFLOW_ROUTES.arch_health.stages[0]?.side?.node).toBe("codebase-design");
    expect(WORKFLOW_ROUTES.ask_matt.stages[0]?.items).toEqual(["ask-matt"]);
  });

  it("exposes safe type guards and locale resolution", () => {
    expect(isWorkflowNodeId("setup")).toBe(true);
    expect(isWorkflowNodeId("unknown-node")).toBe(false);
    expect(isWorkflowRouteId("foggy_goal")).toBe(true);
    expect(isWorkflowRouteId("nope")).toBe(false);
    expect(resolveWorkflowLocale("zh-CN")).toBe("zh-CN");
    expect(resolveWorkflowLocale("en")).toBe("en");
    expect(resolveWorkflowLocale(undefined)).toBe("en");
    expect(pickLocalizedText({ "zh-CN": "中文", en: "English" }, "zh-CN")).toBe("中文");
    expect(pickLocalizedText({ "zh-CN": "中文", en: "English" }, "en")).toBe("English");
  });

  it("detects route containment and resolves primary routes for workflow nodes", () => {
    expect(routeContainsNode("init", "setup")).toBe(true);
    expect(routeContainsNode("clear_goal", "setup")).toBe(false);
    expect(routeContainsNode("foggy_goal", "setup")).toBe(false);
    expect(routeContainsNode("triage", "setup")).toBe(false);

    expect(routeContainsNode("clear_goal", "prototype")).toBe(true);
    expect(routeContainsNode("clear_goal", "implement-spec")).toBe(true);
    expect(routeContainsNode("foggy_goal", "domain-modeling")).toBe(true);
    expect(routeContainsNode("triage", "triage")).toBe(true);
    expect(routeContainsNode("bug_diagnosis", "diagnosing-bugs")).toBe(true);
    expect(routeContainsNode("arch_health", "improve-arch")).toBe(true);
    expect(routeContainsNode("clear_goal", "ask-matt")).toBe(false);
    expect(routeContainsNode("ask_matt", "ask-matt")).toBe(true);

    expect(findRouteContainingNode("setup", "foggy_goal")).toBe("init");
    expect(findRouteContainingNode("domain-modeling", "clear_goal")).toBe("foggy_goal");
    expect(findRouteContainingNode("domain-modeling", "foggy_goal")).toBe("foggy_goal");
    expect(findRouteContainingNode("to-tickets", "triage")).toBe("clear_goal");
    expect(findRouteContainingNode("implement", "triage")).toBe("triage");
    expect(findRouteContainingNode("ask-matt", "clear_goal")).toBe("ask_matt");
  });
});

describe("workflow state transitions and recommendations", () => {
  it("maps fresh uninitialized repo to init route and active setup", () => {
    const freshEnv = makeEnv();
    const states = computeWorkflowNodeStates(freshEnv);

    expect(recommendedRouteForEnv(freshEnv)).toBe("init");
    expect(recommendedNodeForEnv(freshEnv)).toBe("setup");
    expect(states.setup).toBe("active");
    expect(states["grill-with-docs"]).toBe("pending");
    expect(states.implement).toBe("pending");
  });

  it("maps initialized repo without scratch tickets to clear_goal and active grill-with-docs", () => {
    const readyEnv = makeEnv({
      repo: {
        hasDocsAgentsTracker: true,
        hasDocsAgentsTriageLabels: true,
        hasDocsAgentsDomain: true,
        trackerKind: "local",
        hasGlossary: true,
        hasAdrDir: true,
        hasTaskfoldDir: true,
        hasScratchDir: false,
      },
    });
    const states = computeWorkflowNodeStates(readyEnv);

    expect(recommendedRouteForEnv(readyEnv)).toBe("clear_goal");
    expect(recommendedNodeForEnv(readyEnv)).toBe("grill-with-docs");
    expect(states.setup).toBe("done");
    expect(states["grill-with-docs"]).toBe("active");
    expect(states.implement).toBe("pending");
  });

  it("maps foggy map-only scratch state to foggy_goal and active wayfinder", () => {
    const foggyEnv = makeEnv({
      repo: {
        hasDocsAgentsTracker: true,
        hasDocsAgentsTriageLabels: false,
        hasDocsAgentsDomain: true,
        trackerKind: "local",
        hasGlossary: true,
        hasAdrDir: false,
        hasTaskfoldDir: true,
        hasScratchDir: true,
      },
      scratch: {
        featureCount: 1,
        totalIssues: 0,
        frontierCount: 0,
        blockedCount: 0,
        completedCount: 0,
        features: [
          {
            feature: "big-rewrite",
            hasSpec: false,
            hasMap: true,
            issueCount: 0,
            frontierCount: 0,
            blockedCount: 0,
            completedCount: 0,
          },
        ],
      },
    });
    const states = computeWorkflowNodeStates(foggyEnv);

    expect(recommendedRouteForEnv(foggyEnv)).toBe("foggy_goal");
    expect(recommendedNodeForEnv(foggyEnv)).toBe("wayfinder");
    expect(states.setup).toBe("done");
    expect(states.wayfinder).toBe("active");
  });

  it("maps active scratch tickets to implementation active", () => {
    const activeEnv = makeEnv({
      projectKey: "auth-refactor",
      repo: {
        hasDocsAgentsTracker: true,
        hasDocsAgentsTriageLabels: true,
        hasDocsAgentsDomain: true,
        trackerKind: "local",
        hasGlossary: true,
        hasAdrDir: true,
        hasTaskfoldDir: true,
        hasScratchDir: true,
      },
      scratch: {
        featureCount: 1,
        totalIssues: 5,
        frontierCount: 2,
        blockedCount: 1,
        completedCount: 2,
        features: [
          {
            feature: "auth-refactor",
            hasSpec: true,
            hasMap: false,
            issueCount: 5,
            frontierCount: 2,
            blockedCount: 1,
            completedCount: 2,
          },
        ],
      },
    });
    const states = computeWorkflowNodeStates(activeEnv);

    expect(recommendedRouteForEnv(activeEnv)).toBe("clear_goal");
    expect(recommendedNodeForEnv(activeEnv)).toBe("implement");
    expect(states.setup).toBe("done");
    expect(states["grill-with-docs"]).toBe("done");
    expect(states["to-spec"]).toBe("done");
    expect(states["to-tickets"]).toBe("done");
    expect(states.implement).toBe("active");
    expect(states["implement-spec"]).toBe("active");
    expect(states["code-review"]).toBe("active");
  });

  it("transitions implement to done once all scratch tickets complete", () => {
    const doneEnv = makeEnv({
      repo: {
        hasDocsAgentsTracker: true,
        hasDocsAgentsTriageLabels: true,
        hasDocsAgentsDomain: true,
        trackerKind: "github",
        hasGlossary: true,
        hasAdrDir: true,
        hasTaskfoldDir: true,
        hasScratchDir: true,
      },
      scratch: {
        featureCount: 1,
        totalIssues: 3,
        frontierCount: 0,
        blockedCount: 0,
        completedCount: 3,
        features: [
          {
            feature: "done-feature",
            hasSpec: true,
            hasMap: false,
            issueCount: 3,
            frontierCount: 0,
            blockedCount: 0,
            completedCount: 3,
          },
        ],
      },
    });
    const states = computeWorkflowNodeStates(doneEnv);

    expect(recommendedNodeForEnv(doneEnv)).toBe("code-review");
    expect(states.implement).toBe("done");
    expect(states["code-review"]).toBe("active");
    expect(states.pr).toBe("active");
    expect(states.retro).toBe("active");
  });

  it("handles null env safely", () => {
    expect(recommendedRouteForEnv(null)).toBe("init");
    expect(recommendedNodeForEnv(undefined)).toBe("setup");
    expect(computeWorkflowNodeStates(null).setup).toBe("active");
  });
});

describe("node checks and env check items in zh-CN and en", () => {
  it("computes real node checks for fresh and active repos in both locales", () => {
    const freshEnv = makeEnv({
      globalSkills: {
        totalExpected: 27,
        installedCount: 25,
        installedSkills: ["setup-matt-pocock-skills"],
        missingSkills: ["implement", "retro"],
        agentsDirPath: "~/.agents/skills/",
      },
    });

    const activeEnv = makeEnv({
      repo: {
        hasDocsAgentsTracker: true,
        hasDocsAgentsTriageLabels: true,
        hasDocsAgentsDomain: true,
        trackerKind: "local",
        hasGlossary: true,
        hasAdrDir: true,
        hasTaskfoldDir: true,
        hasScratchDir: true,
      },
      scratch: {
        featureCount: 1,
        totalIssues: 4,
        frontierCount: 2,
        blockedCount: 1,
        completedCount: 1,
        features: [
          {
            feature: "auth-refactor",
            hasSpec: true,
            hasMap: false,
            issueCount: 4,
            frontierCount: 2,
            blockedCount: 1,
            completedCount: 1,
          },
        ],
      },
    });

    for (const locale of ["zh-CN", "en"] as const) {
      const setupFresh = computeChecksForNode("setup", freshEnv, locale);
      expect(setupFresh.some((c) => !c.ok)).toBe(true);
      expect(setupFresh[0]?.text).toContain("25/27");

      const implFresh = computeChecksForNode("implement", freshEnv, locale);
      expect(implFresh[0]?.ok).toBe(false);

      const implActive = computeChecksForNode("implement", activeEnv, locale);
      expect(implActive.some((c) => c.ok && c.text.includes("Frontier"))).toBe(true);

      for (const id of WORKFLOW_NODE_ORDER) {
        const checks = computeChecksForNode(id, activeEnv, locale);
        expect(checks.length).toBeGreaterThan(0);
        for (const item of checks) {
          expect(item.text.trim().length).toBeGreaterThan(0);
        }
      }
    }

    expect(computeChecksForNode("nonexistent", activeEnv, "en")).toEqual([]);
    expect(computeChecksForNode("setup", null, "zh-CN")[0]?.ok).toBe(false);
  });

  it("builds concise 4-item env check summaries in zh-CN and en", () => {
    const freshEnv = makeEnv({ mcpConnected: false });
    const readyEnv = makeEnv({
      repo: {
        hasDocsAgentsTracker: true,
        hasDocsAgentsTriageLabels: true,
        hasDocsAgentsDomain: true,
        trackerKind: "local",
        hasGlossary: true,
        hasAdrDir: true,
        hasTaskfoldDir: true,
        hasScratchDir: true,
      },
      scratch: {
        featureCount: 1,
        totalIssues: 3,
        frontierCount: 2,
        blockedCount: 0,
        completedCount: 1,
        features: [
          {
            feature: "workflow-ui",
            hasSpec: true,
            hasMap: false,
            issueCount: 3,
            frontierCount: 2,
            blockedCount: 0,
            completedCount: 1,
          },
        ],
      },
    });

    for (const locale of ["zh-CN", "en"] as const) {
      const freshItems = buildEnvCheckItems(freshEnv, locale);
      expect(freshItems).toHaveLength(4);
      for (const item of freshItems) {
        expect(isWorkflowNodeId(item.node)).toBe(true);
      }
      const freshSummary = summarizeEnvCheckItems(freshItems, freshEnv, locale);
      expect(freshSummary.tone).toBe("warn");
      expect(freshSummary.readyCount).toBe(1);

      const readyItems = buildEnvCheckItems(readyEnv, locale);
      expect(readyItems).toHaveLength(4);
      expect(readyItems.every((item) => item.ok)).toBe(true);
      const readySummary = summarizeEnvCheckItems(readyItems, readyEnv, locale);
      expect(readySummary.tone).toBe("success");
      expect(readySummary.readyCount).toBe(4);
      expect(readySummary.totalCount).toBe(4);

      const pendingItems = buildEnvCheckItems(null, locale);
      expect(pendingItems).toHaveLength(4);
      expect(pendingItems.every((item) => !item.ok)).toBe(true);
    }
  });
});

describe("taskfold-workflow.css token hygiene", () => {
  it("uses only Taskfold CSS custom properties with zero hardcoded hex or rgb colors", () => {
    const cssPath = path.resolve(
      process.cwd(),
      "packages/ui/src/styles/taskfold-workflow.css",
    );
    const css = fs.readFileSync(cssPath, "utf8");

    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\s*\(/i);
    expect(css).not.toMatch(/\bhsl\s*\(/i);
    expect(css).not.toMatch(/:root\b/);
    expect(css).not.toMatch(/transition\s*:\s*all\b/i);

    for (const token of [
      "--bg",
      "--panel",
      "--panel-strong",
      "--text",
      "--muted",
      "--border",
      "--border-strong",
      "--accent",
      "--accent-foreground",
      "--danger",
      "--warn",
      "--info",
      "--success",
      "--font-body",
      "--font-mono",
    ]) {
      expect(css).toContain(token);
    }

    expect(css).toContain("minmax(0, 1fr) clamp(320px, 31%, 390px)");
    expect(css).toContain("1024px");
    expect(css).toContain(".taskfold-workflow__inspector-backdrop");
    expect(css).not.toContain(".taskfold-workflow__pulse");
    expect(css).not.toContain("tf-is-highlighted");
    expect(css).toContain(".tf-is-mainline");
    expect(css).toContain(".tf-is-optional");
    expect(css).toContain(".taskfold-workflow__bridge-hint");
  });
});

describe("workflow guide has no Taskfold board coupling", () => {
  it("evaluates env health from skills and tracker only", () => {
    const readyEnv = makeEnv({
      repo: {
        hasDocsAgentsTracker: true,
        hasDocsAgentsTriageLabels: true,
        hasDocsAgentsDomain: true,
        trackerKind: "local",
        hasGlossary: true,
        hasAdrDir: true,
        hasTaskfoldDir: false,
        hasScratchDir: true,
      },
      mcpConnected: false,
    });
    expect(isWorkflowEnvHealthy(readyEnv)).toBe(true);
    expect(isWorkflowEnvHealthy(makeEnv())).toBe(false);
  });

  it("never mentions Taskfold, board or MCP in any node, route, or env item copy", () => {
    const forbidden = /taskfold|看板|\bboard\b|\bMCP\b|\.taskfold/i;
    const env = makeEnv();
    for (const locale of ["zh-CN", "en"] as const) {
      for (const id of WORKFLOW_NODE_ORDER) {
        const copy = getWorkflowNodeCopy(id, locale);
        for (const value of Object.values(copy)) {
          if (typeof value === "string") {
            expect(value, `${locale} node ${id}`).not.toMatch(forbidden);
          }
        }
        for (const check of computeChecksForNode(id, env, locale)) {
          expect(check.text, `${locale} check ${id}`).not.toMatch(forbidden);
        }
      }
      for (const routeId of WORKFLOW_ROUTE_ORDER) {
        const route = WORKFLOW_ROUTES[routeId];
        const texts = [route.badge, route.title, route.shortDesc, route.flowTitle, route.flowDesc, route.contextRule];
        for (const stage of route.stages) {
          texts.push(stage.group, stage.sessionScope);
        }
        for (const text of texts) {
          expect(pickLocalizedText(text, locale), `${locale} route ${routeId}`).not.toMatch(forbidden);
        }
      }
      for (const item of [...buildEnvCheckItems(env, locale), ...buildEnvCheckItems(null, locale)]) {
        expect(`${item.title} ${item.detail}`, `${locale} env ${item.id}`).not.toMatch(forbidden);
      }
    }
  });
});
