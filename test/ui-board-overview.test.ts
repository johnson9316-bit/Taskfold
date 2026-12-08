// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "lit";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type {
  TaskfoldBoardSummary,
  TaskfoldCard,
  TaskfoldProjectView,
} from "@taskfold/core/contract/index.js";
import { UNCONFIGURED_TASKFOLD_STATUSES } from "@taskfold/core/status-registry.js";
import type { TaskfoldWorkflowEnvReport } from "../packages/ui/src/host.ts";
import { renderBoard } from "../packages/ui/src/pages/projects/board-view.ts";
import { renderOverview } from "../packages/ui/src/pages/projects/overview-view.ts";
import {
  createTaskfoldProjectUiState,
  type TaskfoldProjectViewController,
} from "../packages/ui/src/pages/projects/project-view-types.ts";

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const STYLES_DIR = resolve(process.cwd(), "packages/ui/src/styles");
const OVERVIEW_CSS = readFileSync(resolve(STYLES_DIR, "overview.css"), "utf8");
const BOARD_CSS = readFileSync(resolve(STYLES_DIR, "board-and-list.css"), "utf8");
const OVERVIEW_TS = readFileSync(
  resolve(process.cwd(), "packages/ui/src/pages/projects/overview-view.ts"),
  "utf8",
);
const BOARD_TS = readFileSync(
  resolve(process.cwd(), "packages/ui/src/pages/projects/board-view.ts"),
  "utf8",
);

