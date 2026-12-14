// @vitest-environment jsdom
import { render } from "lit";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type {
  TaskfoldBoardSummary,
  TaskfoldCard,
  TaskfoldProjectView,
} from "@taskfold/core/contract/index.js";
import { UNCONFIGURED_TASKFOLD_STATUSES } from "@taskfold/core/status-registry.js";
import type { TaskfoldWorkflowEnvReport } from "../packages/ui/src/host.ts";
import { i18n } from "../packages/ui/src/i18n/index.ts";
import { renderOverview } from "../packages/ui/src/pages/projects/overview-view.ts";
import { renderTaskfoldProjects } from "../packages/ui/src/pages/projects/project-view.ts";
import {
  createTaskfoldProjectUiState,
  type TaskfoldProjectViewController,
} from "../packages/ui/src/pages/projects/project-view-types.ts";
import { getWorkflowNodeCopy } from "../packages/ui/src/pages/projects/workflow-catalog.ts";
import {
  renderPstack,
  renderWorkflow,
  renderWorkflowOverviewBanner,
} from "../packages/ui/src/pages/projects/workflow-view.ts";

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");

afterEach(async () => {
  document.body.innerHTML = "";
  if (originalClipboardDescriptor) {
    Object.defineProperty(navigator, "clipboard", originalClipboardDescriptor);
  } else {
    Reflect.deleteProperty(navigator, "clipboard");
  }
  await i18n.setLocale("en", { persist: false });
  vi.restoreAllMocks();
});

const ALL_SKILLS = [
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
];

