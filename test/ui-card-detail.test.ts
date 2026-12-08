// @vitest-environment jsdom
import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskfoldCard, TaskfoldProjectView } from "@taskfold/core/contract/index.js";
import { bindTaskfoldHost, type TaskfoldHost, type TaskfoldHostEvent } from "../packages/ui/src/host.ts";
import { i18n } from "../packages/ui/src/i18n/index.ts";
import { closeDetailModal, renderCardDetail } from "../packages/ui/src/pages/projects/card-detail-view.ts";
import {
  createTaskfoldProjectUiState,
  renderTaskfoldProjects,
  type TaskfoldProjectViewController,
} from "../packages/ui/src/pages/projects/project-view.ts";
import "../packages/ui/src/project-host.ts";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as Record<string, unknown>).ResizeObserver = ResizeObserverStub;

const cleanups: Array<() => void> = [];
const CARD_UUID = "11111111-1111-4111-8111-111111111111";

afterEach(() => {
  document.body.innerHTML = "";
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function makeCard(id: string, overrides: Partial<TaskfoldCard> = {}): TaskfoldCard {
  return {
    id,
    displayId: `card-${id}`,
    title: `Title ${id}`,
    status: "todo",
    priority: "normal",
    labels: [],
    position: 1000,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_010_000,
    revision: 1,
    ...overrides,
    metadata: {
      automation: { boardId: "alpha" },
      ...overrides.metadata,
    },
  } as TaskfoldCard;
}

function makeProject(cards: TaskfoldCard[], overrides: Partial<TaskfoldProjectView["board"]> = {}): TaskfoldProjectView {
  return {
    board: { id: "alpha", name: "Alpha", createdAt: 1, updatedAt: 1, ...overrides },
    milestones: [{ id: "m1", title: "Milestone 1", state: "active", position: 1000, createdAt: 1, updatedAt: 1 }],
    cards,
    statuses: [
      { id: "todo", name: "To do", category: "unstarted", default: true },
      { id: "review", name: "In review", category: "started", role: "review" },
      { id: "done", name: "Done", category: "completed" },
    ],
    statusesConfigured: true,
  } as unknown as TaskfoldProjectView;
}

function makeDetailController(
  project: TaskfoldProjectView,
  cardId: string,
  options: {
    agentBridgeCapabilities?: { canDispatchSession: boolean; canUpdateContext: boolean };
    cardSessionsByCardId?: TaskfoldProjectViewController["state"]["cardSessionsByCardId"];
    cardEditingEnabled?: boolean;
    cardFlowEnabled?: boolean;
    openCardFileEnabled?: boolean;
  } = {},
) {
  const state = createTaskfoldProjectUiState();
  state.screen = "board";
  state.project = project;
  state.modal = { kind: "card-detail", cardId };
  if (options.cardSessionsByCardId) {
    state.cardSessionsByCardId = options.cardSessionsByCardId;
  }
  const spies = {
    openModal: vi.fn((modal) => {
      state.modal = modal;
    }),
    closeModal: vi.fn(() => {
      state.modal = null;
    }),
    moveCardRequirement: vi.fn(),
    createGraphRelation: vi.fn(),
    deleteGraphRelation: vi.fn(),
    updateCardLabels: vi.fn(),
    updateSourceReference: vi.fn(),
    createSourceReference: vi.fn(),
    updateCardDelivery: vi.fn(),
    updateCardTitle: vi.fn(),
    addCardComment: vi.fn(),
  };
  const controller = {
    state,
    connected: true,
    executionEnabled: false,
    cardEditingEnabled: options.cardEditingEnabled ?? true,
    projectManagementEnabled: false,
    documentsEnabled: false,
    openCardFileEnabled: options.openCardFileEnabled ?? false,
    cardFlowEnabled: options.cardFlowEnabled ?? false,
    ...(options.agentBridgeCapabilities ? { agentBridgeCapabilities: options.agentBridgeCapabilities } : {}),
    locale: "en" as const,
    requestUpdate: () => rerender(),
    refresh: vi.fn(),
    setLocale: vi.fn(),
    selectProject: vi.fn(),
    setScreen: vi.fn(),
    openModal: spies.openModal,
    closeModal: spies.closeModal,
    createProject: vi.fn(),
    updateProject: vi.fn(),
    archiveProject: vi.fn(),
    createCard: vi.fn(),
    cardImages: { upload: vi.fn(), stage: vi.fn(), resolve: vi.fn(async () => undefined), isPending: () => false },
    updateCardStatus: vi.fn(),
    updateCardAgent: vi.fn(),
    updateCardPriority: vi.fn(),
    updateCardTitle: spies.updateCardTitle,
    updateCardLabels: spies.updateCardLabels,
    addCardComment: spies.addCardComment,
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
    moveCardRequirement: spies.moveCardRequirement,
    focusRequirement: vi.fn(),
    clearRequirementFocus: vi.fn(),
    saveBoardView: vi.fn(),
    deleteBoardView: vi.fn(),
    moveCardProject: vi.fn(),
    updateBoardView: vi.fn(),
    setGraphMode: vi.fn(),
    setGraphZoom: vi.fn(),
    createGraphRelation: spies.createGraphRelation,
    deleteGraphRelation: spies.deleteGraphRelation,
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
    documentImages: { upload: vi.fn(), resolve: vi.fn(async () => undefined) },
    saveMilestone: vi.fn(),
    completeMilestone: vi.fn(),
    archiveMilestone: vi.fn(),
    saveDocument: vi.fn(),
    hideDocument: vi.fn(),
    deleteDocument: vi.fn(),
    updateCardDelivery: spies.updateCardDelivery,
    beginDeliveryEdit: vi.fn(),
    startCardEdit: vi.fn(),
    cancelCardEdit: vi.fn(),
    saveCardEdit: vi.fn(),
    openCardFile: vi.fn(),
    prepareCardExecution: vi.fn(),
    startCardExecution: vi.fn(),
    refreshCardExecution: vi.fn(),
    steerCardExecution: vi.fn(),
    abortCardExecution: vi.fn(),
    createSourceReference: spies.createSourceReference,
    updateSourceReference: spies.updateSourceReference,
    deleteSourceReference: vi.fn(),
    reorderSourceReferences: vi.fn(),
    addProof: vi.fn(),
    deleteProof: vi.fn(),
    addArtifact: vi.fn(),
    deleteArtifact: vi.fn(),
    answerQuestions: vi.fn(),
    withdrawQuestion: vi.fn(),
    dispatchCardToAgent: vi.fn(),
    attachCardContext: vi.fn(),
    copyConversationLink: vi.fn(),
  } as unknown as TaskfoldProjectViewController;

  const container = document.createElement("div");
  document.body.append(container);
  const rerender = () => render(renderTaskfoldProjects(controller), container);
  rerender();
  return { controller, state, spies, container, rerender };
}

describe("card detail layout and semantics", () => {
  it("puts card title + displayId in header, omits redundant footer on active cards, and preserves footer restore on archived cards", () => {
    const active = makeCard("1", { title: "Refactor card detail" });
    const archived = makeCard("2", { title: "Trashed card", status: "review", metadata: { archivedAt: 100 } });
    const project = makeProject([active, archived]);

    const first = makeDetailController(project, active.id);
    const panel = first.container.querySelector(".taskfold-project__detail-panel")!;
    expect(panel.querySelector("header h2")?.textContent).toBe("Refactor card detail");
    expect(panel.querySelector("header code.taskfold-project__card-id")?.textContent).toBe("card-1");
    expect(panel.querySelector("footer")).toBeNull();
    // Main column should not duplicate the card title as an h3.
    expect(panel.querySelector(".taskfold-project__detail-main h3")).toBeNull();

    const second = makeDetailController(project, archived.id);
    const archivedPanel = second.container.querySelector(".taskfold-project__detail-panel")!;
    const footerButtons = [...archivedPanel.querySelectorAll("footer button")].map((btn) => btn.textContent?.trim());
    expect(footerButtons).toContain("Restore from trash");
    expect(footerButtons).not.toContain("Close");

    // Archived card locks all writable controls (status, edit, milestone, requirement, comment, approve).
    const selects = [...archivedPanel.querySelectorAll<HTMLSelectElement>(".taskfold-project__detail-side select")];
    expect(selects.length).toBeGreaterThanOrEqual(4);
    expect(selects.every((select) => select.disabled)).toBe(true);
    expect(archivedPanel.querySelector<HTMLButtonElement>('[data-taskfold-action="edit-card"]')?.disabled).toBe(true);
    expect(archivedPanel.querySelector<HTMLButtonElement>('[data-taskfold-action="approve-completion"]')?.disabled).toBe(true);
    expect(archivedPanel.querySelector<HTMLButtonElement>('.taskfold-project__comment-form button[type="submit"]')?.disabled).toBe(true);
  });

  it("places Antigravity actions in the main toolbar and collapses empty session history", () => {
    const card = makeCard("1");
    const project = makeProject([card]);

    const emptySessions = makeDetailController(project, card.id, {
      agentBridgeCapabilities: { canDispatchSession: false, canUpdateContext: true },
    });
    const toolbar = emptySessions.container.querySelector(".taskfold-project__detail-toolbar")!;
    expect(toolbar.querySelector('[data-taskfold-action="agent-copy-prompt"]')).not.toBeNull();
    expect(toolbar.querySelector('[data-taskfold-action="agent-attach-context"]')).not.toBeNull();
    const sessionsDetails = emptySessions.container.querySelector<HTMLDetailsElement>('[data-taskfold-section="antigravity"]')!;
    expect(sessionsDetails.tagName.toLowerCase()).toBe("details");
    expect(sessionsDetails.open).toBe(false);

    const withSessions = makeDetailController(project, card.id, {
      agentBridgeCapabilities: { canDispatchSession: true, canUpdateContext: false },
      cardSessionsByCardId: {
        [card.id]: [{ conversationId: "conv-12345678", createdAt: 1_700_000_000_000, surface: "chat" }],
      },
    });
    expect(withSessions.container.querySelector<HTMLDetailsElement>('[data-taskfold-section="antigravity"]')?.open).toBe(true);
  });

  it("exposes Milestone label, Parent requirement selector (cycle-safe), read-only sources/delivery, and relations", () => {
    const rootReq = makeCard("req1", {
      kind: "requirement",
      title: "Root Req",
      metadata: { links: [{ id: "l1", type: "contains", targetCardId: "req2", createdAt: 1 }] },
    });
    const childReq = makeCard("req2", {
      kind: "requirement",
      title: "Child Req",
      metadata: {
        links: [
          { id: "l2", type: "contained_by", targetCardId: "req1", createdAt: 1 },
          { id: "l3", type: "contains", targetCardId: "task1", createdAt: 1 },
        ],
      },
    });
    const task1 = makeCard("task1", {
      title: "Leaf Task",
      delivery: {
        objective: "Ship UI",
        deliverySummary: "Done",
        implementationState: "code_complete",
        verificationState: "partial",
        releaseState: "not_started",
        updatedAt: 1,
      },
      sourceReferences: [
        { id: "s1", label: "Spec URL", target: "https://example.com/spec", note: "Main spec", position: 1000, createdAt: 1, updatedAt: 1 },
        { id: "s2", label: "Local Doc", target: "./docs/design.md", position: 2000, createdAt: 2, updatedAt: 2 },
      ],
      metadata: {
        links: [{ id: "l4", type: "contained_by", targetCardId: "req2", createdAt: 1 }],
      },
    });
    const blocker = makeCard("blocker", {
      title: "Blocker Card",
      metadata: {
        links: [{ id: "l5", type: "blocks", targetCardId: "task1", createdAt: 1 }],
      },
    });
    const project = makeProject([rootReq, childReq, task1, blocker]);

    // Inspecting rootReq: requirement dropdown excludes rootReq itself and its descendants (req2, task1).
    const reqView = makeDetailController(project, rootReq.id);
    const reqSelectLabels = [...reqView.container.querySelectorAll<HTMLLabelElement>(".taskfold-project__detail-side > label")].map(
      (label) =>
        [...label.childNodes]
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent?.trim() ?? "")
          .join(""),
    );
    expect(reqSelectLabels).toContain("Milestone");
    expect(reqSelectLabels).not.toContain("Move to");
    expect(reqSelectLabels).toContain("Parent requirement");

    const parentSelect = [...reqView.container.querySelectorAll<HTMLLabelElement>(".taskfold-project__detail-side > label")]
      .find((label) => label.textContent?.includes("Parent requirement"))!
      .querySelector("select")!;
    const optionValues = [...parentSelect.options].map((option) => option.value);
    expect(optionValues).toEqual(["", "blocker"]);

    // Inspecting task1: shows blocker relation stored on the peer card, read-only delivery & clickable source link.
    const taskView = makeDetailController(project, task1.id);
    const relationLink = taskView.container.querySelector<HTMLButtonElement>(".taskfold-project__relation-link")!;
    expect(relationLink.textContent).toContain("Blocker Card");
    expect(taskView.container.querySelector(".taskfold-project__relation-kind")?.textContent).toBe("Blocked by");

    // Removing the incoming blocker edge calls deleteGraphRelation with source=blocker, target=task1, type="blocks".
    taskView.container.querySelector<HTMLButtonElement>('.taskfold-project__relation-item button[aria-label="Remove"]')!.click();
    expect(taskView.spies.deleteGraphRelation).toHaveBeenCalledWith("blocker", "task1", "blocks");

    // Clicking relation jumps to blocker and pushes task1 onto history.
    relationLink.click();
    expect(taskView.state.cardDetailHistory).toEqual(["task1"]);
    expect(taskView.spies.openModal).toHaveBeenCalledWith({ kind: "card-detail", cardId: "blocker" });

    // Source references render read-only with safe link + code path until Edit is clicked.
    const sourceLink = taskView.container.querySelector<HTMLAnchorElement>(".taskfold-project__source-item a");
    expect(sourceLink?.getAttribute("href")).toBe("https://example.com/spec");
    expect(taskView.container.querySelector(".taskfold-project__source-item code")?.textContent).toBe("./docs/design.md");
    expect(taskView.container.querySelector("form.taskfold-project__source-reference")).toBeNull();

    // Delivery facts render read-only <dl> first, then switch to form on Edit click.
    expect(taskView.container.querySelector(".taskfold-project__delivery-summary")).not.toBeNull();
    expect(taskView.container.querySelector(".taskfold-project__delivery-form")).toBeNull();
    const editDeliveryBtn = [...taskView.container.querySelectorAll<HTMLButtonElement>(".taskfold-project__delivery-summary button")].find(
      (btn) => btn.textContent?.includes("Edit delivery facts"),
    )!;
    editDeliveryBtn.click();
    expect(taskView.container.querySelector(".taskfold-project__delivery-form")).not.toBeNull();
  });

  it("hides raw markdown image syntax in History tab and opens lightbox on rendered image click", () => {
    const refA = `../attachments/${CARD_UUID}/a.png`;
    const refB = `../attachments/${CARD_UUID}/b.png`;
    const card = makeCard(CARD_UUID, {
      notes: `See ![first](${refA}) and ![second](${refB})`,
      metadata: {
        comments: [{ id: "c1", body: `Proof ![shot](${refA}) done`, createdAt: 1_700_000_000_000 }],
      },
    });
    const view = makeDetailController(makeProject([card]), card.id);

    // Switch to History tab: image markdown should be stripped to alt text, not raw path.
    const historyTab = [...view.container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) =>
      tab.textContent?.includes("History"),
    )!;
    historyTab.click();
    const historyText = view.container.querySelector(".taskfold-project__timeline")?.textContent ?? "";
    expect(historyText).toContain("shot");
    expect(historyText).not.toContain("../attachments/");

    // Simulate hydrated images in notes and click first image to open lightbox.
    const imgs = [...view.container.querySelectorAll<HTMLImageElement>(".taskfold-project__detail-notes img")];
    expect(imgs).toHaveLength(2);
    imgs[0]!.src = "data:image/png;base64,AAA";
    imgs[0]!.dataset.state = "ready";
    imgs[1]!.src = "data:image/png;base64,BBB";
    imgs[1]!.dataset.state = "ready";

    imgs[0]!.click();
    const lightbox = view.container.querySelector<HTMLElement>(".taskfold-project__lightbox")!;
    expect(lightbox).not.toBeNull();
    expect(lightbox.querySelector<HTMLImageElement>(".taskfold-project__lightbox-image")?.src).toContain("AAA");

    // ArrowRight moves to second image; Escape closes only the lightbox, keeping detail modal open.
    lightbox.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    expect(view.container.querySelector<HTMLImageElement>(".taskfold-project__lightbox-image")?.src).toContain("BBB");

    lightbox.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(view.container.querySelector(".taskfold-project__lightbox")).toBeNull();
    expect(view.spies.closeModal).not.toHaveBeenCalled();
  });

  it("organizes left pane into Overview/Activity/Execution sub-tabs with badges and bottom-anchored composer", () => {
    const card = makeCard("t1", {
      title: "Tabbed card",
      notes: "Detailed design notes",
      sourceReferences: [
        { id: "s1", label: "Spec", target: "https://example.com/spec", position: 1000, createdAt: 1, updatedAt: 1 },
      ],
      metadata: {
        automation: { boardId: "alpha" },
        questions: [{ id: "q1", text: "Keep API backward compatible?", status: "open", askedAt: 100 }],
        comments: [
          { id: "c-new", body: "Second comment", createdAt: 200 },
          { id: "c-old", body: "First comment", createdAt: 100 },
        ],
      },
    });
    const plain = makeCard("t2", { title: "Empty execution card" });
    const view = makeDetailController(makeProject([card, plain]), card.id);
    const panel = view.container.querySelector(".taskfold-project__detail-panel")!;

    const overviewTab = panel.querySelector<HTMLButtonElement>('[data-detail-tab="overview"]')!;
    const activityTab = panel.querySelector<HTMLButtonElement>('[data-detail-tab="activity"]')!;
    const executionTab = panel.querySelector<HTMLButtonElement>('[data-detail-tab="execution"]')!;
    const overviewPanel = panel.querySelector<HTMLElement>('[data-detail-tabpanel="overview"]')!;
    const activityPanel = panel.querySelector<HTMLElement>('[data-detail-tabpanel="activity"]')!;
    const executionPanel = panel.querySelector<HTMLElement>('[data-detail-tabpanel="execution"]')!;

    expect(overviewTab.getAttribute("aria-selected")).toBe("true");
    expect(overviewTab.textContent).toContain("? 1");
    expect(activityTab.textContent).toContain("2");
    expect(executionTab.querySelector(".taskfold-detail-tab__dot")).not.toBeNull();
    expect(executionTab.textContent).toContain("1");
    expect(overviewPanel.hidden).toBe(false);
    expect(activityPanel.hidden).toBe(true);
    expect(executionPanel.hidden).toBe(true);
    expect(overviewPanel.querySelector(".taskfold-project__questions")).not.toBeNull();

    // Switch to Activity tab: list comes BEFORE bottom-anchored composer, oldest comment first.
    activityTab.click();
    expect(activityTab.getAttribute("aria-selected")).toBe("true");
    expect(overviewPanel.hidden).toBe(true);
    expect(activityPanel.hidden).toBe(false);
    const commentTexts = [...activityPanel.querySelectorAll(".taskfold-detail-comment-list li article")].map(
      (el) => el.textContent?.trim(),
    );
    expect(commentTexts).toEqual(["First comment", "Second comment"]);
    const timelineEl = activityPanel.querySelector(".taskfold-detail-comment-list")!;
    const composerEl = activityPanel.querySelector(".taskfold-detail-composer")!;
    expect(
      Boolean(timelineEl.compareDocumentPosition(composerEl) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    // Same-card re-render keeps active Activity tab; switching to another card resets to Overview.
    view.rerender();
    expect(panel.querySelector<HTMLButtonElement>('[data-detail-tab="activity"]')?.getAttribute("aria-selected")).toBe(
      "true",
    );
    view.state.modal = { kind: "card-detail", cardId: plain.id };
    view.rerender();
    expect(panel.querySelector<HTMLButtonElement>('[data-detail-tab="overview"]')?.getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(panel.querySelector('[data-detail-tab="execution"] .taskfold-detail-tab__dot')).toBeNull();
  });

  it("supports inline header title editing with Enter to save and Escape to cancel", () => {
    const card = makeCard("1", { title: "Original Title" });
    const archived = makeCard("2", { title: "Archived Title", metadata: { archivedAt: 100 } });
    const project = makeProject([card, archived]);

    const view = makeDetailController(project, card.id, { cardEditingEnabled: true });
    const titleRow = view.container.querySelector(".taskfold-detail-title-row");
    expect(titleRow?.querySelector("#taskfold-detail-title")).not.toBeNull();
    expect(titleRow?.querySelector('[data-taskfold-action="edit-title"]')).not.toBeNull();
    const headingTitle = view.container.querySelector<HTMLElement>("#taskfold-detail-title")!;
    headingTitle.click();

    const input = view.container.querySelector<HTMLInputElement>(".taskfold-detail-title-input")!;
    expect(input).not.toBeNull();
    expect(input.value).toBe("Original Title");

    // Escape cancels cleanly without calling updateCardTitle or closing modal.
    input.value = "Discarded Title";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    const escEvent = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    input.dispatchEvent(escEvent);
    expect(view.spies.updateCardTitle).not.toHaveBeenCalled();
    expect(view.spies.closeModal).not.toHaveBeenCalled();
    expect(view.container.querySelector(".taskfold-detail-title-input")).toBeNull();
    expect(view.container.querySelector("#taskfold-detail-title")?.textContent).toBe("Original Title");

    // Click edit-title icon button, change title, press Enter -> commits via updateCardTitle.
    view.container.querySelector<HTMLButtonElement>('[data-taskfold-action="edit-title"]')!.click();
    const editInput = view.container.querySelector<HTMLInputElement>(".taskfold-detail-title-input")!;
    editInput.value = "  Renamed Card Title  ";
    editInput.dispatchEvent(new InputEvent("input", { bubbles: true }));
    editInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(view.spies.updateCardTitle).toHaveBeenCalledTimes(1);
    expect(view.spies.updateCardTitle).toHaveBeenCalledWith("1", "Renamed Card Title");
    expect(view.container.querySelector(".taskfold-detail-title-input")).toBeNull();

    // Archived / non-editable cards cannot inline-edit title.
    const lockedView = makeDetailController(project, archived.id, { cardEditingEnabled: true });
    expect(lockedView.container.querySelector('[data-taskfold-action="edit-title"]')).toBeNull();
    lockedView.container.querySelector<HTMLElement>("#taskfold-detail-title")!.click();
    expect(lockedView.container.querySelector(".taskfold-detail-title-input")).toBeNull();

    const readOnlyView = makeDetailController(project, card.id, { cardEditingEnabled: false });
    expect(readOnlyView.container.querySelector('[data-taskfold-action="edit-title"]')).toBeNull();
  });

  it("steps prev/next through board-ordered active cards without stacking cardDetailHistory", () => {
    const cLow = makeCard("low", { title: "Low Todo", status: "todo", priority: "low", createdAt: 1 });
    const cUrgent = makeCard("urgent", { title: "Urgent Todo", status: "todo", priority: "urgent", createdAt: 2 });
    const cReview = makeCard("rev", { title: "Review Card", status: "review", priority: "normal", createdAt: 3 });
    const cArchived = makeCard("arch", {
      title: "Archived Card",
      status: "todo",
      priority: "urgent",
      metadata: { automation: { boardId: "alpha" }, archivedAt: 100 },
    });
    const project = makeProject([cLow, cUrgent, cReview, cArchived]);

    // Default board order: todo [urgent, low], then review [rev]; archived excluded -> 3 active cards.
    const view = makeDetailController(project, cUrgent.id);
    expect(view.container.querySelector(".taskfold-detail-stepper__pos")?.textContent).toBe("1/3");
    const prevBtn = () => view.container.querySelector<HTMLButtonElement>('[data-taskfold-action="prev-card"]')!;
    const nextBtn = () => view.container.querySelector<HTMLButtonElement>('[data-taskfold-action="next-card"]')!;
    expect(prevBtn().disabled).toBe(true);
    expect(nextBtn().disabled).toBe(false);

    nextBtn().click();
    expect(view.spies.openModal).toHaveBeenCalledWith({ kind: "card-detail", cardId: "low" });
    expect(view.state.cardDetailHistory).toEqual([]);

    view.rerender();
    expect(view.container.querySelector(".taskfold-detail-stepper__pos")?.textContent).toBe("2/3");
    expect(prevBtn().disabled).toBe(false);
    expect(nextBtn().disabled).toBe(false);

    nextBtn().click();
    expect(view.spies.openModal).toHaveBeenCalledWith({ kind: "card-detail", cardId: "rev" });
    expect(view.state.cardDetailHistory).toEqual([]);

    view.rerender();
    expect(view.container.querySelector(".taskfold-detail-stepper__pos")?.textContent).toBe("3/3");
    expect(nextBtn().disabled).toBe(true);

    prevBtn().click();
    expect(view.spies.openModal).toHaveBeenCalledWith({ kind: "card-detail", cardId: "low" });
    expect(view.state.cardDetailHistory).toEqual([]);
  });

  it("tracks detailSectionUi on state, resets it on closeDetailModal, and initializes missing mock state safely", () => {
    const cardA = makeCard("a", { title: "Card A" });
    const project = makeProject([cardA]);
    const view = makeDetailController(project, cardA.id);

    // Tab switch and inline title edit persist on state.detailSectionUi instead of WeakMap.
    view.container.querySelector<HTMLButtonElement>('[data-detail-tab="activity"]')!.click();
    expect(view.state.detailSectionUi.cardId).toBe("a");
    expect(view.state.detailSectionUi.activeTab).toBe("activity");

    view.container.querySelector<HTMLButtonElement>('[data-taskfold-action="edit-title"]')!.click();
    expect(view.state.detailSectionUi.editingTitleCardId).toBe("a");
    expect(view.state.detailSectionUi.titleDraft).toBe("Card A");

    closeDetailModal(view.controller);
    expect(view.spies.closeModal).toHaveBeenCalledTimes(1);
    expect(view.state.detailSectionUi).toEqual({
      cardId: null,
      activeTab: "overview",
      editingTitleCardId: null,
      titleDraft: "",
    });

    // Minimal unit-test mock omitting state.detailSectionUi must initialize safely without crashing.
    const minimalState = {
      project,
      modal: { kind: "card-detail", cardId: cardA.id },
    } as unknown as TaskfoldProjectViewController["state"];
    const minimalController = {
      ...view.controller,
      state: minimalState,
    } as unknown as TaskfoldProjectViewController;
    const minimalHost = document.createElement("div");
    document.body.append(minimalHost);
    render(renderCardDetail(minimalController, cardA), minimalHost);
    expect(minimalState.detailSectionUi).toEqual({
      cardId: "a",
      activeTab: "overview",
      editingTitleCardId: null,
      titleDraft: "",
    });
    expect(minimalHost.querySelector("#taskfold-detail-title")?.textContent).toBe("Card A");
  });

  it("steps prev/next through requirement-grouped board order and omits collapsed descendants", () => {
    const loose = makeCard("loose", { title: "Loose Task", priority: "normal", createdAt: 10 });
    const reqLow = makeCard("r-low", {
      title: "Low Req",
      kind: "requirement",
      priority: "low",
      createdAt: 1,
      metadata: {
        automation: { boardId: "alpha" },
        links: [{ id: "l1", type: "contains", targetCardId: "t-low", createdAt: 1 }],
      },
    });
    const tLow = makeCard("t-low", {
      title: "Task in Low",
      priority: "high",
      createdAt: 2,
      metadata: {
        automation: { boardId: "alpha" },
        links: [{ id: "l2", type: "contained_by", targetCardId: "r-low", createdAt: 1 }],
      },
    });
    const reqUrgent = makeCard("r-urgent", {
      title: "Urgent Req",
      kind: "requirement",
      priority: "urgent",
      createdAt: 3,
      metadata: {
        automation: { boardId: "alpha" },
        links: [
          { id: "l3", type: "contains", targetCardId: "sub-req", createdAt: 1 },
          { id: "l4", type: "contains", targetCardId: "t-direct", createdAt: 1 },
        ],
      },
    });
    const subReq = makeCard("sub-req", {
      title: "Sub Req",
      kind: "requirement",
      priority: "urgent",
      createdAt: 4,
      metadata: {
        automation: { boardId: "alpha" },
        links: [
          { id: "l5", type: "contained_by", targetCardId: "r-urgent", createdAt: 1 },
          { id: "l6", type: "contains", targetCardId: "t-collapsed", createdAt: 1 },
        ],
      },
    });
    const tCollapsed = makeCard("t-collapsed", {
      title: "Collapsed Child",
      priority: "high",
      createdAt: 5,
      metadata: {
        automation: { boardId: "alpha" },
        links: [{ id: "l7", type: "contained_by", targetCardId: "sub-req", createdAt: 1 }],
      },
    });
    const tDirect = makeCard("t-direct", {
      title: "Direct Task",
      priority: "normal",
      createdAt: 6,
      metadata: {
        automation: { boardId: "alpha" },
        links: [{ id: "l8", type: "contained_by", targetCardId: "r-urgent", createdAt: 1 }],
      },
    });
    const project = makeProject([loose, reqLow, tLow, reqUrgent, subReq, tCollapsed, tDirect], {
      boardView: {
        views: [{ id: "v1", groupBy: "requirement", sortBy: "priority", sortDirection: "asc" }],
        activeViewId: "v1",
      },
    });

    const view = makeDetailController(project, loose.id);
    view.state.collapsedCardIds.add("sub-req");
    view.rerender();

    // Visible order: loose -> r-urgent -> sub-req -> t-direct -> r-low -> t-low (t-collapsed omitted).
    expect(view.container.querySelector(".taskfold-detail-stepper__pos")?.textContent).toBe("1/6");
    const nextBtn = () => view.container.querySelector<HTMLButtonElement>('[data-taskfold-action="next-card"]')!;
    const visited: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      nextBtn().click();
      const modal = view.state.modal;
      if (modal?.kind === "card-detail") {
        visited.push(modal.cardId);
      }
      view.rerender();
    }
    expect(visited).toEqual(["r-urgent", "sub-req", "t-direct", "r-low", "t-low"]);
    expect(nextBtn().disabled).toBe(true);
  });

  it("dismisses card header menu via shared popoverDismiss (Escape, outside pointerdown, focusout) and renders SVG icons", () => {
    const card = makeCard("1", { title: "Menu card" });
    const view = makeDetailController(makeProject([card]), card.id);
    const panel = view.container.querySelector(".taskfold-project__detail-panel")!;

    expect(panel.querySelector('[data-taskfold-action="edit-title"] svg')).not.toBeNull();
    expect(panel.querySelector('[data-card-menu] button svg')).not.toBeNull();
    expect(panel.querySelector('header button[aria-label="Close"] svg')).not.toBeNull();

    const menuTrigger = panel.querySelector<HTMLButtonElement>("[data-card-menu] button")!;
    menuTrigger.click();
    expect(view.state.cardMenuOpen).toBe(true);
    expect(panel.querySelector(".taskfold-project__card-menu-list")).not.toBeNull();

    // Escape closes the menu and stops propagation so the modal stays open.
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    const outerKeydown = vi.fn();
    view.container.addEventListener("keydown", outerKeydown);
    document.dispatchEvent(esc);
    expect(view.state.cardMenuOpen).toBe(false);
    expect(view.spies.closeModal).not.toHaveBeenCalled();
    expect(outerKeydown).not.toHaveBeenCalled();

    // Outside pointerdown dismisses open menu.
    menuTrigger.click();
    expect(view.state.cardMenuOpen).toBe(true);
    const outside = document.createElement("button");
    document.body.append(outside);
    const PointerCtor = typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
    outside.dispatchEvent(new PointerCtor("pointerdown", { bubbles: true, cancelable: true, composed: true }));
    expect(view.state.cardMenuOpen).toBe(false);

    // Focusout leaving [data-card-menu] dismisses open menu.
    menuTrigger.click();
    expect(view.state.cardMenuOpen).toBe(true);
    menuTrigger.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: outside }));
    expect(view.state.cardMenuOpen).toBe(false);
  });

  it("renders all card detail labels and proof statuses through i18n without hardcoded pickDetailText", async () => {
    const c1 = makeCard("1", {
      title: "Localized card",
      metadata: {
        automation: { boardId: "alpha" },
        proof: [{ id: "p1", status: "passed", label: "Unit suite", createdAt: 1 }],
      },
    });
    const c2 = makeCard("2", { title: "Second card" });
    await i18n.setLocale("zh-CN", { persist: false });
    try {
      const view = makeDetailController(makeProject([c1, c2]), c1.id);
      const panel = view.container.querySelector(".taskfold-project__detail-panel")!;
      expect(panel.querySelector('[data-detail-tab="overview"]')?.textContent).toContain("概览与子项");
      expect(panel.querySelector('[data-detail-tab="activity"]')?.textContent).toContain("讨论与历史");
      expect(panel.querySelector('[data-detail-tab="execution"]')?.textContent).toContain("执行与交付");
      expect(panel.querySelector('[data-taskfold-action="prev-card"]')?.textContent).toContain("上一张");
      expect(panel.querySelector('[data-taskfold-action="next-card"]')?.textContent).toContain("下一张");
      expect(panel.querySelector('[data-taskfold-action="edit-title"]')?.getAttribute("aria-label")).toBe("编辑标题");
      expect(panel.querySelector("#taskfold-detail-title")?.getAttribute("title")).toBe("点击编辑标题");
      expect(panel.querySelector('[data-detail-tabpanel="execution"]')?.textContent).toContain("通过");
      expect(panel.innerHTML).not.toContain("taskfoldProject.");
    } finally {
      await i18n.setLocale("en", { persist: false });
    }
  });
});

