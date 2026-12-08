import type {
  TaskfoldCardWriteResult,
  TaskfoldHost,
  TaskfoldHostCapabilities,
} from "../host.ts";
import { i18n } from "../i18n/index.ts";
import {
  createTaskfoldDetailSectionUiState,
  resetCardDetailUiState,
  type TaskfoldCardDraftFields,
  type TaskfoldCardExecutionInspection,
  type TaskfoldCardExecutionPreparation,
  type TaskfoldProjectModal,
  type TaskfoldProjectUiState,
} from "../pages/projects/project-view-types.ts";

export type CardDetailControllerDeps = {
  state: TaskfoldProjectUiState;
  getHost: () => TaskfoldHost;
  isConnected: () => boolean;
  isStopped: () => boolean;
  getCapabilities: () => TaskfoldHostCapabilities;
  requestUpdate: () => void;
  afterUpdate?: () => Promise<unknown>;
  querySelector?: <T extends Element>(selector: string) => T | null;
  mutate: (
    action: () => Promise<string | void>,
    options?: { closeModal?: boolean; queue?: boolean },
  ) => Promise<void>;
  cardRevision: (id: string) => number | undefined;
  casParams: (expectedRevision: number | undefined) => { expectedRevision?: number };
  applyCardWriteResult: (
    result: unknown,
    cardId: string,
    expectedRevision: number | undefined,
  ) => Promise<TaskfoldCardWriteResult["conflict"]>;
  syncCardDraftRevision: (
    result: unknown,
    cardId: string,
    prevRevision: number | undefined,
  ) => void;
  clearAgentActionState: () => void;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 卡片详情弹窗生命周期、导航栈、编辑草稿、交付/来源/问答/证据/产物及执行状态协调器。 */
export class CardDetailController {
  private readonly cardSessionsGeneration = new Map<string, number>();
  private executionRefreshTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: CardDetailControllerDeps) {}

  dispose(): void {
    this.clearExecutionRefreshTimer();
    this.cardSessionsGeneration.clear();
  }

  openModal(
    modal: TaskfoldProjectModal,
    options: { syncRoute?: boolean; pushHistory?: boolean } = {},
  ): void {
    const { state } = this.deps;
    const previousCardId = state.modal?.kind === "card-detail" ? state.modal.cardId : undefined;
    if (modal.kind === "card-detail") {
      if (options.pushHistory && previousCardId && previousCardId !== modal.cardId) {
        state.cardDetailHistory = [...state.cardDetailHistory, previousCardId];
      } else if (!previousCardId) {
        state.cardDetailHistory = [];
      }
    } else {
      state.cardDetailHistory = [];
    }
    this.clearExecutionRefreshTimer();
    this.clearCardEditState();
    this.deps.clearAgentActionState();
    state.modal = modal;
    if (modal.kind === "card-detail") {
      state.detailSectionUi = createTaskfoldDetailSectionUiState(modal.cardId);
    }
    if (options.syncRoute !== false) {
      this.deps.getHost().route?.openCard?.(modal.kind === "card-detail" ? modal.cardId : undefined);
    }
    this.deps.requestUpdate();
    if (modal.kind === "card-detail") {
      if (previousCardId !== modal.cardId && this.deps.afterUpdate) {
        void this.deps.afterUpdate().then(() => {
          const body = this.deps.querySelector?.<HTMLElement>(".taskfold-project__detail-body");
          if (body) {
            body.scrollTop = 0;
          }
        });
      }
      void this.refreshCardExecution(modal.cardId);
      void this.loadCardSessions(modal.cardId);
    }
  }

  closeModal(options: { syncRoute?: boolean } = {}): void {
    const { state } = this.deps;
    this.clearExecutionRefreshTimer();
    this.clearCardEditState();
    this.deps.clearAgentActionState();
    state.cardDetailHistory = [];
    state.modal = null;
    if (options.syncRoute !== false) {
      this.deps.getHost().route?.openCard?.(undefined);
    }
    this.deps.requestUpdate();
  }

  /** 清空详情弹窗内草稿、展开态与 `detailSectionUi`，避免页签/标题草稿跨关闭泄漏。 */
  clearCardEditState(): void {
    resetCardDetailUiState(this.deps.state);
  }

  /** CAS 冲突用户选 Reload 时清掉本地草稿并短暂重建弹窗 DOM，保证非受控表单复位。 */
  async handleWriteConflictReloaded(cardId: string): Promise<void> {
    const { state } = this.deps;
    this.clearCardEditState();
    const modal = state.modal;
    if (modal?.kind === "card-detail" && modal.cardId === cardId) {
      state.modal = null;
      this.deps.requestUpdate();
      if (this.deps.afterUpdate) {
        await this.deps.afterUpdate();
      }
      state.modal = modal;
      state.detailSectionUi = createTaskfoldDetailSectionUiState(cardId);
    }
  }

  hasUnsavedCardInputs(): boolean {
    const { state } = this.deps;
    const draft = state.cardDraft;
    const draftDirty = Boolean(
      draft && (draft.title !== draft.base.title || draft.notes !== draft.base.notes),
    );
    return draftDirty || state.cardCommentDraft.trim().length > 0;
  }

  private runAfterUnsavedCheck(action: () => void): void {
    if (!this.hasUnsavedCardInputs()) {
      action();
      return;
    }
    void this.deps
      .getHost()
      .confirm(i18n.t("taskfoldProject.discardCardChangesConfirm"))
      .then((confirmed) => {
        if (confirmed) {
          action();
        }
      });
  }

  requestCloseModal(): void {
    this.runAfterUnsavedCheck(() => this.closeModal());
  }

  navigateCardDetail(cardId: string): void {
    const { modal } = this.deps.state;
    if (modal?.kind === "card-detail" && modal.cardId === cardId) {
      return;
    }
    this.runAfterUnsavedCheck(() =>
      this.openModal({ kind: "card-detail", cardId }, { pushHistory: true }),
    );
  }

  navigateCardDetailBack(): void {
    const history = this.deps.state.cardDetailHistory;
    if (history.length === 0) {
      return;
    }
    const targetId = history[history.length - 1]!;
    this.runAfterUnsavedCheck(() => {
      this.deps.state.cardDetailHistory = history.slice(0, -1);
      this.openModal({ kind: "card-detail", cardId: targetId });
    });
  }

  async loadCardSessions(cardId: string): Promise<void> {
    const bridge = this.deps.getHost().agentBridge;
    if (!bridge || !this.deps.isConnected() || this.deps.isStopped()) {
      return;
    }
    const generation = (this.cardSessionsGeneration.get(cardId) ?? 0) + 1;
    this.cardSessionsGeneration.set(cardId, generation);
    try {
      const sessions = await bridge.listCardSessions(cardId);
      if (this.deps.isStopped() || this.cardSessionsGeneration.get(cardId) !== generation) {
        return;
      }
      this.deps.state.cardSessionsByCardId = {
        ...this.deps.state.cardSessionsByCardId,
        [cardId]: sessions,
      };
      this.deps.requestUpdate();
    } catch {
      // 会话列表加载失败不阻断卡片详情弹窗打开
    }
  }

  addCardComment(id: string, body: string, onSuccess?: () => void): void {
    const text = body.trim();
    if (!text) {
      return;
    }
    this.mutateCardSubresource(id, "taskfold.cards.comment", { body: text }, () => {
      this.deps.state.cardCommentDraft = "";
      onSuccess?.();
    });
  }

  beginDeliveryEdit(id: string, revision: number): void {
    if (this.deps.state.deliveryBaseRevision?.cardId !== id) {
      this.deps.state.deliveryBaseRevision = { cardId: id, revision };
    }
  }

  updateCardDelivery(id: string, data: Record<string, string>, onSuccess?: () => void): void {
    const { state } = this.deps;
    const base = state.deliveryBaseRevision;
    const expectedRevision = base?.cardId === id ? base.revision : this.deps.cardRevision(id);
    void this.deps.mutate(
      async () => {
        const result = await this.deps.getHost().request("taskfold.cards.update", {
          id,
          delivery: {
            objective: data.objective,
            deliverySummary: data.deliverySummary,
            openItems: data.openItems,
            implementationState: data.implementationState,
            verificationState: data.verificationState,
            releaseState: data.releaseState,
          },
          ...this.deps.casParams(expectedRevision),
        });
        const conflict = await this.deps.applyCardWriteResult(result, id, expectedRevision);
        if (conflict !== "cancelled") {
          if (state.deliveryBaseRevision?.cardId === id) {
            state.deliveryBaseRevision = null;
          }
          state.editingDelivery = false;
          onSuccess?.();
        }
      },
      { closeModal: false },
    );
  }

  startCardEdit(id: string): void {
    if (!this.deps.getCapabilities().cardEditing) {
      return;
    }
    const { state } = this.deps;
    const card = state.project?.cards.find((candidate) => candidate.id === id);
    if (!card || state.project?.board.archivedAt || card.metadata?.archivedAt) {
      return;
    }
    const base: TaskfoldCardDraftFields = {
      title: card.title,
      notes: card.notes ?? "",
    };
    state.cardDraft = { cardId: id, baseRevision: card.revision, base, ...base };
    state.cardDraftError = null;
    this.deps.requestUpdate();
    void this.deps.afterUpdate?.().then(() => {
      this.deps
        .querySelector?.<HTMLInputElement>('.taskfold-project__card-edit input[name="title"]')
        ?.focus();
    });
  }

  cancelCardEdit(): void {
    const { state } = this.deps;
    state.cardDraft = null;
    state.cardDraftError = null;
    this.deps.requestUpdate();
    void this.deps.afterUpdate?.().then(() => {
      this.deps.querySelector?.<HTMLButtonElement>('[data-taskfold-action="edit-card"]')?.focus();
    });
  }

  requestCancelCardEdit(): void {
    const draft = this.deps.state.cardDraft;
    if (!draft) {
      return;
    }
    const dirty = draft.title !== draft.base.title || draft.notes !== draft.base.notes;
    if (!dirty) {
      this.cancelCardEdit();
      return;
    }
    void this.deps
      .getHost()
      .confirm(i18n.t("taskfoldProject.discardCardChangesConfirm"))
      .then((confirmed) => {
        if (confirmed && this.deps.state.cardDraft === draft) {
          this.cancelCardEdit();
        }
      });
  }

  /** 保存编辑草稿：只发与进入编辑时不同的字段，以进入编辑时的 revision 做 CAS。 */
  saveCardEdit(): void {
    const { state } = this.deps;
    const draft = state.cardDraft;
    if (!draft || state.busy) {
      return;
    }
    const patch: Partial<TaskfoldCardDraftFields> = {};
    for (const field of ["title", "notes"] as const) {
      if (draft[field] !== draft.base[field]) {
        Object.assign(patch, { [field]: draft[field] });
      }
    }
    if (Object.keys(patch).length === 0) {
      this.cancelCardEdit();
      return;
    }
    state.cardDraftError = null;
    void this.deps.mutate(
      async () => {
        try {
          const result = await this.deps.getHost().request("taskfold.cards.update", {
            id: draft.cardId,
            ...patch,
            expectedRevision: draft.baseRevision,
          });
          const conflict = await this.deps.applyCardWriteResult(
            result,
            draft.cardId,
            draft.baseRevision,
          );
          if (conflict !== "cancelled" && state.cardDraft === draft) {
            state.cardDraft = null;
          }
        } catch (error) {
          // 错误显示在编辑表单里，草稿保留，可以重试（LOCKED 等）。
          if (state.cardDraft === draft) {
            state.cardDraftError = errorMessage(error);
          } else {
            throw error;
          }
        }
      },
      { closeModal: false },
    );
  }

  openCardFile(id: string): void {
    if (!this.deps.getCapabilities().openCardFile) {
      return;
    }
    void this.deps
      .getHost()
      .request("taskfold.cards.openFile", { id })
      .catch((error) => {
        this.deps.state.error = errorMessage(error);
        this.deps.requestUpdate();
      });
  }

  clearExecutionRefreshTimer(): void {
    if (this.executionRefreshTimer !== null) {
      clearTimeout(this.executionRefreshTimer);
      this.executionRefreshTimer = null;
    }
  }

  clearExecutionState(): void {
    const { state } = this.deps;
    this.clearExecutionRefreshTimer();
    state.executionPreparationCardId = null;
    state.executionPreparation = null;
    state.executionPreparationLoading = false;
    state.executionPreparationError = null;
    state.executionInspectionCardId = null;
    state.executionInspection = null;
    state.executionInspectionLoading = false;
    state.executionInspectionError = null;
  }

  private scheduleExecutionRefresh(cardId: string): void {
    this.clearExecutionRefreshTimer();
    const { state } = this.deps;
    if (
      this.deps.isStopped() ||
      !this.deps.isConnected() ||
      state.modal?.kind !== "card-detail" ||
      state.modal.cardId !== cardId
    ) {
      return;
    }
    this.executionRefreshTimer = setTimeout(() => {
      this.executionRefreshTimer = null;
      this.refreshCardExecution(cardId);
    }, 3_000);
  }

  prepareCardExecution(id: string): void {
    if (!this.deps.getCapabilities().execution) {
      return;
    }
    const { state } = this.deps;
    if (!this.deps.isConnected()) {
      state.error = i18n.t("taskfoldProject.connectionRequired");
      this.deps.requestUpdate();
      return;
    }
    this.clearExecutionRefreshTimer();
    state.modal = { kind: "execution-start", cardId: id };
    state.executionPreparationCardId = id;
    state.executionPreparation = null;
    state.executionPreparationLoading = true;
    state.executionPreparationError = null;
    this.deps.requestUpdate();
    void this.deps
      .getHost()
      .request<TaskfoldCardExecutionPreparation>("taskfold.cards.execution.prepare", { id })
      .then((preparation) => {
        if (
          state.executionPreparationCardId !== id ||
          state.modal?.kind !== "execution-start" ||
          state.modal.cardId !== id
        ) {
          return;
        }
        state.executionPreparation = preparation;
        if (preparation.active) {
          state.modal = { kind: "card-detail", cardId: id };
          state.detailSectionUi = createTaskfoldDetailSectionUiState(id);
          this.refreshCardExecution(id);
        }
      })
      .catch((error) => {
        if (state.executionPreparationCardId === id) {
          state.executionPreparationError = errorMessage(error);
        }
      })
      .finally(() => {
        if (state.executionPreparationCardId === id) {
          state.executionPreparationLoading = false;
          if (!this.deps.isStopped()) {
            this.deps.requestUpdate();
          }
        }
      });
  }

  startCardExecution(id: string): void {
    if (!this.deps.getCapabilities().execution) {
      return;
    }
    const { state } = this.deps;
    const preparation = state.executionPreparationCardId === id ? state.executionPreparation : null;
    if (!preparation) {
      return;
    }
    void this.deps.mutate(
      async () => {
        await this.deps.getHost().request("taskfold.cards.execution.start", {
          id,
          expectedRevision: preparation.expectedRevision,
        });
        state.modal = { kind: "card-detail", cardId: id };
        state.detailSectionUi = createTaskfoldDetailSectionUiState(id);
        state.executionPreparation = null;
        state.executionPreparationError = null;
        state.executionInspectionCardId = id;
        state.executionInspection = null;
        this.refreshCardExecution(id);
      },
      { closeModal: false },
    );
  }

  refreshCardExecution(id: string): void {
    const { state } = this.deps;
    if (
      !this.deps.getCapabilities().execution ||
      !this.deps.isConnected() ||
      state.executionInspectionLoading
    ) {
      return;
    }
    state.executionInspectionCardId = id;
    state.executionInspectionLoading = true;
    state.executionInspectionError = null;
    this.deps.requestUpdate();
    void this.deps
      .getHost()
      .request<TaskfoldCardExecutionInspection>("taskfold.cards.execution.inspect", { id })
      .then((inspection) => {
        if (state.executionInspectionCardId !== id) {
          return;
        }
        state.executionInspection = inspection;
        if (inspection.active) {
          this.scheduleExecutionRefresh(id);
        } else {
          this.clearExecutionRefreshTimer();
        }
      })
      .catch((error) => {
        if (state.executionInspectionCardId === id) {
          state.executionInspectionError = errorMessage(error);
          const card = state.project?.cards.find((candidate) => candidate.id === id);
          const stillActive =
            state.executionInspection?.active ||
            card?.execution?.status === "running" ||
            Boolean(card?.metadata?.attempts?.some((attempt) => attempt.status === "running"));
          if (stillActive) {
            this.scheduleExecutionRefresh(id);
          }
        }
      })
      .finally(() => {
        if (state.executionInspectionCardId === id) {
          state.executionInspectionLoading = false;
          if (!this.deps.isStopped()) {
            this.deps.requestUpdate();
          }
        }
      });
  }

  steerCardExecution(id: string, message: string): void {
    if (!this.deps.getCapabilities().execution || !message.trim()) {
      return;
    }
    void this.deps.mutate(
      async () => {
        const card = this.deps.state.project?.cards.find((candidate) => candidate.id === id);
        const sessionKey = card?.execution?.sessionKey ?? card?.sessionKey;
        if (!sessionKey) {
          throw new Error("active execution has no session.");
        }
        const response = await this.deps.getHost().request<{ runId?: unknown }>("sessions.steer", {
          key: sessionKey,
          message,
        });
        await this.deps.getHost().request("taskfold.cards.execution.steer", {
          id,
          ...(typeof response.runId === "string" && response.runId.trim()
            ? { nextRunId: response.runId }
            : {}),
        });
        this.refreshCardExecution(id);
      },
      { closeModal: false },
    );
  }

  async abortCardExecution(id: string): Promise<void> {
    if (
      !this.deps.getCapabilities().execution ||
      !(await this.deps.getHost().confirm(i18n.t("taskfoldProject.stopExecutionConfirm")))
    ) {
      return;
    }
    void this.deps.mutate(
      async () => {
        const card = this.deps.state.project?.cards.find((candidate) => candidate.id === id);
        const sessionKey = card?.execution?.sessionKey ?? card?.sessionKey;
        const runId = card?.execution?.runId ?? card?.runId;
        if (!sessionKey) {
          throw new Error("active execution has no session.");
        }
        const aborted = await this.deps.getHost().request<{ aborted?: unknown; runIds?: unknown }>(
          "chat.abort",
          {
            sessionKey,
            ...(runId ? { runId } : {}),
          },
        );
        const confirmed =
          aborted.aborted === true ||
          (Array.isArray(aborted.runIds) && aborted.runIds.some((candidate) => candidate === runId));
        if (!confirmed) {
          throw new Error("OpenClaw did not confirm that the active run was stopped.");
        }
        await this.deps.getHost().request("taskfold.cards.execution.abort", {
          id,
          ...(runId ? { expectedRunId: runId } : {}),
        });
        this.refreshCardExecution(id);
      },
      { closeModal: false },
    );
  }

  createSourceReference(id: string, data: Record<string, string>, onSuccess?: () => void): void {
    this.mutateCardSubresource(id, "taskfold.cards.sources.create", data, () => {
      this.deps.state.addingSourceReference = false;
      onSuccess?.();
    });
  }

  updateSourceReference(id: string, data: Record<string, string>, onSuccess?: () => void): void {
    this.mutateCardSubresource(id, "taskfold.cards.sources.update", data, () => {
      this.deps.state.editingSourceReferenceId = null;
      onSuccess?.();
    });
  }

  deleteSourceReference(id: string, sourceReferenceId: string): void {
    this.mutateCardSubresource(id, "taskfold.cards.sources.delete", { sourceReferenceId });
  }

  reorderSourceReferences(id: string, sourceReferenceIds: string[]): void {
    this.mutateCardSubresource(id, "taskfold.cards.sources.reorder", { sourceReferenceIds });
  }

  answerQuestions(id: string, answers: Array<{ questionId: string; answer: string }>): void {
    this.mutateCardSubresource(id, "taskfold.cards.questions.answer", { answers });
  }

  withdrawQuestion(id: string, questionId: string): void {
    this.mutateCardSubresource(id, "taskfold.cards.questions.withdraw", { questionId });
  }

  addProof(id: string, data: Record<string, string>, onSuccess?: () => void): void {
    this.mutateCardSubresource(id, "taskfold.cards.proof", data, () => {
      this.deps.state.addingProof = false;
      onSuccess?.();
    });
  }

  deleteProof(id: string, proofId: string): void {
    this.mutateCardSubresource(id, "taskfold.cards.proof.delete", { proofId });
  }

  addArtifact(id: string, data: Record<string, string>, onSuccess?: () => void): void {
    this.mutateCardSubresource(id, "taskfold.cards.artifact", data, () => {
      this.deps.state.addingArtifact = false;
      onSuccess?.();
    });
  }

  deleteArtifact(id: string, artifactId: string): void {
    this.mutateCardSubresource(id, "taskfold.cards.artifact.delete", { artifactId });
  }

  private mutateCardSubresource(
    id: string,
    method: string,
    params: Record<string, unknown>,
    onSuccess?: () => void,
  ): void {
    const prevRevision = this.deps.cardRevision(id);
    void this.deps.mutate(
      async () => {
        const result = await this.deps.getHost().request(method, { id, ...params });
        this.deps.syncCardDraftRevision(result, id, prevRevision);
        onSuccess?.();
      },
      { closeModal: false },
    );
  }
}
