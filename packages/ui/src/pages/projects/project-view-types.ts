import type {
  TaskfoldBoardSummary,
  TaskfoldBoardViewSettings,
  TaskfoldCard,
  TaskfoldCardKind,
  TaskfoldExecution,
  TaskfoldMilestone,
  TaskfoldPriority,
  TaskfoldProjectDocument,
  TaskfoldProjectDocumentRead,
  TaskfoldProjectDocumentSource,
  TaskfoldProjectDocumentType,
  TaskfoldProjectView,
  TaskfoldStatus,
} from "@taskfold/core/contract/index.js";
import type { TaskfoldDeliveryReport } from "@taskfold/core/delivery-verify.js";
import type {
  TaskfoldAgentDispatchOptions,
  TaskfoldAgentDispatchTarget,
  TaskfoldCardSessionRecord,
  TaskfoldScreen,
  TaskfoldWorkflowEnvReport,
} from "../../host.ts";
import type { TaskfoldLocale } from "../../i18n/index.ts";
import type { GraphFilter, GraphRelation } from "./graph-model.ts";
import type { PstackRouteId } from "./pstack-catalog.ts";

export type TaskfoldWorkflowRouteId =
  | "init"
  | "clear_goal"
  | "small_change"
  | "foggy_goal"
  | "triage"
  | "bug_diagnosis"
  | "arch_health"
  | "ask_matt";

export type TaskfoldCardDetailTab = "overview" | "activity" | "execution";

/** 卡片详情弹窗内的局部 UI 状态（主栏页签与标题行内编辑态），取代视图层 WeakMap。 */
export type TaskfoldDetailSectionUiState = {
  cardId: string | null;
  activeTab: TaskfoldCardDetailTab;
  editingTitleCardId: string | null;
  titleDraft: string;
};

/** 流程向导页的局部面板展开与窄屏检查器抽屉状态，取代视图层 WeakMap。 */
export type TaskfoldWorkflowPanelUiState = {
  envExpanded?: boolean;
  supportingExpanded?: boolean;
  narrowInspectorOpen: boolean;
};

export function createTaskfoldDetailSectionUiState(
  cardId: string | null = null,
): TaskfoldDetailSectionUiState {
  return {
    cardId,
    activeTab: "overview",
    editingTitleCardId: null,
    titleDraft: "",
  };
}

export function createTaskfoldWorkflowPanelUiState(): TaskfoldWorkflowPanelUiState {
  return {
    narrowInspectorOpen: false,
  };
}

export type TaskfoldProjectModal =
  | { kind: "project" }
  | {
      kind: "card";
      milestoneId?: string;
      requirementId?: string;
      status?: TaskfoldStatus;
      cardKind?: TaskfoldCardKind;
      relatedCardId?: string;
    }
  | { kind: "milestone"; milestone?: TaskfoldMilestone }
  /** 多命名视图（需求/24 §四 P5）：`viewId` 缺省 = 新建视图（带上可选的初始过滤）。 */
  | { kind: "board-view"; viewId?: string; requirementId?: string }
  | { kind: "document"; document?: TaskfoldProjectDocument; documentType?: TaskfoldProjectDocumentType }
  | { kind: "card-detail"; cardId: string }
  | { kind: "execution-start"; cardId: string }
  | {
      kind: "move-project";
      cardId: string;
      boardId?: string;
      milestoneId?: string;
      targetProject?: TaskfoldProjectView;
    };

export type TaskfoldCardExecutionPreparation = {
  cardId: string;
  expectedRevision: number;
  active: boolean;
  agentId: string;
  defaultProvider?: string;
  defaultModel?: string;
  sourceCheckout: string;
  baseBranch?: string;
  worktreeName: string;
  promptPreview: string;
  execution: TaskfoldExecution | null;
};

export type TaskfoldCardExecutionInspection = {
  card: TaskfoldCard;
  active: boolean;
  execution: TaskfoldExecution | null;
  sessionKey?: string;
  runId?: string;
  session?: unknown;
  preview?: unknown;
};

