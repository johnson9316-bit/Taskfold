import type {
  TaskfoldBoardSummary,
  TaskfoldProjectView,
} from "@taskfold/core/contract/index.js";
import type { TaskfoldDeliveryReport } from "@taskfold/core/delivery-verify.js";
import {
  isTaskfoldGuideScreen,
  type TaskfoldAgentDispatchOptions,
  type TaskfoldAgentDispatchResult,
  type TaskfoldAgentDispatchTarget,
  type TaskfoldHost,
  type TaskfoldHostCapabilities,
  type TaskfoldScreen,
} from "../host.ts";
import { i18n, type TaskfoldLocale } from "../i18n/index.ts";
import { copyTextToClipboard } from "../lib/clipboard.ts";
import { shortConversationId } from "../pages/projects/project-view-helpers.ts";
import {
  resetProjectUiViewState,
  type TaskfoldProjectModal,
  type TaskfoldProjectUiState,
  type TaskfoldWorkflowRouteId,
} from "../pages/projects/project-view-types.ts";
import { PSTACK_ROUTES, type PstackRouteId } from "../pages/projects/pstack-catalog.ts";
import {
  WORKFLOW_ROUTES,
  recommendedNodeForEnv,
  recommendedRouteForEnv,
} from "../pages/projects/workflow-catalog.ts";

type ProjectListResponse = {
  projects: TaskfoldBoardSummary[];
};

type ProjectResponse = {
  project: TaskfoldProjectView;
};

const VALID_TASKFOLD_SCREENS = new Set<TaskfoldScreen>([
  "overview",
  "board",
  "graph",
  "workflow",
  "pstack",
  "settings",
  "documents",
  "trash",
]);

