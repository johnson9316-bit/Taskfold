// @vitest-environment jsdom
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  TaskfoldCard,
  TaskfoldProjectDocument,
  TaskfoldProjectView,
} from "@taskfold/core/contract/index.js";
import { BoardActionsController } from "../packages/ui/src/controllers/board-actions-controller.ts";
import { CardDetailController } from "../packages/ui/src/controllers/card-detail-controller.ts";
import { DocumentController } from "../packages/ui/src/controllers/document-controller.ts";
import {
  ProjectShellController,
  resolveAllowedRouteScreen,
} from "../packages/ui/src/controllers/project-shell-controller.ts";
import {
  bindTaskfoldHost,
  type TaskfoldAgentBridge,
  type TaskfoldHost,
  type TaskfoldHostCapabilities,
  type TaskfoldHostEvent,
  type TaskfoldRoute,
  type TaskfoldScreen,
  type TaskfoldWorkflowEnvReport,
} from "../packages/ui/src/host.ts";
import { i18n } from "../packages/ui/src/i18n/index.ts";
import {
  createTaskfoldProjectUiState,
  type TaskfoldProjectUiState,
  type TaskfoldProjectViewController,
} from "../packages/ui/src/pages/projects/project-view-types.ts";

let latestRenderedController: TaskfoldProjectViewController | undefined;

vi.mock("../packages/ui/src/pages/projects/project-view.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../packages/ui/src/pages/projects/project-view.ts")>();
  return {
    ...actual,
    renderTaskfoldProjects: (controller: TaskfoldProjectViewController) => {
      latestRenderedController = controller;
      return actual.renderTaskfoldProjects(controller);
    },
  };
});

import "../packages/ui/src/project-host.ts";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as Record<string, unknown>).ResizeObserver = ResizeObserverStub;

const cleanups: Array<() => void> = [];