export type TaskfoldProjectUiState = {
  loading: boolean;
  loaded: boolean;
  busy: boolean;
  error: string | null;
  languageSwitching: boolean;
  languageError: string | null;
  projects: TaskfoldBoardSummary[];
  project: TaskfoldProjectView | null;
  documents: TaskfoldProjectDocument[];
  selectedDocumentId: string | null;
  documentPreview: TaskfoldProjectDocumentRead | null;
  documentPreviewLoading: boolean;
  documentPreviewError: string | null;
  documentEditing: boolean;
  documentDraft: string | null;
  documentQuery: string;
  documentSourceFilter: "all" | TaskfoldProjectDocumentSource;
  executionPreparationCardId: string | null;
  executionPreparation: TaskfoldCardExecutionPreparation | null;
  executionPreparationLoading: boolean;
  executionPreparationError: string | null;
  executionInspectionCardId: string | null;
  executionInspection: TaskfoldCardExecutionInspection | null;
  executionInspectionLoading: boolean;
  executionInspectionError: string | null;
  selectedProjectId: string | null;
  screen: TaskfoldScreen;
  workflowEnv: TaskfoldWorkflowEnvReport | null;
  workflowEnvLoading: boolean;
  workflowEnvError: string | null;
  workflowRoute: TaskfoldWorkflowRouteId;
  workflowRouteAutoPicked: boolean;
  workflowSelectedNode: string;
  /** pstack 教程向导的当前情景与选中节点（无环境自检，不需要 autoPicked）。 */
  pstackRoute: PstackRouteId;
  pstackSelectedNode: string;
  modal: TaskfoldProjectModal | null;
  draggedCardId: string | null;
  /** 拖拽经过、需要高亮的列。 */
  dragOverColumnId: string | null;
  /** 正在列底就地新建卡片的列。 */
  quickAddColumnId: string | null;
  /** 卡片详情里评论 / 变更历史页签。 */
  cardActivityTab: "comments" | "history";
  /** 卡片详情内部跳转（父需求 / 子需求 / 关联卡）返回栈。 */
  cardDetailHistory: string[];
  /** 卡片详情评论草稿（提交成功前保留，防止失败丢字及用于离开确认）。 */
  cardCommentDraft: string;
  /** 卡片详情头部「更多」菜单是否展开。 */
  cardMenuOpen: boolean;
  /** 正在行内编辑的来源资料 id。 */
  editingSourceReferenceId: string | null;
  /** 来源资料 / 验证证据 / 产物的新增表单展开状态。 */
  addingSourceReference: boolean;
  addingProof: boolean;
  addingArtifact: boolean;
  /** 交付事实是否处于编辑表单态（有数据时默认只读摘要）。 */
  editingDelivery: boolean;
  /** 标记阻塞内联表单是否展开。 */
  cardBlockFormOpen: boolean;
  /** 右栏新增关联关系内联表单是否展开。 */
  addingCardRelation: boolean;
  /** 图片点击放大灯箱状态。 */
  cardImagePreview: {
    items: Array<{ src: string; alt: string }>;
    index: number;
  } | null;
  /** 展开了「⋮」菜单的看板列（列 id）。 */
  columnMenuId: string | null;
  /**
   * 折叠起来的需求卡（卡片 id）。会话级 UI 状态：不落盘、不写 `boardView`（需求/24 §四 P2/P3），
   * 看板列内树与列表树共用一份。
   */
  collapsedCardIds: Set<string>;
  /**
   * 会话级「聚焦某需求子树」（需求/24 §四 P4：「子看板」的轻形态）。即用即走，不保存成视图；
   * 目标卡被删 / 归档时自动退回不聚焦。null = 没有聚焦。
   */
  focusRequirementId: string | null;
  /** 顶栏「全部项目」下拉是否展开。 */
  projectMenuOpen: boolean;
  /** 项目导航「更多」下拉是否展开。 */
  tabsMoreOpen: boolean;
  /** 顶栏语言切换菜单是否展开。 */
  languageMenuOpen: boolean;
  graphMode: "mindmap" | "flow";
  /** 导图「展开到几级」：0 = 默认规则，1～3，Infinity = 全部。 */
  graphLevel: number;
  graphZoom: number;
  graphFilter: GraphFilter;
  graphSelectedId: string;
  graphLinkTargetId: string;
  graphLinkType: Exclude<GraphRelation, "contains">;
  showArchivedProjects: boolean;
  showHiddenDocuments: boolean;
  query: string;
  /** 卡片详情编辑模式的草稿（能力开关 `cardEditing`）；null 表示没在编辑。 */
  cardDraft: TaskfoldCardDraft | null;
  /** 编辑模式提交失败的原因，显示在编辑表单里（弹窗会盖住页面顶部的错误条）。 */
  cardDraftError: string | null;
  /** 交付事实表单开始改动时卡片的 revision（见 `beginDeliveryEdit`）；null 表示还没改。 */
  deliveryBaseRevision: { cardId: string; revision: number } | null;
  /** 会话级「等你回答」筛选（card-88）：只看有未答问题的卡。不落盘、不写进看板视图。 */
  questionFilter: boolean;
  /** 会话级 Frontier 筛选：仅展示可立即领单且无阻塞卡片。 */
  frontierFilter: boolean;
  /** 当前项目的交付核对（card-90，git 事实）；拿不到为 null。 */
  delivery: { boardId: string; report: TaskfoldDeliveryReport } | null;
  /** Antigravity 卡片关联会话历史（按 cardId 缓存）。 */
  cardSessionsByCardId: Record<string, TaskfoldCardSessionRecord[]>;
  /** Antigravity 派发或上下文附着请求是否进行中。 */
  agentActionBusy: boolean;
  /** Antigravity 派发、附着或复制链接成功提示。 */
  agentActionFeedback: string | null;
  /** Antigravity 协作操作失败提示。 */
  agentActionError: string | null;
  /** 卡片详情弹窗内的局部 UI 状态（主栏页签与标题行内编辑）。 */
  detailSectionUi: TaskfoldDetailSectionUiState;
  /** 流程向导页的折叠区块与窄屏检查器状态。 */
  workflowPanelUi: TaskfoldWorkflowPanelUiState;
  /** pstack 向导页的折叠区块与窄屏检查器状态。 */
  pstackPanelUi: TaskfoldWorkflowPanelUiState;
  /** 连续快速内联操作尚未落盘前暂存的字段显示值，避免重渲染把选中的下拉框回弹。 */
  pendingCardFields: Record<string, TaskfoldPendingCardFieldPatch>;
};

