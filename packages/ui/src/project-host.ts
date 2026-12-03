import { LitElement, html } from "lit";
import type {
  TaskfoldBoardSummary,
  TaskfoldBoardViewSettings,
  TaskfoldPriority,
  TaskfoldProjectDocument,
  TaskfoldProjectDocumentRead,
  TaskfoldProjectView,
  TaskfoldStatus,
  TaskfoldStatusDefinition,
} from "@taskfold/core/contract/index.js";
import type { TaskfoldStatusMigrationReport } from "@taskfold/core/status-migration.js";
import type { TaskfoldDeliveryReport } from "@taskfold/core/delivery-verify.js";
import {
  taskfoldHost,
  type TaskfoldCardWriteResult,
  type TaskfoldHostCapabilities,
  type TaskfoldHostEvent,
  type TaskfoldScreen,
} from "./host.ts";
import { i18n, type TaskfoldLocale } from "./i18n/index.ts";
import { createCardImageClient, createDocumentImageClient, isPendingImageRef } from "./lib/card-images.ts";
import { activeTaskfoldBoardView } from "@taskfold/core/board-view.js";
import {
  clearBoardViewFilter,
  createBoardView,
  projectBoardViewSettings,
  removeBoardView,
  updateBoardViewEntry,
} from "./pages/projects/board-views.ts";
import {
  createTaskfoldProjectUiState,
  renderTaskfoldProjects,
  shortConversationId,
  type TaskfoldCardDraftFields,
  type TaskfoldCardExecutionInspection,
  type TaskfoldCardExecutionPreparation,
  type TaskfoldProjectModal,
  type TaskfoldProjectUiState,
} from "./pages/projects/project-view.ts";
import "./host.css";

type ProjectListResponse = {
  projects: TaskfoldBoardSummary[];
};

type ProjectResponse = {
  project: TaskfoldProjectView;
};

type ProjectDocumentsResponse = {
  documents: TaskfoldProjectDocument[];
};

type ProjectDocumentReadResponse = {
  preview: TaskfoldProjectDocumentRead;
};

type ProjectDocumentWriteResponse = {
  preview: TaskfoldProjectDocumentRead;
};

type CardExecutionPreparationResponse = TaskfoldCardExecutionPreparation;

type CardExecutionInspectionResponse = TaskfoldCardExecutionInspection;

const VALID_TASKFOLD_SCREENS = new Set<TaskfoldScreen>([
  "overview",
  "board",
  "graph",
  "settings",
  "statuses",
  "documents",
  "trash",
]);

function resolveAllowedRouteScreen(
  screen: unknown,
  capabilities: TaskfoldHostCapabilities,
): TaskfoldScreen | undefined {
  if (typeof screen !== "string" || !VALID_TASKFOLD_SCREENS.has(screen as TaskfoldScreen)) {
    return undefined;
  }
  if (screen === "settings" && !capabilities.projectManagement) {
    return undefined;
  }
  if (screen === "documents" && !capabilities.documents) {
    return undefined;
  }
  return screen as TaskfoldScreen;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 沙箱内剪贴板权限受限时退回 execCommand
    }
  }
  if (typeof document === "undefined" || !document.body) {
    return false;
  }
  const textarea = document.createElement("textarea");
  textarea.className = "taskfold-project__clipboard-fallback";
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  document.body.append(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = typeof document.execCommand === "function" && document.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    textarea.remove();
  }
  return copied;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeProjectDocument(document: TaskfoldProjectDocument): TaskfoldProjectDocument {
  return {
    ...document,
    source: document.source ?? "project",
  };
}

function normalizeProjectDocumentRead(
  preview: TaskfoldProjectDocumentRead,
): TaskfoldProjectDocumentRead {
  return {
    ...preview,
    document: normalizeProjectDocument(preview.document),
  };
}

