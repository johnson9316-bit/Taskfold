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
import { renderTaskfoldProjects } from "../packages/ui/src/pages/projects/project-view.ts";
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

describe("Board card 3-tier anatomy, milestone progress, and simplified top nav", () => {
  it("renders 3-tier cards, non-status status pills, assignee/priority footer, and milestone progress", () => {
    const { project, documents, cards } = makeScratchProject();
    cards.ready = {
      ...cards.ready,
      status: "ready-for-agent",
      agentId: "alice",
      priority: "high",
      labels: ["alpha", "beta", "gamma", "delta"],
      delivery: { verificationState: "partial", updatedAt: 1000 },
    };
    cards.human = { ...cards.human, status: "resolved" };
    project.cards = [cards.ready, cards.blocked, cards.human];

    const controller = makeController(project, documents);
    const root = document.createElement("div");

    render(renderBoard(controller), root);

    // Milestone progress in column header: 1/3 done (33%)
    const progressEl = root.querySelector<HTMLElement>(".taskfold-project__milestone-progress");
    expect(progressEl).not.toBeNull();
    expect(progressEl?.style.getPropertyValue("--tf-progress")).toBe("33%");
    expect(progressEl?.querySelector(".taskfold-project__milestone-progress-text")?.textContent).toBe(
      "1/3",
    );

    // Card 3-tier structure on ready card
    const readyArticle = [...root.querySelectorAll<HTMLElement>(".taskfold-project__card")].find(
      (el) => el.textContent?.includes(cards.ready.title),
    )!;
    expect(readyArticle.querySelector(".taskfold-project__card-id-pill")?.textContent?.trim()).toBe(
      "auth#01",
    );
    const statusPill = readyArticle.querySelector<HTMLElement>(".taskfold-project__status-pill");
    expect(statusPill?.textContent?.trim()).toBe("Ready for agent");
    expect(statusPill?.style.getPropertyValue("--tf-status-color")).toBe("#2563eb");
    expect(readyArticle.querySelector(".taskfold-project__card-assignee")?.textContent).toContain(
      "alice",
    );
    expect(
      readyArticle.querySelector(".taskfold-project__assignee-avatar")?.textContent?.trim(),
    ).toBe("A");
    expect(readyArticle.querySelector(".taskfold-project__priority-pill")?.textContent).toContain(
      "High",
    );
    expect(readyArticle.querySelectorAll(".taskfold-project__label")).toHaveLength(4); // 3 labels + +1
    expect(readyArticle.querySelector(".taskfold-project__delivery-badges")).toBeNull();
    expect(
      readyArticle.querySelector(".taskfold-project__card-main")?.getAttribute("title"),
    ).toContain("Partial");

    // Milestone progress preserves full milestone done/total even when Frontier filter narrows cards
    controller.state.frontierFilter = true;
    render(renderBoard(controller), root);
    expect(
      root.querySelector(".taskfold-project__milestone-progress-text")?.textContent,
    ).toBe("1/3");

    // Sort direction toggle flips asc <-> desc
    const sortDirBtn = root.querySelector<HTMLButtonElement>(".taskfold-project__sort-dir")!;
    expect(sortDirBtn.dataset.sortDirection).toBe("asc");
    sortDirBtn.click();
    expect(controller.updateBoardView).toHaveBeenCalledWith(
      expect.objectContaining({
        views: [expect.objectContaining({ sortDirection: "desc" })],
      }),
    );

    // Group by status hides redundant per-card status pills and milestone progress
    controller.state.frontierFilter = false;
    project.board.boardView!.views[0]!.groupBy = "status";
    render(renderBoard(controller), root);
    expect(root.querySelector(".taskfold-project__status-pill")).toBeNull();
    expect(root.querySelector(".taskfold-project__milestone-progress")).toBeNull();
  });

  it("renders 5 primary project tabs + More dropdown and compact topbar language menu", () => {
    const { project, documents } = makeScratchProject();
    const controller = makeController(project, documents);
    const root = document.createElement("div");

    render(renderTaskfoldProjects(controller), root);

    const primaryTabs = [
      ...root.querySelectorAll<HTMLButtonElement>(".taskfold-project__tabs > button"),
    ].map((btn) => btn.textContent?.trim());
    expect(primaryTabs).toEqual([
      "Board",
      "Graph",
      "Matt Guide",
      "pstack Guide",
      "Documents",
    ]);

    const moreTrigger = root.querySelector<HTMLButtonElement>(
      ".taskfold-project__tabs-more-trigger",
    )!;
    const moreMenu = root.querySelector<HTMLElement>(".taskfold-project__tabs-more-menu")!;
    expect(moreMenu.hidden).toBe(true);
    moreTrigger.click();
    expect(controller.state.tabsMoreOpen).toBe(true);
    render(renderTaskfoldProjects(controller), root);
    expect(root.querySelector<HTMLElement>(".taskfold-project__tabs-more-menu")!.hidden).toBe(
      false,
    );

    const moreItems = [
      ...root.querySelectorAll<HTMLButtonElement>(".taskfold-project__tabs-more-item"),
    ];
    expect(moreItems.map((b) => b.textContent?.trim())).toEqual(["Trash", "Settings"]);
    moreItems[1]!.click();
    expect(controller.state.tabsMoreOpen).toBe(false);
    expect(controller.setScreen).toHaveBeenCalledWith("settings");

    // When active screen is inside More dropdown, trigger gets .tf-is-active and shows active sub-tab
    controller.state.screen = "settings";
    render(renderTaskfoldProjects(controller), root);
    const activeMoreTrigger = root.querySelector<HTMLButtonElement>(
      ".taskfold-project__tabs-more-trigger",
    )!;
    expect(activeMoreTrigger.classList.contains("tf-is-active")).toBe(true);
    expect(activeMoreTrigger.textContent).toContain("Settings");

    // Compact language switcher popover
    const langTrigger = root.querySelector<HTMLButtonElement>(
      ".taskfold-project__language-trigger",
    )!;
    const langMenu = root.querySelector<HTMLElement>(".taskfold-project__language-menu")!;
    expect(langMenu.hidden).toBe(true);
    expect(root.querySelector(".taskfold-project__language-select")).toBeNull();
    langTrigger.click();
    expect(controller.state.languageMenuOpen).toBe(true);
    render(renderTaskfoldProjects(controller), root);
    expect(root.querySelector<HTMLElement>(".taskfold-project__language-menu")!.hidden).toBe(false);

    const zhItem = root.querySelector<HTMLButtonElement>(
      '.taskfold-project__language-item[role="menuitemradio"]',
    )!;
    zhItem.click();
    expect(controller.state.languageMenuOpen).toBe(false);
    expect(controller.setLocale).toHaveBeenCalledWith("zh-CN");
  });

  it("merges topbar and tabs into one row, hides redundant section headings across board/graph/documents, and keeps actions in toolbars", () => {
    const { project, documents } = makeScratchProject();
    const controller = makeController(project, documents);
    const root = document.createElement("div");

    // 1. Board screen: topbar integrates switcher (with project name) + tabs, no topbar New project button, no redundant section-heading
    render(renderTaskfoldProjects(controller), root);
    const topbar = root.querySelector(".taskfold-project__topbar")!;
    expect(topbar.querySelector(".taskfold-project__switcher-trigger")?.textContent).toContain("demo-repo");
    expect(topbar.querySelector(".taskfold-project__tabs")).not.toBeNull();
    expect(topbar.querySelector(".taskfold-project__topbar-actions")?.textContent).not.toContain("New project");
    expect(root.querySelector(".taskfold-project__board > .taskfold-project__section-heading")).toBeNull();
    expect(
      root.querySelector(".taskfold-project__board-controls .taskfold-project__heading-actions button.tf-btn--primary")
        ?.textContent?.trim(),
    ).toBe("New card");

    // Project switcher popover exposes All projects & + New project
    topbar.querySelector<HTMLButtonElement>(".taskfold-project__switcher-trigger")!.click();
    render(renderTaskfoldProjects(controller), root);
    expect(root.querySelector(".taskfold-project__switcher-create")?.textContent).toContain("New project");

    // 2. Graph screen: no redundant section-heading, controls & mode toggles share compact toolbar
    controller.state.projectMenuOpen = false;
    controller.state.screen = "graph";
    render(renderTaskfoldProjects(controller), root);
    expect(root.querySelector(".taskfold-project__graph > .taskfold-project__section-heading")).toBeNull();
    expect(root.querySelector(".taskfold-project__graph-controls .taskfold-project__graph-mode")).not.toBeNull();

    // 3. Documents screen: no redundant section-heading, search + add document share compact toolbar
    controller.state.screen = "documents";
    render(renderTaskfoldProjects(controller), root);
    expect(root.querySelector(".taskfold-project__documents > .taskfold-project__section-heading")).toBeNull();
    expect(root.querySelector(".taskfold-project__documents-controls button.tf-btn--primary")?.textContent?.trim()).toBe(
      "Add document",
    );

    // 4. VS Code mode (projectManagementEnabled: false): shows static project name instead of switcher
    controller.projectManagementEnabled = false;
    controller.state.screen = "board";
    render(renderTaskfoldProjects(controller), root);
    expect(root.querySelector(".taskfold-project__brand--project")?.textContent?.trim()).toBe("demo-repo");
    expect(root.querySelector(".taskfold-project__switcher")).toBeNull();
  });
});