export type TaskfoldPendingCardFieldPatch = {
  status?: TaskfoldStatus;
  priority?: TaskfoldPriority;
  agentId?: string;
  milestoneId?: string;
  requirementId?: string;
};

/** 可在编辑模式里改的卡片字段。 */
export type TaskfoldCardDraftFields = {
  title: string;
  notes: string;
};

/**
 * 卡片编辑草稿。进入编辑时记下当时的 revision 与字段原值：后台刷新只更新 `state.project`，
 * 不碰草稿，正在输入的内容不会被覆盖；提交时只发与原值不同的字段，并以 `baseRevision` 做 CAS。
 */
export type TaskfoldCardDraft = TaskfoldCardDraftFields & {
  cardId: string;
  baseRevision: number;
  base: TaskfoldCardDraftFields;
};

export type TaskfoldProjectViewController = {
  state: TaskfoldProjectUiState;
  connected: boolean;
  /** 宿主能力开关 `capabilities.execution`；关掉时执行区块与启动执行弹窗都不渲染。 */
  executionEnabled: boolean;
  /** 宿主能力开关 `capabilities.cardEditing`：卡片详情的编辑模式。 */
  cardEditingEnabled: boolean;
  /** 宿主能力开关 `capabilities.projectManagement`：新建 / 归档 / 排序项目、设置页、跨项目移卡。 */
  projectManagementEnabled: boolean;
  /** 宿主能力开关 `capabilities.documents`：资料库页。 */
  documentsEnabled: boolean;
  /** 宿主能力开关 `capabilities.openCardFile`：「在编辑器中打开」原 md 文件。 */
  openCardFileEnabled: boolean;
  /** 宿主能力开关 `capabilities.cardFlow`：标记 / 解除阻塞、加入派发队列。 */
  cardFlowEnabled: boolean;
  /** 可选宿主协作桥接能力（Antigravity MCP App 提供）。 */
  agentBridgeCapabilities?: { canDispatchSession: boolean; canUpdateContext: boolean };
  locale: TaskfoldLocale;
  requestUpdate: () => void;
  refresh: () => void;
  setLocale: (locale: TaskfoldLocale) => void;
  selectProject: (id: string) => void;
  setScreen: (screen: TaskfoldProjectUiState["screen"]) => void;
  openModal: (modal: TaskfoldProjectModal) => void;
  closeModal: () => void;
  /** 卡片详情内跳转到另一张卡（推入返回栈、校验未保存内容并复位滚动）。 */
  navigateCardDetail?: (cardId: string) => void;
  /** 返回上一张查看过的卡片。 */
  navigateCardDetailBack?: () => void;
  /** 由用户触发的关闭详情弹窗（带未保存确认）。 */
  requestCloseModal?: () => void;
  createProject: (data: Record<string, string>) => void;
  updateProject: (data: Record<string, string>) => void;
  archiveProject: (archived: boolean) => void;
  createCard: (data: Record<string, string>) => void;
  /** 卡片图片：粘贴进 notes / 评论的截图经宿主存到 `.taskfold/attachments/<卡 uuid>/`。 */
  cardImages: {
    upload: (cardId: string, file: File) => Promise<string>;
    /** 新建卡片时还没有卡 id：暂存在内存里，建好卡后才上传。 */
    stage: (file: File) => string;
    resolve: (ref: string) => Promise<string | undefined>;
    isPending: (ref: string) => boolean;
  };
  updateCardStatus: (id: string, status: TaskfoldStatus) => void;
  updateCardAgent: (id: string, agentId: string) => void;
  updateCardPriority: (id: string, priority: TaskfoldPriority) => void;
  /** 就地改卡片标题（导图 F2）。 */
  updateCardTitle: (id: string, title: string) => void;
  updateCardLabels: (id: string, labels: string[]) => void;
  addCardComment: (id: string, body: string, onSuccess?: () => void) => void;
  /** 卡片流转（能力开关 `cardFlow`）：打阻塞标记 / 解除阻塞 / 加入派发队列。 */
  blockCard: (id: string, reason: string) => void;
  unblockCard: (id: string) => void;
  promoteCard: (id: string) => void;
  duplicateCard: (id: string) => void;
  deleteCard: (id: string) => void;
  archiveCard: (id: string, archived: boolean) => void;
  moveCardMilestone: (id: string, milestoneId?: string, position?: number) => void;
  moveCardRequirement: (id: string, requirementId?: string) => void;
  /** 聚焦某个需求子树 / 退出聚焦（传空）——会话态，不落盘。 */
  focusRequirement: (requirementId?: string) => void;
  /** 「显示全部」：撤掉会话聚焦，并把当前视图的过滤也清掉（否则视图过滤还在，看着像没生效）。 */
  clearRequirementFocus: () => void;
  /** 多命名视图（需求/24 §四 P5）：保存视图表单（新建或改当前视图）、删除一个视图。 */
  saveBoardView: (data: Record<string, string>) => void;
  deleteBoardView: (viewId: string) => void;
  moveCardProject: (id: string, boardId: string, milestoneId: string) => void;
  updateBoardView: (boardView: TaskfoldBoardViewSettings) => void;
  setGraphMode: (mode: TaskfoldProjectUiState["graphMode"]) => void;
  setGraphZoom: (zoom: number) => void;
  createGraphRelation: (source: string, target: string, type: Exclude<GraphRelation, "contains">) => void;
  deleteGraphRelation: (source: string, target: string, type: Exclude<GraphRelation, "contains">) => void;
  selectMoveCardProjectTarget: (cardId: string, boardId: string) => void;
  reorderProjects: (ids: string[]) => void;
  reorderMilestones: (ids: string[]) => void;
  reorderDocuments: (ids: string[]) => void;
  openDocument: (id: string) => void;
  refreshDocument: () => void;
  startDocumentEdit: () => void;
  previewDocumentDraft: () => void;
  cancelDocumentEdit: () => void;
  saveDocumentContent: () => void;
  /** 资料库文档里的图片：`path` 文档存在文档旁的 `<文档名>.assets/`，引用是相对文档的路径。 */
  documentImages: {
    upload: (documentId: string, file: File) => Promise<string>;
    resolve: (documentId: string, ref: string) => Promise<string | undefined>;
  };
  saveMilestone: (data: Record<string, string>) => void;
  completeMilestone: (id: string) => void;
  archiveMilestone: (id: string, archived: boolean) => void;
  saveDocument: (data: Record<string, string>) => void;
  hideDocument: (id: string, hidden: boolean) => void;
  deleteDocument: (id: string) => void;
  updateCardDelivery: (id: string, data: Record<string, string>, onSuccess?: () => void) => void;
  /**
   * 交付事实表单第一次被改动时调用，记下当时卡片的 revision，提交时拿它做 CAS：之后的后台刷新
   * 会把 `card.revision` 更新成别人写入后的新值，提交时若拿新值比对，就会悄悄覆盖别人的修改。
   */
  beginDeliveryEdit: (id: string, revision: number) => void;
  startCardEdit: (id: string) => void;
  cancelCardEdit: () => void;
  requestCancelCardEdit?: () => void;
  saveCardEdit: () => void;
  openCardFile: (id: string) => void;
  prepareCardExecution: (id: string) => void;
  startCardExecution: (id: string) => void;
  refreshCardExecution: (id: string) => void;
  steerCardExecution: (id: string, message: string) => void;
  abortCardExecution: (id: string) => void;
  createSourceReference: (id: string, data: Record<string, string>, onSuccess?: () => void) => void;
  updateSourceReference: (id: string, data: Record<string, string>, onSuccess?: () => void) => void;
  deleteSourceReference: (id: string, sourceReferenceId: string) => void;
  reorderSourceReferences: (id: string, sourceReferenceIds: string[]) => void;
  addProof: (id: string, data: Record<string, string>, onSuccess?: () => void) => void;
  deleteProof: (id: string, proofId: string) => void;
  addArtifact: (id: string, data: Record<string, string>, onSuccess?: () => void) => void;
  deleteArtifact: (id: string, artifactId: string) => void;
  answerQuestions: (id: string, answers: Array<{ questionId: string; answer: string }>) => void;
  withdrawQuestion: (id: string, questionId: string) => void;
  dispatchCardToAgent?: (cardId: string, options?: TaskfoldAgentDispatchOptions) => void;
  dispatchFeatureToAgent?: (
    milestoneId: string,
    skill: string,
    target?: TaskfoldAgentDispatchTarget,
  ) => void;
  dispatchFrontierToAgent?: (target?: TaskfoldAgentDispatchTarget) => void;
  refreshWorkflowEnv?: () => void;
  selectWorkflowRoute?: (route: TaskfoldWorkflowRouteId) => void;
  selectWorkflowNode?: (nodeId: string) => void;
  selectPstackRoute?: (route: PstackRouteId) => void;
  selectPstackNode?: (nodeId: string) => void;
  dispatchSkillToAgent?: (
    skill: string,
    prompt?: string,
    target?: TaskfoldAgentDispatchTarget,
  ) => void;
  openScratchFeatureDoc?: (documentId: string) => void;
  attachCardContext?: (cardId: string) => void;
  copyConversationLink?: (conversationId: string) => void;
};