function makeEnv(overrides?: Partial<TaskfoldWorkflowEnvReport>): TaskfoldWorkflowEnvReport {
  return {
    checkedAt: 1_700_000_000_000,
    workspacePath: "/repos/demo-app",
    globalSkills: {
      totalExpected: 27,
      installedCount: 27,
      installedSkills: [...ALL_SKILLS],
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

function makeProjectSummary(id = "demo"): TaskfoldBoardSummary {
  return {
    id,
    name: "Demo Repo",
    position: 1000,
    updatedAt: 1000,
    active: 3,
    archived: 0,
    total: 4,
    byStatus: { todo: 3, done: 1 },
  };
}

function makeProjectView(id = "demo"): TaskfoldProjectView {
  return {
    board: {
      id,
      name: "Demo Repo",
      position: 1000,
      createdAt: 1000,
      updatedAt: 1000,
      defaultWorkspace: { kind: "dir", path: "/repos/demo-app" },
    },
    milestones: [],
    cards: [],
    statuses: [...UNCONFIGURED_TASKFOLD_STATUSES],
  };
}

function makeController(overrides: {
  connected?: boolean;
  locale?: "en" | "zh-CN";
  projectManagementEnabled?: boolean;
  documentsEnabled?: boolean;
  project?: TaskfoldProjectView | null;
  projects?: TaskfoldBoardSummary[];
  screen?: TaskfoldProjectViewController["state"]["screen"];
  workflowEnv?: TaskfoldWorkflowEnvReport | null;
  workflowRoute?: TaskfoldProjectViewController["state"]["workflowRoute"];
  workflowSelectedNode?: string;
} = {}): TaskfoldProjectViewController {
  const state = createTaskfoldProjectUiState();
  state.project = overrides.project === undefined ? null : overrides.project;
  state.projects = overrides.projects ?? (state.project ? [makeProjectSummary(state.project.board.id)] : []);
  state.selectedProjectId = state.project ? state.project.board.id : null;
  state.screen = overrides.screen ?? "workflow";
  state.workflowEnv = overrides.workflowEnv === undefined ? null : overrides.workflowEnv;
  state.workflowRoute = overrides.workflowRoute ?? "init";
  state.workflowSelectedNode = overrides.workflowSelectedNode ?? "setup";

  const controller: TaskfoldProjectViewController = {
    state,
    connected: overrides.connected ?? true,
    executionEnabled: false,
    cardEditingEnabled: true,
    projectManagementEnabled: overrides.projectManagementEnabled ?? true,
    documentsEnabled: overrides.documentsEnabled ?? true,
    openCardFileEnabled: true,
    cardFlowEnabled: true,
    agentBridgeCapabilities: { canDispatchSession: true, canUpdateContext: true },
    locale: overrides.locale ?? "en",
    requestUpdate: vi.fn(),
    refresh: vi.fn(),
    setLocale: vi.fn(),
    selectProject: vi.fn(),
    setScreen: vi.fn((screen) => {
      state.screen = screen;
    }),
    openModal: vi.fn(),
    closeModal: vi.fn(),
    createProject: vi.fn(),
    updateProject: vi.fn(),
    archiveProject: vi.fn(),
    createCard: vi.fn(),
    cardImages: {
      upload: vi.fn(),
      stage: vi.fn(),
      resolve: vi.fn(),
      isPending: () => false,
    },
    updateCardStatus: vi.fn(),
    updateCardAgent: vi.fn(),
    updateCardPriority: vi.fn(),
    updateCardTitle: vi.fn(),
    updateCardLabels: vi.fn(),
    addCardComment: vi.fn(),
    blockCard: vi.fn(),
    unblockCard: vi.fn(),
    promoteCard: vi.fn(),
    duplicateCard: vi.fn(),
    deleteCard: vi.fn(),
    archiveCard: vi.fn(),
    moveCardMilestone: vi.fn(),
    moveCardRequirement: vi.fn(),
    focusRequirement: vi.fn(),
    clearRequirementFocus: vi.fn(),
    saveBoardView: vi.fn(),
    deleteBoardView: vi.fn(),
    moveCardProject: vi.fn(),
    updateBoardView: vi.fn(),
    setGraphMode: vi.fn(),
    setGraphZoom: vi.fn(),
    createGraphRelation: vi.fn(),
    deleteGraphRelation: vi.fn(),
    selectMoveCardProjectTarget: vi.fn(),
    reorderProjects: vi.fn(),
    reorderMilestones: vi.fn(),
    reorderDocuments: vi.fn(),
    openDocument: vi.fn(),
    refreshDocument: vi.fn(),
    startDocumentEdit: vi.fn(),
    previewDocumentDraft: vi.fn(),
    cancelDocumentEdit: vi.fn(),
    saveDocumentContent: vi.fn(),
    documentImages: { upload: vi.fn(), resolve: vi.fn() },
    saveMilestone: vi.fn(),
    completeMilestone: vi.fn(),
    archiveMilestone: vi.fn(),
    saveDocument: vi.fn(),
    hideDocument: vi.fn(),
    deleteDocument: vi.fn(),
    updateCardDelivery: vi.fn(),
    beginDeliveryEdit: vi.fn(),
    startCardEdit: vi.fn(),
    cancelCardEdit: vi.fn(),
    requestCancelCardEdit: vi.fn(),
    saveCardEdit: vi.fn(),
    openCardFile: vi.fn(),
    prepareCardExecution: vi.fn(),
    startCardExecution: vi.fn(),
    refreshCardExecution: vi.fn(),
    steerCardExecution: vi.fn(),
    abortCardExecution: vi.fn(),
    createSourceReference: vi.fn(),
    updateSourceReference: vi.fn(),
    deleteSourceReference: vi.fn(),
    reorderSourceReferences: vi.fn(),
    addProof: vi.fn(),
    deleteProof: vi.fn(),
    addArtifact: vi.fn(),
    deleteArtifact: vi.fn(),
    answerQuestions: vi.fn(),
    withdrawQuestion: vi.fn(),
    dispatchCardToAgent: vi.fn(),
    dispatchFeatureToAgent: vi.fn(),
    dispatchFrontierToAgent: vi.fn(),
    refreshWorkflowEnv: vi.fn(),
    selectWorkflowRoute: vi.fn((route) => {
      state.workflowRoute = route;
      state.workflowRouteAutoPicked = true;
      state.workflowSelectedNode =
        route === "init"
          ? "setup"
          : route === "clear_goal"
            ? "grill-with-docs"
            : route === "small_change"
              ? "implement"
              : route === "foggy_goal"
              ? "wayfinder"
              : route === "triage"
                ? "triage"
                : route === "arch_health"
                  ? "improve-arch"
                  : route === "ask_matt"
                    ? "ask-matt"
                    : "diagnosing-bugs";
    }),
    selectWorkflowNode: vi.fn((nodeId) => {
      state.workflowSelectedNode = nodeId;
      state.workflowRouteAutoPicked = true;
    }),
    dispatchSkillToAgent: vi.fn(),
    openScratchFeatureDoc: vi.fn(),
    attachCardContext: vi.fn(),
    copyConversationLink: vi.fn(),
  };

  return controller;
}

describe("workflow-view UI rendering and interactions", () => {
  it("renders workflow screen without project on fresh workspace, with back-to-overview navigation and zero inline styles", () => {
    const controller = makeController({
      project: null,
      projects: [],
      screen: "workflow",
      workflowEnv: makeEnv(),
      workflowRoute: "init",
      workflowSelectedNode: "setup",
    });
    const root = document.createElement("div");

    render(renderTaskfoldProjects(controller), root);

    // Must not render emptyProject placeholder
    expect(root.querySelector(".taskfold-project__blank")).toBeNull();
    expect(root.querySelector(".taskfold-workflow")).not.toBeNull();

    // Slim sub-header shows Back to Overview + active Workflow tab
    const backBtn = root.querySelector<HTMLButtonElement>('[data-workflow-action="back-overview"]');
    expect(backBtn).not.toBeNull();
    backBtn!.click();
    expect(controller.setScreen).toHaveBeenCalledWith("overview");

    // Inspector shows /setup-matt-pocock-skills, missing issue-tracker check, and prompt preview
    expect(root.querySelector(".taskfold-workflow__inspector-cmd")?.textContent).toBe(
      "/setup-matt-pocock-skills",
    );
    expect(root.querySelector(".taskfold-workflow__status-badge")?.textContent?.trim()).toBe("Suggested");
    expect(root.querySelector(".taskfold-workflow__inspector-checks")?.textContent).toContain(
      "Missing docs/agents/issue-tracker.md",
    );
    expect(root.querySelector(".taskfold-workflow__inspector-prompt")?.textContent).toContain(
      "/setup-matt-pocock-skills",
    );

    // Zero inline style= attributes and zero hardcoded hex/rgb colors in SVG
    expect(root.querySelectorAll("[style]")).toHaveLength(0);
    const svgHtml = [...root.querySelectorAll("svg")].map((el) => el.outerHTML).join("\n");
    expect(svgHtml).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(svgHtml).not.toMatch(/\brgba?\s*\(/i);

    // Primary and secondary dispatch buttons invoke dispatchSkillToAgent
    const copy = getWorkflowNodeCopy("setup", "en");
    root.querySelector<HTMLButtonElement>('[data-workflow-action="dispatch-primary"]')!.click();
    expect(controller.dispatchSkillToAgent).toHaveBeenCalledWith(
      "/setup-matt-pocock-skills",
      copy.defaultPrompt,
      "current",
    );

    root.querySelector<HTMLButtonElement>('[data-workflow-action="secondary"]')!.click();
    expect(controller.dispatchSkillToAgent).toHaveBeenCalledWith(
      "/setup-matt-pocock-skills",
      copy.defaultPrompt,
      "new",
    );
  });

  it("places Matt Guide tab right after Graph when project is selected and renders all 7 scenario routes", () => {
    const project = makeProjectView("alpha");
    const readyEnv = makeEnv({
      projectKey: "alpha",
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
    const controller = makeController({
      project,
      screen: "workflow",
      workflowEnv: readyEnv,
      workflowRoute: "clear_goal",
      workflowSelectedNode: "grill-with-docs",
    });
    const root = document.createElement("div");

    render(renderTaskfoldProjects(controller), root);

    const tabLabels = [...root.querySelectorAll<HTMLButtonElement>(".taskfold-project__tabs button")].map(
      (btn) => btn.textContent?.trim(),
    );
    expect(tabLabels.indexOf("Graph")).toBeGreaterThanOrEqual(0);
    expect(tabLabels[tabLabels.indexOf("Graph") + 1]).toBe("Matt Guide");
    expect(tabLabels).toEqual(
      expect.arrayContaining([
        "Board",
        "Graph",
        "Matt Guide",
        "Trash",
        "Settings",
        "Documents",
      ]),
    );
    const activeTab = root.querySelector(".taskfold-project__tabs button.tf-is-active");
    expect(activeTab?.textContent?.trim()).toBe("Matt Guide");

    // 8 scenario route cards: badge shows the slash command, no illustrations
    const routeCards = [...root.querySelectorAll<HTMLButtonElement>(".taskfold-workflow__route-card")];
    expect(routeCards.map((c) => c.dataset.workflowRoute)).toEqual([
      "init",
      "clear_goal",
      "small_change",
      "foggy_goal",
      "triage",
      "bug_diagnosis",
      "arch_health",
      "ask_matt",
    ]);
    expect(routeCards.map((c) => c.querySelector(".taskfold-workflow__route-badge")?.textContent)).toEqual([
      "/setup-matt-pocock-skills",
      "/grill-with-docs",
      "/implement",
      "/wayfinder",
      "/triage",
      "/diagnosing-bugs",
      "/improve-codebase-architecture",
      "/ask-matt",
    ]);
    for (const card of routeCards) {
      expect(card.querySelector("svg")).toBeNull();
    }

    // clear_goal renders milestone chip, alt pill, and side pill
    expect(root.querySelector(".taskfold-workflow__milestone-chip")?.textContent).toBe("Clear goal");
    expect(root.querySelector('.taskfold-workflow__flow-card [data-workflow-node="implement-spec"]')).not.toBeNull();
    expect(root.querySelector('.taskfold-workflow__flow-card [data-workflow-node="prototype"]')).not.toBeNull();

    // Switch route card to foggy_goal and re-render
    root.querySelector<HTMLButtonElement>('[data-workflow-route="foggy_goal"]')!.click();
    expect(controller.selectWorkflowRoute).toHaveBeenCalledWith("foggy_goal");
    render(renderWorkflow(controller), root);

    expect(root.querySelector(".taskfold-workflow__stage-stack")).not.toBeNull();
    expect(root.querySelector(".taskfold-workflow__inspector-cmd")?.textContent).toBe("/wayfinder");

    // Click ask_matt route card, env check item, and supporting card
    expect(root.querySelector(".taskfold-workflow__link-btn")).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-workflow-route="ask_matt"]')!.click();
    expect(controller.selectWorkflowRoute).toHaveBeenCalledWith("ask_matt");
    render(renderWorkflow(controller), root);
    expect(root.querySelector(".taskfold-workflow__inspector-cmd")?.textContent).toBe("/ask-matt");

    root.querySelector<HTMLButtonElement>('[data-workflow-env-id="domain-docs"]')!.click();
    expect(controller.selectWorkflowNode).toHaveBeenCalledWith("domain-modeling");
    render(renderWorkflow(controller), root);
    expect(root.querySelector(".taskfold-workflow__inspector-cmd")?.textContent).toBe("/domain-modeling");

    root.querySelector<HTMLButtonElement>('.taskfold-workflow__supporting-card[data-workflow-node="improve-arch"]')!.click();
    expect(controller.selectWorkflowNode).toHaveBeenCalledWith("improve-arch");
    render(renderWorkflow(controller), root);
    expect(root.querySelector(".taskfold-workflow__inspector-cmd")?.textContent).toBe(
      "/improve-codebase-architecture",
    );

    // Refresh button triggers refreshWorkflowEnv
    root.querySelector<HTMLButtonElement>('[data-workflow-action="refresh-env"]')!.click();
    expect(controller.refreshWorkflowEnv).toHaveBeenCalledTimes(1);
  });

  it("dispatches skills from node actions without navigating to any Taskfold screen", () => {
    const project = makeProjectView("auth");
    const activeEnv = makeEnv({
      projectKey: "auth",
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
            feature: "auth",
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
    const controller = makeController({
      project,
      screen: "workflow",
      workflowEnv: activeEnv,
      workflowRoute: "clear_goal",
      workflowSelectedNode: "implement",
    });
    const root = document.createElement("div");

    render(renderWorkflow(controller), root);

    expect(root.querySelector(".taskfold-workflow__inspector-cmd")?.textContent).toBe("/implement");
    expect(root.querySelector(".taskfold-workflow__inspector-checks")?.textContent).toContain("2");

    // Primary dispatches the node skill to the current conversation
    root.querySelector<HTMLButtonElement>('[data-workflow-action="dispatch-primary"]')!.click();
    expect(controller.dispatchSkillToAgent).toHaveBeenCalledWith(
      "/implement",
      getWorkflowNodeCopy("implement", "en").defaultPrompt,
      "current",
    );

    // Secondary new_chat dispatches the same skill into a new conversation; /implement has no tertiary action
    root.querySelector<HTMLButtonElement>('[data-workflow-action="secondary"]')!.click();
    expect(controller.dispatchSkillToAgent).toHaveBeenCalledWith(
      "/implement",
      getWorkflowNodeCopy("implement", "en").defaultPrompt,
      "new",
    );
    expect(root.querySelector('[data-workflow-action="tertiary"]')).toBeNull();

    // to-tickets: secondary run_skill -> /implement, tertiary run_skill -> /implement-spec
    controller.state.workflowSelectedNode = "to-tickets";
    render(renderWorkflow(controller), root);
    root.querySelector<HTMLButtonElement>('[data-workflow-action="secondary"]')!.click();
    expect(controller.dispatchSkillToAgent).toHaveBeenCalledWith(
      "/implement",
      getWorkflowNodeCopy("implement", "en").defaultPrompt,
      "current",
    );
    root.querySelector<HTMLButtonElement>('[data-workflow-action="tertiary"]')!.click();
    expect(controller.dispatchSkillToAgent).toHaveBeenCalledWith(
      "/implement-spec",
      getWorkflowNodeCopy("implement-spec", "en").defaultPrompt,
      "current",
    );

    expect(controller.dispatchFrontierToAgent).not.toHaveBeenCalled();
    expect(controller.setScreen).not.toHaveBeenCalled();
  });

  it("renders loading, env error, agent feedback/error banners, and disables dispatches when disconnected", () => {
    const controller = makeController({
      connected: false,
      project: makeProjectView("alpha"),
      workflowEnv: null,
      workflowRoute: "init",
      workflowSelectedNode: "setup",
    });
    controller.state.workflowEnvLoading = true;
    controller.state.workflowEnvError = "bridge timeout";
    controller.state.agentActionFeedback = "Sent directly to the current running agent.";
    controller.state.agentActionError = "Agent failed";

    const root = document.createElement("div");
    render(renderWorkflow(controller), root);

    expect(root.querySelector(".taskfold-workflow__env-card .taskfold-workflow__loading")?.textContent).toContain(
      "Inspecting workspace",
    );
    expect(root.querySelector('.taskfold-workflow__env-card [role="alert"]')?.textContent).toContain(
      "bridge timeout",
    );
    expect(root.querySelector(".taskfold-workflow__feedback.tf-is-success")?.textContent).toContain(
      "Sent directly to the current running agent.",
    );
    expect(root.querySelector(".taskfold-workflow__feedback.tf-is-error")?.textContent).toContain(
      "Agent failed",
    );

    expect(
      root.querySelector<HTMLButtonElement>('[data-workflow-action="dispatch-primary"]')?.disabled,
    ).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-workflow-action="secondary"]')?.disabled).toBe(
      true,
    );
    expect(
      root.querySelector<HTMLButtonElement>('[data-workflow-action="refresh-env"]')?.disabled,
    ).toBe(true);
  });

  it("renders overview workflow CTA banner for both empty and populated workspaces while preserving existing overview contracts", () => {
    const root = document.createElement("div");

    // 1. Empty workspace (VS Code / Antigravity without projects)
    const emptyWsCtrl = makeController({
      project: null,
      projects: [],
      screen: "overview",
      projectManagementEnabled: false,
      workflowEnv: makeEnv(),
    });
    render(renderOverview(emptyWsCtrl), root);
    expect(root.querySelector(".taskfold-overview__workflow-bar")).not.toBeNull();
    expect(root.querySelector(".taskfold-project__blank")?.textContent).toContain(
      "No folder in this workspace has a .taskfold/ or .scratch/ directory",
    );
    const quickSetupBtn = root.querySelector<HTMLButtonElement>('[data-workflow-action="quick-setup"]');
    expect(quickSetupBtn).not.toBeNull();
    quickSetupBtn!.click();
    expect(emptyWsCtrl.selectWorkflowRoute).toHaveBeenCalledWith("init");
    expect(emptyWsCtrl.setScreen).toHaveBeenCalledWith("workflow");
    expect(root.querySelectorAll("[style]")).toHaveLength(0);

    // 2. Empty overview with projectManagementEnabled: true preserves emptyOverview + newProject
    const emptyMgmtCtrl = makeController({
      project: null,
      projects: [],
      screen: "overview",
      projectManagementEnabled: true,
      workflowEnv: null,
    });
    render(renderOverview(emptyMgmtCtrl), root);
    expect(root.querySelector(".taskfold-project__blank")?.textContent).toContain(
      "Create a project to start planning work.",
    );
    expect(root.querySelector(".taskfold-project__blank button.tf-btn--primary")?.textContent?.trim()).toBe(
      "New project",
    );
    root.querySelector<HTMLButtonElement>('[data-workflow-action="open-workflow"]')!.click();
    expect(emptyMgmtCtrl.setScreen).toHaveBeenCalledWith("workflow");

    // 3. Initialized workspace with projects shows envReadyCount badge and omits quick-setup
    const readyCtrl = makeController({
      project: null,
      projects: [makeProjectSummary("alpha")],
      screen: "overview",
      workflowEnv: makeEnv({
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
          totalIssues: 2,
          frontierCount: 1,
          blockedCount: 0,
          completedCount: 1,
          features: [
            {
              feature: "alpha",
              hasSpec: true,
              hasMap: false,
              issueCount: 2,
              frontierCount: 1,
              blockedCount: 0,
              completedCount: 1,
            },
          ],
        },
      }),
    });
    render(renderWorkflowOverviewBanner(readyCtrl), root);
    expect(root.querySelector(".taskfold-workflow__ratio-badge")?.textContent?.trim()).toBe(
      "4 / 4 ready",
    );
    expect(root.querySelector('[data-workflow-action="quick-setup"]')).toBeNull();
  });

  it("renders zh-CN localized copy and badges when locale is zh-CN", async () => {
    await i18n.setLocale("zh-CN", { persist: false });
    const controller = makeController({
      locale: "zh-CN",
      project: makeProjectView("alpha"),
      screen: "workflow",
      workflowEnv: makeEnv({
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
      }),
      workflowRoute: "clear_goal",
      workflowSelectedNode: "setup",
    });
    const root = document.createElement("div");

    render(renderTaskfoldProjects(controller), root);

    const activeTab = root.querySelector(".taskfold-project__tabs button.tf-is-active");
    expect(activeTab?.textContent?.trim()).toBe("Matt 向导");
    expect(root.querySelector(".taskfold-workflow__status-badge")?.textContent?.trim()).toBe("已完成");
    expect(root.querySelector(".taskfold-workflow__section-title")?.textContent).toContain(
      "当前处于哪个阶段",
    );
    expect(root.querySelector(".taskfold-workflow__ratio-badge")?.textContent?.trim()).toContain(
      "3 / 4 已就绪",
    );
  });

  it("disables bridge-only dispatch and refresh actions on non-Antigravity hosts without crashing", () => {
    const controller = makeController({
      connected: true,
      project: makeProjectView("alpha"),
      screen: "workflow",
      workflowEnv: null,
      workflowRoute: "clear_goal",
      workflowSelectedNode: "prototype",
    });
    controller.agentBridgeCapabilities = undefined;

    const root = document.createElement("div");
    render(renderTaskfoldProjects(controller), root);

    // Bridge-only actions are cleanly disabled when agentBridgeCapabilities is undefined
    expect(
      root.querySelector<HTMLButtonElement>('[data-workflow-action="dispatch-primary"]')?.disabled,
    ).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-workflow-action="secondary"]')?.disabled).toBe(
      true,
    ); // new_chat
    expect(root.querySelector<HTMLButtonElement>('[data-workflow-action="tertiary"]')?.disabled).toBe(
      true,
    ); // run_skill
    expect(
      root.querySelector<HTMLButtonElement>('[data-workflow-action="refresh-env"]')?.disabled,
    ).toBe(true);

    // Pure UI navigation & route/node selection still work normally without agentBridge
    root.querySelector<HTMLButtonElement>('[data-workflow-route="foggy_goal"]')!.click();
    expect(controller.selectWorkflowRoute).toHaveBeenCalledWith("foggy_goal");
    render(renderTaskfoldProjects(controller), root);

    // wayfinder only has a new_chat action, which also needs the agent bridge
    expect(root.querySelector<HTMLButtonElement>('[data-workflow-action="secondary"]')?.disabled).toBe(true);
    expect(root.querySelector('[data-workflow-action="tertiary"]')).toBeNull();
    expect(controller.setScreen).not.toHaveBeenCalled();
  });

  it("renders workflow cleanly without state.project after returning to overview and clicking CTA", () => {
    const controller = makeController({
      project: null,
      projects: [],
      screen: "workflow",
      workflowEnv: makeEnv(),
      workflowRoute: "init",
      workflowSelectedNode: "setup",
    });
    // Mimic project-host setScreen bounce behavior when project is null
    controller.setScreen = vi.fn((screen) => {
      if (screen !== "overview" && screen !== "workflow" && !controller.state.selectedProjectId) {
        controller.state.screen = "overview";
        return;
      }
      controller.state.screen = screen;
    });

    const root = document.createElement("div");
    render(renderTaskfoldProjects(controller), root);
    expect(root.querySelector(".taskfold-workflow")).not.toBeNull();

    // Simulate a screen bounce to overview (e.g., attempting open_board without project)
    controller.setScreen("board");
    expect(controller.state.screen).toBe("overview");
    render(renderTaskfoldProjects(controller), root);
    expect(root.querySelector(".taskfold-overview__workflow-bar")).not.toBeNull();

    // Clicking the overview CTA returns cleanly to renderWorkflow without state.project
    root.querySelector<HTMLButtonElement>('[data-workflow-action="open-workflow"]')!.click();
    expect(controller.state.screen).toBe("workflow");
    render(renderTaskfoldProjects(controller), root);
    expect(root.querySelector(".taskfold-workflow")).not.toBeNull();
    expect(root.querySelector(".taskfold-project__blank")).toBeNull();
  });

  it("syncs workflowRoute when clicking setupShortcut or env-item outside current route while keeping supporting cards on current route", () => {
    const controller = makeController({
      project: makeProjectView("alpha"),
      screen: "workflow",
      workflowEnv: makeEnv(),
      workflowRoute: "foggy_goal",
      workflowSelectedNode: "wayfinder",
    });
    const root = document.createElement("div");

    render(renderWorkflow(controller), root);

    // 1. Clicking setupShortcut from foggy_goal switches left route to init and selects setup
    const setupShortcutBtn = root.querySelector<HTMLButtonElement>(
      '.taskfold-workflow__env-card [data-workflow-node="setup"]',
    );
    expect(setupShortcutBtn).not.toBeNull();
    setupShortcutBtn!.click();
    expect(controller.selectWorkflowRoute).toHaveBeenCalledWith("init");
    expect(controller.selectWorkflowNode).toHaveBeenCalledWith("setup");
    expect(controller.state.workflowRoute).toBe("init");
    expect(controller.state.workflowSelectedNode).toBe("setup");

    render(renderWorkflow(controller), root);
    expect(root.querySelector(".taskfold-workflow__inspector-cmd")?.textContent).toBe(
      "/setup-matt-pocock-skills",
    );
    expect(
      root.querySelector('.taskfold-workflow__route-card.tf-is-active')?.getAttribute("data-workflow-route"),
    ).toBe("init");

    // 2. Clicking repo-tracker env-item from foggy_goal switches route to init and selects setup
    controller.selectWorkflowRoute = vi.fn(controller.selectWorkflowRoute!);
    controller.selectWorkflowNode = vi.fn(controller.selectWorkflowNode!);
    controller.state.workflowRoute = "foggy_goal";
    controller.state.workflowSelectedNode = "wayfinder";
    render(renderWorkflow(controller), root);

    root.querySelector<HTMLButtonElement>('[data-workflow-env-id="repo-tracker"]')!.click();
    expect(controller.selectWorkflowRoute).toHaveBeenCalledWith("init");
    expect(controller.selectWorkflowNode).toHaveBeenCalledWith("setup");
    expect(controller.state.workflowRoute).toBe("init");
    expect(controller.state.workflowSelectedNode).toBe("setup");

    // 3. Clicking domain-docs env-item from clear_goal switches route to foggy_goal and selects domain-modeling
    controller.selectWorkflowRoute = vi.fn(controller.selectWorkflowRoute!);
    controller.selectWorkflowNode = vi.fn(controller.selectWorkflowNode!);
    controller.state.workflowRoute = "clear_goal";
    controller.state.workflowSelectedNode = "grill-with-docs";
    render(renderWorkflow(controller), root);

    root.querySelector<HTMLButtonElement>('[data-workflow-env-id="domain-docs"]')!.click();
    expect(controller.selectWorkflowRoute).toHaveBeenCalledWith("foggy_goal");
    expect(controller.selectWorkflowNode).toHaveBeenCalledWith("domain-modeling");
    expect(controller.state.workflowRoute).toBe("foggy_goal");
    expect(controller.state.workflowSelectedNode).toBe("domain-modeling");

    // 4. Clicking supporting card stays on current route
    controller.selectWorkflowRoute = vi.fn(controller.selectWorkflowRoute!);
    controller.selectWorkflowNode = vi.fn(controller.selectWorkflowNode!);
    controller.state.workflowRoute = "clear_goal";
    controller.state.workflowSelectedNode = "grill-with-docs";
    render(renderWorkflow(controller), root);

    root
      .querySelector<HTMLButtonElement>('.taskfold-workflow__supporting-card[data-workflow-node="domain-modeling"]')!
      .click();
    expect(controller.selectWorkflowRoute).not.toHaveBeenCalled();
    expect(controller.selectWorkflowNode).toHaveBeenCalledWith("domain-modeling");
    expect(controller.state.workflowRoute).toBe("clear_goal");
    expect(controller.state.workflowSelectedNode).toBe("domain-modeling");

    // 5. Fallback when controller omits selectWorkflowRoute / selectWorkflowNode mutates state directly
    controller.selectWorkflowRoute = undefined;
    controller.selectWorkflowNode = undefined;
    controller.state.workflowRoute = "bug_diagnosis";
    controller.state.workflowSelectedNode = "diagnosing-bugs";
    render(renderWorkflow(controller), root);

    root.querySelector<HTMLButtonElement>('[data-workflow-env-id="scratch-features"]')!.click();
    expect(controller.state.workflowRoute).toBe("clear_goal");
    expect(controller.state.workflowSelectedNode).toBe("to-tickets");
    expect(controller.requestUpdate).toHaveBeenCalled();
  });

  it("renders non-Antigravity bridge hint and working copy-prompt fallback with success and error feedback", async () => {
    const controller = makeController({
      connected: true,
      project: makeProjectView("alpha"),
      screen: "workflow",
      workflowEnv: null,
      workflowRoute: "clear_goal",
      workflowSelectedNode: "grill-with-docs",
    });
    controller.agentBridgeCapabilities = undefined;

    const root = document.createElement("div");
    render(renderWorkflow(controller), root);

    const hintEl = root.querySelector(".taskfold-workflow__inspector-actions .taskfold-workflow__bridge-hint");
    expect(hintEl).not.toBeNull();
    expect(hintEl?.textContent).toContain("Antigravity IDE");

    const copyBtn = root.querySelector<HTMLButtonElement>(
      '.taskfold-workflow__inspector-actions [data-workflow-action="copy-prompt"]',
    );
    expect(copyBtn).not.toBeNull();
    expect(copyBtn!.disabled).toBe(false);
    expect(copyBtn!.textContent?.trim()).toBe("Copy command prompt");

    // Clipboard success sets agentActionFeedback and requests update
    const writeTextMock = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    copyBtn!.click();
    await vi.waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith(
        getWorkflowNodeCopy("grill-with-docs", "en").defaultPrompt,
      );
      expect(controller.requestUpdate).toHaveBeenCalledTimes(1);
    });
    expect(controller.state.agentActionFeedback).toBe("Worker prompt copied to clipboard.");
    expect(controller.state.agentActionError).toBeNull();

    render(renderWorkflow(controller), root);
    expect(root.querySelector(".taskfold-workflow__feedback.tf-is-success")?.textContent).toContain(
      "Worker prompt copied to clipboard.",
    );

    // Clipboard failure sets agentActionError and clears feedback
    writeTextMock.mockRejectedValueOnce(new Error("Clipboard permission denied"));
    copyBtn!.click();
    await vi.waitFor(() => {
      expect(controller.requestUpdate).toHaveBeenCalledTimes(2);
    });
    expect(controller.state.agentActionFeedback).toBeNull();
    expect(controller.state.agentActionError).toBe("Clipboard permission denied");

    render(renderWorkflow(controller), root);
    expect(root.querySelector(".taskfold-workflow__feedback.tf-is-error")?.textContent).toContain(
      "Clipboard permission denied",
    );

    // zh-CN localized hint and button label
    await i18n.setLocale("zh-CN", { persist: false });
    controller.locale = "zh-CN";
    render(renderWorkflow(controller), root);
    expect(root.querySelector(".taskfold-workflow__bridge-hint")?.textContent).toContain(
      "Antigravity IDE",
    );
    expect(
      root.querySelector<HTMLButtonElement>('[data-workflow-action="copy-prompt"]')?.textContent?.trim(),
    ).toBe("复制命令 Prompt");

    // Hidden when agentBridgeCapabilities is available
    controller.agentBridgeCapabilities = { canDispatchSession: true, canUpdateContext: true };
    render(renderWorkflow(controller), root);
    expect(root.querySelector(".taskfold-workflow__bridge-hint")).toBeNull();
    expect(root.querySelector('[data-workflow-action="copy-prompt"]')).toBeNull();
  });

  it("distinguishes mainline trunk pills (tf-is-mainline) from optional alt/side pills (tf-is-optional) across scenes", () => {
    const freshEnv = makeEnv();
    const controller = makeController({
      project: makeProjectView("alpha"),
      screen: "workflow",
      workflowEnv: freshEnv,
      workflowRoute: "clear_goal",
      workflowSelectedNode: "grill-with-docs",
    });
    const root = document.createElement("div");

    // Scene 1: clear_goal
    render(renderWorkflow(controller), root);
    for (const mainlineId of [
      "grill-with-docs",
      "to-spec",
      "to-tickets",
      "implement",
      "code-review",
      "pr",
      "retro",
    ]) {
      const pill = root.querySelector(`.taskfold-workflow__flow-card [data-workflow-node="${mainlineId}"]`);
      expect(pill?.classList.contains("tf-is-mainline"), `${mainlineId} mainline`).toBe(true);
      expect(pill?.classList.contains("tf-is-optional"), `${mainlineId} not optional`).toBe(false);
    }
    for (const optionalId of ["prototype", "implement-spec"]) {
      const pill = root.querySelector(`.taskfold-workflow__flow-card [data-workflow-node="${optionalId}"]`);
      expect(pill?.classList.contains("tf-is-optional"), `${optionalId} optional`).toBe(true);
      expect(pill?.classList.contains("tf-is-mainline"), `${optionalId} not mainline`).toBe(false);
    }

    // Small change: /implement is the mainline, no spec/tickets stages
    controller.state.workflowRoute = "small_change";
    render(renderWorkflow(controller), root);
    const smallMain = root.querySelector('.taskfold-workflow__flow-card [data-workflow-node="implement"]');
    expect(smallMain?.classList.contains("tf-is-mainline")).toBe(true);
    expect(root.querySelector('.taskfold-workflow__flow-card [data-workflow-node="to-spec"]')).toBeNull();

    // Scene 2: foggy_goal
    controller.state.workflowRoute = "foggy_goal";
    render(renderWorkflow(controller), root);
    for (const mainlineId of [
      "wayfinder",
      "prototype",
      "research",
      "grilling",
      "domain-modeling",
      "to-spec",
      "to-tickets",
      "implement-spec",
      "code-review",
      "pr",
      "retro",
    ]) {
      const pill = root.querySelector(`.taskfold-workflow__flow-card [data-workflow-node="${mainlineId}"]`);
      expect(pill?.classList.contains("tf-is-mainline"), `foggy ${mainlineId} mainline`).toBe(true);
      expect(pill?.classList.contains("tf-is-optional"), `foggy ${mainlineId} not optional`).toBe(false);
    }
    const foggyAlt = root.querySelector('.taskfold-workflow__flow-card [data-workflow-node="implement"]');
    expect(foggyAlt?.classList.contains("tf-is-optional")).toBe(true);
    expect(foggyAlt?.classList.contains("tf-is-mainline")).toBe(false);

    // Scene 3: triage
    controller.state.workflowRoute = "triage";
    render(renderWorkflow(controller), root);
    const triageMain = root.querySelector('.taskfold-workflow__flow-card [data-workflow-node="triage"]');
    expect(triageMain?.classList.contains("tf-is-mainline")).toBe(true);
    expect(triageMain?.classList.contains("tf-is-optional")).toBe(false);

    // Scene 4: bug_diagnosis
    controller.state.workflowRoute = "bug_diagnosis";
    render(renderWorkflow(controller), root);
    const diagMain = root.querySelector('.taskfold-workflow__flow-card [data-workflow-node="diagnosing-bugs"]');
    expect(diagMain?.classList.contains("tf-is-mainline")).toBe(true);
    expect(root.querySelector('.taskfold-workflow__flow-card [data-workflow-node="improve-arch"]')).not.toBeNull();

    // Scene 5: arch_health
    controller.state.workflowRoute = "arch_health";
    render(renderWorkflow(controller), root);
    const archMain = root.querySelector('.taskfold-workflow__flow-card [data-workflow-node="improve-arch"]');
    expect(archMain?.classList.contains("tf-is-mainline")).toBe(true);
    expect(root.querySelector('.taskfold-workflow__flow-card [data-workflow-node="codebase-design"]')).not.toBeNull();

    // Scene 6: ask_matt
    controller.state.workflowRoute = "ask_matt";
    render(renderWorkflow(controller), root);
    const askPill = root.querySelector('.taskfold-workflow__flow-card [data-workflow-node="ask-matt"]');
    expect(askPill?.classList.contains("tf-is-mainline")).toBe(true);

    // Scene 0: init (stage 0 is mainline, muted stages stay muted without mainline/optional)
    controller.state.workflowRoute = "init";
    render(renderWorkflow(controller), root);
    const setupPill = root.querySelector('.taskfold-workflow__flow-card [data-workflow-node="setup"]');
    expect(setupPill?.classList.contains("tf-is-mainline")).toBe(true);
    expect(setupPill?.classList.contains("tf-is-muted")).toBe(false);
    const mutedPill = root.querySelector('.taskfold-workflow__flow-card [data-workflow-node="to-spec"]');
    expect(mutedPill?.classList.contains("tf-is-muted")).toBe(true);
    expect(mutedPill?.classList.contains("tf-is-mainline")).toBe(false);
    expect(mutedPill?.classList.contains("tf-is-optional")).toBe(false);

    expect(root.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("keeps the Main Flow planning chain in one explicitly same-session frame", () => {
    const controller = makeController({
      project: makeProjectView("alpha"),
      screen: "workflow",
      workflowEnv: makeEnv(),
      workflowRoute: "clear_goal",
      workflowSelectedNode: "grill-with-docs",
    });
    const root = document.createElement("div");
    render(renderWorkflow(controller), root);

    const stages = [...root.querySelectorAll<HTMLElement>(".taskfold-workflow__flow-track .taskfold-workflow__stage")];
    const planningStages = stages.filter((stage) =>
      ["grill-with-docs", "to-spec", "to-tickets"].every((nodeId) =>
        stage.querySelector(`[data-workflow-node="${nodeId}"]`),
      ),
    );

    expect(planningStages).toHaveLength(1);
    const planningStage = planningStages[0]!;
    expect(
      [...planningStage.querySelectorAll<HTMLElement>(".taskfold-workflow__stage-row [data-workflow-node]")].map(
        (pill) => pill.dataset.workflowNode,
      ),
    ).toEqual(["grill-with-docs", "to-spec", "to-tickets"]);
    expect(planningStage.querySelector(".taskfold-workflow__session-scope")?.textContent).toContain(
      "Same session",
    );
    expect(planningStage.querySelector(".taskfold-workflow__stage-sub")?.textContent).toContain(
      "/handoff",
    );

    const executionStage = stages.find((stage) => stage.querySelector('[data-workflow-node="implement"]'));
    expect(executionStage?.querySelector(".taskfold-workflow__session-scope")?.textContent).toContain(
      "New execution session",
    );
  });

  it("ignores loaded Taskfold board cards: no pill badges, no board node, no live board checks", async () => {
    const makeCard = (id: string, status: string, extra: Partial<TaskfoldCard> = {}): TaskfoldCard => ({
      id,
      title: `Task ${id}`,
      status,
      priority: "normal",
      labels: [],
      position: 1000,
      createdAt: 1000,
      updatedAt: 1000,
      revision: 1,
      ...extra,
    });
    const project: TaskfoldProjectView = {
      ...makeProjectView("live-alpha"),
      statuses: [...UNCONFIGURED_TASKFOLD_STATUSES],
      milestones: [
        {
          id: "m1",
          boardId: "live-alpha",
          title: "MVP",
          position: 1000,
          state: "active",
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      cards: [
        makeCard("c1", "ready-for-agent"),
        makeCard("c2", "ready-for-agent"),
        makeCard("c3", "ready-for-agent"),
        makeCard("c4", "claimed"),
        makeCard("c5", "claimed", { delivery: { implementationState: "code_complete", updatedAt: 1000 } }),
        makeCard("c6", "claimed", { delivery: { implementationState: "code_complete", updatedAt: 1000 } }),
        makeCard("c7", "ready-for-agent", {
          metadata: {
            questions: [{ id: "q1", text: "Need spec decision?", status: "open", askedAt: 1000 }],
          },
        }),
        makeCard("c8", "ready-for-agent", {
          metadata: { blocked: { at: 1000, reason: "waiting" } },
        }),
      ],
    };

    const controller = makeController({
      project,
      screen: "workflow",
      workflowEnv: makeEnv({ projectKey: "live-alpha" }),
      workflowRoute: "clear_goal",
      workflowSelectedNode: "grill-with-docs",
    });
    const root = document.createElement("div");
    render(renderWorkflow(controller), root);

    // The guide is pure mattpocock/skills: board cards never leak into pills, badges, or inspector checks
    expect(root.querySelector(".taskfold-workflow__pulse")).toBeNull();
    expect(root.querySelector("[data-workflow-pulse-metric]")).toBeNull();
    expect(root.querySelector('[data-workflow-action="recommended-next"]')).toBeNull();
    expect(root.querySelector('[data-workflow-node="board"]')).toBeNull();
    expect(root.querySelector(".taskfold-workflow__pill-badge")).toBeNull();
    expect(root.querySelector(".taskfold-workflow__inspector-checks")?.textContent).not.toMatch(/live board|看板/i);

    await i18n.setLocale("zh-CN", { persist: false });
    controller.locale = "zh-CN";
    render(renderWorkflow(controller), root);
    expect(root.querySelector(".taskfold-workflow__pill-badge")).toBeNull();
    expect(root.textContent).not.toMatch(/taskfold|看板/i);
    expect(root.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("collapses env-check & supporting sections by default when healthy or project loaded, and toggles cleanly", () => {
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
    });
    const controller = makeController({
      project: null,
      screen: "workflow",
      workflowEnv: readyEnv,
      workflowRoute: "clear_goal",
      workflowSelectedNode: "grill-with-docs",
    });
    const root = document.createElement("div");
    render(renderWorkflow(controller), root);

    const envToggle = root.querySelector<HTMLButtonElement>('[data-workflow-toggle="env"]')!;
    const envBody = root.querySelector<HTMLElement>("#taskfold-workflow-env-body")!;
    const supportingToggle = root.querySelector<HTMLButtonElement>('[data-workflow-toggle="supporting"]')!;
    const supportingBody = root.querySelector<HTMLElement>("#taskfold-workflow-supporting-body")!;

    // Both start collapsed when env is healthy
    expect(envToggle.getAttribute("aria-expanded")).toBe("false");
    expect(envBody.hidden).toBe(true);
    expect(supportingToggle.getAttribute("aria-expanded")).toBe("false");
    expect(supportingBody.hidden).toBe(true);

    // Clicking toggles expands them cleanly and persists in state.workflowPanelUi
    envToggle.click();
    render(renderWorkflow(controller), root);
    expect(controller.state.workflowPanelUi.envExpanded).toBe(true);
    expect(envToggle.getAttribute("aria-expanded")).toBe("true");
    expect(envBody.hidden).toBe(false);

    supportingToggle.click();
    render(renderWorkflow(controller), root);
    expect(controller.state.workflowPanelUi.supportingExpanded).toBe(true);
    expect(supportingToggle.getAttribute("aria-expanded")).toBe("true");
    expect(supportingBody.hidden).toBe(false);

    // Unhealthy env without project starts expanded
    const warnCtrl = makeController({
      project: null,
      screen: "workflow",
      workflowEnv: makeEnv(),
      workflowRoute: "init",
      workflowSelectedNode: "setup",
    });
    render(renderWorkflow(warnCtrl), root);
    expect(root.querySelector('[data-workflow-toggle="env"]')?.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector<HTMLElement>("#taskfold-workflow-env-body")?.hidden).toBe(false);
    expect(root.querySelector('[data-workflow-toggle="supporting"]')?.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens and closes narrow-screen inspector drawer on pill/node selection while route switch keeps it closed", () => {
    const controller = makeController({
      project: makeProjectView("alpha"),
      screen: "workflow",
      workflowEnv: makeEnv(),
      workflowRoute: "clear_goal",
      workflowSelectedNode: "grill-with-docs",
    });
    const root = document.createElement("div");
    render(renderWorkflow(controller), root);

    const workflowRoot = () => root.querySelector(".taskfold-workflow")!;
    expect(workflowRoot().classList.contains("tf-is-inspector-open")).toBe(false);

    // Switching scenario route does NOT pop open the inspector drawer
    root.querySelector<HTMLButtonElement>('[data-workflow-route="foggy_goal"]')!.click();
    render(renderWorkflow(controller), root);
    expect(workflowRoot().classList.contains("tf-is-inspector-open")).toBe(false);

    // Clicking a pipeline pill opens the inspector drawer
    root.querySelector<HTMLButtonElement>('.taskfold-workflow__flow-card [data-workflow-node="to-spec"]')!.click();
    render(renderWorkflow(controller), root);
    expect(workflowRoot().classList.contains("tf-is-inspector-open")).toBe(true);
    expect(root.querySelector(".taskfold-workflow__inspector-cmd")?.textContent).toBe("/to-spec");

    // Clicking close button dismisses drawer
    root.querySelector<HTMLButtonElement>('[data-workflow-action="close-inspector"]')!.click();
    render(renderWorkflow(controller), root);
    expect(workflowRoot().classList.contains("tf-is-inspector-open")).toBe(false);

    // Clicking context inspect button opens drawer, backdrop click dismisses it
    root.querySelector<HTMLButtonElement>('[data-workflow-action="open-inspector"]')!.click();
    render(renderWorkflow(controller), root);
    expect(workflowRoot().classList.contains("tf-is-inspector-open")).toBe(true);

    root.querySelector<HTMLElement>(".taskfold-workflow__inspector-backdrop")!.click();
    render(renderWorkflow(controller), root);
    expect(workflowRoot().classList.contains("tf-is-inspector-open")).toBe(false);

    // Escape inside inspector dismisses it
    root.querySelector<HTMLButtonElement>('.taskfold-workflow__flow-card [data-workflow-node="implement-spec"]')!.click();
    render(renderWorkflow(controller), root);
    expect(workflowRoot().classList.contains("tf-is-inspector-open")).toBe(true);

    root.querySelector<HTMLElement>(".taskfold-workflow__inspector")!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    render(renderWorkflow(controller), root);
    expect(workflowRoot().classList.contains("tf-is-inspector-open")).toBe(false);
    expect(controller.state.workflowPanelUi.narrowInspectorOpen).toBe(false);
  });

  it("handles minimal mock state omitting workflowPanelUi safely across toggles and inspector interactions", () => {
    const controller = makeController({
      project: makeProjectView("alpha"),
      screen: "workflow",
      workflowEnv: makeEnv(),
      workflowRoute: "clear_goal",
      workflowSelectedNode: "grill-with-docs",
    });
    Reflect.deleteProperty(controller.state, "workflowPanelUi");

    const root = document.createElement("div");
    render(renderWorkflow(controller), root);

    expect(root.querySelector(".taskfold-workflow")).not.toBeNull();
    expect(controller.state.workflowPanelUi).toEqual({ narrowInspectorOpen: false });

    root.querySelector<HTMLButtonElement>('[data-workflow-toggle="supporting"]')!.click();
    render(renderWorkflow(controller), root);
    expect(controller.state.workflowPanelUi.supportingExpanded).toBe(true);
    expect(root.querySelector<HTMLElement>("#taskfold-workflow-supporting-body")?.hidden).toBe(false);
  });

  it("splits inspector scroll body from footer actions and keeps single primary CTA per inspector", () => {
    const controller = makeController({
      project: makeProjectView("alpha"),
      screen: "workflow",
      workflowEnv: makeEnv(),
      workflowRoute: "clear_goal",
      workflowSelectedNode: "to-tickets",
    });
    controller.agentBridgeCapabilities = undefined;

    const root = document.createElement("div");
    render(renderWorkflow(controller), root);

    const inspector = root.querySelector(".taskfold-workflow__inspector")!;
    const body = inspector.querySelector(".taskfold-workflow__inspector-body");
    const actions = inspector.querySelector(".taskfold-workflow__inspector-actions");
    expect(body).not.toBeNull();
    expect(actions).not.toBeNull();
    expect(body!.contains(actions)).toBe(false);
    expect(body!.querySelector(".taskfold-workflow__inspector-cmd")?.textContent).toBe("/to-tickets");

    // Only dispatch-primary holds tf-btn--primary; secondary, tertiary, and copy-prompt use tf-btn--sm
    const primaryButtons = inspector.querySelectorAll("button.tf-btn--primary");
    expect(primaryButtons).toHaveLength(1);
    expect(primaryButtons[0]?.getAttribute("data-workflow-action")).toBe("dispatch-primary");

    const secondaryBtn = actions!.querySelector<HTMLButtonElement>('[data-workflow-action="secondary"]');
    const tertiaryBtn = actions!.querySelector<HTMLButtonElement>('[data-workflow-action="tertiary"]');
    const copyBtn = actions!.querySelector<HTMLButtonElement>('[data-workflow-action="copy-prompt"]');
    expect(secondaryBtn?.classList.contains("tf-btn--sm")).toBe(true);
    expect(tertiaryBtn?.classList.contains("tf-btn--sm")).toBe(true);
    expect(copyBtn?.classList.contains("tf-btn--sm")).toBe(true);

    // Stage arrows render strictly between stages
    const stages = root.querySelectorAll(".taskfold-workflow__flow-track .taskfold-workflow__stage");
    const arrows = root.querySelectorAll(".taskfold-workflow__flow-track .taskfold-workflow__stage-arrow");
    expect(arrows).toHaveLength(Math.max(0, stages.length - 1));
  });
});

describe("pstack tutorial guide rendering and interactions", () => {
  function makePstackController(
    overrides: Parameters<typeof makeController>[0] & {
      route?: TaskfoldProjectViewController["state"]["pstackRoute"];
      node?: string;
    } = {},
  ) {
    const controller = makeController({ screen: "pstack", ...overrides });
    controller.state.pstackRoute = overrides.route ?? "any_task";
    controller.state.pstackSelectedNode = overrides.node ?? "poteto-mode";
    return controller;
  }

  it("renders without a project: back navigation, both guide tabs, intro, no env check, no status or repo checks", () => {
    const controller = makePstackController({ project: null, projects: [] });
    const root = document.createElement("div");

    render(renderTaskfoldProjects(controller), root);

    expect(root.querySelector(".taskfold-project__blank")).toBeNull();
    const guide = root.querySelector(".taskfold-workflow")!;
    expect(guide.getAttribute("data-guide")).toBe("pstack");
    expect(guide.getAttribute("aria-label")).toBe("pstack Guide");

    const tabs = [...root.querySelectorAll<HTMLButtonElement>(".taskfold-project__tabs button")];
    expect(tabs.map((btn) => btn.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      expect.stringContaining("Overview"),
      "Matt Guide",
      "pstack Guide",
    ]);
    expect(root.querySelector(".taskfold-project__tabs button.tf-is-active")?.textContent?.trim()).toBe(
      "pstack Guide",
    );
    tabs[1]!.click();
    expect(controller.setScreen).toHaveBeenCalledWith("workflow");

    expect(root.querySelector("[data-workflow-intro]")?.textContent).toContain(
      "npx skills add backnotprop/pstack",
    );
    // 教程型向导：没有环境自检、节点状态徽标与仓库检查
    expect(root.querySelector('[data-workflow-toggle="env"]')).toBeNull();
    expect(root.querySelector(".taskfold-workflow__env-card")).toBeNull();
    expect(root.querySelector(".taskfold-workflow__status-badge")).toBeNull();
    expect(root.querySelector(".taskfold-workflow__inspector-checks")).toBeNull();
    expect(root.querySelector(".taskfold-workflow__inspector-caption")).toBeNull();
    expect(root.querySelectorAll("[style]")).toHaveLength(0);

    expect(root.querySelector(".taskfold-workflow__inspector-cmd")?.textContent).toBe("/poteto-mode");
    expect(root.querySelector(".taskfold-workflow__inspector-phase")?.textContent).toBe("Entry");
  });

  it("places pstack tab right after the Matt tab and renders all 9 scenario routes", () => {
    const controller = makePstackController({ project: makeProjectView("alpha") });
    const root = document.createElement("div");

    render(renderTaskfoldProjects(controller), root);

    const labels = [...root.querySelectorAll<HTMLButtonElement>(".taskfold-project__tabs button")].map(
      (btn) => btn.textContent?.trim(),
    );
    expect(labels[labels.indexOf("Matt Guide") + 1]).toBe("pstack Guide");
    expect(root.querySelector(".taskfold-project__tabs button.tf-is-active")?.textContent?.trim()).toBe(
      "pstack Guide",
    );

    const routeCards = [...root.querySelectorAll<HTMLButtonElement>(".taskfold-workflow__route-card")];
    expect(routeCards.map((card) => card.dataset.workflowRoute)).toEqual([
      "setup",
      "any_task",
      "bug_fix",
      "feature",
      "refactor",
      "perf",
      "investigate",
      "ship",
      "overnight",
    ]);
    expect(routeCards.find((card) => card.classList.contains("tf-is-active"))?.dataset.workflowRoute).toBe(
      "any_task",
    );
  });

  it("switches route and node through the pstack state without touching Matt state", () => {
    const controller = makePstackController({ project: makeProjectView("alpha") });
    const root = document.createElement("div");
    render(renderPstack(controller), root);

    root.querySelector<HTMLButtonElement>('[data-workflow-route="bug_fix"]')!.click();
    expect(controller.state.pstackRoute).toBe("bug_fix");
    expect(controller.state.pstackSelectedNode).toBe("bug-fix");

    render(renderPstack(controller), root);
    expect(root.querySelector(".taskfold-workflow__inspector-cmd")?.textContent).toBe("bug-fix");
    expect(root.querySelector(".taskfold-workflow__inspector-phase")?.textContent).toBe(
      "Playbook · via /poteto-mode",
    );
    expect(root.querySelector(".taskfold-workflow__inspector-meta-code")?.textContent).toBe(
      "skills/poteto-mode/playbooks/bug-fix.md",
    );

    root.querySelector<HTMLButtonElement>('.taskfold-workflow__pill[data-workflow-node="tdd"]')!.click();
    expect(controller.state.pstackSelectedNode).toBe("tdd");
    expect(controller.state.workflowRoute).toBe("init");
    expect(controller.state.workflowSelectedNode).toBe("setup");
    expect(controller.state.pstackPanelUi.narrowInspectorOpen).toBe(true);
    expect(controller.state.workflowPanelUi.narrowInspectorOpen).toBe(false);
  });

  it("dispatches /poteto-mode for playbooks and the skill itself for skills when a bridge is connected", () => {
    const controller = makePstackController({
      project: makeProjectView("alpha"),
      route: "bug_fix",
      node: "bug-fix",
    });
    const root = document.createElement("div");
    render(renderPstack(controller), root);

    const prompt = root.querySelector(".taskfold-workflow__inspector-prompt")!.textContent!;
    expect(prompt.startsWith("/poteto-mode")).toBe(true);
    expect(root.querySelectorAll("button.tf-btn--primary")).toHaveLength(1);
    expect(
      root.querySelector('button.tf-btn--primary')!.getAttribute("data-workflow-action"),
    ).toBe("copy-prompt");

    root.querySelector<HTMLButtonElement>('[data-workflow-action="dispatch-primary"]')!.click();
    expect(controller.dispatchSkillToAgent).toHaveBeenLastCalledWith("/poteto-mode", prompt, "current");
    root.querySelector<HTMLButtonElement>('[data-workflow-action="secondary"]')!.click();
    expect(controller.dispatchSkillToAgent).toHaveBeenLastCalledWith("/poteto-mode", prompt, "new");

    controller.state.pstackSelectedNode = "architect";
    render(renderPstack(controller), root);
    const skillPrompt = root.querySelector(".taskfold-workflow__inspector-prompt")!.textContent!;
    root.querySelector<HTMLButtonElement>('[data-workflow-action="dispatch-primary"]')!.click();
    expect(controller.dispatchSkillToAgent).toHaveBeenLastCalledWith("/architect", skillPrompt, "current");

    controller.connected = false;
    render(renderPstack(controller), root);
    expect(
      root.querySelector<HTMLButtonElement>('[data-workflow-action="dispatch-primary"]')!.disabled,
    ).toBe(true);
    // 复制不依赖连接
    expect(
      root.querySelector<HTMLButtonElement>('[data-workflow-action="copy-prompt"]')!.disabled,
    ).toBe(false);
  });

  it("is a pure copy-prompt tutorial on hosts without an agent bridge", async () => {
    const controller = makePstackController({
      project: makeProjectView("alpha"),
      route: "perf",
      node: "perf-issue",
    });
    controller.agentBridgeCapabilities = undefined;
    const root = document.createElement("div");
    render(renderPstack(controller), root);

    expect(root.querySelector('[data-workflow-action="dispatch-primary"]')).toBeNull();
    expect(root.querySelector('[data-workflow-action="secondary"]')).toBeNull();
    const copyBtn = root.querySelector<HTMLButtonElement>('[data-workflow-action="copy-prompt"]')!;
    expect(copyBtn.disabled).toBe(false);

    const writeTextMock = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });
    copyBtn.click();
    await vi.waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith(
        root.querySelector(".taskfold-workflow__inspector-prompt")!.textContent,
      );
    });
    expect(controller.dispatchSkillToAgent).not.toHaveBeenCalled();
  });

  it("renders the folded supporting skills and opens one in the inspector", () => {
    const controller = makePstackController({ project: makeProjectView("alpha") });
    const root = document.createElement("div");
    render(renderPstack(controller), root);

    const toggle = root.querySelector<HTMLButtonElement>('[data-workflow-toggle="supporting"]')!;
    expect(toggle.textContent).toContain("(4)");
    toggle.click();
    expect(controller.state.pstackPanelUi.supportingExpanded).toBe(true);

    controller.state.pstackPanelUi.supportingExpanded = true;
    render(renderPstack(controller), root);
    const cards = [...root.querySelectorAll<HTMLButtonElement>(".taskfold-workflow__supporting-card")];
    expect(cards.map((card) => card.dataset.workflowNode)).toEqual([
      "poteto-help",
      "figure-it-out",
      "prototype",
      "bro",
    ]);
    cards[0]!.click();
    expect(controller.state.pstackSelectedNode).toBe("poteto-help");
  });

  it("renders Chinese copy for the zh-CN locale and falls back to defaults for unknown state", async () => {
    await i18n.setLocale("zh-CN", { persist: false });
    const controller = makePstackController({
      project: makeProjectView("alpha"),
      locale: "zh-CN",
      route: "any_task",
      node: "poteto-mode",
    });
    // 非法的持久化值回落到默认情景与该情景首个节点
    controller.state.pstackRoute = "nonexistent" as never;
    controller.state.pstackSelectedNode = "nonexistent";
    const root = document.createElement("div");
    render(renderPstack(controller), root);

    expect(root.querySelector(".taskfold-workflow__inspector-cmd")?.textContent).toBe("/poteto-mode");
    expect(root.querySelector(".taskfold-workflow__inspector-tagline")?.textContent).toContain("主入口");
    expect(root.querySelector(".taskfold-workflow__inspector-phase")?.textContent).toBe("入口");
    expect(root.querySelector("[data-workflow-intro]")?.textContent).toContain("不需要安装");
  });
});