afterEach(() => {
  document.body.innerHTML = "";
  latestRenderedController = undefined;
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeCard(id: string, overrides: Partial<TaskfoldCard> = {}): TaskfoldCard {
  return {
    id,
    displayId: `card-${id}`,
    title: `Card ${id}`,
    notes: `Notes for ${id}`,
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

function makeProject(
  id = "alpha",
  cards: TaskfoldCard[] = [makeCard("c1")],
  overrides: Partial<TaskfoldProjectView["board"]> = {},
): TaskfoldProjectView {
  return {
    board: {
      id,
      name: `Project ${id}`,
      createdAt: 1,
      updatedAt: 1,
      ...overrides,
    },
    milestones: [
      { id: "m1", title: "Milestone 1", state: "active", position: 1000, createdAt: 1, updatedAt: 1 },
    ],
    cards,
    statuses: [
      { id: "todo", name: "To do", category: "unstarted", default: true },
      { id: "claimed", name: "Claimed", category: "started" },
      { id: "resolved", name: "Resolved", category: "completed" },
    ],
    statusesConfigured: true,
  } as unknown as TaskfoldProjectView;
}

function makeDoc(id: string, overrides: Partial<TaskfoldProjectDocument> = {}): TaskfoldProjectDocument {
  return {
    id,
    boardId: "alpha",
    key: id,
    title: `Doc ${id}`,
    section: "project",
    type: "markdown",
    position: 1000,
    createdAt: 100,
    updatedAt: 200,
    ...overrides,
  } as TaskfoldProjectDocument;
}

function makeEnvReport(overrides: Partial<TaskfoldWorkflowEnvReport> = {}): TaskfoldWorkflowEnvReport {
  return {
    checkedAt: 1_700_000_000_000,
    workspacePath: "/repos/alpha",
    projectKey: "alpha",
    globalSkills: {
      totalExpected: 27,
      installedCount: 27,
      installedSkills: ["setup-matt-pocock-skills"],
      missingSkills: [],
      agentsDirPath: "/home/user/.agents/skills",
    },
    repo: {
      hasDocsAgentsTracker: true,
      hasDocsAgentsTriageLabels: true,
      hasDocsAgentsDomain: true,
      trackerKind: "local",
      hasGlossary: true,
      hasAdrDir: false,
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
    ...overrides,
  };
}

function createFakeHostHarness(options: {
  connected?: boolean;
  capabilities?: Partial<TaskfoldHostCapabilities>;
  confirmResult?: boolean | (() => Promise<boolean>);
  route?: Partial<TaskfoldRoute>;
  agentBridge?: Partial<TaskfoldAgentBridge>;
  handlers?: Record<string, (params: Record<string, unknown>) => unknown>;
} = {}) {
  const listeners = new Set<(event: TaskfoldHostEvent) => void>();
  const routeListeners = new Set<() => void>();
  let routeProjectId = options.route?.projectId;
  let routeScreen = options.route?.screen;
  let routeCardId = options.route?.cardId;
  let routeWorkspacePath = options.route?.workspacePath;

  const request = vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
    const handler = options.handlers?.[method];
    if (handler) {
      return await handler(params);
    }
    return {};
  });
  const confirm = vi.fn(async (_message: string) => {
    if (typeof options.confirmResult === "function") {
      return await options.confirmResult();
    }
    return options.confirmResult ?? true;
  });
  const openCard = vi.fn((next: string | undefined) => {
    routeCardId = next;
  });
  const setProject = vi.fn((next: string | undefined) => {
    routeProjectId = next;
  });
  const setScreen = vi.fn((next: TaskfoldScreen) => {
    routeScreen = next;
  });

  const route: TaskfoldRoute = {
    get projectId() {
      return routeProjectId;
    },
    get screen() {
      return routeScreen;
    },
    get cardId() {
      return routeCardId;
    },
    get workspacePath() {
      return routeWorkspacePath;
    },
    setProject,
    setScreen,
    openCard,
    subscribe(listener) {
      routeListeners.add(listener);
      return () => routeListeners.delete(listener);
    },
    ...options.route,
  };

  const capabilities: TaskfoldHostCapabilities = {
    execution: true,
    cardRevisionCheck: true,
    cardEditing: true,
    projectManagement: true,
    documents: true,
    openCardFile: true,
    cardFlow: true,
    ...options.capabilities,
  };

  const agentBridge: TaskfoldAgentBridge | undefined = options.agentBridge
    ? {
        canDispatchSession: true,
        canUpdateContext: true,
        dispatchCard: vi.fn(async (cardId) => ({
          mode: "background_conversation" as const,
          conversationId: "conv-1234567890",
          prompt: `work on ${cardId}`,
          cardId,
        })),
        attachCardContext: vi.fn(async () => undefined),
        listCardSessions: vi.fn(async () => []),
        ...options.agentBridge,
      }
    : undefined;

  let connected = options.connected ?? true;
  const host: TaskfoldHost = {
    request: request as unknown as TaskfoldHost["request"],
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get connected() {
      return connected;
    },
    locale: { initial: () => "en", persist: vi.fn() },
    confirm,
    capabilities,
    route,
    ...(agentBridge ? { agentBridge } : {}),
  };

  return {
    host,
    request,
    confirm,
    route,
    openCard,
    setProject,
    setScreen,
    capabilities,
    agentBridge,
    setConnected(next: boolean) {
      connected = next;
      for (const listener of listeners) {
        listener({ type: "connection" });
      }
    },
    emitHost(event: TaskfoldHostEvent) {
      for (const listener of listeners) {
        listener(event);
      }
    },
    emitRoute(next: {
      projectId?: string;
      screen?: TaskfoldScreen;
      cardId?: string;
      workspacePath?: string;
    }) {
      routeProjectId = next.projectId;
      routeScreen = next.screen;
      routeCardId = next.cardId;
      routeWorkspacePath = next.workspacePath;
      for (const listener of routeListeners) {
        listener();
      }
    },
  };
}

function createImmediateMutator(state: TaskfoldProjectUiState, isConnected = () => true) {
  const closeModal = vi.fn();
  const refresh = vi.fn(async () => undefined);
  const mutate = vi.fn(
    async (
      action: () => Promise<string | void>,
      options: { closeModal?: boolean; queue?: boolean } = {},
    ) => {
      if (!isConnected()) {
        state.error = i18n.t("taskfoldProject.connectionRequired");
        return;
      }
      state.busy = true;
      state.error = null;
      try {
        const deferredError = await action();
        if (options.closeModal !== false) {
          closeModal();
        }
        await refresh();
        if (typeof deferredError === "string" && deferredError) {
          state.error = deferredError;
        }
      } catch (error) {
        state.error = error instanceof Error ? error.message : String(error);
      } finally {
        state.busy = false;
      }
    },
  );
  return { mutate, closeModal, refresh };
}

describe("CSS cascade order in project-host.ts and entrypoints", () => {
  it("imports host.css before project-view/styles in project-host.ts and emits host.css first in esbuild bundles", () => {
    const projectHostPath = path.resolve(process.cwd(), "packages/ui/src/project-host.ts");
    const source = fs.readFileSync(projectHostPath, "utf8");
    const hostCssImport = source.indexOf('import "./host.css";');
    const viewImport = source.indexOf("./pages/projects/project-view.ts");
    expect(hostCssImport).toBeGreaterThanOrEqual(0);
    expect(viewImport).toBeGreaterThan(hostCssImport);

    const entrypoints = [
      "packages/ui/src/project-host.ts",
      "packages/ui/src/index.ts",
      "packages/ui/src/vscode-index.ts",
      "packages/ui/src/antigravity-index.ts",
    ];
    const script = `
      import esbuild from "esbuild";
      const entrypoints = ${JSON.stringify(entrypoints)};
      const out = entrypoints.map((entry) => {
        const result = esbuild.buildSync({
          entryPoints: [entry],
          bundle: true,
          write: false,
          outdir: "out",
          external: ["openclaw/*"],
          loader: { ".css": "css" },
        });
        const css = result.outputFiles.find((file) => file.path.endsWith(".css"))?.text ?? "";
        return {
          entry,
          hostIndex: css.indexOf("/* packages/ui/src/host.css */"),
          tokensIndex: css.indexOf("/* packages/ui/src/styles/tokens-and-primitives.css */"),
          indexCssIndex: css.indexOf("/* packages/ui/src/styles/index.css */"),
          cardDetailIndex: css.indexOf("/* packages/ui/src/styles/taskfold-card-detail.css */"),
          workflowIndex: css.indexOf("/* packages/ui/src/styles/taskfold-workflow.css */"),
          tfBtnIndex: css.indexOf(":where(taskfold-app) .tf-btn {"),
          tfBtnXsIndex: css.indexOf(".tf-btn--xs"),
          hostCssCount: css.split("/* packages/ui/src/host.css */").length - 1,
        };
      });
      console.log(JSON.stringify(out));
    `;
    const parsed = JSON.parse(
      execFileSync(process.execPath, ["--input-type=module", "-e", script], {
        cwd: process.cwd(),
        encoding: "utf8",
      }),
    ) as Array<{
      entry: string;
      hostIndex: number;
      tokensIndex: number;
      indexCssIndex: number;
      cardDetailIndex: number;
      workflowIndex: number;
      tfBtnIndex: number;
      tfBtnXsIndex: number;
      hostCssCount: number;
    }>;

    for (const item of parsed) {
      expect(item.hostIndex, item.entry).toBeGreaterThanOrEqual(0);
      expect(item.tokensIndex, item.entry).toBeGreaterThan(item.hostIndex);
      expect(item.indexCssIndex, item.entry).toBeGreaterThan(item.hostIndex);
      expect(item.cardDetailIndex, item.entry).toBeGreaterThan(item.hostIndex);
      expect(item.workflowIndex, item.entry).toBeGreaterThan(item.hostIndex);
      expect(item.tfBtnXsIndex, item.entry).toBeGreaterThan(item.tfBtnIndex);
      expect(item.hostCssCount, item.entry).toBe(1);
    }
  });
});

describe("CardDetailController", () => {
  function setupDetail(options: {
    cards?: TaskfoldCard[];
    confirmResult?: boolean;
    connected?: boolean;
    execution?: boolean;
    handlers?: Record<string, (params: Record<string, unknown>) => unknown>;
    agentBridge?: Partial<TaskfoldAgentBridge>;
  } = {}) {
    const state = createTaskfoldProjectUiState();
    state.project = makeProject("alpha", options.cards ?? [makeCard("c1"), makeCard("c2")]);
    const harness = createFakeHostHarness({
      connected: options.connected ?? true,
      confirmResult: options.confirmResult ?? true,
      capabilities: { execution: options.execution ?? true },
      handlers: options.handlers,
      agentBridge: options.agentBridge,
    });
    const requestUpdate = vi.fn();
    const afterUpdate = vi.fn(async () => undefined);
    const { mutate } = createImmediateMutator(state, () => harness.host.connected);
    const clearAgentActionState = vi.fn(() => {
      state.agentActionBusy = false;
      state.agentActionFeedback = null;
      state.agentActionError = null;
    });
    const controller = new CardDetailController({
      state,
      getHost: () => harness.host,
      isConnected: () => harness.host.connected,
      isStopped: () => false,
      getCapabilities: () => harness.capabilities,
      requestUpdate,
      afterUpdate,
      mutate,
      cardRevision: (id) => state.project?.cards.find((c) => c.id === id)?.revision,
      casParams: (rev) => (rev !== undefined ? { expectedRevision: rev } : {}),
      applyCardWriteResult: async (result, cardId, expectedRevision) => {
        const res = (result ?? {}) as { conflict?: "overwritten" | "reloaded" | "cancelled"; card?: TaskfoldCard };
        if (res.conflict === "reloaded") {
          await controller.handleWriteConflictReloaded(cardId);
          return "reloaded";
        }
        if (res.conflict === "cancelled") {
          return "cancelled";
        }
        if (res.card && state.cardDraft?.cardId === cardId && state.cardDraft.baseRevision === expectedRevision) {
          state.cardDraft.baseRevision = res.card.revision;
        }
        return res.conflict;
      },
      syncCardDraftRevision: (result, cardId, prevRevision) => {
        const card = (result as { card?: TaskfoldCard } | undefined)?.card;
        if (
          card &&
          state.cardDraft?.cardId === cardId &&
          prevRevision !== undefined &&
          state.cardDraft.baseRevision === prevRevision &&
          card.revision === prevRevision + 1
        ) {
          state.cardDraft.baseRevision = card.revision;
        }
      },
      clearAgentActionState,
    });
    cleanups.push(() => controller.dispose());
    return { state, harness, controller, requestUpdate, clearAgentActionState };
  }

  it("clears detailSectionUi (activeTab, editingTitleCardId, titleDraft) on closeModal and when switching cards", () => {
    const { state, harness, controller, clearAgentActionState } = setupDetail();

    controller.openModal({ kind: "card-detail", cardId: "c1" });
    expect(state.detailSectionUi).toEqual({
      cardId: "c1",
      activeTab: "overview",
      editingTitleCardId: null,
      titleDraft: "",
    });
    expect(harness.openCard).toHaveBeenLastCalledWith("c1");

    // Mutate local detailSectionUi state while open
    state.detailSectionUi.activeTab = "execution";
    state.detailSectionUi.editingTitleCardId = "c1";
    state.detailSectionUi.titleDraft = "Unsaved title edit";
    state.cardCommentDraft = "Half-written comment";
    state.editingDelivery = true;
    state.addingSourceReference = true;

    controller.closeModal();
    expect(state.modal).toBeNull();
    expect(state.cardDetailHistory).toEqual([]);
    expect(state.cardCommentDraft).toBe("");
    expect(state.editingDelivery).toBe(false);
    expect(state.addingSourceReference).toBe(false);
    expect(state.detailSectionUi).toEqual({
      cardId: null,
      activeTab: "overview",
      editingTitleCardId: null,
      titleDraft: "",
    });
    expect(clearAgentActionState).toHaveBeenCalled();
    expect(harness.openCard).toHaveBeenLastCalledWith(undefined);

    // Reopening c1 or jumping to c2 never inherits stale tab or titleDraft
    controller.openModal({ kind: "card-detail", cardId: "c1" });
    expect(state.detailSectionUi.activeTab).toBe("overview");
    state.detailSectionUi.activeTab = "activity";
    state.detailSectionUi.editingTitleCardId = "c1";
    state.detailSectionUi.titleDraft = "Stale draft";

    controller.navigateCardDetail("c2");
    expect(state.cardDetailHistory).toEqual(["c1"]);
    expect(state.modal).toEqual({ kind: "card-detail", cardId: "c2" });
    expect(state.detailSectionUi).toEqual({
      cardId: "c2",
      activeTab: "overview",
      editingTitleCardId: null,
      titleDraft: "",
    });

    controller.navigateCardDetailBack();
    expect(state.cardDetailHistory).toEqual([]);
    expect(state.modal).toEqual({ kind: "card-detail", cardId: "c1" });
    expect(state.detailSectionUi.cardId).toBe("c1");
  });

  it("guards unsaved card draft/comment changes on close and handles CAS reload cleanly", async () => {
    const { state, harness, controller } = setupDetail({
      confirmResult: false,
      handlers: {
        "taskfold.cards.update": () => ({ conflict: "reloaded" }),
      },
    });
    controller.openModal({ kind: "card-detail", cardId: "c1" });
    controller.startCardEdit("c1");
    expect(state.cardDraft).not.toBeNull();
    state.cardDraft!.title = "Modified title";

    controller.requestCloseModal();
    await vi.waitFor(() => expect(harness.confirm).toHaveBeenCalledTimes(1));
    expect(state.modal).toEqual({ kind: "card-detail", cardId: "c1" });

    // CAS reload clears edit draft and resets detailSectionUi
    state.detailSectionUi.activeTab = "activity";
    controller.saveCardEdit();
    await vi.waitFor(() => expect(state.cardDraft).toBeNull());
    expect(state.detailSectionUi).toEqual({
      cardId: "c1",
      activeTab: "overview",
      editingTitleCardId: null,
      titleDraft: "",
    });
  });

  it("retains cardDraftError when saveCardEdit fails and mutates comments, questions, delivery, sources, proofs, and artifacts", async () => {
    let failUpdate = true;
    const { state, harness, controller } = setupDetail({
      cards: [makeCard("c1", { revision: 3 })],
      handlers: {
        "taskfold.cards.update": (params) => {
          if (failUpdate) {
            throw new Error("LOCKED");
          }
          return { card: makeCard("c1", { revision: 4, ...params }) };
        },
        "taskfold.cards.comment": () => ({ card: makeCard("c1", { revision: 4 }) }),
        "taskfold.cards.sources.create": () => ({ card: makeCard("c1", { revision: 4 }) }),
        "taskfold.cards.sources.update": () => ({ card: makeCard("c1", { revision: 4 }) }),
        "taskfold.cards.sources.delete": () => ({ card: makeCard("c1", { revision: 4 }) }),
        "taskfold.cards.sources.reorder": () => ({ card: makeCard("c1", { revision: 4 }) }),
        "taskfold.cards.proof": () => ({ card: makeCard("c1", { revision: 4 }) }),
        "taskfold.cards.proof.delete": () => ({ card: makeCard("c1", { revision: 4 }) }),
        "taskfold.cards.artifact": () => ({ card: makeCard("c1", { revision: 4 }) }),
        "taskfold.cards.artifact.delete": () => ({ card: makeCard("c1", { revision: 4 }) }),
        "taskfold.cards.questions.answer": () => ({ card: makeCard("c1", { revision: 4 }) }),
        "taskfold.cards.questions.withdraw": () => ({ card: makeCard("c1", { revision: 4 }) }),
      },
    });

    controller.openModal({ kind: "card-detail", cardId: "c1" });
    controller.startCardEdit("c1");
    state.cardDraft!.notes = "Edited notes";
    controller.saveCardEdit();
    await vi.waitFor(() => expect(state.cardDraftError).toBe("LOCKED"));
    expect(state.cardDraft?.notes).toBe("Edited notes");

    // Comment advances cardDraft.baseRevision from 3 -> 4
    state.cardCommentDraft = "Comment text";
    const commentDone = vi.fn();
    controller.addCardComment("c1", "  Comment text  ", commentDone);
    await vi.waitFor(() => expect(commentDone).toHaveBeenCalledTimes(1));
    expect(state.cardCommentDraft).toBe("");
    expect(state.cardDraft?.baseRevision).toBe(4);

    // Reset revision to 3 for subresource mutation checks
    state.cardDraft!.baseRevision = 3;
    controller.beginDeliveryEdit("c1", 2);
    expect(state.deliveryBaseRevision).toEqual({ cardId: "c1", revision: 2 });
    failUpdate = false;
    state.editingDelivery = true;
    controller.updateCardDelivery("c1", {
      objective: "Obj",
      deliverySummary: "Sum",
      openItems: "",
      implementationState: "code_complete",
      verificationState: "passed",
      releaseState: "pending",
    });
    await vi.waitFor(() => expect(state.editingDelivery).toBe(false));
    expect(harness.request).toHaveBeenCalledWith(
      "taskfold.cards.update",
      expect.objectContaining({ id: "c1", expectedRevision: 2 }),
    );
    expect(state.deliveryBaseRevision).toBeNull();

    state.addingSourceReference = true;
    controller.createSourceReference("c1", { label: "Spec", target: "./spec.md" });
    await vi.waitFor(() => expect(state.addingSourceReference).toBe(false));
    state.editingSourceReferenceId = "s1";
    controller.updateSourceReference("c1", { sourceReferenceId: "s1", label: "Spec 2" });
    await vi.waitFor(() => expect(state.editingSourceReferenceId).toBeNull());
    controller.deleteSourceReference("c1", "s1");
    controller.reorderSourceReferences("c1", ["s2", "s1"]);

    state.addingProof = true;
    controller.addProof("c1", { label: "Unit tests" });
    await vi.waitFor(() => expect(state.addingProof).toBe(false));
    controller.deleteProof("c1", "p1");

    state.addingArtifact = true;
    controller.addArtifact("c1", { path: "dist/out.js" });
    await vi.waitFor(() => expect(state.addingArtifact).toBe(false));
    controller.deleteArtifact("c1", "a1");

    controller.answerQuestions("c1", [{ questionId: "q1", answer: "Yes" }]);
    controller.withdrawQuestion("c1", "q2");

    await vi.waitFor(() =>
      expect(harness.request).toHaveBeenCalledWith("taskfold.cards.questions.withdraw", {
        id: "c1",
        questionId: "q2",
      }),
    );
  });

  it("handles execution prepare/start/steer/abort errors cleanly", async () => {
    const runningCard = makeCard("c1", {
      execution: { status: "running", sessionKey: "sess-1", runId: "run-1" } as TaskfoldCard["execution"],
    });
    const noSessionCard = makeCard("c2");
    const { state, harness, controller } = setupDetail({
      cards: [runningCard, noSessionCard],
      handlers: {
        "taskfold.cards.execution.prepare": () => ({
          cardId: "c1",
          expectedRevision: 1,
          active: false,
          agentId: "main",
          sourceCheckout: "/repo",
          worktreeName: "wt-1",
          promptPreview: "prompt",
          execution: null,
        }),
        "taskfold.cards.execution.start": () => ({}),
        "taskfold.cards.execution.inspect": () => ({ card: runningCard, active: false, execution: null }),
        "chat.abort": () => ({ aborted: false }),
      },
    });

    controller.prepareCardExecution("c1");
    await vi.waitFor(() => expect(state.executionPreparation?.worktreeName).toBe("wt-1"));
    controller.startCardExecution("c1");
    await vi.waitFor(() => expect(state.modal).toEqual({ kind: "card-detail", cardId: "c1" }));

    controller.steerCardExecution("c2", "continue");
    await vi.waitFor(() => expect(state.error).toBe("active execution has no session."));

    await controller.abortCardExecution("c1");
    await vi.waitFor(() =>
      expect(state.error).toBe("OpenClaw did not confirm that the active run was stopped."),
    );
    expect(harness.request).toHaveBeenCalledWith("chat.abort", {
      sessionKey: "sess-1",
      runId: "run-1",
    });
  });
});

describe("ProjectShellController", () => {
  function setupShell(options: {
    connected?: boolean;
    capabilities?: Partial<TaskfoldHostCapabilities>;
    confirmResult?: boolean;
    route?: Partial<TaskfoldRoute>;
    agentBridge?: Partial<TaskfoldAgentBridge>;
    handlers?: Record<string, (params: Record<string, unknown>) => unknown>;
  } = {}) {
    const state = createTaskfoldProjectUiState();
    const harness = createFakeHostHarness(options);
    const requestUpdate = vi.fn();
    const { mutate } = createImmediateMutator(state, () => harness.host.connected);
    const openModal = vi.fn((modal) => {
      state.modal = modal;
    });
    const closeModal = vi.fn(() => {
      state.modal = null;
      state.detailSectionUi = {
        cardId: null,
        activeTab: "overview",
        editingTitleCardId: null,
        titleDraft: "",
      };
    });
    const loadCardSessions = vi.fn(async () => undefined);
    const clearExecutionState = vi.fn();
    const resetPendingFields = vi.fn(() => {
      state.pendingCardFields = {};
    });
    const refreshDocumentsList = vi.fn(async () => undefined);
    const readDocument = vi.fn(async () => undefined);

    const shell = new ProjectShellController({
      state,
      getHost: () => harness.host,
      isConnected: () => harness.host.connected,
      isStopped: () => false,
      getCapabilities: () => harness.capabilities,
      requestUpdate,
      mutate,
      openModal,
      closeModal,
      loadCardSessions,
      clearExecutionState,
      resetPendingFields,
      refreshDocumentsList,
      readDocument,
    });
    cleanups.push(() => shell.dispose());
    return {
      state,
      harness,
      shell,
      openModal,
      closeModal,
      clearExecutionState,
      resetPendingFields,
      refreshDocumentsList,
      readDocument,
    };
  }

  it("resets detailSectionUi, workflowPanelUi, and project-scoped state on selectProject and missing-project refresh", async () => {
    const alpha = makeProject("alpha");
    const beta = makeProject("beta");
    let currentProjects = [
      { id: "alpha", name: "Alpha", total: 1, active: 1, archived: 0, byStatus: {} },
      { id: "beta", name: "Beta", total: 1, active: 1, archived: 0, byStatus: {} },
    ];
    const { state, shell, closeModal, clearExecutionState, resetPendingFields } = setupShell({
      handlers: {
        "taskfold.projects.list": () => ({ projects: currentProjects }),
        "taskfold.projects.get": (params) => ({
          project: params.id === "beta" ? beta : alpha,
        }),
        "taskfold.projects.delivery.verify": () => {
          throw new Error("no git");
        },
      },
    });

    shell.selectProject("alpha");
    await vi.waitFor(() => expect(state.project?.board.id).toBe("alpha"));

    // Dirty project-scoped UI states
    state.focusRequirementId = "req-1";
    state.collapsedCardIds.add("req-1");
    state.questionFilter = true;
    state.frontierFilter = true;
    state.detailSectionUi = {
      cardId: "c1",
      activeTab: "execution",
      editingTitleCardId: "c1",
      titleDraft: "Edited title",
    };
    state.workflowPanelUi = {
      envExpanded: true,
      supportingExpanded: true,
      narrowInspectorOpen: true,
    };
    state.modal = { kind: "card-detail", cardId: "c1" };

    // Switching projects resets all scoped UI state
    shell.selectProject("beta");
    expect(closeModal).toHaveBeenCalled();
    expect(clearExecutionState).toHaveBeenCalled();
    expect(resetPendingFields).toHaveBeenCalled();
    expect(state.focusRequirementId).toBeNull();
    expect(state.collapsedCardIds.size).toBe(0);
    expect(state.questionFilter).toBe(false);
    expect(state.frontierFilter).toBe(false);
    expect(state.detailSectionUi).toEqual({
      cardId: null,
      activeTab: "overview",
      editingTitleCardId: null,
      titleDraft: "",
    });
    expect(state.workflowPanelUi).toEqual({ narrowInspectorOpen: false });
    await vi.waitFor(() => expect(state.project?.board.id).toBe("beta"));
    // Failed delivery verify clears badge without setting error banner
    expect(state.delivery).toBeNull();
    expect(state.error).toBeNull();

    // Missing project during refresh resets back to overview cleanly
    state.workflowPanelUi.narrowInspectorOpen = true;
    currentProjects = [{ id: "alpha", name: "Alpha", total: 1, active: 1, archived: 0, byStatus: {} }];
    await shell.refresh();
    expect(state.selectedProjectId).toBeNull();
    expect(state.project).toBeNull();
    expect(state.screen).toBe("overview");
    expect(state.workflowPanelUi.narrowInspectorOpen).toBe(false);
  });

  it("respects capabilities on screen/route resolution and handles refresh errors", async () => {
    const { state, harness, shell } = setupShell({
      capabilities: { projectManagement: false, documents: false },
      handlers: {
        "taskfold.projects.list": () => {
          throw new Error("gateway timeout");
        },
      },
    });

    expect(resolveAllowedRouteScreen("settings", harness.capabilities)).toBeUndefined();
    expect(resolveAllowedRouteScreen("documents", harness.capabilities)).toBeUndefined();
    expect(resolveAllowedRouteScreen("workflow", harness.capabilities)).toBe("workflow");

    shell.setScreen("settings");
    expect(state.screen).toBe("overview");
    shell.setScreen("board");
    expect(state.screen).toBe("overview");
    shell.setScreen("workflow");
    expect(state.screen).toBe("workflow");
    expect(resolveAllowedRouteScreen("pstack", harness.capabilities)).toBe("pstack");
    shell.setScreen("pstack");
    expect(state.screen).toBe("pstack");

    await shell.refresh();
    expect(state.loading).toBe(false);
    expect(state.error).toBe("gateway timeout");
  });

  it("validates existing project workspacePath, handles agent bridge dispatch/errors, and copies conversation link", async () => {
    const inspectWorkflowEnv = vi.fn(async () => makeEnvReport());
    const dispatchSkill = vi.fn(async (input) => ({
      mode: "clipboard" as const,
      prompt: input.prompt ?? input.skill,
      skill: input.skill,
    }));
    const dispatchFrontier = vi.fn(async () => {
      throw new Error("frontier unavailable");
    });

    const { state, harness, shell, readDocument, refreshDocumentsList } = setupShell({
      route: { workspacePath: "/repos/alpha" },
      handlers: {
        "taskfold.projects.list": () => ({
          projects: [{ id: "alpha", name: "Alpha", total: 1, active: 1, archived: 0, byStatus: {} }],
        }),
        "taskfold.projects.get": () => ({ project: makeProject("alpha") }),
      },
      agentBridge: {
        inspectWorkflowEnv,
        dispatchSkill,
        dispatchFrontier,
      },
    });

    shell.createProject({ name: "Existing", projectMode: "existing", workspacePath: "  " });
    await vi.waitFor(() =>
      expect(state.error).toBe(i18n.t("taskfoldProject.existingWorkspaceRequired")),
    );

    await shell.dispatchSkillToAgent("/wayfinder", "chart map", "current");
    expect(state.agentActionFeedback).toBe(i18n.t("taskfoldProject.agentBridge.promptCopied"));

    state.selectedProjectId = "alpha";
    await shell.dispatchSkillToAgent("__frontier__", undefined, "new");
    expect(dispatchFrontier).toHaveBeenCalledWith({ projectId: "alpha", target: "new" });
    expect(state.agentActionError).toBe("frontier unavailable");

    // Copy conversation link success and failure
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => undefined) } });
    await shell.copyConversationLink("conv-abc");
    expect(state.agentActionFeedback).toContain("conversation://conv-abc");
    expect(state.agentActionError).toBeNull();

    // openScratchFeatureDoc switches to documents and reads document
    shell.openScratchFeatureDoc("doc-1");
    expect(state.screen).toBe("documents");
    expect(readDocument).toHaveBeenCalledWith("doc-1");
    await vi.waitFor(() => expect(refreshDocumentsList).toHaveBeenCalled());

    // updateProject, archiveProject, reorderProjects, and setLocale coordination
    state.project = makeProject("alpha");
    shell.updateProject({ name: "Alpha Renamed", version: "1.0.0" });
    await shell.archiveProject(true);
    shell.reorderProjects(["alpha"]);
    await vi.waitFor(() =>
      expect(harness.request).toHaveBeenCalledWith("taskfold.projects.reorder", { ids: ["alpha"] }),
    );
    expect(harness.request).toHaveBeenCalledWith(
      "taskfold.projects.update",
      expect.objectContaining({ id: "alpha", name: "Alpha Renamed", version: "1.0.0" }),
    );
    expect(harness.request).toHaveBeenCalledWith("taskfold.projects.archive", { id: "alpha" });

    shell.setLocale("zh-CN");
    await vi.waitFor(() => expect(state.languageSwitching).toBe(false));
    expect(i18n.getLocale()).toBe("zh-CN");
    shell.setLocale("en");
    await vi.waitFor(() => expect(state.languageSwitching).toBe(false));
    expect(i18n.getLocale()).toBe("en");
  });
});

