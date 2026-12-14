// 样式加载顺序：host.css 必须在任何视图模块（及其导入的 ./styles/*）之前加载，
// 避免同权重的 :where(taskfold-app) .tf-btn 覆盖 .tf-btn--xs / .tf-btn--sm。
import "./host.css";
import { LitElement, html } from "lit";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import {
  taskfoldHost,
  type TaskfoldCardWriteResult,
  type TaskfoldHostCapabilities,
  type TaskfoldHostEvent,
} from "./host.ts";
import { i18n } from "./i18n/index.ts";
import { BoardActionsController } from "./controllers/board-actions-controller.ts";
import { CardDetailController } from "./controllers/card-detail-controller.ts";
import { DocumentController } from "./controllers/document-controller.ts";
import { ProjectShellController } from "./controllers/project-shell-controller.ts";
import {
  createTaskfoldProjectUiState,
  renderTaskfoldProjects,
  type TaskfoldProjectUiState,
  type TaskfoldProjectViewController,
} from "./pages/projects/project-view.ts";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `<taskfold-app>` 宿主壳：维护连接态、变更队列、CAS 写回校验，并组合四个领域控制器驱动视图。 */
class TaskfoldProjectHost extends LitElement {
  private connectedToGateway = false;
  // 宿主能力开关在挂载时读一次；render() 不直接碰宿主（卸载后仍可能有一次待执行的渲染）。
  private executionEnabled = false;
  private capabilities: TaskfoldHostCapabilities = {
    execution: false,
    cardRevisionCheck: false,
    cardEditing: false,
    projectManagement: false,
    documents: false,
    openCardFile: false,
    cardFlow: false,
  };
  private agentBridgeCapabilities?: { canDispatchSession: boolean; canUpdateContext: boolean };
  private stopped = false;
  private queuedMutationCount = 0;
  private mutationQueue: Promise<void> = Promise.resolve();
  private unsubscribeI18n?: () => void;
  private unsubscribeHost?: () => void;
  private readonly state: TaskfoldProjectUiState = createTaskfoldProjectUiState();

  private readonly documents = new DocumentController({
    state: this.state,
    getHost: () => taskfoldHost(),
    isConnected: () => this.connectedToGateway,
    isStopped: () => this.stopped,
    requestUpdate: () => this.requestUpdate(),
    mutate: (action, options) => this.mutate(action, options),
  });

  private readonly cardDetail = new CardDetailController({
    state: this.state,
    getHost: () => taskfoldHost(),
    isConnected: () => this.connectedToGateway,
    isStopped: () => this.stopped,
    getCapabilities: () => this.capabilities,
    requestUpdate: () => this.requestUpdate(),
    afterUpdate: () => this.updateComplete,
    querySelector: (selector) => this.querySelector(selector),
    mutate: (action, options) => this.mutate(action, options),
    cardRevision: (id) => this.cardRevision(id),
    casParams: (expectedRevision) => this.casParams(expectedRevision),
    applyCardWriteResult: (result, cardId, expectedRevision) =>
      this.applyCardWriteResult(result, cardId, expectedRevision),
    syncCardDraftRevision: (result, cardId, prevRevision) =>
      this.syncCardDraftRevision(result, cardId, prevRevision),
    clearAgentActionState: () => this.shell.clearAgentActionState(),
  });

  private readonly boardActions = new BoardActionsController({
    state: this.state,
    getHost: () => taskfoldHost(),
    isStopped: () => this.stopped,
    requestUpdate: () => this.requestUpdate(),
    mutate: (action, options) => this.mutate(action, options),
    openModal: (modal, options) => this.cardDetail.openModal(modal, options),
    closeModal: (options) => this.cardDetail.closeModal(options),
    cardRevision: (id) => this.cardRevision(id),
    casParams: (expectedRevision) => this.casParams(expectedRevision),
    applyCardWriteResult: (result, cardId, expectedRevision) =>
      this.applyCardWriteResult(result, cardId, expectedRevision),
    syncCardDraftRevision: (result, cardId, prevRevision) =>
      this.syncCardDraftRevision(result, cardId, prevRevision),
    cardImages: this.documents.cardImages,
  });

