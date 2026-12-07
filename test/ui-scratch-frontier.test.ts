// @vitest-environment jsdom
import { render } from "lit";
import { beforeAll, describe, expect, it, vi } from "vitest";

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});
import type { TaskfoldCard, TaskfoldProjectDocument, TaskfoldProjectView } from "@taskfold/core/contract/index.js";
import { UNCONFIGURED_TASKFOLD_STATUSES } from "@taskfold/core/status-registry.js";
import { renderBoard } from "../packages/ui/src/pages/projects/board-view.ts";
import { renderCardDetail } from "../packages/ui/src/pages/projects/card-detail-view.ts";
import { buildGraphModel, type GraphFilter } from "../packages/ui/src/pages/projects/graph-model.ts";
import {
  createTaskfoldProjectUiState,
  type TaskfoldProjectViewController,
} from "../packages/ui/src/pages/projects/project-view-types.ts";

function makeScratchProject(): {
  project: TaskfoldProjectView;
  documents: TaskfoldProjectDocument[];
  cards: { ready: TaskfoldCard; blocked: TaskfoldCard; human: TaskfoldCard };
} {
  const ready: TaskfoldCard = {
    id: "11111111-1111-5111-8111-111111111111",
    displayId: "auth#01",
    title: "Implement token service",
    status: "todo",
    priority: "normal",
    labels: ["ready-for-agent"],
    milestoneId: "scratch-feature:auth",
    position: 1000,
    createdAt: 1000,
    updatedAt: 1000,
    revision: 1,
    scratch: {
      source: "scratch",
      feature: "auth",
      issueNumber: 1,
      relativePath: "auth/issues/01-tokens.md",
      scratchRoot: "/repo/.scratch",
    },
  };
  const blocked: TaskfoldCard = {
    id: "22222222-2222-5222-8222-222222222222",
    displayId: "auth#02",
    title: "Refresh rotation",
    status: "todo",
    priority: "normal",
    labels: ["ready-for-agent"],
    milestoneId: "scratch-feature:auth",
    position: 2000,
    createdAt: 1000,
    updatedAt: 1000,
    revision: 1,
    metadata: {
      links: [
        {
          id: "blk-1",
          type: "blocked_by",
          targetCardId: ready.id,
          createdAt: 1000,
        },
      ],
    },
    scratch: {
      source: "scratch",
      feature: "auth",
      issueNumber: 2,
      relativePath: "auth/issues/02-refresh.md",
      scratchRoot: "/repo/.scratch",
      blockedByRefs: ["#01"],
    },
  };
  const human: TaskfoldCard = {
    id: "33333333-3333-5333-8333-333333333333",
    displayId: "auth#03",
    title: "Configure OAuth secret",
    status: "todo",
    priority: "normal",
    labels: ["ready-for-human"],
    milestoneId: "scratch-feature:auth",
    position: 3000,
    createdAt: 1000,
    updatedAt: 1000,
    revision: 1,
    scratch: {
      source: "scratch",
      feature: "auth",
      issueNumber: 3,
      relativePath: "auth/issues/03-oauth.md",
      scratchRoot: "/repo/.scratch",
    },
  };

  const project: TaskfoldProjectView = {
    board: {
      id: "default",
      name: "demo-repo",
      position: 1000,
      createdAt: 1000,
      updatedAt: 1000,
      boardView: {
        views: [
          {
            id: "view-1",
            groupBy: "milestone",
            sortBy: "manual",
            sortDirection: "asc",
          },
        ],
        activeViewId: "view-1",
      },
    },
    milestones: [
      {
        id: "scratch-feature:auth",
        boardId: "default",
        title: "Auth Spec",
        position: 1000,
        state: "active",
        createdAt: 1000,
        updatedAt: 1000,
      },
    ],
    cards: [ready, blocked, human],
    statuses: [...UNCONFIGURED_TASKFOLD_STATUSES],
    statusesConfigured: false,
  };

  const documents: TaskfoldProjectDocument[] = [
    {
      id: "doc-spec",
      boardId: "default",
      key: "file.auth-spec",
      section: "project",
      source: "project",
      type: "path",
      title: "auth · spec",
      target: "/repo/.scratch/auth/spec.md",
      position: 1000,
      createdAt: 1000,
      updatedAt: 1000,
    },
  ];

  return { project, documents, cards: { ready, blocked, human } };
}