function makeEnv(hasTracker = false): TaskfoldWorkflowEnvReport {
  return {
    checkedAt: 1_700_000_000_000,
    workspacePath: "/repos/demo",
    globalSkills: {
      totalExpected: 27,
      installedCount: 27,
      installedSkills: [],
      missingSkills: [],
      agentsDirPath: "~/.agents/skills/",
    },
    repo: {
      hasDocsAgentsTracker: hasTracker,
      hasDocsAgentsTriageLabels: hasTracker,
      hasDocsAgentsDomain: hasTracker,
      hasGlossary: hasTracker,
      hasAdrDir: hasTracker,
      hasTaskfoldDir: true,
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
  };
}

function makeProjectSummary(id = "demo", name = "Demo Repo"): TaskfoldBoardSummary {
  return {
    id,
    name,
    position: 1000,
    updatedAt: 1_700_000_000_000,
    active: 4,
    archived: 0,
    total: 5,
    version: "v0.2.0",
    byStatus: { "ready-for-agent": 4, resolved: 1 },
  };
}

function makeProjectView(): TaskfoldProjectView {
  const reqCard: TaskfoldCard = {
    id: "req-1",
    displayId: "REQ-1",
    kind: "requirement",
    title: "Parent Requirement",
    status: "ready-for-agent",
    priority: "high",
    labels: ["core"],
    milestoneId: "ms-1",
    position: 1000,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    revision: 1,
  };
  const taskCard: TaskfoldCard = {
    id: "task-1",
    displayId: "TASK-1",
    title: "Implement UI polish",
    status: "ready-for-agent",
    priority: "normal",
    labels: ["ready-for-agent"],
    agentId: "alice",
    milestoneId: "ms-1",
    position: 2000,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    revision: 1,
  };
  return {
    board: {
      id: "demo",
      name: "Demo Repo",
      position: 1000,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      boardView: {
        views: [
          {
            id: "view-1",
            name: "Default",
            groupBy: "milestone",
            sortBy: "manual",
            sortDirection: "asc",
            layout: "board",
          },
        ],
        activeViewId: "view-1",
      },
    },
    milestones: [
      {
        id: "ms-1",
        boardId: "demo",
        title: "Milestone One",
        position: 1000,
        state: "active",
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ],
    cards: [reqCard, taskCard],
    statuses: [...UNCONFIGURED_TASKFOLD_STATUSES],
  };
}

function makeController(overrides?: {
  project?: TaskfoldProjectView | null;
  projects?: TaskfoldBoardSummary[];
  workflowEnv?: TaskfoldWorkflowEnvReport | null;
  screen?: TaskfoldProjectViewController["state"]["screen"];
}): TaskfoldProjectViewController {
  const state = createTaskfoldProjectUiState();
  state.project = overrides?.project === undefined ? makeProjectView() : overrides.project;
  state.projects = overrides?.projects ?? [makeProjectSummary()];
  state.selectedProjectId = state.project ? state.project.board.id : null;
  state.screen = overrides?.screen ?? "board";
  state.workflowEnv = overrides?.workflowEnv ?? makeEnv(false);

  return {
    state,
    connected: true,
    executionEnabled: false,
    cardEditingEnabled: true,
    projectManagementEnabled: true,
    documentsEnabled: true,
    openCardFileEnabled: true,
    cardFlowEnabled: true,
    agentBridgeCapabilities: { canDispatchSession: true, canUpdateContext: true },
    locale: "en",
    requestUpdate: vi.fn(),
    refresh: vi.fn(),
    setLocale: vi.fn(),
    selectProject: vi.fn(),
    setScreen: vi.fn(),
    openModal: vi.fn(),
    closeModal: vi.fn(),
    createProject: vi.fn(),
    updateProject: vi.fn(),
    archiveProject: vi.fn(),
    createCard: vi.fn(),
    cardImages: { upload: vi.fn(), stage: vi.fn(), resolve: vi.fn(), isPending: () => false },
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
    openScratchFeatureDoc: vi.fn(),
    attachCardContext: vi.fn(),
    copyConversationLink: vi.fn(),
  } as unknown as TaskfoldProjectViewController;
}

describe("Overview & Board UI/UX polish", () => {
  it("keeps overview.css and board-and-list.css aligned to 4 type tokens, tabular-nums, de-caged chrome, and zero forbidden syntax", () => {
    for (const rawCss of [OVERVIEW_CSS, BOARD_CSS]) {
      const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(css).not.toMatch(/\brgba?\s*\(/i);
      expect(css).not.toMatch(/\bhsla?\s*\(/i);
      expect(css).not.toContain(":root");
      expect(css).not.toMatch(/transition:\s*all\b/);

      const fontSizeMatches = [...css.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1]!.trim());
      expect(fontSizeMatches.length).toBeGreaterThan(0);
      for (const value of fontSizeMatches) {
        expect(value).toMatch(/^var\(--tf-text-(display|title|body|meta)\)$/);
      }
    }

    for (const ts of [OVERVIEW_TS, BOARD_TS]) {
      expect(ts).not.toMatch(/\bstyle\s*=\s*["'`$]/);
    }

    expect(OVERVIEW_CSS).toContain("display: flex;");
    expect(OVERVIEW_CSS).toContain("flex-direction: column;");
    expect(OVERVIEW_CSS).toContain("margin-top: auto;");
    expect(OVERVIEW_CSS).toContain("font-variant-numeric: tabular-nums;");

    expect(BOARD_CSS).toContain("font-variant-numeric: tabular-nums;");
    expect(BOARD_CSS).toContain("border: 1px solid transparent;");
    expect(BOARD_CSS).not.toMatch(/\.taskfold-project__column-header\s*\{[^}]*border-bottom:/s);
    expect(BOARD_CSS).toContain(".taskfold-project__list-status");
    expect(BOARD_CSS).toContain(".taskfold-project__list-updated");
    expect(BOARD_CSS).toContain("overflow-x: auto;");
  });

  it("enforces single primary CTA per zone in overview view while keeping workflow bar secondary/ghost", () => {
    const controller = makeController({
      project: null,
      projects: [makeProjectSummary("alpha", "Alpha"), makeProjectSummary("beta", "Beta")],
      screen: "overview",
      workflowEnv: makeEnv(false),
    });
    const root = document.createElement("div");
    render(renderOverview(controller), root);

    const primaryButtons = [...root.querySelectorAll("button.tf-btn--primary")];
    expect(primaryButtons).toHaveLength(1);
    expect(primaryButtons[0]?.textContent?.trim()).toBe("New project");

    const openWorkflow = root.querySelector<HTMLButtonElement>('[data-workflow-action="open-workflow"]')!;
    const quickSetup = root.querySelector<HTMLButtonElement>('[data-workflow-action="quick-setup"]')!;
    expect(openWorkflow.classList.contains("tf-btn--primary")).toBe(false);
    expect(openWorkflow.classList.contains("tf-btn--sm")).toBe(true);
    expect(quickSetup.classList.contains("tf-btn--ghost")).toBe(true);
    expect(quickSetup.classList.contains("tf-btn--sm")).toBe(true);
  });

  it("enforces single primary CTA, quiet secondary/filter/icon controls, SVG quick-add, and list metadata classes in board view", () => {
    const controller = makeController();
    const root = document.createElement("div");

    render(renderBoard(controller), root);

    const toolbar = root.querySelector(".taskfold-project__board-controls")!;
    const primaryButtons = [...toolbar.querySelectorAll("button.tf-btn--primary")];
    expect(primaryButtons).toHaveLength(1);
    expect(primaryButtons[0]?.textContent?.trim()).toBe("New card");

    const runFrontier = toolbar.querySelector<HTMLButtonElement>('[data-taskfold-action="agent-run-frontier"]')!;
    expect(runFrontier.classList.contains("tf-btn--primary")).toBe(false);
    expect(runFrontier.classList.contains("tf-btn--sm")).toBe(true);

    const viewIcons = [...toolbar.querySelectorAll<HTMLButtonElement>(".taskfold-project__view-icon-btn")];
    expect(viewIcons).toHaveLength(2);
    for (const btn of viewIcons) {
      expect(btn.classList.contains("tf-btn--ghost")).toBe(true);
    }

    const frontierToggle = toolbar.querySelector<HTMLButtonElement>('[data-taskfold-action="toggle-frontier-filter"]')!;
    expect(frontierToggle.classList.contains("taskfold-project__frontier-filter")).toBe(true);
    expect(frontierToggle.classList.contains("tf-is-active")).toBe(false);
    frontierToggle.click();
    render(renderBoard(controller), root);
    expect(
      root.querySelector('[data-taskfold-action="toggle-frontier-filter"]')?.classList.contains("tf-is-active"),
    ).toBe(true);

    const quickAdd = root.querySelector<HTMLButtonElement>(".taskfold-project__quick-add")!;
    expect(quickAdd.querySelector("svg")).not.toBeNull();
    expect(quickAdd.textContent?.trim()).toBe("New card");

    // Switch to list layout and verify metadata classes on table cells
    controller.state.frontierFilter = false;
    controller.state.project!.board.boardView!.views[0]!.layout = "list";
    render(renderBoard(controller), root);

    const row = root.querySelector("tbody tr.taskfold-project__list-row")!;
    expect(row.querySelector(".taskfold-project__list-number")?.textContent?.trim()).toBe("REQ-1");
    expect(row.querySelector(".taskfold-project__list-title")).not.toBeNull();
    expect(row.querySelector(".taskfold-project__list-status")?.textContent?.trim()).toBe("Ready for agent");
    expect(row.querySelector(".taskfold-project__list-priority")?.textContent).toContain("High");
    expect(row.querySelector(".taskfold-project__list-milestone")?.textContent?.trim()).toBe("Milestone One");
    expect(row.querySelector(".taskfold-project__list-assignee")).not.toBeNull();
    expect(row.querySelector(".taskfold-project__list-updated")).not.toBeNull();
  });
});