export function resolveAllowedRouteScreen(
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type ProjectShellControllerDeps = {
  state: TaskfoldProjectUiState;
  getHost: () => TaskfoldHost;
  isConnected: () => boolean;
  isStopped: () => boolean;
  getCapabilities: () => TaskfoldHostCapabilities;
  requestUpdate: () => void;
  mutate: (
    action: () => Promise<string | void>,
    options?: { closeModal?: boolean; queue?: boolean },
  ) => Promise<void>;
  openModal: (
    modal: TaskfoldProjectModal,
    options?: { syncRoute?: boolean; pushHistory?: boolean },
  ) => void;
  closeModal: (options?: { syncRoute?: boolean }) => void;
  loadCardSessions: (cardId: string) => Promise<void>;
  clearExecutionState: () => void;
  resetPendingFields: () => void;
  refreshDocumentsList: (boardId: string, isCurrentGeneration: () => boolean) => Promise<void>;
  readDocument: (id: string) => Promise<void>;
};

/** 项目导航、路由同步、语言与设置生命周期、整板刷新以及流程向导/Agent 调度协调器。 */
export class ProjectShellController {
  private refreshGeneration = 0;
  private deliveryGeneration = 0;
  private agentActionGeneration = 0;
  private workflowEnvGeneration = 0;
  private workflowScopeKey: string | null = null;
  private pendingRouteCardId: string | null = null;
  private unsubscribeRoute?: () => void;

  constructor(private readonly deps: ProjectShellControllerDeps) {}

  connectRoute(): void {
    const route = this.deps.getHost().route;
    if (!route) {
      return;
    }
    // 地址里带了项目 / 子页面 / 卡片时同步初始状态；不存在时在首次 refresh 后回落总览并清掉路由。
    this.applyRoute({ initial: true });
    this.unsubscribeRoute?.();
    this.unsubscribeRoute = route.subscribe(() => this.applyRoute());
  }

  dispose(): void {
    this.refreshGeneration += 1;
    this.deliveryGeneration += 1;
    this.agentActionGeneration += 1;
    this.workflowEnvGeneration += 1;
    this.pendingRouteCardId = null;
    this.unsubscribeRoute?.();
    this.unsubscribeRoute = undefined;
  }

  initializeLocale(): void {
    const { state } = this.deps;
    if (typeof document !== "undefined") {
      document.documentElement.lang = i18n.getLocale();
    }
    state.languageSwitching = true;
    void i18n
      .initialize(this.deps.getHost().locale)
      .then((applied) => {
        if (!applied && !this.deps.isStopped()) {
          state.languageError = i18n.t("taskfoldProject.languageChangeFailed");
        }
      })
      .finally(() => {
        if (!this.deps.isStopped()) {
          state.languageSwitching = false;
          this.deps.requestUpdate();
        }
      });
  }

  setLocale(locale: TaskfoldLocale): void {
    const { state } = this.deps;
    if (state.languageSwitching) {
      return;
    }
    state.languageSwitching = true;
    state.languageError = null;
    this.deps.requestUpdate();
    void i18n
      .setLocale(locale)
      .then((applied) => {
        if (!applied && !this.deps.isStopped()) {
          state.languageError = i18n.t("taskfoldProject.languageChangeFailed");
        }
      })
      .finally(() => {
        if (!this.deps.isStopped()) {
          state.languageSwitching = false;
          this.deps.requestUpdate();
        }
      });
  }

  /** 把当前项目、子页面及卡片详情状态写进宿主路由（总览页没有项目）。 */
  syncRoute(): void {
    const route = this.deps.getHost().route;
    if (!route) {
      return;
    }
    const { state } = this.deps;
    const projectId = state.screen === "overview" ? undefined : (state.selectedProjectId ?? undefined);
    route.setProject(projectId);
    route.setScreen?.(state.screen);
    route.openCard?.(state.modal?.kind === "card-detail" ? state.modal.cardId : undefined);
  }

  /** 切换或离开项目时调用 `resetProjectUiViewState` 重置全部项目作用域视图态（含 `detailSectionUi` 与 `workflowPanelUi`）。 */
  resetProjectViewState(): void {
    resetProjectUiViewState(this.deps.state);
    this.workflowEnvGeneration += 1;
    this.workflowScopeKey = null;
    this.deps.resetPendingFields();
    this.deps.clearExecutionState();
  }

  /** 地址被外部改动（或首次挂载初始化）：让界面跟上宿主路由。 */
  applyRoute(options: { initial?: boolean } = {}): void {
    const route = this.deps.getHost().route;
    if (!route) {
      return;
    }
    const { state } = this.deps;
    const initial = options.initial === true;
    const wantedProjectId = route.projectId;
    const requestedScreen = resolveAllowedRouteScreen(route.screen, this.deps.getCapabilities());
    const wantedCardId =
      typeof route.cardId === "string" && route.cardId.trim() ? route.cardId.trim() : undefined;

    if (!wantedProjectId) {
      this.pendingRouteCardId = null;
      if (state.modal?.kind === "card-detail") {
        this.deps.closeModal({ syncRoute: false });
      }
      const nextScreen: TaskfoldScreen = isTaskfoldGuideScreen(requestedScreen)
        ? requestedScreen
        : "overview";
      if (!initial) {
        if (state.selectedProjectId !== null) {
          state.selectedProjectId = null;
          state.project = null;
          this.resetProjectViewState();
        }
        this.setScreen(nextScreen, { syncRoute: false });
      } else {
        state.selectedProjectId = null;
        state.screen = nextScreen;
      }
      return;
    }

    const previousScreen = state.screen;
    const projectChanged = wantedProjectId !== state.selectedProjectId;
    const targetScreen: TaskfoldScreen =
      requestedScreen ??
      (projectChanged || previousScreen === "overview" ? "board" : previousScreen);
    const screenChanged = targetScreen !== previousScreen;

    if (projectChanged) {
      if (state.modal) {
        this.deps.closeModal({ syncRoute: false });
      }
      state.selectedProjectId = wantedProjectId;
      state.screen = targetScreen;
      this.resetProjectViewState();
    } else if (screenChanged) {
      state.screen = targetScreen;
    }

    let shouldRefresh =
      !initial &&
      (projectChanged ||
        state.project?.board.id !== wantedProjectId ||
        (screenChanged &&
          (targetScreen === "documents" ||
            targetScreen === "workflow" ||
            previousScreen === "overview")));

    if (wantedCardId) {
      const loadedSameProject =
        !initial && !projectChanged && state.project?.board.id === wantedProjectId;
      const cardExists =
        loadedSameProject && state.project!.cards.some((candidate) => candidate.id === wantedCardId);
      if (cardExists) {
        this.pendingRouteCardId = null;
        if (state.modal?.kind !== "card-detail" || state.modal.cardId !== wantedCardId) {
          this.deps.openModal({ kind: "card-detail", cardId: wantedCardId }, { syncRoute: false });
        }
      } else {
        this.pendingRouteCardId = wantedCardId;
        if (!initial) {
          shouldRefresh = true;
        }
      }
    } else {
      this.pendingRouteCardId = null;
      if (!initial && state.modal?.kind === "card-detail") {
        this.deps.closeModal({ syncRoute: false });
      }
    }

    if (shouldRefresh && this.deps.isConnected()) {
      void this.refresh();
    } else if (!initial) {
      if (targetScreen === "workflow" && this.deps.isConnected()) {
        void this.refreshWorkflowEnv();
      }
      this.deps.requestUpdate();
    }
  }

  selectProject(id: string, options: { syncRoute?: boolean } = {}): void {
    const { state } = this.deps;
    if (state.modal) {
      this.deps.closeModal({ syncRoute: options.syncRoute });
    }
    this.pendingRouteCardId = null;
    state.selectedProjectId = id;
    state.screen = "board";
    this.resetProjectViewState();
    if (options.syncRoute !== false) {
      this.syncRoute();
    }
    void this.refresh();
  }

  setScreen(screen: TaskfoldProjectUiState["screen"], options: { syncRoute?: boolean } = {}): void {
    const capabilities = this.deps.getCapabilities();
    if (
      (screen === "settings" && !capabilities.projectManagement) ||
      (screen === "documents" && !capabilities.documents)
    ) {
      return;
    }
    const { state } = this.deps;
    if (screen !== "overview" && !isTaskfoldGuideScreen(screen) && !state.selectedProjectId) {
      state.screen = "overview";
      if (options.syncRoute !== false) {
        this.syncRoute();
      }
      void this.refreshWorkflowEnv();
      this.deps.requestUpdate();
      return;
    }
    state.screen = screen;
    if (options.syncRoute !== false) {
      this.syncRoute();
    }
    if (screen === "documents") {
      void this.refresh();
    } else {
      if (screen === "workflow" || screen === "overview") {
        void this.refreshWorkflowEnv();
      }
      this.deps.requestUpdate();
    }
  }

  async refresh(): Promise<void> {
    if (!this.deps.isConnected()) {
      return;
    }
    const { state } = this.deps;
    const generation = ++this.refreshGeneration;
    state.loading = true;
    state.error = null;
    this.deps.requestUpdate();
    try {
      const list = await this.deps.getHost().request<ProjectListResponse>(
        "taskfold.projects.list",
        { includeArchived: true },
      );
      if (generation !== this.refreshGeneration) {
        return;
      }
      state.projects = list.projects;
      const selectedId = state.selectedProjectId;
      if (selectedId && !list.projects.some((project) => project.id === selectedId)) {
        this.pendingRouteCardId = null;
        state.selectedProjectId = null;
        state.project = null;
        this.resetProjectViewState();
        if (state.modal?.kind === "card-detail") {
          this.deps.closeModal({ syncRoute: false });
        }
        state.screen = "overview";
        this.syncRoute();
      } else if (selectedId) {
        const project = await this.deps.getHost().request<ProjectResponse>(
          "taskfold.projects.get",
          { id: selectedId },
        );
        if (generation !== this.refreshGeneration) {
          return;
        }
        state.project = project.project;
        void this.refreshDelivery(selectedId);
        let openedFromRoute = false;
        if (this.pendingRouteCardId) {
          const wantedCardId = this.pendingRouteCardId;
          this.pendingRouteCardId = null;
          const targetCard = project.project.cards.find((card) => card.id === wantedCardId);
          if (targetCard) {
            this.deps.openModal(
              { kind: "card-detail", cardId: targetCard.id },
              { syncRoute: false },
            );
            openedFromRoute = true;
          } else {
            this.deps.getHost().route?.openCard?.(undefined);
          }
        }
        if (!openedFromRoute && state.modal?.kind === "card-detail") {
          const activeCardId = state.modal.cardId;
          if (project.project.cards.some((card) => card.id === activeCardId)) {
            void this.deps.loadCardSessions(activeCardId);
          } else {
            this.deps.closeModal();
          }
        }
        if (state.screen === "documents") {
          await this.deps.refreshDocumentsList(
            selectedId,
            () => generation === this.refreshGeneration,
          );
          if (generation !== this.refreshGeneration) {
            return;
          }
        }
      }
      if (state.screen === "workflow" || state.screen === "overview") {
        void this.refreshWorkflowEnv();
      }
      state.loaded = true;
    } catch (error) {
      if (generation === this.refreshGeneration) {
        state.error = errorMessage(error);
      }
    } finally {
      if (generation === this.refreshGeneration) {
        state.loading = false;
        if (!this.deps.isStopped()) {
          this.deps.requestUpdate();
        }
      }
    }
  }

  /**
   * 交付核对（card-90）：不阻塞看板刷新，只保留最新一次请求的结果；失败只清空徽标，不弹错误条。
   */
  async refreshDelivery(boardId: string): Promise<void> {
    const generation = ++this.deliveryGeneration;
    const { state } = this.deps;
    try {
      const result = await this.deps.getHost().request<{ report: TaskfoldDeliveryReport }>(
        "taskfold.projects.delivery.verify",
        { boardId },
      );
      if (generation !== this.deliveryGeneration || state.selectedProjectId !== boardId) {
        return;
      }
      state.delivery = { boardId, report: result.report };
    } catch {
      if (generation !== this.deliveryGeneration) {
        return;
      }
      state.delivery = null;
    }
    if (!this.deps.isStopped()) {
      this.deps.requestUpdate();
    }
  }

  createProject(data: Record<string, string>): void {
    void this.deps.mutate(async () => {
      const projectMode = data.projectMode === "existing" ? "existing" : "new";
      const workspacePath = data.workspacePath?.trim();
      if (projectMode === "existing" && !workspacePath) {
        throw new Error(i18n.t("taskfoldProject.existingWorkspaceRequired"));
      }
      const explicitId = data.id?.trim();
      const response = await this.deps.getHost().request<ProjectResponse>(
        "taskfold.projects.create",
        {
          ...(explicitId ? { id: explicitId } : {}),
          name: data.name,
          projectMode,
          ...(projectMode === "existing"
            ? { defaultWorkspace: { kind: "dir", path: workspacePath } }
            : {}),
        },
      );
      this.deps.state.selectedProjectId = response.project.board.id;
      this.deps.state.screen = "board";
      this.resetProjectViewState();
      this.syncRoute();
    });
  }

  updateProject(data: Record<string, string>): void {
    const project = this.deps.state.project;
    if (!project) {
      return;
    }
    void this.deps.mutate(
      async () => {
        const workspacePath = data.workspacePath?.trim();
        await this.deps.getHost().request("taskfold.projects.update", {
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
      },
      { closeModal: false },
    );
  }

  async archiveProject(archived: boolean): Promise<void> {
    const project = this.deps.state.project;
    if (!project) {
      return;
    }
    if (
      archived &&
      !(await this.deps.getHost().confirm(i18n.t("taskfoldProject.archiveProjectConfirm")))
    ) {
      return;
    }
    void this.deps.mutate(
      async () => {
        await this.deps
          .getHost()
          .request(archived ? "taskfold.projects.archive" : "taskfold.projects.restore", {
            id: project.board.id,
          });
      },
      { closeModal: false },
    );
  }

  reorderProjects(ids: string[]): void {
    void this.deps.mutate(
      async () => {
        await this.deps.getHost().request("taskfold.projects.reorder", { ids });
      },
      { closeModal: false },
    );
  }

  clearAgentActionState(): void {
    const { state } = this.deps;
    this.agentActionGeneration += 1;
    state.agentActionBusy = false;
    state.agentActionFeedback = null;
    state.agentActionError = null;
  }

  private async runBridgeDispatch(
    run: (
      bridge: NonNullable<TaskfoldHost["agentBridge"]>,
    ) => Promise<TaskfoldAgentDispatchResult>,
  ): Promise<void> {
    const { state } = this.deps;
    const bridge = this.deps.getHost().agentBridge;
    if (!bridge || state.agentActionBusy) {
      return;
    }
    if (!this.deps.isConnected()) {
      state.agentActionError = i18n.t("taskfoldProject.connectionRequired");
      state.agentActionFeedback = null;
      this.deps.requestUpdate();
      return;
    }
    const generation = ++this.agentActionGeneration;
    state.agentActionBusy = true;
    state.agentActionFeedback = null;
    state.agentActionError = null;
    this.deps.requestUpdate();
    try {
      const result = await run(bridge);
      if (result.cardId && result.conversationId) {
        await this.deps.loadCardSessions(result.cardId);
      }
      if (this.deps.isStopped() || this.agentActionGeneration !== generation) {
        return;
      }
      if (result.mode === "clipboard") {
        state.agentActionFeedback = i18n.t("taskfoldProject.agentBridge.promptCopied");
      } else if (result.mode === "current_conversation") {
        state.agentActionFeedback = i18n.t("taskfoldProject.agentBridge.dispatchedCurrent");
      } else if (result.conversationId) {
        state.agentActionFeedback = i18n.t("taskfoldProject.agentBridge.dispatchedWithId", {
          id: shortConversationId(result.conversationId),
        });
      } else {
        state.agentActionFeedback = i18n.t("taskfoldProject.agentBridge.dispatched");
      }
    } catch (error) {
      if (!this.deps.isStopped() && this.agentActionGeneration === generation) {
        state.agentActionError = errorMessage(error);
      }
    } finally {
      if (!this.deps.isStopped() && this.agentActionGeneration === generation) {
        state.agentActionBusy = false;
        this.deps.requestUpdate();
      }
    }
  }

  async dispatchCardToAgent(
    cardId: string,
    options?: TaskfoldAgentDispatchOptions,
  ): Promise<void> {
    await this.runBridgeDispatch((bridge) => bridge.dispatchCard(cardId, options));
  }

  async dispatchFeatureToAgent(
    milestoneId: string,
    skill: string,
    target: TaskfoldAgentDispatchTarget = "current",
  ): Promise<void> {
    const { state } = this.deps;
    const projectId = state.project?.board.id ?? state.selectedProjectId;
    if (!projectId) {
      return;
    }
    await this.runBridgeDispatch(async (bridge) => {
      if (!bridge.dispatchFeature) {
        throw new Error("Feature dispatch is unavailable on this host.");
      }
      return await bridge.dispatchFeature({ projectId, milestoneId, skill, target });
    });
  }

  async dispatchFrontierToAgent(target: TaskfoldAgentDispatchTarget = "current"): Promise<void> {
    const { state } = this.deps;
    const projectId = state.project?.board.id ?? state.selectedProjectId;
    if (!projectId) {
      return;
    }
    await this.runBridgeDispatch(async (bridge) => {
      if (!bridge.dispatchFrontier) {
        throw new Error("Frontier dispatch is unavailable on this host.");
      }
      return await bridge.dispatchFrontier({ projectId, target });
    });
  }

  async refreshWorkflowEnv(): Promise<void> {
    const host = this.deps.getHost();
    const bridge = host.agentBridge;
    if (!bridge?.inspectWorkflowEnv || !this.deps.isConnected() || this.deps.isStopped()) {
      return;
    }
    const { state } = this.deps;
    const projectId = state.selectedProjectId ?? undefined;
    const workspacePath = projectId ? undefined : host.route?.workspacePath;
    const scopeKey = `${projectId ?? ""}|${workspacePath ?? ""}`;
    if (this.workflowScopeKey !== null && this.workflowScopeKey !== scopeKey) {
      state.workflowRouteAutoPicked = false;
    }
    this.workflowScopeKey = scopeKey;
    const generation = ++this.workflowEnvGeneration;
    state.workflowEnvLoading = true;
    state.workflowEnvError = null;
    this.deps.requestUpdate();
    try {
      const report = await bridge.inspectWorkflowEnv({
        ...(projectId ? { projectId } : {}),
        ...(workspacePath ? { workspacePath } : {}),
      });
      if (this.deps.isStopped() || generation !== this.workflowEnvGeneration) {
        return;
      }
      state.workflowEnv = report;
      if (!state.workflowRouteAutoPicked) {
        state.workflowRoute = recommendedRouteForEnv(report);
        state.workflowSelectedNode = recommendedNodeForEnv(report);
        state.workflowRouteAutoPicked = true;
      }
    } catch (error) {
      if (!this.deps.isStopped() && generation === this.workflowEnvGeneration) {
        state.workflowEnvError = errorMessage(error);
      }
    } finally {
      if (!this.deps.isStopped() && generation === this.workflowEnvGeneration) {
        state.workflowEnvLoading = false;
        this.deps.requestUpdate();
      }
    }
  }

  selectWorkflowRoute(route: TaskfoldWorkflowRouteId): void {
    const { state } = this.deps;
    state.workflowRoute = route;
    state.workflowRouteAutoPicked = true;
    state.workflowSelectedNode = WORKFLOW_ROUTES[route].firstNode;
    this.deps.requestUpdate();
  }

  selectWorkflowNode(nodeId: string): void {
    const { state } = this.deps;
    state.workflowSelectedNode = nodeId;
    state.workflowRouteAutoPicked = true;
    this.deps.requestUpdate();
  }

  selectPstackRoute(route: PstackRouteId): void {
    const { state } = this.deps;
    state.pstackRoute = route;
    state.pstackSelectedNode = PSTACK_ROUTES[route].firstNode;
    this.deps.requestUpdate();
  }

  selectPstackNode(nodeId: string): void {
    this.deps.state.pstackSelectedNode = nodeId;
    this.deps.requestUpdate();
  }

  async dispatchSkillToAgent(
    skill: string,
    prompt?: string,
    target: TaskfoldAgentDispatchTarget = "current",
  ): Promise<void> {
    const trimmedSkill = skill.trim();
    if (!trimmedSkill) {
      return;
    }
    if (trimmedSkill === "__frontier__") {
      await this.dispatchFrontierToAgent(target);
      return;
    }
    const { state } = this.deps;
    const projectId = state.project?.board.id ?? state.selectedProjectId ?? undefined;
    const workspacePath = projectId
      ? state.workflowEnv?.projectKey === projectId
        ? state.workflowEnv.workspacePath
        : undefined
      : (state.workflowEnv?.workspacePath ?? this.deps.getHost().route?.workspacePath);
    await this.runBridgeDispatch(async (bridge) => {
      if (!bridge.dispatchSkill) {
        throw new Error("Skill dispatch is unavailable on this host.");
      }
      return await bridge.dispatchSkill({
        ...(projectId ? { projectId } : {}),
        ...(workspacePath ? { workspacePath } : {}),
        skill: trimmedSkill,
        ...(prompt?.trim() ? { prompt: prompt.trim() } : {}),
        target,
      });
    });
  }

  openScratchFeatureDoc(documentId: string): void {
    this.setScreen("documents");
    void this.deps.readDocument(documentId);
  }

  async attachCardContext(cardId: string): Promise<void> {
    const { state } = this.deps;
    const bridge = this.deps.getHost().agentBridge;
    if (!bridge || state.agentActionBusy) {
      return;
    }
    if (!this.deps.isConnected()) {
      state.agentActionError = i18n.t("taskfoldProject.connectionRequired");
      state.agentActionFeedback = null;
      this.deps.requestUpdate();
      return;
    }
    const generation = ++this.agentActionGeneration;
    state.agentActionBusy = true;
    state.agentActionFeedback = null;
    state.agentActionError = null;
    this.deps.requestUpdate();
    try {
      await bridge.attachCardContext(cardId);
      if (!this.deps.isStopped() && this.agentActionGeneration === generation) {
        state.agentActionFeedback = i18n.t("taskfoldProject.agentBridge.contextAttached");
      }
    } catch (error) {
      if (!this.deps.isStopped() && this.agentActionGeneration === generation) {
        state.agentActionError = errorMessage(error);
      }
    } finally {
      if (!this.deps.isStopped() && this.agentActionGeneration === generation) {
        state.agentActionBusy = false;
        this.deps.requestUpdate();
      }
    }
  }

  async copyConversationLink(conversationId: string): Promise<void> {
    const label = i18n.t("taskfoldProject.agentBridge.conversationLinkLabel");
    const link = `[${label}](conversation://${conversationId})`;
    const generation = ++this.agentActionGeneration;
    const copied = await copyTextToClipboard(link);
    if (this.deps.isStopped() || this.agentActionGeneration !== generation) {
      return;
    }
    const { state } = this.deps;
    if (copied) {
      state.agentActionFeedback = i18n.t("taskfoldProject.agentBridge.linkCopied", { link });
      state.agentActionError = null;
    } else {
      state.agentActionError = i18n.t("taskfoldProject.agentBridge.linkCopyFailed", { link });
      state.agentActionFeedback = null;
    }
    this.deps.requestUpdate();
  }
}