describe("BoardActionsController", () => {
  function setupBoard(options: {
    cards?: TaskfoldCard[];
    archivedBoard?: boolean;
    confirmResult?: boolean;
    handlers?: Record<string, (params: Record<string, unknown>) => unknown>;
  } = {}) {
    const state = createTaskfoldProjectUiState();
    state.project = makeProject(
      "alpha",
      options.cards ?? [makeCard("c1"), makeCard("c2")],
      options.archivedBoard ? { archivedAt: 100 } : {},
    );
    state.projects = [
      { id: "alpha", name: "Alpha", total: 2, active: 2, archived: 0, byStatus: {} },
      { id: "beta", name: "Beta", total: 0, active: 0, archived: 0, byStatus: {} },
    ];
    const harness = createFakeHostHarness({
      confirmResult: options.confirmResult ?? true,
      handlers: options.handlers,
    });
    const requestUpdate = vi.fn();
    const { mutate, closeModal } = createImmediateMutator(state, () => harness.host.connected);
    const openModal = vi.fn((modal) => {
      state.modal = modal;
    });
    const docController = new DocumentController({
      state,
      getHost: () => harness.host,
      isConnected: () => true,
      isStopped: () => false,
      requestUpdate,
      mutate,
    });
    const board = new BoardActionsController({
      state,
      getHost: () => harness.host,
      isStopped: () => false,
      requestUpdate,
      mutate,
      openModal,
      closeModal,
      cardRevision: (id) => state.project?.cards.find((c) => c.id === id)?.revision,
      casParams: (rev) => (rev !== undefined ? { expectedRevision: rev } : {}),
      applyCardWriteResult: async () => undefined,
      syncCardDraftRevision: vi.fn(),
      cardImages: docController.cardImages,
    });
    return { state, harness, board, docController, openModal, closeModal };
  }

  it("creates cards with relations & pending images, duplicates cards with images, and updates/moves/blocks cards", async () => {
    const { state, harness, board, docController, openModal } = setupBoard({
      handlers: {
        "taskfold.cards.create": () => ({ card: makeCard("new-1") }),
        "taskfold.cards.images.add": (params) => ({
          ref: `../attachments/${String(params.id)}/pic.png`,
        }),
        "taskfold.cards.images.get": () => ({
          mimeType: "image/png",
          contentBase64: "AQID",
        }),
        "taskfold.cards.move": () => ({ card: makeCard("c1", { status: "claimed", revision: 2 }) }),
        "taskfold.cards.update": () => ({ card: makeCard("c1", { revision: 2 }) }),
        "taskfold.cards.block": () => ({ card: makeCard("c1", { revision: 2 }) }),
        "taskfold.cards.unblock": () => ({ card: makeCard("c1", { revision: 3 }) }),
        "taskfold.cards.promote": () => ({ card: makeCard("c1", { revision: 4 }) }),
        "taskfold.cards.archive": () => ({}),
        "taskfold.cards.delete": () => ({}),
      },
    });

    vi.stubGlobal(
      "FileReader",
      class {
        result = "data:image/png;base64,AQID";
        addEventListener(type: string, cb: () => void) {
          if (type === "load") setTimeout(cb, 0);
        }
        readAsDataURL() {}
      },
    );

    const stagedRef = docController.cardImages.stage(
      new File([new Uint8Array([1, 2, 3])], "shot.png", { type: "image/png" }),
    );
    board.createCard({
      title: "New Task",
      notes: `See ![shot](${stagedRef})`,
      status: "todo",
      priority: "high",
      agentId: "alice",
      relatedCardId: "c1",
      relation: "blocks",
    });

    await vi.waitFor(() =>
      expect(harness.request).toHaveBeenCalledWith("taskfold.cards.relation.create", {
        id: "new-1",
        target: "c1",
        type: "blocks",
      }),
    );
    await vi.waitFor(() =>
      expect(harness.request).toHaveBeenCalledWith("taskfold.cards.update", {
        id: "new-1",
        notes: "See ![shot](../attachments/new-1/pic.png)",
      }),
    );

    // Inline updates + clearing detailSectionUi inline title edit state
    state.detailSectionUi.editingTitleCardId = "c1";
    state.detailSectionUi.titleDraft = "Renamed";
    board.updateCardTitle("c1", "  Renamed  ");
    expect(state.detailSectionUi.editingTitleCardId).toBeNull();
    expect(state.detailSectionUi.titleDraft).toBe("");

    board.updateCardStatus("c1", "claimed");
    board.updateCardAgent("c1", "bob");
    board.updateCardPriority("c1", "urgent");
    board.updateCardLabels("c1", ["ui"]);
    state.cardBlockFormOpen = true;
    board.blockCard("c1", "waiting on spec");
    await vi.waitFor(() => expect(state.cardBlockFormOpen).toBe(false));
    board.unblockCard("c1");
    board.promoteCard("c1");
    board.archiveCard("c1", true);
    await board.deleteCard("c1");

    expect(harness.request).toHaveBeenCalledWith("taskfold.cards.move", {
      id: "c1",
      status: "claimed",
      expectedRevision: 1,
    });
    expect(harness.request).toHaveBeenCalledWith("taskfold.cards.delete", { id: "c1" });

    // Duplicate card copies notes images and opens new card modal
    state.project = makeProject("alpha", [
      makeCard("11111111-1111-4111-8111-111111111111", {
        notes: "![shot](../attachments/11111111-1111-4111-8111-111111111111/pic.png)",
      }),
    ]);
    board.duplicateCard("11111111-1111-4111-8111-111111111111");
    await vi.waitFor(() =>
      expect(openModal).toHaveBeenCalledWith({ kind: "card-detail", cardId: "new-1" }),
    );
  });

  it("manages requirement focus, board views, milestones, graph zoom, and move-project target loading", async () => {
    const beta = makeProject("beta");
    const { state, harness, board, closeModal } = setupBoard({
      handlers: {
        "taskfold.projects.get": () => ({ project: beta }),
        "taskfold.projects.boardView.update": () => ({}),
        "taskfold.projects.milestones.create": () => ({}),
        "taskfold.projects.milestones.complete": () => ({}),
      },
    });

    board.focusRequirement("req-1");
    expect(closeModal).toHaveBeenCalled();
    expect(state.focusRequirementId).toBe("req-1");
    expect(state.screen).toBe("board");

    board.saveBoardView({ name: "Focused", requirementId: "req-1" });
    await vi.waitFor(() =>
      expect(harness.request).toHaveBeenCalledWith(
        "taskfold.projects.boardView.update",
        expect.objectContaining({ id: "alpha" }),
      ),
    );
    board.clearRequirementFocus();
    expect(state.focusRequirementId).toBeNull();

    board.setGraphMode("flow");
    expect(state.graphMode).toBe("flow");
    board.setGraphZoom(2.5);
    expect(state.graphZoom).toBe(1.5);
    board.setGraphZoom(0.1);
    expect(state.graphZoom).toBe(0.7);

    board.saveMilestone({ title: "M2", description: "Next", color: "#3b82f6" });
    await board.completeMilestone("m1");
    expect(harness.request).toHaveBeenCalledWith("taskfold.projects.milestones.complete", {
      id: "m1",
    });

    board.selectMoveCardProjectTarget("c1", "beta");
    await vi.waitFor(() =>
      expect(state.modal).toEqual({
        kind: "move-project",
        cardId: "c1",
        boardId: "beta",
        targetProject: beta,
      }),
    );
    expect(state.busy).toBe(false);
  });
});