class TaskfoldProjectHost extends LitElement {
  /** 卡片图片（粘贴进 notes / 评论的截图）：上传、取图缓存、新建卡片时的暂存。 */
  private readonly cardImages = createCardImageClient((method, params) =>
    taskfoldHost().request(method, params),
  );
  /** 资料库文档里的图片：存在文档旁的 `<文档名>.assets/`。 */
  private readonly documentImages = createDocumentImageClient((method, params) =>
    taskfoldHost().request(method, params),
  );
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
  private refreshGeneration = 0;
  private deliveryGeneration = 0;
  private agentActionGeneration = 0;
  private pendingRouteCardId: string | null = null;
  private readonly cardSessionsGeneration = new Map<string, number>();
  private executionRefreshTimer: number | null = null;
  private unsubscribeI18n?: () => void;
  private unsubscribeHost?: () => void;
  private unsubscribeRoute?: () => void;
  private readonly state: TaskfoldProjectUiState = createTaskfoldProjectUiState();

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this.stopped = false;
    this.capabilities = { ...taskfoldHost().capabilities };
    this.syncAgentBridgeCapabilities();
    const route = taskfoldHost().route;
    if (route) {
      // 地址里带了项目 / 子页面 / 卡片时同步初始状态；不存在时在首次 refresh 后回落总览并清掉路由。
      this.applyRoute({ initial: true });
      this.unsubscribeRoute = route.subscribe(() => this.applyRoute());
    }
    this.executionEnabled = this.capabilities.execution;
    this.unsubscribeI18n = i18n.subscribe((locale) => {
      document.documentElement.lang = locale;
      this.requestUpdate();
    });
    document.documentElement.lang = i18n.getLocale();
    this.state.languageSwitching = true;
    void i18n
      .initialize(taskfoldHost().locale)
      .then((applied) => {
        if (!applied && !this.stopped) {
          this.state.languageError = i18n.t("taskfoldProject.languageChangeFailed");
        }
      })
      .finally(() => {
        if (!this.stopped) {
          this.state.languageSwitching = false;
          this.requestUpdate();
        }
      });
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
    // 宿主负责连接与变更感知（OpenClaw 实现里是共享 Gateway 连接 + `changes.wait`
    // 长轮询，见 `openclaw-host.ts`）。`subscribe()` 注册时不回调，初始连接状态由
    // 下面这一次显式调用同步。
    this.unsubscribeHost = taskfoldHost().subscribe((event) => this.handleHostEvent(event));
    this.syncConnectionState();
  }

  disconnectedCallback() {
    this.stopped = true;
    this.refreshGeneration += 1;
    this.agentActionGeneration += 1;
    this.pendingRouteCardId = null;
    this.clearExecutionRefreshTimer();
    this.unsubscribeI18n?.();
    this.unsubscribeI18n = undefined;
    this.unsubscribeHost?.();
    this.unsubscribeHost = undefined;
    this.unsubscribeRoute?.();
    this.unsubscribeRoute = undefined;
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    super.disconnectedCallback();
  }

  private readonly handleVisibilityChange = () => {
    if (document.visibilityState === "visible" && this.connectedToGateway) {
      void this.refresh();
    }
  };

  private setLocale(locale: TaskfoldLocale) {
    if (this.state.languageSwitching) {
      return;
    }
    this.state.languageSwitching = true;
    this.state.languageError = null;
    this.requestUpdate();
    void i18n
      .setLocale(locale)
      .then((applied) => {
        if (!applied && !this.stopped) {
          this.state.languageError = i18n.t("taskfoldProject.languageChangeFailed");
        }
      })
      .finally(() => {
        if (!this.stopped) {
          this.state.languageSwitching = false;
          this.requestUpdate();
        }
      });
  }

  private handleHostEvent(event: TaskfoldHostEvent) {
    if (event.type === "changes") {
      if (this.connectedToGateway) {
        void this.refresh();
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
      void this.refresh();
    } else if (!isConnected && wasConnected) {
      // The host does not surface a disconnect reason string the way the old
      // self-managed WebSocket did; reuse the same "waiting on the Gateway"
      // copy `mutate()` already shows for the same underlying condition.
      this.state.error = i18n.t("taskfoldProject.connectionRequired");
    }
    this.requestUpdate();
  }

  private async refresh() {
    if (!this.connectedToGateway) {
      return;
    }
    const generation = ++this.refreshGeneration;
    this.state.loading = true;
    this.state.error = null;
    this.requestUpdate();
    try {
      const list = await taskfoldHost().request<ProjectListResponse>("taskfold.projects.list", {
        includeArchived: true,
      });
      if (generation !== this.refreshGeneration) {
        return;
      }
      this.state.projects = list.projects;
      const selectedId = this.state.selectedProjectId;
      if (selectedId && !list.projects.some((project) => project.id === selectedId)) {
        this.pendingRouteCardId = null;
        this.state.selectedProjectId = null;
        this.state.project = null;
        this.resetProjectViewState();
        if (this.state.modal?.kind === "card-detail") {
          this.closeModal({ syncRoute: false });
        }
        this.clearExecutionState();
        this.state.screen = "overview";
        this.syncRoute();
      } else if (selectedId) {
        const project = await taskfoldHost().request<ProjectResponse>("taskfold.projects.get", {
          id: selectedId,
        });
        if (generation !== this.refreshGeneration) {
          return;
        }
        this.state.project = project.project;
        void this.refreshDelivery(selectedId);
        let openedFromRoute = false;
        if (this.pendingRouteCardId) {
          const wantedCardId = this.pendingRouteCardId;
          this.pendingRouteCardId = null;
          const targetCard = project.project.cards.find((card) => card.id === wantedCardId);
          if (targetCard) {
            this.openModal({ kind: "card-detail", cardId: targetCard.id }, { syncRoute: false });
            openedFromRoute = true;
          } else {
            taskfoldHost().route?.openCard?.(undefined);
          }
        }
        if (!openedFromRoute && this.state.modal?.kind === "card-detail") {
          const activeCardId = this.state.modal.cardId;
          if (project.project.cards.some((card) => card.id === activeCardId)) {
            void this.loadCardSessions(activeCardId);
          } else {
            this.closeModal();
          }
        }
        if (this.state.screen === "documents") {
          const documents = await taskfoldHost().request<ProjectDocumentsResponse>(
            "taskfold.projects.documents.list",
            {
              boardId: selectedId,
              includeHidden: true,
            },
          );
          if (generation !== this.refreshGeneration) {
            return;
          }
          this.state.documents = documents.documents.map(normalizeProjectDocument);
          if (
            this.state.selectedDocumentId &&
            !documents.documents.some((document) => document.id === this.state.selectedDocumentId)
          ) {
            this.state.selectedDocumentId = null;
            this.state.documentPreview = null;
            this.state.documentPreviewError = null;
            this.state.documentEditing = false;
            this.state.documentDraft = null;
          }
        }
      }
      this.state.loaded = true;
    } catch (error) {
      if (generation === this.refreshGeneration) {
        this.state.error = errorMessage(error);
      }
    } finally {
      if (generation === this.refreshGeneration) {
        this.state.loading = false;
        this.requestUpdate();
      }
    }
  }

  /**
   * 交付核对（card-90）：不阻塞看板刷新，只保留最新一次请求的结果；失败只清空徽标，不弹错误条
   * （没有 git、项目没绑仓库都是正常情况）。
   */
  private async refreshDelivery(boardId: string) {
    const generation = ++this.deliveryGeneration;
    try {
      const result = await taskfoldHost().request<{ report: TaskfoldDeliveryReport }>(
        "taskfold.projects.delivery.verify",
        { boardId },
      );
      if (generation !== this.deliveryGeneration || this.state.selectedProjectId !== boardId) {
        return;
      }
      this.state.delivery = { boardId, report: result.report };
    } catch {
      if (generation !== this.deliveryGeneration) {
        return;
      }
      this.state.delivery = null;
    }
    this.requestUpdate();
  }

  /** 把当前项目、子页面及卡片详情状态写进宿主路由（总览页没有项目）。 */
  private syncRoute() {
    const route = taskfoldHost().route;
    if (!route) {
      return;
    }
    const projectId =
      this.state.screen === "overview" ? undefined : (this.state.selectedProjectId ?? undefined);
    route.setProject(projectId);
    route.setScreen?.(this.state.screen);
    route.openCard?.(
      this.state.modal?.kind === "card-detail" ? this.state.modal.cardId : undefined,
    );
  }

  private resetProjectViewState() {
    // 聚焦与文档/状态草稿是上一个项目的会话态，切项目就撤掉（目标卡在新项目里可能根本不存在）。
    this.state.focusRequirementId = null;
    this.state.documents = [];
    this.state.selectedDocumentId = null;
    this.state.documentPreview = null;
    this.state.documentPreviewError = null;
    this.state.documentEditing = false;
    this.state.documentDraft = null;
    this.state.statusDraft = null;
    this.state.statusError = null;
    this.state.statusMigration = null;
  }

  /** 地址被外部改动（或首次挂载初始化）：让界面跟上宿主路由。 */
  private applyRoute(options: { initial?: boolean } = {}) {
    const route = taskfoldHost().route;
    if (!route) {
      return;
    }
    const initial = options.initial === true;
    const wantedProjectId = route.projectId;
    const requestedScreen = resolveAllowedRouteScreen(route.screen, this.capabilities);
    const wantedCardId =
      typeof route.cardId === "string" && route.cardId.trim() ? route.cardId.trim() : undefined;

    if (!wantedProjectId) {
      this.pendingRouteCardId = null;
      if (this.state.modal?.kind === "card-detail") {
        this.closeModal({ syncRoute: false });
      }
      if (!initial) {
        this.setScreen("overview", { syncRoute: false });
      } else {
        this.state.selectedProjectId = null;
        this.state.screen = "overview";
      }
      return;
    }

    const previousScreen = this.state.screen;
    const projectChanged = wantedProjectId !== this.state.selectedProjectId;
    const targetScreen: TaskfoldScreen =
      requestedScreen ??
      (projectChanged || previousScreen === "overview" ? "board" : previousScreen);
    const screenChanged = targetScreen !== previousScreen;

    if (projectChanged) {
      if (this.state.modal) {
        this.closeModal({ syncRoute: false });
      }
      this.state.selectedProjectId = wantedProjectId;
      this.state.screen = targetScreen;
      this.resetProjectViewState();
    } else if (screenChanged) {
      this.state.screen = targetScreen;
    }

    let shouldRefresh =
      !initial &&
      (projectChanged ||
        this.state.project?.board.id !== wantedProjectId ||
        (screenChanged && (targetScreen === "documents" || previousScreen === "overview")));

    if (wantedCardId) {
      const loadedSameProject =
        !initial && !projectChanged && this.state.project?.board.id === wantedProjectId;
      const cardExists =
        loadedSameProject &&
        this.state.project!.cards.some((candidate) => candidate.id === wantedCardId);
      if (cardExists) {
        this.pendingRouteCardId = null;
        if (this.state.modal?.kind !== "card-detail" || this.state.modal.cardId !== wantedCardId) {
          this.openModal({ kind: "card-detail", cardId: wantedCardId }, { syncRoute: false });
        }
      } else {
        this.pendingRouteCardId = wantedCardId;
        if (!initial) {
          shouldRefresh = true;
        }
      }
    } else {
      this.pendingRouteCardId = null;
      if (!initial && this.state.modal?.kind === "card-detail") {
        this.closeModal({ syncRoute: false });
      }
    }

    if (shouldRefresh && this.connectedToGateway) {
      void this.refresh();
    } else if (!initial) {
      this.requestUpdate();
    }
  }

  private selectProject(id: string, options: { syncRoute?: boolean } = {}) {
    if (this.state.modal) {
      this.closeModal({ syncRoute: options.syncRoute });
    }
    this.pendingRouteCardId = null;
    this.state.selectedProjectId = id;
    this.state.screen = "board";
    this.resetProjectViewState();
    if (options.syncRoute !== false) {
      this.syncRoute();
    }
    void this.refresh();
  }

  private setScreen(screen: TaskfoldProjectUiState["screen"], options: { syncRoute?: boolean } = {}) {
    if (
      (screen === "settings" && !this.capabilities.projectManagement) ||
      (screen === "documents" && !this.capabilities.documents)
    ) {
      return;
    }
    if (screen !== "overview" && !this.state.selectedProjectId) {
      this.state.screen = "overview";
      if (options.syncRoute !== false) {
        this.syncRoute();
      }
      this.requestUpdate();
      return;
    }
    this.state.screen = screen;
    if (options.syncRoute !== false) {
      this.syncRoute();
    }
    if (screen === "documents") {
      void this.refresh();
    } else {
      this.requestUpdate();
    }
  }

  private openModal(modal: TaskfoldProjectModal, options: { syncRoute?: boolean } = {}) {
    this.clearExecutionRefreshTimer();
    this.clearCardEditState();
    this.clearAgentActionState();
    this.state.modal = modal;
    if (options.syncRoute !== false) {
      taskfoldHost().route?.openCard?.(modal.kind === "card-detail" ? modal.cardId : undefined);
    }
    this.requestUpdate();
    if (modal.kind === "card-detail") {
      void this.refreshCardExecution(modal.cardId);
      void this.loadCardSessions(modal.cardId);
    }
  }

  private closeModal(options: { syncRoute?: boolean } = {}) {
    this.clearExecutionRefreshTimer();
    this.clearCardEditState();
    this.clearAgentActionState();
    this.state.modal = null;
    if (options.syncRoute !== false) {
      taskfoldHost().route?.openCard?.(undefined);
    }
    this.requestUpdate();
  }

  private clearCardEditState() {
    this.state.cardDraft = null;
    this.state.cardDraftError = null;
    this.state.deliveryBaseRevision = null;
    this.state.cardActivityTab = "comments";
    this.state.cardMenuOpen = false;
  }

  private clearAgentActionState() {
    this.agentActionGeneration += 1;
    this.state.agentActionBusy = false;
    this.state.agentActionFeedback = null;
    this.state.agentActionError = null;
  }

  private async loadCardSessions(cardId: string): Promise<void> {
    const bridge = taskfoldHost().agentBridge;
    if (!bridge || !this.connectedToGateway || this.stopped) {
      return;
    }
    const generation = (this.cardSessionsGeneration.get(cardId) ?? 0) + 1;
    this.cardSessionsGeneration.set(cardId, generation);
    try {
      const sessions = await bridge.listCardSessions(cardId);
      if (this.stopped || this.cardSessionsGeneration.get(cardId) !== generation) {
        return;
      }
      this.state.cardSessionsByCardId = {
        ...this.state.cardSessionsByCardId,
        [cardId]: sessions,
      };
      this.requestUpdate();
    } catch {
      // 会话列表加载失败不阻断卡片详情弹窗打开
    }
  }

  private async dispatchCardToAgent(cardId: string): Promise<void> {
    const bridge = taskfoldHost().agentBridge;
    if (!bridge || this.state.agentActionBusy) {
      return;
    }
    if (!this.connectedToGateway) {
      this.state.agentActionError = i18n.t("taskfoldProject.connectionRequired");
      this.state.agentActionFeedback = null;
      this.requestUpdate();
      return;
    }
    const generation = ++this.agentActionGeneration;
    this.state.agentActionBusy = true;
    this.state.agentActionFeedback = null;
    this.state.agentActionError = null;
    this.requestUpdate();
    try {
      const result = await bridge.dispatchCard(cardId);
      if (result.conversationId) {
        await this.loadCardSessions(cardId);
      }
      if (this.stopped || this.agentActionGeneration !== generation) {
        return;
      }
      if (result.mode === "clipboard") {
        this.state.agentActionFeedback = i18n.t("taskfoldProject.agentBridge.promptCopied");
      } else if (result.conversationId) {
        this.state.agentActionFeedback = i18n.t("taskfoldProject.agentBridge.dispatchedWithId", {
          id: shortConversationId(result.conversationId),
        });
      } else {
        this.state.agentActionFeedback = i18n.t("taskfoldProject.agentBridge.dispatched");
      }
    } catch (error) {
      if (!this.stopped && this.agentActionGeneration === generation) {
        this.state.agentActionError = errorMessage(error);
      }
    } finally {
      if (!this.stopped && this.agentActionGeneration === generation) {
        this.state.agentActionBusy = false;
        this.requestUpdate();
      }
    }
  }

  private async attachCardContext(cardId: string): Promise<void> {
    const bridge = taskfoldHost().agentBridge;
    if (!bridge || this.state.agentActionBusy) {
      return;
    }
    if (!this.connectedToGateway) {
      this.state.agentActionError = i18n.t("taskfoldProject.connectionRequired");
      this.state.agentActionFeedback = null;
      this.requestUpdate();
      return;
    }
    const generation = ++this.agentActionGeneration;
    this.state.agentActionBusy = true;
    this.state.agentActionFeedback = null;
    this.state.agentActionError = null;
    this.requestUpdate();
    try {
      await bridge.attachCardContext(cardId);
      if (!this.stopped && this.agentActionGeneration === generation) {
        this.state.agentActionFeedback = i18n.t("taskfoldProject.agentBridge.contextAttached");
      }
    } catch (error) {
      if (!this.stopped && this.agentActionGeneration === generation) {
        this.state.agentActionError = errorMessage(error);
      }
    } finally {
      if (!this.stopped && this.agentActionGeneration === generation) {
        this.state.agentActionBusy = false;
        this.requestUpdate();
      }
    }
  }

  private async copyConversationLink(conversationId: string): Promise<void> {
    const link = `[对话](conversation://${conversationId})`;
    const generation = ++this.agentActionGeneration;
    const copied = await copyTextToClipboard(link);
    if (this.stopped || this.agentActionGeneration !== generation) {
      return;
    }
    if (copied) {
      this.state.agentActionFeedback = i18n.t("taskfoldProject.agentBridge.linkCopied", { link });
      this.state.agentActionError = null;
    } else {
      this.state.agentActionError = i18n.t("taskfoldProject.agentBridge.linkCopyFailed", { link });
      this.state.agentActionFeedback = null;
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

  /**
   * 处理打开了卡片 CAS 的宿主返回的冲突结果（{@link TaskfoldCardWriteResult}）。`reloaded`：丢掉
   * 这张卡的全部本地修改——编辑草稿、交付事实表单里还没提交的输入（关掉再重开卡片详情，表单
   * 整个重建）。`cancelled`：什么都没写，草稿与交付事实的基准 revision 原样保留，可以再提交。
   * 一次写成且草稿正基于这次写入前的 revision 时，把草稿的基准挪到新 revision：这是自己的写入，
   * 不应让之后保存草稿时和自己冲突。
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
      this.clearCardEditState();
      const modal = this.state.modal;
      if (modal?.kind === "card-detail" && modal.cardId === cardId) {
        this.state.modal = null;
        this.requestUpdate();
        await this.updateComplete;
        this.state.modal = modal;
      }
      return conflict;
    }
    if (conflict === "cancelled") {
      return conflict;
    }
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

  private clearExecutionRefreshTimer() {
    if (this.executionRefreshTimer !== null) {
      window.clearTimeout(this.executionRefreshTimer);
      this.executionRefreshTimer = null;
    }
  }

  private clearExecutionState() {
    this.clearExecutionRefreshTimer();
    this.state.executionPreparationCardId = null;
    this.state.executionPreparation = null;
    this.state.executionPreparationLoading = false;
    this.state.executionPreparationError = null;
    this.state.executionInspectionCardId = null;
    this.state.executionInspection = null;
    this.state.executionInspectionLoading = false;
    this.state.executionInspectionError = null;
  }

  private scheduleExecutionRefresh(cardId: string) {
    this.clearExecutionRefreshTimer();
    if (
      this.stopped ||
      !this.connectedToGateway ||
      this.state.modal?.kind !== "card-detail" ||
      this.state.modal.cardId !== cardId
    ) {
      return;
    }
    this.executionRefreshTimer = window.setTimeout(() => {
      this.executionRefreshTimer = null;
      void this.refreshCardExecution(cardId);
    }, 3_000);
  }

  private async mutate(action: () => Promise<void>, options: { closeModal?: boolean } = {}) {
    if (this.state.busy) {
      return;
    }
    if (!this.connectedToGateway) {
      this.state.error = i18n.t("taskfoldProject.connectionRequired");
      this.requestUpdate();
      return;
    }
    this.state.busy = true;
    this.state.error = null;
    this.requestUpdate();
    try {
      await action();
      if (options.closeModal !== false) {
        this.closeModal();
      }
      await this.refresh();
    } catch (error) {
      this.state.error = errorMessage(error);
      this.requestUpdate();
    } finally {
      this.state.busy = false;
      this.requestUpdate();
    }
  }

  private createProject(data: Record<string, string>) {
    void this.mutate(async () => {
      const projectMode = data.projectMode === "existing" ? "existing" : "new";
      const workspacePath = data.workspacePath?.trim();
      if (projectMode === "existing" && !workspacePath) {
        throw new Error(i18n.t("taskfoldProject.existingWorkspaceRequired"));
      }
      const response = await taskfoldHost().request<ProjectResponse>("taskfold.projects.create", {
        id: data.id,
        name: data.name,
        projectMode,
        ...(projectMode === "existing"
          ? { defaultWorkspace: { kind: "dir", path: workspacePath } }
          : {}),
      });
      this.state.selectedProjectId = response.project.board.id;
      this.state.screen = "board";
      this.syncRoute();
    });
  }

  private updateProject(data: Record<string, string>) {
    const project = this.state.project;
    if (!project) {
      return;
    }
    void this.mutate(async () => {
      const workspacePath = data.workspacePath?.trim();
      await taskfoldHost().request("taskfold.projects.update", {
        id: project.board.id,
        name: data.name,
        version: data.version,
        currentObjective: data.currentObjective,
        coreValue: data.coreValue,
        sourceOfTruth: data.sourceOfTruth,
        repositoryUrl: data.repositoryUrl,
        planningPath: data.planningPath,
        homepageUrl: data.homepageUrl,
        ...(workspacePath
          ? { defaultWorkspace: { kind: "dir", path: workspacePath } }
          : {}),
      });
    }, { closeModal: false });
  }

  private async archiveProject(archived: boolean) {
    const project = this.state.project;
    if (!project) {
      return;
    }
    if (
      archived &&
      !(await taskfoldHost().confirm(
        i18n.t("taskfoldProject.archiveProjectConfirm"),
      ))
    ) {
      return;
    }
    void this.mutate(async () => {
      await taskfoldHost().request(
        archived ? "taskfold.projects.archive" : "taskfold.projects.restore",
        { id: project.board.id },
      );
    }, { closeModal: false });
  }

  private createCard(data: Record<string, string>) {
    const project = this.state.project;
    if (!project) {
      return;
    }
    const relatedCardId = data.relatedCardId || undefined;
    const relation = relatedCardId ? data.relation : "";
    void this.mutate(async () => {
      // 新建时还没有卡 id，粘贴的图片先暂存在内存里（`pending:<n>`）：卡创建好之后再上传、换成真实引用。
      const notes = data.notes ?? "";
      const hasPendingImages = this.cardImages.hasPending(notes);
      const response = await taskfoldHost().request<{ card: { id: string } }>("taskfold.cards.create", {
        boardId: project.board.id,
        title: data.title,
        notes: hasPendingImages ? this.cardImages.stripPending(notes) : notes,
        status: data.status,
        priority: data.priority,
        agentId: data.agentId,
        ...(data.milestoneId ? { milestoneId: data.milestoneId } : {}),
        ...(data.requirementId ? { requirementId: data.requirementId } : {}),
        ...(data.cardKind === "requirement" ? { kind: "requirement" } : {}),
        ...(relation === "follows" ? { parents: [relatedCardId] } : {}),
      });
      if (relatedCardId && (relation === "precedes" || relation === "blocks" || relation === "relates_to")) {
        await taskfoldHost().request("taskfold.cards.relation.create", {
          id: response.card.id,
          target: relatedCardId,
          type: relation === "precedes" ? "parent" : relation,
        });
      }
      if (hasPendingImages) {
        try {
          const withImages = await this.cardImages.flushPending(response.card.id, notes);
          await taskfoldHost().request("taskfold.cards.update", { id: response.card.id, notes: withImages });
        } catch (error) {
          // 卡已经建好，只是图没传上去：留在弹窗之外，把原因告诉用户。
          throw new Error(i18n.t("taskfoldProject.cardCreatedImagesFailed", { message: errorMessage(error) }));
        } finally {
          this.cardImages.clearPending();
        }
      }
    });
  }

  private updateCardStatus(id: string, status: TaskfoldStatus) {
    const expectedRevision = this.cardRevision(id);
    void this.mutate(async () => {
      const result = await taskfoldHost().request("taskfold.cards.move", {
        id,
        status,
        ...this.casParams(expectedRevision),
      });
      await this.applyCardWriteResult(result, id, expectedRevision);
    }, { closeModal: false });
  }

  /** 负责人视图里把卡片拖到别的列：空串表示清空负责人。 */
  private updateCardAgent(id: string, agentId: string) {
    const expectedRevision = this.cardRevision(id);
    void this.mutate(async () => {
      const result = await taskfoldHost().request("taskfold.cards.update", {
        id,
        agentId,
        ...this.casParams(expectedRevision),
      });
      await this.applyCardWriteResult(result, id, expectedRevision);
    }, { closeModal: false });
  }

  private updateCardTitle(id: string, title: string) {
    const next = title.trim();
    if (next) this.patchCard(id, { title: next });
  }

  private updateCardPriority(id: string, priority: TaskfoldPriority) {
    this.patchCard(id, { priority });
  }

  private updateCardLabels(id: string, labels: string[]) {
    this.patchCard(id, { labels });
  }

  /** 详情右栏的就地改属性：只发改动的字段，带前端读到的 revision 做 CAS。 */
  private patchCard(id: string, patch: Record<string, unknown>) {
    const expectedRevision = this.cardRevision(id);
    void this.mutate(async () => {
      const result = await taskfoldHost().request("taskfold.cards.update", {
        id,
        ...patch,
        ...this.casParams(expectedRevision),
      });
      await this.applyCardWriteResult(result, id, expectedRevision);
    }, { closeModal: false });
  }

  private addCardComment(id: string, body: string) {
    const text = body.trim();
    if (!text) {
      return;
    }
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.comment", { id, body: text });
    }, { closeModal: false });
  }

  /** 标记阻塞（能力开关 `cardFlow`）：卡留在原状态，只打标记并记原因。 */
  private blockCard(id: string, reason: string) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.block", { id, reason: reason.trim() || undefined });
    }, { closeModal: false });
  }

  private unblockCard(id: string) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.unblock", { id });
    }, { closeModal: false });
  }

  /** 加入派发队列：人工批准 agent 来领这张卡。 */
  private promoteCard(id: string) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.promote", { id });
    }, { closeModal: false });
  }

  private statusBoardId(): string | undefined {
    return this.state.project?.board.id;
  }

  /** 保存状态设置页里改好的整份状态集；成功后丢掉草稿。 */
  private saveStatuses(statuses: TaskfoldStatusDefinition[]) {
    const boardId = this.statusBoardId();
    if (!boardId) {
      return;
    }
    this.state.statusError = null;
    void this.mutate(async () => {
      try {
        await taskfoldHost().request("taskfold.statuses.save", { boardId, statuses });
      } catch (error) {
        this.state.statusError = errorMessage(error);
        throw error;
      }
      this.state.statusDraft = null;
      this.state.statusMigration = null;
    }, { closeModal: false });
  }

  /** 删除一个状态：用它的卡先移到 `moveCardsTo`（没有卡在用就不需要）；移卡与删除在后端一起做。 */
  private deleteStatus(id: string, moveCardsTo?: string) {
    const boardId = this.statusBoardId();
    if (!boardId) {
      return;
    }
    this.state.statusError = null;
    void this.mutate(async () => {
      try {
        const cardsUsing = this.state.project?.cards.filter((card) => card.status === id).length ?? 0;
        if (cardsUsing > 0 && !moveCardsTo) {
          throw new Error(i18n.t("taskfoldProject.statusSettings.pickTarget"));
        }
        await taskfoldHost().request("taskfold.statuses.delete", {
          boardId,
          id,
          ...(moveCardsTo ? { moveCardsTo } : {}),
        });
      } catch (error) {
        this.state.statusError = errorMessage(error);
        throw error;
      }
      this.state.statusDraft = null;
      this.state.statusMigration = null;
    });
  }

  /** 迁移预览（dry-run）：不写任何东西，只告诉用户会改什么。 */
  private previewStatusMigration() {
    const boardId = this.statusBoardId();
    if (!boardId) {
      return;
    }
    this.state.statusError = null;
    void this.mutate(async () => {
      try {
        this.state.statusMigration = await taskfoldHost().request<TaskfoldStatusMigrationReport>(
          "taskfold.statuses.migrate",
          { boardId, dryRun: true },
        );
      } catch (error) {
        this.state.statusError = errorMessage(error);
        throw error;
      }
    }, { closeModal: false });
  }

  private migrateStatuses() {
    const boardId = this.statusBoardId();
    if (!boardId) {
      return;
    }
    this.state.statusError = null;
    void this.mutate(async () => {
      try {
        await taskfoldHost().request("taskfold.statuses.migrate", { boardId });
      } catch (error) {
        this.state.statusError = errorMessage(error);
        throw error;
      }
      this.state.statusDraft = null;
      this.state.statusMigration = null;
    }, { closeModal: false });
  }

  /** 复制：同项目新建一张卡，带走备注、优先级、负责人、标签、里程碑；状态回到项目默认的未开始状态。 */
  private duplicateCard(id: string) {
    const project = this.state.project;
    const card = project?.cards.find((candidate) => candidate.id === id);
    if (!project || !card) {
      return;
    }
    void this.mutate(async () => {
      const response = await taskfoldHost().request<{ card: { id: string } }>("taskfold.cards.create", {
        boardId: project.board.id,
        title: i18n.t("taskfoldProject.duplicateTitle", { title: card.title }),
        notes: card.notes,
        // 副本一律从项目默认的未开始状态开始，不带原卡的状态与标记。
        priority: card.priority,
        agentId: card.agentId,
        labels: card.labels,
        ...(card.milestoneId ? { milestoneId: card.milestoneId } : {}),
      });
      // 备注里的图片引用指向原卡的文件夹，原卡一删就裂：把图拷到新卡，引用改成新卡的。
      if (card.notes) {
        const notes = await this.cardImages.copyImages(card.id, response.card.id, card.notes);
        if (notes !== card.notes) {
          await taskfoldHost().request("taskfold.cards.update", { id: response.card.id, notes });
        }
      }
      this.openModal({ kind: "card-detail", cardId: response.card.id });
    }, { closeModal: false });
  }

  private async deleteCard(id: string) {
    const card = this.state.project?.cards.find((candidate) => candidate.id === id);
    if (!card) {
      return;
    }
    if (!(await taskfoldHost().confirm(i18n.t("taskfoldProject.deleteCardConfirm", { title: card.title })))) {
      return;
    }
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.delete", { id });
    });
  }

  private archiveCard(id: string, archived: boolean) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.archive", { id, archived });
    }, { closeModal: false });
  }

  private moveCardMilestone(id: string, milestoneId?: string, position?: number) {
    const project = this.state.project;
    if (project?.board.archivedAt) {
      return;
    }
    const expectedRevision = this.cardRevision(id);
    void this.mutate(async () => {
      const result = await taskfoldHost().request("taskfold.cards.moveMilestone", {
        id,
        ...(milestoneId ? { milestoneId } : {}),
        ...(position !== undefined ? { position } : {}),
        ...this.casParams(expectedRevision),
      });
      await this.applyCardWriteResult(result, id, expectedRevision);
    }, { closeModal: false });
  }

  private moveCardRequirement(id: string, requirementId?: string) {
    const project = this.state.project;
    if (project?.board.archivedAt) {
      return;
    }
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.requirement.set", {
        id,
        ...(requirementId ? { requirementId } : {}),
      });
    }, { closeModal: false });
  }

  /**
   * 聚焦某个需求子树 / 退出聚焦（需求/24 §四 P4，「子看板」的轻形态）：纯会话态，不写 `boardView`、
   * 不发给宿主；从详情或列菜单里点，顺手关掉弹窗并切到看板。
   */
  private focusRequirement(requirementId?: string) {
    this.closeModal();
    this.state.focusRequirementId = requirementId ?? null;
    if (requirementId) {
      this.state.screen = "board";
    }
    this.requestUpdate();
  }

  /**
   * 「显示全部」：撤掉会话聚焦，并把当前视图的过滤也清掉。只清会话态的话，视图自身的过滤还在，
   * 用户会觉得按钮没生效。过滤是偏好数据（不动卡片），改了随视图一起存。
   */
  private clearRequirementFocus() {
    this.state.focusRequirementId = null;
    const project = this.state.project;
    if (project) {
      const settings = projectBoardViewSettings(project.board);
      const active = activeTaskfoldBoardView(settings);
      if (active.filter) {
        this.updateBoardView(clearBoardViewFilter(settings, active.id));
      }
    }
    this.requestUpdate();
  }

  /** 视图表单（新建 / 改当前视图）：名字与「只看某需求子树」整体覆盖，提交后成为当前视图。 */
  private saveBoardView(data: Record<string, string>) {
    const project = this.state.project;
    if (!project) {
      return;
    }
    const settings = projectBoardViewSettings(project.board);
    const patch = { name: data.name ?? "", requirementId: data.requirementId ?? "" };
    const viewId = data.viewId?.trim();
    const next = viewId ? updateBoardViewEntry(settings, viewId, patch) : createBoardView(settings, patch).settings;
    this.updateBoardView(next);
    this.closeModal();
  }

  /** 删一个视图；只剩一个视图时不动（界面也会把删除按钮藏起来）。 */
  private deleteBoardView(viewId: string) {
    const project = this.state.project;
    if (!project) {
      return;
    }
    const next = removeBoardView(projectBoardViewSettings(project.board), viewId);
    if (next) {
      this.updateBoardView(next);
    }
    this.closeModal();
  }

  private updateBoardView(boardView: TaskfoldBoardViewSettings) {
    const project = this.state.project;
    if (!project || project.board.archivedAt) {
      return;
    }
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.projects.boardView.update", {
        id: project.board.id,
        boardView,
      });
    }, { closeModal: false });
  }

  private setGraphMode(mode: TaskfoldProjectUiState["graphMode"]) {
    this.state.graphMode = mode;
    this.requestUpdate();
  }

  private setGraphZoom(zoom: number) {
    this.state.graphZoom = Math.min(1.5, Math.max(0.7, Math.round(zoom * 10) / 10));
    this.requestUpdate();
  }

  private createGraphRelation(source: string, target: string, type: "parent" | "blocks" | "relates_to") {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.relation.create", { id: source, target, type });
    }, { closeModal: false });
  }

  private deleteGraphRelation(source: string, target: string, type: "parent" | "blocks" | "relates_to") {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.relation.delete", { id: source, target, type });
    }, { closeModal: false });
  }

  private moveCardProject(id: string, boardId: string, milestoneId: string) {
    const target = this.state.projects.find((project) => project.id === boardId);
    if (!target || !milestoneId) {
      return;
    }
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.moveProject", { id, boardId, milestoneId });
    });
  }

  private selectMoveCardProjectTarget(cardId: string, boardId: string) {
    if (!boardId) {
      this.state.modal = { kind: "move-project", cardId };
      this.requestUpdate();
      return;
    }
    this.state.modal = { kind: "move-project", cardId, boardId };
    this.state.busy = true;
    this.state.error = null;
    this.requestUpdate();
    void taskfoldHost()
      .request<ProjectResponse>("taskfold.projects.get", { id: boardId })
      .then((response) => {
        const modal = this.state.modal;
        if (
          modal?.kind === "move-project" &&
          modal.cardId === cardId &&
          modal.boardId === boardId
        ) {
          this.state.modal = { ...modal, targetProject: response.project };
        }
      })
      .catch((error) => {
        this.state.error = errorMessage(error);
      })
      .finally(() => {
        this.state.busy = false;
        this.requestUpdate();
      });
  }

  private reorderProjects(ids: string[]) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.projects.reorder", { ids });
    }, { closeModal: false });
  }

  private reorderMilestones(milestoneIds: string[]) {
    const project = this.state.project;
    if (!project || project.board.archivedAt) {
      return;
    }
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.projects.milestones.reorder", {
        boardId: project.board.id,
        milestoneIds,
      });
    }, { closeModal: false });
  }

  private reorderDocuments(documentIds: string[]) {
    const project = this.state.project;
    if (!project) {
      return;
    }
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.projects.documents.reorder", {
        boardId: project.board.id,
        documentIds,
      });
    }, { closeModal: false });
  }

  private openDocument(id: string) {
    void this.readDocument(id);
  }

  private refreshDocument() {
    if (this.state.selectedDocumentId) {
      void this.readDocument(this.state.selectedDocumentId);
    }
  }

  private startDocumentEdit() {
    const document = this.state.documents.find(
      (candidate) => candidate.id === this.state.selectedDocumentId,
    );
    const preview = this.state.documentPreview;
    if (
      !document ||
      !preview ||
      preview.document.id !== document.id ||
      (document.type !== "markdown" && !(document.type === "path" && preview.source === "path"))
    ) {
      return;
    }
    this.state.documentDraft ??= preview.content;
    this.state.documentEditing = true;
    this.state.documentPreviewError = null;
    this.requestUpdate();
  }

  private previewDocumentDraft() {
    if (this.state.documentDraft === null) {
      return;
    }
    this.state.documentEditing = false;
    this.requestUpdate();
  }

  private cancelDocumentEdit() {
    this.state.documentEditing = false;
    this.state.documentDraft = null;
    this.state.documentPreviewError = null;
    this.requestUpdate();
  }

  private saveDocumentContent() {
    const document = this.state.documents.find(
      (candidate) => candidate.id === this.state.selectedDocumentId,
    );
    const preview = this.state.documentPreview;
    const content = this.state.documentDraft;
    if (
      this.state.busy ||
      !document ||
      !preview ||
      preview.document.id !== document.id ||
      content === null
    ) {
      return;
    }
    if (!this.connectedToGateway) {
      this.state.documentPreviewError = i18n.t("taskfoldProject.connectionRequired");
      this.requestUpdate();
      return;
    }
    this.state.busy = true;
    this.state.documentPreviewError = null;
    this.requestUpdate();
    void taskfoldHost()
      .request<ProjectDocumentWriteResponse>("taskfold.projects.documents.write", {
        id: document.id,
        content,
        expectedRevision: preview.revision,
      })
      .then((response) => {
        if (this.state.selectedDocumentId !== document.id) {
          return;
        }
        this.state.documents = this.state.documents.map((candidate) =>
          candidate.id === document.id
            ? normalizeProjectDocument(response.preview.document)
            : candidate,
        );
        this.state.documentPreview = normalizeProjectDocumentRead(response.preview);
        this.state.documentEditing = false;
        this.state.documentDraft = null;
      })
      .catch((error) => {
        if (this.state.selectedDocumentId === document.id) {
          this.state.documentPreviewError = errorMessage(error);
        }
      })
      .finally(() => {
        this.state.busy = false;
        this.requestUpdate();
      });
  }

  private async readDocument(id: string) {
    if (this.state.documentPreviewLoading) {
      return;
    }
    const selectionChanged = this.state.selectedDocumentId !== id;
    this.state.selectedDocumentId = id;
    this.state.documentPreview = null;
    this.state.documentPreviewError = null;
    if (selectionChanged) {
      this.state.documentEditing = false;
      this.state.documentDraft = null;
    }
    this.state.documentPreviewLoading = true;
    this.requestUpdate();
    try {
      const response = await taskfoldHost().request<ProjectDocumentReadResponse>(
        "taskfold.projects.documents.read",
        { id },
      );
      if (this.state.selectedDocumentId === id) {
        this.state.documentPreview = normalizeProjectDocumentRead(response.preview);
      }
    } catch (error) {
      if (this.state.selectedDocumentId === id) {
        this.state.documentPreviewError = errorMessage(error);
      }
    } finally {
      if (this.state.selectedDocumentId === id) {
        this.state.documentPreviewLoading = false;
        this.requestUpdate();
      }
    }
  }

  private saveMilestone(data: Record<string, string>) {
    const project = this.state.project;
    if (!project) {
      return;
    }
    void this.mutate(async () => {
      if (data.id) {
        await taskfoldHost().request("taskfold.projects.milestones.update", {
          id: data.id,
          title: data.title,
          description: data.description,
          color: data.color,
        });
        return;
      }
      await taskfoldHost().request("taskfold.projects.milestones.create", {
        boardId: project.board.id,
        title: data.title,
        description: data.description,
        color: data.color,
      });
    });
  }

  private async completeMilestone(id: string) {
    if (!(await taskfoldHost().confirm(i18n.t("taskfoldProject.completeMilestoneConfirm")))) {
      return;
    }
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.projects.milestones.complete", { id });
    }, { closeModal: false });
  }

  private async archiveMilestone(id: string, archived: boolean) {
    if (archived && !(await taskfoldHost().confirm(i18n.t("taskfoldProject.archiveMilestoneConfirm")))) {
      return;
    }
    void this.mutate(async () => {
      await taskfoldHost().request(
        archived ? "taskfold.projects.milestones.archive" : "taskfold.projects.milestones.restore",
        { id },
      );
    }, { closeModal: false });
  }

  private saveDocument(data: Record<string, string>) {
    const project = this.state.project;
    if (!project) {
      return;
    }
    void this.mutate(async () => {
      const common = {
        title: data.title,
        type: data.type,
        summary: data.summary,
        target: data.target,
        content: data.content,
      };
      if (data.id) {
        await taskfoldHost().request("taskfold.projects.documents.update", { id: data.id, ...common });
        return;
      }
      await taskfoldHost().request("taskfold.projects.documents.create", {
        boardId: project.board.id,
        key: data.key,
        section: data.section,
        ...common,
      });
    });
  }

  private hideDocument(id: string, hidden: boolean) {
    void this.mutate(async () => {
      await taskfoldHost().request(
        hidden ? "taskfold.projects.documents.hide" : "taskfold.projects.documents.restore",
        { id },
      );
    }, { closeModal: false });
  }

  private async deleteDocument(id: string) {
    if (!(await taskfoldHost().confirm(i18n.t("common.delete")))) {
      return;
    }
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.projects.documents.delete", { id });
    }, { closeModal: false });
  }

  private beginDeliveryEdit(id: string, revision: number) {
    if (this.state.deliveryBaseRevision?.cardId !== id) {
      this.state.deliveryBaseRevision = { cardId: id, revision };
    }
  }

  private updateCardDelivery(id: string, data: Record<string, string>) {
    const base = this.state.deliveryBaseRevision;
    const expectedRevision = base?.cardId === id ? base.revision : this.cardRevision(id);
    void this.mutate(async () => {
      const result = await taskfoldHost().request("taskfold.cards.update", {
        id,
        delivery: {
          objective: data.objective,
          deliverySummary: data.deliverySummary,
          openItems: data.openItems,
          implementationState: data.implementationState,
          verificationState: data.verificationState,
          releaseState: data.releaseState,
        },
        ...this.casParams(expectedRevision),
      });
      const conflict = await this.applyCardWriteResult(result, id, expectedRevision);
      if (conflict !== "cancelled" && this.state.deliveryBaseRevision?.cardId === id) {
        this.state.deliveryBaseRevision = null;
      }
    }, { closeModal: false });
  }

  private startCardEdit(id: string) {
    if (!this.capabilities.cardEditing) {
      return;
    }
    const card = this.state.project?.cards.find((candidate) => candidate.id === id);
    if (!card) {
      return;
    }
    const base: TaskfoldCardDraftFields = {
      title: card.title,
      priority: card.priority,
      notes: card.notes ?? "",
    };
    this.state.cardDraft = { cardId: id, baseRevision: card.revision, base, ...base };
    this.state.cardDraftError = null;
    this.requestUpdate();
  }

  private cancelCardEdit() {
    this.state.cardDraft = null;
    this.state.cardDraftError = null;
    this.requestUpdate();
  }

  /** 保存编辑草稿：只发与进入编辑时不同的字段，以进入编辑时的 revision 做 CAS。 */
  private saveCardEdit() {
    const draft = this.state.cardDraft;
    if (!draft || this.state.busy) {
      return;
    }
    const patch: Partial<TaskfoldCardDraftFields> = {};
    for (const field of ["title", "priority", "notes"] as const) {
      if (draft[field] !== draft.base[field]) {
        Object.assign(patch, { [field]: draft[field] });
      }
    }
    if (Object.keys(patch).length === 0) {
      this.cancelCardEdit();
      return;
    }
    this.state.cardDraftError = null;
    void this.mutate(async () => {
      try {
        const result = await taskfoldHost().request("taskfold.cards.update", {
          id: draft.cardId,
          ...patch,
          // 编辑保存总是带基准 revision：`cards.update` 在所有宿主上都支持 CAS（没有冲突三选一的
          // 宿主会把冲突当普通错误返回，显示在编辑表单里）。
          expectedRevision: draft.baseRevision,
        });
        const conflict = await this.applyCardWriteResult(result, draft.cardId, draft.baseRevision);
        if (conflict !== "cancelled" && this.state.cardDraft === draft) {
          this.state.cardDraft = null;
        }
      } catch (error) {
        // 错误显示在编辑表单里，草稿保留，可以重试（LOCKED 等）。
        if (this.state.cardDraft === draft) {
          this.state.cardDraftError = errorMessage(error);
        } else {
          throw error;
        }
      }
    }, { closeModal: false });
  }

  private openCardFile(id: string) {
    if (!this.capabilities.openCardFile) {
      return;
    }
    void taskfoldHost()
      .request("taskfold.cards.openFile", { id })
      .catch((error) => {
        this.state.error = errorMessage(error);
        this.requestUpdate();
      });
  }

  private prepareCardExecution(id: string) {
    if (!this.executionEnabled) {
      return;
    }
    if (!this.connectedToGateway) {
      this.state.error = i18n.t("taskfoldProject.connectionRequired");
      this.requestUpdate();
      return;
    }
    this.clearExecutionRefreshTimer();
    this.state.modal = { kind: "execution-start", cardId: id };
    this.state.executionPreparationCardId = id;
    this.state.executionPreparation = null;
    this.state.executionPreparationLoading = true;
    this.state.executionPreparationError = null;
    this.requestUpdate();
    void taskfoldHost()
      .request<CardExecutionPreparationResponse>("taskfold.cards.execution.prepare", { id })
      .then((preparation) => {
        if (
          this.state.executionPreparationCardId !== id ||
          this.state.modal?.kind !== "execution-start" ||
          this.state.modal.cardId !== id
        ) {
          return;
        }
        this.state.executionPreparation = preparation;
        if (preparation.active) {
          this.state.modal = { kind: "card-detail", cardId: id };
          void this.refreshCardExecution(id);
        }
      })
      .catch((error) => {
        if (this.state.executionPreparationCardId === id) {
          this.state.executionPreparationError = errorMessage(error);
        }
      })
      .finally(() => {
        if (this.state.executionPreparationCardId === id) {
          this.state.executionPreparationLoading = false;
          this.requestUpdate();
        }
      });
  }

  private startCardExecution(id: string) {
    if (!this.executionEnabled) {
      return;
    }
    const preparation =
      this.state.executionPreparationCardId === id ? this.state.executionPreparation : null;
    if (!preparation) {
      return;
    }
    void this.mutate(
      async () => {
        await taskfoldHost().request("taskfold.cards.execution.start", {
          id,
          expectedRevision: preparation.expectedRevision,
        });
        this.state.modal = { kind: "card-detail", cardId: id };
        this.state.executionPreparation = null;
        this.state.executionPreparationError = null;
        this.state.executionInspectionCardId = id;
        this.state.executionInspection = null;
        this.refreshCardExecution(id);
      },
      { closeModal: false },
    );
  }

  private refreshCardExecution(id: string) {
    if (
      !this.executionEnabled ||
      !this.connectedToGateway ||
      this.state.executionInspectionLoading
    ) {
      return;
    }
    this.state.executionInspectionCardId = id;
    this.state.executionInspectionLoading = true;
    this.state.executionInspectionError = null;
    this.requestUpdate();
    // Read-only. Card state is converged by the Gateway-side reconciler service,
    // so the UI never writes lifecycle state — it would only be correct while a
    // browser happened to be open on the right card.
    void taskfoldHost()
      .request<CardExecutionInspectionResponse>("taskfold.cards.execution.inspect", { id })
      .then((inspection) => {
        if (this.state.executionInspectionCardId !== id) {
          return;
        }
        this.state.executionInspection = inspection;
        if (inspection.active) {
          this.scheduleExecutionRefresh(id);
        } else {
          this.clearExecutionRefreshTimer();
        }
      })
      .catch((error) => {
        if (this.state.executionInspectionCardId === id) {
          this.state.executionInspectionError = errorMessage(error);
          const card = this.state.project?.cards.find((candidate) => candidate.id === id);
          const stillActive =
            this.state.executionInspection?.active ||
            card?.execution?.status === "running" ||
            Boolean(card?.metadata?.attempts?.some((attempt) => attempt.status === "running"));
          if (stillActive) {
            this.scheduleExecutionRefresh(id);
          }
        }
      })
      .finally(() => {
        if (this.state.executionInspectionCardId === id) {
          this.state.executionInspectionLoading = false;
          this.requestUpdate();
        }
      });
  }

  private steerCardExecution(id: string, message: string) {
    if (!this.executionEnabled || !message.trim()) {
      return;
    }
    void this.mutate(
      async () => {
        const card = this.state.project?.cards.find((candidate) => candidate.id === id);
        const sessionKey = card?.execution?.sessionKey ?? card?.sessionKey;
        if (!sessionKey) {
          throw new Error("active execution has no session.");
        }
        const response = await taskfoldHost().request<{ runId?: unknown }>("sessions.steer", {
          key: sessionKey,
          message,
        });
        await taskfoldHost().request("taskfold.cards.execution.steer", {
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

  private async abortCardExecution(id: string) {
    if (
      !this.executionEnabled ||
      !(await taskfoldHost().confirm(i18n.t("taskfoldProject.stopExecutionConfirm")))
    ) {
      return;
    }
    void this.mutate(
      async () => {
        const card = this.state.project?.cards.find((candidate) => candidate.id === id);
        const sessionKey = card?.execution?.sessionKey ?? card?.sessionKey;
        const runId = card?.execution?.runId ?? card?.runId;
        if (!sessionKey) {
          throw new Error("active execution has no session.");
        }
        const aborted = await taskfoldHost().request<{ aborted?: unknown; runIds?: unknown }>(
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
        await taskfoldHost().request("taskfold.cards.execution.abort", {
          id,
          ...(runId ? { expectedRunId: runId } : {}),
        });
        this.refreshCardExecution(id);
      },
      { closeModal: false },
    );
  }

  private createSourceReference(id: string, data: Record<string, string>) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.sources.create", { id, ...data });
    }, { closeModal: false });
  }

  private updateSourceReference(id: string, data: Record<string, string>) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.sources.update", { id, ...data });
    }, { closeModal: false });
  }

  private deleteSourceReference(id: string, sourceReferenceId: string) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.sources.delete", { id, sourceReferenceId });
    }, { closeModal: false });
  }

  private reorderSourceReferences(id: string, sourceReferenceIds: string[]) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.sources.reorder", { id, sourceReferenceIds });
    }, { closeModal: false });
  }

  private answerQuestions(id: string, answers: Array<{ questionId: string; answer: string }>) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.questions.answer", { id, answers });
    }, { closeModal: false });
  }

  private withdrawQuestion(id: string, questionId: string) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.questions.withdraw", { id, questionId });
    }, { closeModal: false });
  }

  private addProof(id: string, data: Record<string, string>) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.proof", { id, ...data });
    }, { closeModal: false });
  }

  private deleteProof(id: string, proofId: string) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.proof.delete", { id, proofId });
    }, { closeModal: false });
  }

  private addArtifact(id: string, data: Record<string, string>) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.artifact", { id, ...data });
    }, { closeModal: false });
  }

  private deleteArtifact(id: string, artifactId: string) {
    void this.mutate(async () => {
      await taskfoldHost().request("taskfold.cards.artifact.delete", { id, artifactId });
    }, { closeModal: false });
  }

  render() {
    return html`${renderTaskfoldProjects({
      state: this.state,
      connected: this.connectedToGateway,
      executionEnabled: this.executionEnabled,
      cardEditingEnabled: this.capabilities.cardEditing,
      projectManagementEnabled: this.capabilities.projectManagement,
      documentsEnabled: this.capabilities.documents,
      openCardFileEnabled: this.capabilities.openCardFile,
      cardFlowEnabled: this.capabilities.cardFlow,
      agentBridgeCapabilities: this.agentBridgeCapabilities,
      requestUpdate: () => this.requestUpdate(),
      refresh: () => void this.refresh(),
      locale: i18n.getLocale(),
      setLocale: (locale) => this.setLocale(locale),
      selectProject: (id) => this.selectProject(id),
      setScreen: (screen) => this.setScreen(screen),
      openModal: (modal) => this.openModal(modal),
      closeModal: () => this.closeModal(),
      createProject: (data) => this.createProject(data),
      updateProject: (data) => this.updateProject(data),
      archiveProject: (archived) => this.archiveProject(archived),
      createCard: (data) => this.createCard(data),
      cardImages: {
        upload: (cardId, file) => this.cardImages.upload(cardId, file),
        stage: (file) => this.cardImages.stage(file),
        resolve: (ref) =>
          isPendingImageRef(ref) ? this.cardImages.resolvePending(ref) : this.cardImages.resolve(ref),
        isPending: isPendingImageRef,
      },
      updateCardStatus: (id, status) => this.updateCardStatus(id, status),
      updateCardAgent: (id, agentId) => this.updateCardAgent(id, agentId),
      updateCardPriority: (id, priority) => this.updateCardPriority(id, priority),
      updateCardTitle: (id, title) => this.updateCardTitle(id, title),
      updateCardLabels: (id, labels) => this.updateCardLabels(id, labels),
      addCardComment: (id, body) => this.addCardComment(id, body),
      blockCard: (id, reason) => this.blockCard(id, reason),
      unblockCard: (id) => this.unblockCard(id),
      promoteCard: (id) => this.promoteCard(id),
      saveStatuses: (statuses) => this.saveStatuses(statuses),
      deleteStatus: (id, moveCardsTo) => this.deleteStatus(id, moveCardsTo),
      previewStatusMigration: () => this.previewStatusMigration(),
      migrateStatuses: () => this.migrateStatuses(),
      duplicateCard: (id) => this.duplicateCard(id),
      deleteCard: (id) => this.deleteCard(id),
      archiveCard: (id, archived) => this.archiveCard(id, archived),
      moveCardMilestone: (id, milestoneId, position) =>
        this.moveCardMilestone(id, milestoneId, position),
      moveCardRequirement: (id, requirementId) => this.moveCardRequirement(id, requirementId),
      focusRequirement: (requirementId) => this.focusRequirement(requirementId),
      clearRequirementFocus: () => this.clearRequirementFocus(),
      saveBoardView: (data) => this.saveBoardView(data),
      deleteBoardView: (viewId) => this.deleteBoardView(viewId),
      moveCardProject: (id, boardId, milestoneId) =>
        this.moveCardProject(id, boardId, milestoneId),
      updateBoardView: (boardView) => this.updateBoardView(boardView),
      setGraphMode: (mode) => this.setGraphMode(mode),
      setGraphZoom: (zoom) => this.setGraphZoom(zoom),
      createGraphRelation: (source, target, type) => this.createGraphRelation(source, target, type),
      deleteGraphRelation: (source, target, type) => this.deleteGraphRelation(source, target, type),
      selectMoveCardProjectTarget: (cardId, boardId) =>
        this.selectMoveCardProjectTarget(cardId, boardId),
      reorderProjects: (ids) => this.reorderProjects(ids),
      reorderMilestones: (ids) => this.reorderMilestones(ids),
      reorderDocuments: (ids) => this.reorderDocuments(ids),
      openDocument: (id) => this.openDocument(id),
      refreshDocument: () => this.refreshDocument(),
      startDocumentEdit: () => this.startDocumentEdit(),
      previewDocumentDraft: () => this.previewDocumentDraft(),
      cancelDocumentEdit: () => this.cancelDocumentEdit(),
      saveDocumentContent: () => this.saveDocumentContent(),
      documentImages: {
        upload: (documentId, file) => this.documentImages.upload(documentId, file),
        resolve: (documentId, ref) => this.documentImages.resolve(documentId, ref),
      },
      saveMilestone: (data) => this.saveMilestone(data),
      completeMilestone: (id) => this.completeMilestone(id),
      archiveMilestone: (id, archived) => this.archiveMilestone(id, archived),
      saveDocument: (data) => this.saveDocument(data),
      hideDocument: (id, hidden) => this.hideDocument(id, hidden),
      deleteDocument: (id) => this.deleteDocument(id),
      updateCardDelivery: (id, data) => this.updateCardDelivery(id, data),
      beginDeliveryEdit: (id, revision) => this.beginDeliveryEdit(id, revision),
      startCardEdit: (id) => this.startCardEdit(id),
      cancelCardEdit: () => this.cancelCardEdit(),
      saveCardEdit: () => this.saveCardEdit(),
      openCardFile: (id) => this.openCardFile(id),
      prepareCardExecution: (id) => this.prepareCardExecution(id),
      startCardExecution: (id) => this.startCardExecution(id),
      refreshCardExecution: (id) => this.refreshCardExecution(id),
      steerCardExecution: (id, message) => this.steerCardExecution(id, message),
      abortCardExecution: (id) => this.abortCardExecution(id),
      createSourceReference: (id, data) => this.createSourceReference(id, data),
      updateSourceReference: (id, data) => this.updateSourceReference(id, data),
      deleteSourceReference: (id, sourceReferenceId) =>
        this.deleteSourceReference(id, sourceReferenceId),
      reorderSourceReferences: (id, sourceReferenceIds) =>
        this.reorderSourceReferences(id, sourceReferenceIds),
      addProof: (id, data) => this.addProof(id, data),
      deleteProof: (id, proofId) => this.deleteProof(id, proofId),
      addArtifact: (id, data) => this.addArtifact(id, data),
      deleteArtifact: (id, artifactId) => this.deleteArtifact(id, artifactId),
      answerQuestions: (id, answers) => this.answerQuestions(id, answers),
      withdrawQuestion: (id, questionId) => this.withdrawQuestion(id, questionId),
      dispatchCardToAgent: (cardId) => void this.dispatchCardToAgent(cardId),
      attachCardContext: (cardId) => void this.attachCardContext(cardId),
      copyConversationLink: (conversationId) => void this.copyConversationLink(conversationId),
    })}`;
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