export function createTaskfoldProjectUiState(): TaskfoldProjectUiState {
  return {
    loading: false,
    loaded: false,
    busy: false,
    error: null,
    languageSwitching: false,
    languageError: null,
    projects: [],
    project: null,
    documents: [],
    selectedDocumentId: null,
    documentPreview: null,
    documentPreviewLoading: false,
    documentPreviewError: null,
    documentEditing: false,
    documentDraft: null,
    documentQuery: "",
    documentSourceFilter: "all",
    executionPreparationCardId: null,
    executionPreparation: null,
    executionPreparationLoading: false,
    executionPreparationError: null,
    executionInspectionCardId: null,
    executionInspection: null,
    executionInspectionLoading: false,
    executionInspectionError: null,
    selectedProjectId: null,
    screen: "overview",
    workflowEnv: null,
    workflowEnvLoading: false,
    workflowEnvError: null,
    workflowRoute: "init",
    workflowRouteAutoPicked: false,
    workflowSelectedNode: "setup",
    pstackRoute: "any_task",
    pstackSelectedNode: "poteto-mode",
    modal: null,
    draggedCardId: null,
    dragOverColumnId: null,
    quickAddColumnId: null,
    cardActivityTab: "comments",
    cardDetailHistory: [],
    cardCommentDraft: "",
    cardMenuOpen: false,
    editingSourceReferenceId: null,
    addingSourceReference: false,
    addingProof: false,
    addingArtifact: false,
    editingDelivery: false,
    cardBlockFormOpen: false,
    addingCardRelation: false,
    cardImagePreview: null,
    columnMenuId: null,
    collapsedCardIds: new Set(),
    focusRequirementId: null,
    projectMenuOpen: false,
    tabsMoreOpen: false,
    languageMenuOpen: false,
    graphMode: "mindmap",
    graphLevel: 0,
    graphZoom: 1,
    graphFilter: { query: "", milestoneId: "", status: "", tag: "", relation: "all", focusCardId: "" },
    graphSelectedId: "",
    graphLinkTargetId: "",
    graphLinkType: "parent",
    showArchivedProjects: false,
    showHiddenDocuments: false,
    query: "",
    cardDraft: null,
    cardDraftError: null,
    deliveryBaseRevision: null,
    questionFilter: false,
    frontierFilter: false,
    delivery: null,
    cardSessionsByCardId: {},
    agentActionBusy: false,
    agentActionFeedback: null,
    agentActionError: null,
    detailSectionUi: createTaskfoldDetailSectionUiState(),
    workflowPanelUi: createTaskfoldWorkflowPanelUiState(),
    pstackPanelUi: createTaskfoldWorkflowPanelUiState(),
    pendingCardFields: {},
  };
}