  private readonly shell = new ProjectShellController({
    state: this.state,
    getHost: () => taskfoldHost(),
    isConnected: () => this.connectedToGateway,
    isStopped: () => this.stopped,
    getCapabilities: () => this.capabilities,
    requestUpdate: () => this.requestUpdate(),
    mutate: (action, options) => this.mutate(action, options),
    openModal: (modal, options) => this.cardDetail.openModal(modal, options),
    closeModal: (options) => this.cardDetail.closeModal(options),
    loadCardSessions: (cardId) => this.cardDetail.loadCardSessions(cardId),
    clearExecutionState: () => this.cardDetail.clearExecutionState(),
    resetPendingFields: () => this.boardActions.resetPendingFields(),
    refreshDocumentsList: (boardId, isCurrentGeneration) =>
      this.documents.refreshList(boardId, isCurrentGeneration),
    readDocument: (id) => this.documents.readDocument(id),
  });

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this.stopped = false;
    this.capabilities = { ...taskfoldHost().capabilities };
    this.executionEnabled = this.capabilities.execution;
    this.syncAgentBridgeCapabilities();
    this.shell.connectRoute();
    this.unsubscribeI18n = i18n.subscribe((locale) => {
      document.documentElement.lang = locale;
      this.requestUpdate();
    });
    this.shell.initializeLocale();
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
    // 宿主负责连接与变更感知（OpenClaw 实现里是共享 Gateway 连接 + `changes.wait`
    // 长轮询，见 `openclaw-host.ts`）。`subscribe()` 注册时不回调，初始连接状态由
    // 下面这一次显式调用同步。
    this.unsubscribeHost = taskfoldHost().subscribe((event) => this.handleHostEvent(event));
    this.syncConnectionState();
  }

  disconnectedCallback() {
    this.stopped = true;
    this.shell.dispose();
    this.cardDetail.dispose();
    this.unsubscribeI18n?.();
    this.unsubscribeI18n = undefined;
    this.unsubscribeHost?.();
    this.unsubscribeHost = undefined;
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    super.disconnectedCallback();
  }

  private readonly handleVisibilityChange = () => {
    if (document.visibilityState === "visible" && this.connectedToGateway) {
      void this.shell.refresh();
    }
  };

  private handleHostEvent(event: TaskfoldHostEvent) {
    if (event.type === "changes") {
      if (this.connectedToGateway) {
        void this.shell.refresh();
      }
      return;
    }
    this.syncConnectionState();
  }

  private syncAgentBridgeCapabilities() {
    const bridge = taskfoldHost().agentBridge;
    this.agentBridgeCapabilities = bridge
      ? {
          canDispatchSession: bridge.canDispatchSession,
          canUpdateContext: bridge.canUpdateContext,
        }
      : undefined;
  }

  private syncConnectionState() {
    const wasConnected = this.connectedToGateway;
    const isConnected = taskfoldHost().connected;
    this.connectedToGateway = isConnected;
    this.syncAgentBridgeCapabilities();
    if (isConnected && !wasConnected) {
      void this.shell.refresh();
    } else if (!isConnected && wasConnected) {
      // The host does not surface a disconnect reason string the way the old
      // self-managed WebSocket did; reuse the same "waiting on the Gateway"
      // copy `mutate()` already shows for the same underlying condition.
      this.state.error = i18n.t("taskfoldProject.connectionRequired");
    }
    this.requestUpdate();
  }

  /** 前端此刻读到的卡片 revision（拖拽、状态下拉这类即时操作用它做 CAS）。 */
  private cardRevision(id: string): number | undefined {
    return this.state.project?.cards.find((card) => card.id === id)?.revision;
  }

  /** 宿主声明支持卡片 CAS（`capabilities.cardRevisionCheck`）时才带 `expectedRevision`。 */
  private casParams(expectedRevision: number | undefined): { expectedRevision?: number } {
    return this.capabilities.cardRevisionCheck && expectedRevision !== undefined
      ? { expectedRevision }
      : {};
  }

  /** 把成功写盘返回的最新卡片同步进内存项目视图，供紧随其后的队列化操作读取最新 revision。 */
  private cacheWrittenCard(result: unknown): void {
    const project = this.state.project;
    const card = (result as { card?: TaskfoldCard } | undefined)?.card;
    if (!project || !card || typeof card.id !== "string" || typeof card.revision !== "number") {
      return;
    }
    const index = project.cards.findIndex((candidate) => candidate.id === card.id);
    if (index < 0) {
      return;
    }
    const existing = project.cards[index]!;
    const merged: TaskfoldCard = {
      ...existing,
      ...card,
      ...(card.displayId === undefined && existing.displayId !== undefined
        ? { displayId: existing.displayId }
        : {}),
    };
    const cards = [...project.cards];
    cards[index] = merged;
    this.state.project = { ...project, cards };
  }

  /**
   * 处理打开了卡片 CAS 的宿主返回的冲突结果（{@link TaskfoldCardWriteResult}）。
   */
  private async applyCardWriteResult(
    result: unknown,
    cardId: string,
    expectedRevision: number | undefined,
  ): Promise<TaskfoldCardWriteResult["conflict"]> {
    const { conflict, card } = (result ?? {}) as TaskfoldCardWriteResult & {
      card?: { id?: unknown; revision?: unknown };
    };
    if (conflict === "reloaded") {
      await this.cardDetail.handleWriteConflictReloaded(cardId);
      return conflict;
    }
    if (conflict === "cancelled") {
      return conflict;
    }
    this.cacheWrittenCard(result);
    const draft = this.state.cardDraft;
    if (
      !conflict &&
      draft?.cardId === cardId &&
      draft.baseRevision === expectedRevision &&
      card?.id === cardId &&
      typeof card.revision === "number"
    ) {
      draft.baseRevision = card.revision;
    }
    return conflict;
  }

  /**
   * 非 `cards.update` 类写入（评论、来源、问答、证据、流转、需求）在无其他人并发写时同步推进
   * 编辑草稿的 `baseRevision`，避免用户在打开描述编辑期间自己先发了一条评论再点保存时自我 CAS 冲突。
   */
  private syncCardDraftRevision(
    result: unknown,
    cardId: string,
    prevRevision: number | undefined,
  ): void {
    this.cacheWrittenCard(result);
    const draft = this.state.cardDraft;
    const card = (result as { card?: { id?: unknown; revision?: unknown } } | undefined)?.card;
    if (
      draft?.cardId === cardId &&
      prevRevision !== undefined &&
      draft.baseRevision === prevRevision &&
      card?.id === cardId &&
      typeof card.revision === "number" &&
      card.revision === prevRevision + 1
    ) {
      draft.baseRevision = card.revision;
    }
  }

  private mutate(
    action: () => Promise<string | void>,
    options: { closeModal?: boolean; queue?: boolean } = {},
  ): Promise<void> {
    if (!options.queue && (this.state.busy || this.queuedMutationCount > 0)) {
      return Promise.resolve();
    }
    if (!this.connectedToGateway) {
      this.state.error = i18n.t("taskfoldProject.connectionRequired");
      this.requestUpdate();
      return Promise.resolve();
    }
    this.queuedMutationCount += 1;
    this.state.busy = true;
    this.state.error = null;
    this.requestUpdate();
    const run = async () => {
      if (this.stopped) {
        return;
      }
      this.state.busy = true;
      this.state.error = null;
      this.requestUpdate();
      try {
        const deferredError = await action();
        if (options.closeModal !== false) {
          this.cardDetail.closeModal();
        }
        // 等同批次连续快速内联改动排空再全量 refresh，避免中间回拉覆盖或拖慢下一条修改。
        if (this.queuedMutationCount === 1) {
          await this.shell.refresh();
        }
        if (typeof deferredError === "string" && deferredError) {
          this.state.error = deferredError;
          this.requestUpdate();
        }
      } catch (error) {
        this.state.error = errorMessage(error);
        this.requestUpdate();
      } finally {
        this.queuedMutationCount = Math.max(0, this.queuedMutationCount - 1);
        if (this.queuedMutationCount === 0) {
          this.state.busy = false;
        }
        this.requestUpdate();
      }
    };
    const next = this.mutationQueue.then(run, run);
    this.mutationQueue = next.catch(() => {});
    return next;
  }

  private buildViewController(): TaskfoldProjectViewController {
    return {
      state: this.state,
      connected: this.connectedToGateway,
      executionEnabled: this.executionEnabled,
      cardEditingEnabled: this.capabilities.cardEditing,
      projectManagementEnabled: this.capabilities.projectManagement,
      documentsEnabled: this.capabilities.documents,
      openCardFileEnabled: this.capabilities.openCardFile,
      cardFlowEnabled: this.capabilities.cardFlow,
      agentBridgeCapabilities: this.agentBridgeCapabilities,
      locale: i18n.getLocale(),
      requestUpdate: () => this.requestUpdate(),
      refresh: () => void this.shell.refresh(),
      setLocale: (locale) => this.shell.setLocale(locale),
      selectProject: (id) => this.shell.selectProject(id),
      setScreen: (screen) => this.shell.setScreen(screen),
      openModal: (modal) => this.cardDetail.openModal(modal),
      closeModal: () => this.cardDetail.closeModal(),
      navigateCardDetail: (cardId) => this.cardDetail.navigateCardDetail(cardId),
      navigateCardDetailBack: () => this.cardDetail.navigateCardDetailBack(),
      requestCloseModal: () => this.cardDetail.requestCloseModal(),
      createProject: (data) => this.shell.createProject(data),
      updateProject: (data) => this.shell.updateProject(data),
      archiveProject: (archived) => void this.shell.archiveProject(archived),
      createCard: (data) => this.boardActions.createCard(data),
      cardImages: this.documents.getViewCardImages(),
      updateCardStatus: (id, status) => this.boardActions.updateCardStatus(id, status),
      updateCardAgent: (id, agentId) => this.boardActions.updateCardAgent(id, agentId),
      updateCardPriority: (id, priority) => this.boardActions.updateCardPriority(id, priority),
      updateCardTitle: (id, title) => this.boardActions.updateCardTitle(id, title),
      updateCardLabels: (id, labels) => this.boardActions.updateCardLabels(id, labels),
      addCardComment: (id, body, onSuccess) => this.cardDetail.addCardComment(id, body, onSuccess),
      blockCard: (id, reason) => this.boardActions.blockCard(id, reason),
      unblockCard: (id) => this.boardActions.unblockCard(id),
      promoteCard: (id) => this.boardActions.promoteCard(id),
      duplicateCard: (id) => this.boardActions.duplicateCard(id),
      deleteCard: (id) => void this.boardActions.deleteCard(id),
      archiveCard: (id, archived) => this.boardActions.archiveCard(id, archived),
      moveCardMilestone: (id, milestoneId, position) =>
        this.boardActions.moveCardMilestone(id, milestoneId, position),
      moveCardRequirement: (id, requirementId) =>
        this.boardActions.moveCardRequirement(id, requirementId),
      focusRequirement: (requirementId) => this.boardActions.focusRequirement(requirementId),
      clearRequirementFocus: () => this.boardActions.clearRequirementFocus(),
      saveBoardView: (data) => this.boardActions.saveBoardView(data),
      deleteBoardView: (viewId) => this.boardActions.deleteBoardView(viewId),
      moveCardProject: (id, boardId, milestoneId) =>
        this.boardActions.moveCardProject(id, boardId, milestoneId),
      updateBoardView: (boardView) => this.boardActions.updateBoardView(boardView),
      setGraphMode: (mode) => this.boardActions.setGraphMode(mode),
      setGraphZoom: (zoom) => this.boardActions.setGraphZoom(zoom),
      createGraphRelation: (source, target, type) =>
        this.boardActions.createGraphRelation(source, target, type),
      deleteGraphRelation: (source, target, type) =>
        this.boardActions.deleteGraphRelation(source, target, type),
      selectMoveCardProjectTarget: (cardId, boardId) =>
        this.boardActions.selectMoveCardProjectTarget(cardId, boardId),
      reorderProjects: (ids) => this.shell.reorderProjects(ids),
      reorderMilestones: (ids) => this.boardActions.reorderMilestones(ids),
      reorderDocuments: (ids) => this.documents.reorderDocuments(ids),
      openDocument: (id) => this.documents.openDocument(id),
      refreshDocument: () => this.documents.refreshDocument(),
      startDocumentEdit: () => this.documents.startDocumentEdit(),
      previewDocumentDraft: () => this.documents.previewDocumentDraft(),
      cancelDocumentEdit: () => this.documents.cancelDocumentEdit(),
      saveDocumentContent: () => this.documents.saveDocumentContent(),
      documentImages: this.documents.getViewDocumentImages(),
      saveMilestone: (data) => this.boardActions.saveMilestone(data),
      completeMilestone: (id) => void this.boardActions.completeMilestone(id),
      archiveMilestone: (id, archived) => void this.boardActions.archiveMilestone(id, archived),
      saveDocument: (data) => this.documents.saveDocument(data),
      hideDocument: (id, hidden) => this.documents.hideDocument(id, hidden),
      deleteDocument: (id) => void this.documents.deleteDocument(id),
      updateCardDelivery: (id, data, onSuccess) =>
        this.cardDetail.updateCardDelivery(id, data, onSuccess),
      beginDeliveryEdit: (id, revision) => this.cardDetail.beginDeliveryEdit(id, revision),
      startCardEdit: (id) => this.cardDetail.startCardEdit(id),
      cancelCardEdit: () => this.cardDetail.cancelCardEdit(),
      requestCancelCardEdit: () => this.cardDetail.requestCancelCardEdit(),
      saveCardEdit: () => this.cardDetail.saveCardEdit(),
      openCardFile: (id) => this.cardDetail.openCardFile(id),
      prepareCardExecution: (id) => this.cardDetail.prepareCardExecution(id),
      startCardExecution: (id) => this.cardDetail.startCardExecution(id),
      refreshCardExecution: (id) => this.cardDetail.refreshCardExecution(id),
      steerCardExecution: (id, message) => this.cardDetail.steerCardExecution(id, message),
      abortCardExecution: (id) => void this.cardDetail.abortCardExecution(id),
      createSourceReference: (id, data, onSuccess) =>
        this.cardDetail.createSourceReference(id, data, onSuccess),
      updateSourceReference: (id, data, onSuccess) =>
        this.cardDetail.updateSourceReference(id, data, onSuccess),
      deleteSourceReference: (id, sourceReferenceId) =>
        this.cardDetail.deleteSourceReference(id, sourceReferenceId),
      reorderSourceReferences: (id, sourceReferenceIds) =>
        this.cardDetail.reorderSourceReferences(id, sourceReferenceIds),
      addProof: (id, data, onSuccess) => this.cardDetail.addProof(id, data, onSuccess),
      deleteProof: (id, proofId) => this.cardDetail.deleteProof(id, proofId),
      addArtifact: (id, data, onSuccess) => this.cardDetail.addArtifact(id, data, onSuccess),
      deleteArtifact: (id, artifactId) => this.cardDetail.deleteArtifact(id, artifactId),
      answerQuestions: (id, answers) => this.cardDetail.answerQuestions(id, answers),
      withdrawQuestion: (id, questionId) => this.cardDetail.withdrawQuestion(id, questionId),
      dispatchCardToAgent: (cardId, options) =>
        void this.shell.dispatchCardToAgent(cardId, options),
      dispatchFeatureToAgent: (milestoneId, skill, target) =>
        void this.shell.dispatchFeatureToAgent(milestoneId, skill, target),
      dispatchFrontierToAgent: (target) => void this.shell.dispatchFrontierToAgent(target),
      refreshWorkflowEnv: () => void this.shell.refreshWorkflowEnv(),
      selectWorkflowRoute: (route) => this.shell.selectWorkflowRoute(route),
      selectWorkflowNode: (nodeId) => this.shell.selectWorkflowNode(nodeId),
      selectPstackRoute: (route) => this.shell.selectPstackRoute(route),
      selectPstackNode: (nodeId) => this.shell.selectPstackNode(nodeId),
      dispatchSkillToAgent: (skill, prompt, target) =>
        void this.shell.dispatchSkillToAgent(skill, prompt, target),
      openScratchFeatureDoc: (documentId) => this.shell.openScratchFeatureDoc(documentId),
      attachCardContext: (cardId) => void this.shell.attachCardContext(cardId),
      copyConversationLink: (conversationId) =>
        void this.shell.copyConversationLink(conversationId),
    };
  }

  render() {
    return html`${renderTaskfoldProjects(this.buildViewController())}`;
  }
}

// `packages/ui/src/index.ts`'s page `mount()` creates a `<taskfold-app>` element and
// appends it into the host-provided container, so this definition just needs
// to exist before that happens. Guarded because the host may keep the module
// registered across a mount/unmount cycle (page navigation away and back)
// while `customElements.define()` may only run once per tag name.
if (!customElements.get("taskfold-app")) {
  customElements.define("taskfold-app", TaskfoldProjectHost);
}