describe("<taskfold-app> card detail host interactions", () => {
  type Handler = (params: Record<string, unknown>) => unknown;

  function fakeHost(
    current: { project: TaskfoldProjectView },
    extra: Record<string, Handler> = {},
    confirmResult = true,
  ) {
    const listeners = new Set<(event: TaskfoldHostEvent) => void>();
    const confirm = vi.fn(async () => confirmResult);
    const handlers: Record<string, Handler> = {
      "taskfold.projects.list": () => ({
        projects: [{ id: "alpha", name: "Alpha", total: current.project.cards.length, active: current.project.cards.length, archived: 0, byStatus: {} }],
      }),
      "taskfold.projects.get": () => ({ project: current.project }),
      ...extra,
    };
    const request = vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
      const handler = handlers[method];
      if (!handler) throw new Error(`unexpected request: ${method}`);
      return await handler(params);
    });
    const host: TaskfoldHost = {
      request: request as unknown as TaskfoldHost["request"],
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      connected: true,
      locale: { initial: () => "en", persist() {} },
      confirm,
      capabilities: {
        execution: false,
        cardRevisionCheck: true,
        cardEditing: true,
        projectManagement: false,
        documents: false,
        openCardFile: false,
        cardFlow: false,
      },
      route: { projectId: "alpha", setProject() {}, subscribe: () => () => {} },
    };
    return { host, request, confirm };
  }

  async function openCardInApp(fake: ReturnType<typeof fakeHost>, title: string) {
    cleanups.push(bindTaskfoldHost(fake.host));
    const app = document.createElement("taskfold-app");
    document.body.append(app);
    await vi.waitFor(() => expect(app.querySelector(".taskfold-project__board")).not.toBeNull());
    const cardBtn = [...app.querySelectorAll<HTMLButtonElement>(".taskfold-project__card-title")].find((btn) =>
      btn.textContent?.includes(title),
    )!;
    cardBtn.click();
    await vi.waitFor(() => expect(app.querySelector(".taskfold-project__detail-panel")).not.toBeNull());
    return app;
  }

  it("keeps label input enabled and focused while labels update", async () => {
    const card = makeCard("1", { title: "Label test" });
    const current = { project: makeProject([card]) };
    let resolveUpdate!: (value: unknown) => void;
    const fake = fakeHost(current, {
      "taskfold.cards.update": (params) =>
        new Promise((resolve) => {
          current.project = makeProject([{ ...card, labels: params.labels as string[], revision: 2 }]);
          resolveUpdate = resolve;
        }),
    });
    const app = await openCardInApp(fake, "Label test");
    const labelInput = app.querySelector<HTMLInputElement>(".taskfold-project__label-editor input")!;
    labelInput.focus();
    labelInput.value = "first-tag";
    labelInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    // During in-flight request (`busy = true`), input must remain enabled and retain focus.
    await vi.waitFor(() => expect(fake.request).toHaveBeenCalledWith("taskfold.cards.update", expect.objectContaining({ labels: ["first-tag"] })));
    expect(labelInput.disabled).toBe(false);
    expect(document.activeElement).toBe(labelInput);

    resolveUpdate({ card: current.project.cards[0] });
    await vi.waitFor(() => expect(app.querySelector(".taskfold-project__label-text")?.textContent).toBe("first-tag"));
    expect(document.activeElement).toBe(labelInput);
  });

  it("preserves comment draft on RPC error and clears only after success; confirms before closing dirty edit draft", async () => {
    const card = makeCard("1", { title: "Comment & dirty check", revision: 3 });
    const current = { project: makeProject([card]) };
    let shouldFail = true;
    const fake = fakeHost(
      current,
      {
        "taskfold.cards.comment": (params) => {
          if (shouldFail) {
            throw new Error("comment rejected");
          }
          const updated = {
            ...current.project.cards[0]!,
            revision: 4,
            metadata: { comments: [{ id: "cm1", body: String(params.body), createdAt: 100 }] },
          };
          current.project = makeProject([updated]);
          return { card: updated };
        },
        "taskfold.cards.update": (params) => {
          const updated = { ...current.project.cards[0]!, notes: String(params.notes ?? ""), revision: 5 };
          current.project = makeProject([updated]);
          return { card: updated };
        },
      },
      false,
    );

    const app = await openCardInApp(fake, "Comment & dirty check");
    // Enter card edit mode first so we also test draft.baseRevision synchronization on comment success.
    app.querySelector<HTMLButtonElement>('[data-taskfold-action="edit-card"]')!.click();
    await vi.waitFor(() => expect(app.querySelector(".taskfold-project__card-edit")).not.toBeNull());

    const commentEditor = app.querySelector<HTMLElement>(".taskfold-project__comment-form taskfold-markdown-editor")!;
    const hiddenInput = commentEditor.querySelector<HTMLInputElement>('input[type="hidden"][name="body"]')!;
    hiddenInput.value = "Important unsaved note";
    commentEditor.dispatchEvent(new CustomEvent("markdown-change", { detail: "Important unsaved note", bubbles: true }));

    const commentForm = app.querySelector<HTMLFormElement>(".taskfold-project__comment-form")!;
    commentForm.requestSubmit();
    await vi.waitFor(() => expect(app.querySelector('.taskfold-project__detail-panel [role="alert"]')?.textContent).toContain("comment rejected"));
    // Failed submission keeps comment text intact!
    expect(hiddenInput.value).toBe("Important unsaved note");

    // Closing now triggers unsaved-changes confirm (mocked false -> stays open).
    app.querySelector<HTMLButtonElement>('header button[aria-label="Close"]')!.click();
    await vi.waitFor(() => expect(fake.confirm).toHaveBeenCalledTimes(1));
    expect(app.querySelector(".taskfold-project__detail-panel")).not.toBeNull();

    // Retry comment submission and succeed -> clears input and advances cardDraft baseRevision from 3 to 4.
    shouldFail = false;
    commentForm.requestSubmit();
    await vi.waitFor(() => expect(hiddenInput.value).toBe(""));

    // Modify edit draft title and save -> expectedRevision should be 4 (synchronized), not stale 3!
    const titleInput = app.querySelector<HTMLInputElement>('.taskfold-project__card-edit input[name="title"]')!;
    titleInput.value = "Updated title";
    titleInput.dispatchEvent(new InputEvent("input", { bubbles: true }));
    app.querySelector<HTMLFormElement>(".taskfold-project__card-edit")!.requestSubmit();
    await vi.waitFor(() =>
      expect(fake.request).toHaveBeenCalledWith(
        "taskfold.cards.update",
        expect.objectContaining({ id: "1", title: "Updated title", expectedRevision: 4 }),
      ),
    );
  });

  it("new card modal rejects unsupported files without dropping batch PNGs, preserves assignee without Enter, and waits for uploads", async () => {
    const createdCard = makeCard("99", { title: "Bug B1-B3", agentId: "alice", revision: 1 });
    const current = { project: makeProject([]) };
    const fake = fakeHost(current, {
      "taskfold.cards.create": (params) => {
        const card = { ...createdCard, title: String(params.title), agentId: String(params.agentId ?? ""), notes: String(params.notes ?? "") };
        current.project = makeProject([card]);
        return { card };
      },
      "taskfold.cards.images.add": (params) => ({ ref: `../attachments/${params.id}/img-saved-000000.png` }),
      "taskfold.cards.update": (params) => {
        const prev = current.project.cards[0]!;
        const card = { ...prev, notes: String(params.notes ?? ""), revision: 2 };
        current.project = makeProject([card]);
        return { card };
      },
    });
    cleanups.push(bindTaskfoldHost(fake.host));
    const app = document.createElement("taskfold-app");
    document.body.append(app);
    await vi.waitFor(() => expect(app.querySelector(".taskfold-project__board")).not.toBeNull());

    app.querySelector<HTMLButtonElement>(".taskfold-project__heading-actions button.tf-btn--primary")!.click();
    await vi.waitFor(() => expect(app.querySelector('openclaw-modal-dialog input[name="title"]')).not.toBeNull());

    const form = app.querySelector<HTMLFormElement>("openclaw-modal-dialog form")!;
    const editor = form.querySelector<HTMLElement & { waitForUploads(): Promise<void> }>("taskfold-markdown-editor")!;
    await vi.waitFor(() => expect(editor.querySelector(".ProseMirror")).not.toBeNull());

    // Select a batch containing an invalid mp4 and a valid png.
    const fileInput = editor.querySelector<HTMLInputElement>('input[type="file"]')!;
    const mp4 = new File([new Uint8Array([1])], "screen.mp4", { type: "video/mp4" });
    const png = new File([new Uint8Array([2, 3, 4])], "shot.png", { type: "image/png" });
    Object.defineProperty(fileInput, "files", { value: [mp4, png], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));

    // Unsupported file error must stay visible even after valid png inserts, and notes must contain png only.
    await vi.waitFor(() => expect(editor.querySelector('[role="alert"]')?.textContent).toContain("screen.mp4"));
    await vi.waitFor(() => expect(editor.querySelector<HTMLInputElement>('input[name="notes"]')?.value).toContain("pending:"));

    form.querySelector<HTMLInputElement>('input[name="title"]')!.value = "Bug B1-B3";
    const agentInput = form.querySelector<HTMLInputElement>('input[name="agentId"]')!;
    agentInput.focus();
    agentInput.value = "alice";

    // Submit directly without pressing Enter in assignee field.
    form.requestSubmit();
    await vi.waitFor(() => expect(app.querySelector("openclaw-modal-dialog")).toBeNull());

    expect(fake.request).toHaveBeenCalledWith(
      "taskfold.cards.create",
      expect.objectContaining({ title: "Bug B1-B3", agentId: "alice" }),
    );
    expect(fake.request).toHaveBeenCalledWith(
      "taskfold.cards.images.add",
      expect.objectContaining({ id: "99", fileName: "shot.png" }),
    );
    expect(fake.request).toHaveBeenCalledWith(
      "taskfold.cards.update",
      expect.objectContaining({ id: "99", notes: expect.stringContaining("../attachments/99/img-saved-000000.png") }),
    );
  });

  it("createCard closes modal and preserves successful images even if another pending image fails RPC flush", async () => {
    const createdCard = makeCard("88", { title: "Partial flush", revision: 1 });
    const current = { project: makeProject([]) };
    let imageCalls = 0;
    const fake = fakeHost(current, {
      "taskfold.cards.create": (params) => {
        const card = { ...createdCard, title: String(params.title), notes: String(params.notes ?? "") };
        current.project = makeProject([card]);
        return { card };
      },
      "taskfold.cards.images.add": (params) => {
        imageCalls += 1;
        if (imageCalls === 2) {
          return Promise.reject(new Error("rpc upload error"));
        }
        return { ref: `../attachments/${params.id}/img-first-000000.png` };
      },
      "taskfold.cards.update": (params) => {
        const prev = current.project.cards[0]!;
        const card = { ...prev, notes: String(params.notes ?? ""), revision: 2 };
        current.project = makeProject([card]);
        return { card };
      },
    });
    cleanups.push(bindTaskfoldHost(fake.host));
    const app = document.createElement("taskfold-app");
    document.body.append(app);
    await vi.waitFor(() => expect(app.querySelector(".taskfold-project__board")).not.toBeNull());

    app.querySelector<HTMLButtonElement>(".taskfold-project__heading-actions button.tf-btn--primary")!.click();
    await vi.waitFor(() => expect(app.querySelector('openclaw-modal-dialog input[name="title"]')).not.toBeNull());

    const form = app.querySelector<HTMLFormElement>("openclaw-modal-dialog form")!;
    const editor = form.querySelector<HTMLElement>("taskfold-markdown-editor")!;
    await vi.waitFor(() => expect(editor.querySelector(".ProseMirror")).not.toBeNull());

    const fileInput = editor.querySelector<HTMLInputElement>('input[type="file"]')!;
    const first = new File([new Uint8Array([1])], "first.png", { type: "image/png" });
    const second = new File([new Uint8Array([2])], "second.png", { type: "image/png" });
    Object.defineProperty(fileInput, "files", { value: [first, second], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.waitFor(() => {
      const val = editor.querySelector<HTMLInputElement>('input[name="notes"]')?.value ?? "";
      expect(val).toContain("![first]");
      expect(val).toContain("![second]");
    });

    form.querySelector<HTMLInputElement>('input[name="title"]')!.value = "Partial flush";
    form.requestSubmit();

    await vi.waitFor(() => expect(app.querySelector("openclaw-modal-dialog")).toBeNull());
    await vi.waitFor(() => expect(app.querySelector('[role="alert"]')?.textContent).toContain("rpc upload error"));
    expect(current.project.cards[0]?.notes).toContain("../attachments/88/img-first-000000.png");
    expect(current.project.cards[0]?.notes).not.toContain("pending:");
  });

  it("queues rapid consecutive status changes without dropping the second one and preserves updated CAS revisions", async () => {
    const card = makeCard("1", { title: "Rapid status", status: "ready-for-agent", revision: 1 });
    const current = { project: makeProject([card]) };
    const resolvers: Array<(value: unknown) => void> = [];
    const fake = fakeHost(current, {
      "taskfold.cards.move": (params) =>
        new Promise((resolve) => {
          const prev = current.project.cards[0]!;
          const updated = { ...prev, status: String(params.status) as any, revision: prev.revision + 1 };
          current.project = makeProject([updated]);
          resolvers.push(() => resolve({ card: updated }));
        }),
    });
    const app = await openCardInApp(fake, "Rapid status");
    const statusSelect = app.querySelector<HTMLSelectElement>(".taskfold-project__detail-side select")!;

    statusSelect.value = "claimed";
    statusSelect.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(resolvers).toHaveLength(1));

    // Select must stay enabled and reflect the latest chosen value when clicked again immediately.
    expect(statusSelect.disabled).toBe(false);
    statusSelect.value = "resolved";
    statusSelect.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
    expect(statusSelect.value).toBe("resolved");

    resolvers[0]!({});
    await vi.waitFor(() => expect(resolvers).toHaveLength(2));
    resolvers[1]!({});

    await vi.waitFor(() => expect(fake.request).toHaveBeenCalledWith("taskfold.cards.move", { id: "1", status: "resolved", expectedRevision: 2 }));
    expect(fake.request).toHaveBeenCalledWith("taskfold.cards.move", { id: "1", status: "claimed", expectedRevision: 1 });
    expect(statusSelect.value).toBe("resolved");
  });

  it("persists delivery verificationState='partial' to card file store and displays it on board and detail after reload", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const { createTaskfoldFileStores } = await import("@taskfold/core/file-store.js");
    const { TaskfoldProjectStore } = await import("@taskfold/core/store-projects.js");

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "taskfold-b5-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const dataDir = path.join(dir, ".taskfold");

    const stores1 = createTaskfoldFileStores({ dataDir });
    const store1 = new TaskfoldProjectStore(stores1.cards, stores1);
    await store1.upsertBoard({ id: "alpha", name: "Alpha" });
    const created = await store1.create({ title: "Manual verification card", metadata: { automation: { boardId: "alpha" } } });
    const project1 = await store1.getProject("alpha");

    const fake1 = fakeHost({ project: project1 }, {
      "taskfold.cards.update": async (params) => {
        const updated = await store1.update(
          String(params.id),
          { delivery: params.delivery },
          { expectedRevision: typeof params.expectedRevision === "number" ? params.expectedRevision : undefined },
        );
        return { card: updated };
      },
      "taskfold.projects.list": async () => ({ projects: (await store1.listProjects({ includeArchived: true })).projects }),
      "taskfold.projects.get": async () => ({ project: await store1.getProject("alpha") }),
    });
    const app1 = await openCardInApp(fake1, "Manual verification card");
    const form = app1.querySelector<HTMLFormElement>(".taskfold-project__delivery-form")!;
    const verificationSelect = form.querySelector<HTMLSelectElement>('select[name="verificationState"]')!;
    verificationSelect.value = "partial";
    verificationSelect.dispatchEvent(new Event("input", { bubbles: true }));
    form.requestSubmit();

    await vi.waitFor(() => expect(app1.querySelector(".taskfold-project__delivery-summary")?.textContent).toContain("Partial"));
    expect(app1.querySelector(".taskfold-project__card-main")?.getAttribute("title")).toContain("Partial");
    stores1.close();

    // Reopen fresh file stores from disk (simulating gateway restart / browser refresh).
    const stores2 = createTaskfoldFileStores({ dataDir });
    try {
      const store2 = new TaskfoldProjectStore(stores2.cards, stores2);
      const reloaded = await store2.get(created.id);
      expect(reloaded?.delivery?.verificationState).toBe("partial");
      const project2 = await store2.getProject("alpha");
      const fake2 = fakeHost({ project: project2 });
      const unbind2 = bindTaskfoldHost(fake2.host);
      cleanups.push(unbind2);
      const app2 = document.createElement("taskfold-app");
      document.body.append(app2);
      await vi.waitFor(() =>
        expect(app2.querySelector(".taskfold-project__card-main")?.getAttribute("title")).toContain("Partial"),
      );
    } finally {
      stores2.close();
    }
  });

  it("renders board card notes as plain-text summary without raw Markdown or oversized tooltip", async () => {
    const longNotes = `## Heading\n\n<br />\n\n1. **Step one** with [link](https://example.com) and \`code\`\n2. ${"longword ".repeat(30)}`;
    const current = { project: makeProject([makeCard("1", { title: "Summary card", notes: longNotes })]) };
    const fake = fakeHost(current);
    cleanups.push(bindTaskfoldHost(fake.host));
    const app = document.createElement("taskfold-app");
    document.body.append(app);

    await vi.waitFor(() => expect(app.querySelector(".taskfold-project__card-notes")).not.toBeNull());
    const notesEl = app.querySelector<HTMLElement>(".taskfold-project__card-notes")!;
    expect(notesEl.textContent).toContain("Heading Step one with link and code");
    expect(notesEl.textContent).not.toContain("## ");
    expect(notesEl.textContent).not.toContain("<br");
    expect(notesEl.textContent).not.toContain("https://example.com");
    expect(notesEl.title.length).toBeLessThanOrEqual(160);
    expect(notesEl.title).not.toContain("## ");
  });

  it("enforces button hierarchy across detail toolbar and inline forms, and keeps activity sub-tabs segmented", async () => {
    const task = makeCard("t-btn", {
      title: "Task hierarchy",
      delivery: {
        objective: "Ship",
        implementationState: "in_progress",
        updatedAt: 1,
      },
      metadata: {
        automation: { boardId: "alpha" },
        questions: [{ id: "q1", text: "Need review?", status: "open", askedAt: 100 }],
      },
    });
    const req = makeCard("req-btn", { kind: "requirement", title: "Req hierarchy" });
    const project = makeProject([task, req]);

    const taskView = makeDetailController(project, task.id, {
      agentBridgeCapabilities: { canDispatchSession: true, canUpdateContext: true },
      openCardFileEnabled: true,
      cardFlowEnabled: true,
    });
    const toolbar = taskView.container.querySelector(".taskfold-project__detail-toolbar")!;
    expect(toolbar.querySelectorAll(".tf-btn--primary")).toHaveLength(1);
    const dispatchBtn = toolbar.querySelector('[data-taskfold-action="agent-dispatch"]')!;
    expect(dispatchBtn.classList.contains("tf-btn--primary")).toBe(true);
    expect(dispatchBtn.classList.contains("tf-btn--sm")).toBe(true);

    for (const action of ["edit-card", "agent-dispatch-new"]) {
      const btn = toolbar.querySelector(`[data-taskfold-action="${action}"]`)!;
      expect(btn.classList.contains("tf-btn--sm")).toBe(true);
      expect(btn.classList.contains("tf-btn--primary")).toBe(false);
      expect(btn.classList.contains("tf-btn--ghost")).toBe(false);
    }
    for (const action of ["agent-attach-context", "open-card-file"]) {
      const btn = toolbar.querySelector(`[data-taskfold-action="${action}"]`)!;
      expect(btn.classList.contains("tf-btn--ghost")).toBe(true);
      expect(btn.classList.contains("tf-btn--sm")).toBe(true);
    }

    // Requirement card keeps focus-requirement as restrained ghost+sm.
    const reqView = makeDetailController(project, req.id);
    const focusBtn = reqView.container.querySelector('[data-taskfold-action="focus-requirement"]')!;
    expect(focusBtn.classList.contains("tf-btn--ghost")).toBe(true);
    expect(focusBtn.classList.contains("tf-btn--sm")).toBe(true);

    // Block form uses primary+sm submit + ghost+sm cancel.
    const blockTrigger = [...taskView.container.querySelectorAll<HTMLButtonElement>(".taskfold-project__flow button")].find(
      (btn) => btn.textContent?.includes("Mark blocked"),
    )!;
    expect(blockTrigger.classList.contains("tf-btn--sm")).toBe(true);
    blockTrigger.click();
    const blockForm = taskView.container.querySelector(".taskfold-project__flow-block-form")!;
    expect(blockForm.querySelector('button[type="submit"]')?.classList.contains("tf-btn--primary")).toBe(true);
    expect(blockForm.querySelector('button[type="submit"]')?.classList.contains("tf-btn--sm")).toBe(true);
    expect(blockForm.querySelector('button[type="button"]')?.classList.contains("tf-btn--ghost")).toBe(true);
    expect(blockForm.querySelector('button[type="button"]')?.classList.contains("tf-btn--sm")).toBe(true);

    // Questions section: withdraw uses ghost+sm, submit uses primary+sm.
    expect(
      taskView.container.querySelector('[data-taskfold-action="withdraw-question"]')?.classList.contains("tf-btn--ghost"),
    ).toBe(true);
    expect(
      taskView.container.querySelector('[data-taskfold-form="answer-questions"] button[type="submit"]')?.classList.contains(
        "tf-btn--primary",
      ),
    ).toBe(true);

    // Execution tab inline forms use primary+sm submit + ghost+sm cancel, and restrained + Add triggers.
    taskView.container.querySelector<HTMLButtonElement>('[data-detail-tab="execution"]')!.click();
    const execPanel = taskView.container.querySelector('[data-detail-tabpanel="execution"]')!;
    const editDeliveryBtn = [...execPanel.querySelectorAll<HTMLButtonElement>(".taskfold-project__delivery-summary button")].find(
      (btn) => btn.textContent?.includes("Edit delivery facts"),
    )!;
    editDeliveryBtn.click();
    const deliveryForm = execPanel.querySelector(".taskfold-project__delivery-form")!;
    expect(deliveryForm.querySelector('button[type="submit"]')?.classList.contains("tf-btn--primary")).toBe(true);
    expect(deliveryForm.querySelector('button[type="submit"]')?.classList.contains("tf-btn--sm")).toBe(true);
    expect(deliveryForm.querySelector('button[type="button"]')?.classList.contains("tf-btn--ghost")).toBe(true);

    const addSourceTrigger = [...execPanel.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
      btn.textContent?.includes("Add source reference"),
    )!;
    expect(addSourceTrigger.classList.contains("tf-btn--ghost")).toBe(true);
    expect(addSourceTrigger.classList.contains("tf-btn--sm")).toBe(true);

    // Activity sub-tabs retain role="tablist", role="tab", and .is-active switching.
    taskView.container.querySelector<HTMLButtonElement>('[data-detail-tab="activity"]')!.click();
    const subTablist = taskView.container.querySelector(".taskfold-project__activity-tabs")!;
    expect(subTablist.getAttribute("role")).toBe("tablist");
    const subTabs = [...subTablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(subTabs).toHaveLength(2);
    expect(subTabs[0]?.classList.contains("is-active")).toBe(true);
    subTabs[1]!.click();
    expect(subTabs[1]?.classList.contains("is-active")).toBe(true);
    expect(subTabs[0]?.classList.contains("is-active")).toBe(false);
  });

  it("keeps taskfold-card-detail.css within 3 font-size tiers and free of raw colors or banned selectors", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const css = fs.readFileSync(
      path.resolve(process.cwd(), "packages/ui/src/styles/taskfold-card-detail.css"),
      "utf8",
    );
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");

    expect(stripped).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|:root\b|transition:\s*all\b/);
    const fontSizes = [...stripped.matchAll(/font-size:\s*([^;]+);/g)].map((match) => match[1]!.trim());
    expect(fontSizes.length).toBeGreaterThan(0);
    for (const size of fontSizes) {
      expect(size).toMatch(/^var\(--tf-text-(title|body|meta)(?:,\s*\d+px)?\)$/);
    }

    expect(stripped).toContain("border-left: 1px solid var(--border);");
    expect(stripped).toContain("border-top: 1px solid var(--border);");
    expect(stripped).toContain("max-width: 68ch;");
    expect(stripped).not.toMatch(/\.taskfold-detail-composer\s*\{[^}]*position:\s*sticky/);
    expect(stripped).not.toMatch(/\.taskfold-detail-composer\s*\{[^}]*margin:[^;]*-/);
  });
});