describe("DocumentController", () => {
  function setupDocs(options: {
    connected?: boolean;
    confirmResult?: boolean;
    handlers?: Record<string, (params: Record<string, unknown>) => unknown>;
  } = {}) {
    const state = createTaskfoldProjectUiState();
    state.project = makeProject("alpha");
    const harness = createFakeHostHarness(options);
    const requestUpdate = vi.fn();
    const { mutate } = createImmediateMutator(state, () => harness.host.connected);
    const controller = new DocumentController({
      state,
      getHost: () => harness.host,
      isConnected: () => harness.host.connected,
      isStopped: () => false,
      requestUpdate,
      mutate,
    });
    return { state, harness, controller, requestUpdate };
  }

  it("refreshes document list, reads inline/RPC previews, edits and saves content, and handles errors", async () => {
    let failWrite = true;
    const mdDoc = makeDoc("d-md", { type: "markdown" });
    const linkDoc = makeDoc("d-link", { type: "link", content: "https://example.com" });
    const { state, harness, controller } = setupDocs({
      handlers: {
        "taskfold.projects.documents.list": () => ({ documents: [mdDoc, linkDoc] }),
        "taskfold.projects.documents.read": () => ({
          preview: {
            document: mdDoc,
            content: "# Initial",
            source: "stored",
            revision: "rev-1",
          },
        }),
        "taskfold.projects.documents.write": () => {
          if (failWrite) {
            throw new Error("revision conflict");
          }
          return {
            preview: {
              document: { ...mdDoc, updatedAt: 300 },
              content: "# Updated",
              source: "stored",
              revision: "rev-2",
            },
          };
        },
        "taskfold.projects.documents.create": () => ({}),
        "taskfold.projects.documents.hide": () => ({}),
        "taskfold.projects.documents.delete": () => ({}),
        "taskfold.projects.documents.reorder": () => ({}),
      },
    });

    await controller.refreshList("alpha", () => true);
    expect(state.documents.map((d) => d.source)).toEqual(["project", "project"]);

    // Link document reads inline without RPC
    await controller.readDocument("d-link");
    expect(state.documentPreview?.content).toBe("https://example.com");
    expect(harness.request).not.toHaveBeenCalledWith("taskfold.projects.documents.read", expect.anything());

    // Markdown document reads via RPC and supports edit -> preview -> error -> save
    await controller.readDocument("d-md");
    expect(state.documentPreview?.content).toBe("# Initial");
    controller.startDocumentEdit();
    expect(state.documentEditing).toBe(true);
    expect(state.documentDraft).toBe("# Initial");
    state.documentDraft = "# Updated";
    controller.previewDocumentDraft();
    expect(state.documentEditing).toBe(false);
    controller.startDocumentEdit();

    controller.saveDocumentContent();
    await vi.waitFor(() => expect(state.documentPreviewError).toBe("revision conflict"));
    expect(state.documentDraft).toBe("# Updated");
    expect(state.busy).toBe(false);

    failWrite = false;
    controller.saveDocumentContent();
    await vi.waitFor(() => expect(state.documentPreview?.revision).toBe("rev-2"));
    expect(state.documentEditing).toBe(false);
    expect(state.documentDraft).toBeNull();

    // Lightbox state management
    controller.openImagePreview(
      [
        { src: "data:image/png;base64,A", alt: "A" },
        { src: "data:image/png;base64,B", alt: "B" },
      ],
      5,
    );
    expect(state.cardImagePreview?.index).toBe(1);
    controller.closeImagePreview();
    expect(state.cardImagePreview).toBeNull();

    controller.saveDocument({
      key: "arch",
      title: "Architecture",
      section: "codebase",
      type: "markdown",
      summary: "Design",
      target: "",
      content: "Body",
    });
    controller.hideDocument("d-md", true);
    await controller.deleteDocument("d-md");
    controller.reorderDocuments(["d-link", "d-md"]);

    expect(harness.request).toHaveBeenCalledWith("taskfold.projects.documents.delete", { id: "d-md" });
    expect(harness.request).toHaveBeenCalledWith("taskfold.projects.documents.reorder", {
      boardId: "alpha",
      documentIds: ["d-link", "d-md"],
    });
  });

  it("clears stale document selection when list refresh drops it and surfaces disconnected error on save", async () => {
    const { state, harness, controller } = setupDocs({
      connected: true,
      handlers: {
        "taskfold.projects.documents.list": () => ({ documents: [] }),
        "taskfold.projects.documents.read": () => ({
          preview: { document: makeDoc("d1"), content: "hi", source: "stored", revision: "r1" },
        }),
      },
    });
    state.documents = [makeDoc("d1")];
    await controller.readDocument("d1");
    controller.startDocumentEdit();
    state.documentDraft = "changed";

    harness.setConnected(false);
    controller.saveDocumentContent();
    expect(state.documentPreviewError).toBe(i18n.t("taskfoldProject.connectionRequired"));

    await controller.refreshList("alpha", () => true);
    expect(state.selectedDocumentId).toBeNull();
    expect(state.documentPreview).toBeNull();
    expect(state.documentEditing).toBe(false);
    expect(state.documentDraft).toBeNull();
  });
});