/** 清空卡片详情相关的会话 UI 状态（弹窗关闭、切项目或 CAS 冲突重载时调用）。 */
export function resetCardDetailUiState(state: TaskfoldProjectUiState): void {
  state.cardDraft = null;
  state.cardDraftError = null;
  state.deliveryBaseRevision = null;
  state.cardActivityTab = "comments";
  state.cardCommentDraft = "";
  state.cardMenuOpen = false;
  state.editingSourceReferenceId = null;
  state.addingSourceReference = false;
  state.addingProof = false;
  state.addingArtifact = false;
  state.editingDelivery = false;
  state.cardBlockFormOpen = false;
  state.addingCardRelation = false;
  state.cardImagePreview = null;
  state.detailSectionUi = createTaskfoldDetailSectionUiState();
}

/** 重置流程向导面板折叠与检查器抽屉状态。 */
export function resetWorkflowPanelUiState(state: TaskfoldProjectUiState): void {
  state.workflowPanelUi = createTaskfoldWorkflowPanelUiState();
  state.pstackPanelUi = createTaskfoldWorkflowPanelUiState();
}

/** 切换或离开项目时重置所有项目作用域的会话态，防止上一项目的状态泄漏到新项目。 */
export function resetProjectUiViewState(state: TaskfoldProjectUiState): void {
  state.focusRequirementId = null;
  state.collapsedCardIds = new Set();
  state.columnMenuId = null;
  state.quickAddColumnId = null;
  state.draggedCardId = null;
  state.dragOverColumnId = null;
  state.questionFilter = false;
  state.frontierFilter = false;
  state.delivery = null;
  state.pendingCardFields = {};
  state.cardSessionsByCardId = {};
  state.documents = [];
  state.selectedDocumentId = null;
  state.documentPreview = null;
  state.documentPreviewLoading = false;
  state.documentPreviewError = null;
  state.documentEditing = false;
  state.documentDraft = null;
  state.workflowEnv = null;
  state.workflowEnvLoading = false;
  state.workflowEnvError = null;
  state.workflowRouteAutoPicked = false;
  state.graphSelectedId = "";
  state.graphLinkTargetId = "";
  resetCardDetailUiState(state);
  resetWorkflowPanelUiState(state);
}