function makeController(
  project: TaskfoldProjectView,
  documents: TaskfoldProjectDocument[],
): TaskfoldProjectViewController {
  const state = createTaskfoldProjectUiState();
  state.project = project;
  state.documents = documents;
  state.selectedProjectId = project.board.id;
  state.screen = "board";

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
    saveStatuses: vi.fn(),
    deleteStatus: vi.fn(),
    previewStatusMigration: vi.fn(),
    migrateStatuses: vi.fn(),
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
    attachCardContext: vi.fn(),
    openScratchFeatureDoc: vi.fn(),
    copyConversationLink: vi.fn(),
  } as unknown as TaskfoldProjectViewController;
}

describe("UI .scratch Frontier controls, badges, and graph highlight", () => {
  it("tags Frontier nodes in buildGraphModel and maps blocked_by edges", () => {
    const { project, cards } = makeScratchProject();
    const filter: GraphFilter = {
      query: "",
      milestoneId: "",
      status: "",
      tag: "",
      relation: "all",
      focusCardId: "",
    };
    const model = buildGraphModel(project, "flow", filter, {
      requirements: "Requirements",
      noMilestone: "Unassigned",
      status: (v) => v,
    });
    const byId = new Map(model.nodes.map((n) => [n.id, n]));
    expect(byId.get(cards.ready.id)?.isFrontier).toBe(true);
    expect(byId.get(cards.blocked.id)?.isFrontier).toBeFalsy();
    expect(byId.get(cards.human.id)?.isFrontier).toBeFalsy();
    expect(model.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: cards.ready.id,
          target: cards.blocked.id,
          relation: "blocks",
        }),
      ]),
    );
  });

  it("renders Frontier filter, Run Next Frontier button, card status badges, and feature quick actions", () => {
    const { project, documents, cards } = makeScratchProject();
    const controller = makeController(project, documents);
    const root = document.createElement("div");

    render(renderBoard(controller), root);

    const frontierToggle = root.querySelector<HTMLButtonElement>(
      '[data-taskfold-action="toggle-frontier-filter"]',
    );
    const runNextBtn = root.querySelector<HTMLButtonElement>(
      '[data-taskfold-action="agent-run-frontier"]',
    );
    const openDocBtn = root.querySelector<HTMLButtonElement>(
      '[data-taskfold-action="open-feature-doc"]',
    );
    const runFeatureBtn = root.querySelector<HTMLButtonElement>(
      '[data-taskfold-action="run-feature-skill"]',
    );

    expect(frontierToggle).not.toBeNull();
    expect(runNextBtn).not.toBeNull();
    expect(openDocBtn).not.toBeNull();
    expect(runFeatureBtn?.textContent).toContain("/implement-spec");

    // Card badges render cleanly
    expect(root.querySelectorAll(".tf-is-frontier-badge")).toHaveLength(1);
    expect(root.querySelector(".tf-is-blocked-badge")?.textContent).toContain("auth#01");
    expect(root.querySelectorAll(".tf-is-human-badge")).toHaveLength(1);

    runNextBtn!.click();
    expect((controller as any).dispatchFrontierToAgent).toHaveBeenCalledTimes(1);

    openDocBtn!.click();
    expect((controller as any).openScratchFeatureDoc).toHaveBeenCalledWith("doc-spec");

    runFeatureBtn!.click();
    expect((controller as any).dispatchFeatureToAgent).toHaveBeenCalledWith(
      "scratch-feature:auth",
      "/implement-spec",
      "current",
    );

    // Activate Frontier filter -> only ready card remains rendered
    controller.state.frontierFilter = true;
    render(renderBoard(controller), root);
    const renderedTitles = [...root.querySelectorAll(".taskfold-project__card-title")].map((el) =>
      el.textContent?.trim(),
    );
    expect(renderedTitles).toEqual([cards.ready.title]);
  });

  it("renders primary current-conversation Run (/skill) and secondary new-chat buttons in card detail", () => {
    const { project, documents, cards } = makeScratchProject();
    const controller = makeController(project, documents);
    controller.state.modal = { kind: "card-detail", cardId: cards.ready.id };
    const root = document.createElement("div");

    render(renderCardDetail(controller, cards.ready), root);

    const primaryRun = root.querySelector<HTMLButtonElement>(
      '[data-taskfold-action="agent-dispatch"]',
    );
    const newChatRun = root.querySelector<HTMLButtonElement>(
      '[data-taskfold-action="agent-dispatch-new"]',
    );
    expect(primaryRun?.textContent).toContain("/implement");
    expect(newChatRun).not.toBeNull();

    primaryRun!.click();
    expect(controller.dispatchCardToAgent).toHaveBeenCalledWith(cards.ready.id, {
      target: "current",
      skill: "/implement",
    });

    newChatRun!.click();
    expect(controller.dispatchCardToAgent).toHaveBeenCalledWith(cards.ready.id, {
      target: "new",
      skill: "/implement",
    });
  });
});