describe("<taskfold-app> end-to-end host & coordinator reset integration", () => {
  it("resets detailSectionUi on modal close and resets detailSectionUi + workflowPanelUi on project switch", async () => {
    const alpha = makeProject("alpha", [makeCard("c1", { title: "Alpha Card" })]);
    const beta = makeProject("beta", [makeCard("c2", { title: "Beta Card" })]);
    const harness = createFakeHostHarness({
      route: { projectId: "alpha" },
      handlers: {
        "taskfold.projects.list": () => ({
          projects: [
            { id: "alpha", name: "Alpha", total: 1, active: 1, archived: 0, byStatus: {} },
            { id: "beta", name: "Beta", total: 1, active: 1, archived: 0, byStatus: {} },
          ],
        }),
        "taskfold.projects.get": (params) => ({
          project: params.id === "beta" ? beta : alpha,
        }),
      },
    });

    cleanups.push(bindTaskfoldHost(harness.host));
    const app = document.createElement("taskfold-app");
    document.body.append(app);
    await vi.waitFor(() => expect(app.querySelector(".taskfold-project__board")).not.toBeNull());
    expect(latestRenderedController).toBeDefined();

    // Open card detail, switch tab & dirty inline title draft, then close modal
    latestRenderedController!.openModal({ kind: "card-detail", cardId: "c1" });
    await vi.waitFor(() => expect(app.querySelector(".taskfold-project__detail-panel")).not.toBeNull());
    latestRenderedController!.state.detailSectionUi.activeTab = "execution";
    latestRenderedController!.state.detailSectionUi.editingTitleCardId = "c1";
    latestRenderedController!.state.detailSectionUi.titleDraft = "Draft title";
    latestRenderedController!.closeModal();

    expect(latestRenderedController!.state.detailSectionUi).toEqual({
      cardId: null,
      activeTab: "overview",
      editingTitleCardId: null,
      titleDraft: "",
    });

    // Switch project while workflowPanelUi & detailSectionUi are non-default -> both reset
    latestRenderedController!.openModal({ kind: "card-detail", cardId: "c1" });
    latestRenderedController!.state.detailSectionUi.activeTab = "activity";
    latestRenderedController!.state.workflowPanelUi.narrowInspectorOpen = true;
    latestRenderedController!.state.workflowPanelUi.envExpanded = true;
    latestRenderedController!.selectProject("beta");

    await vi.waitFor(() =>
      expect(latestRenderedController!.state.project?.board.id).toBe("beta"),
    );
    expect(latestRenderedController!.state.detailSectionUi).toEqual({
      cardId: null,
      activeTab: "overview",
      editingTitleCardId: null,
      titleDraft: "",
    });
    expect(latestRenderedController!.state.workflowPanelUi).toEqual({
      narrowInspectorOpen: false,
    });
  });
});
