import type {
  TaskfoldBoardMetadata,
  TaskfoldBoardViewSettings,
  TaskfoldCard,
  TaskfoldChange,
} from "@taskfold/core/contract/index.js";

export type TaskfoldScreen =
  | "overview"
  | "board"
  | "graph"
  | "workflow"
  | "settings"
  | "statuses"
  | "documents"
  | "trash";

export type AntigravityUiLocale = "en" | "zh-CN";

export type AntigravityUiPrefs = {
  locale?: AntigravityUiLocale;
  lastProjectKey?: string;
};

export type AntigravityChangeCursor = TaskfoldChange;

export type AntigravityProjectMetadata = Omit<
  TaskfoldBoardMetadata,
  | "id"
  | "name"
  | "position"
  | "archivedAt"
  | "boardView"
  | "defaultWorkspace"
  | "createdAt"
  | "updatedAt"
> & {
  createdAt?: number;
  updatedAt?: number;
};

export type AntigravityRegistryProjectEntry = {
  key: string;
  name: string;
  boardId: string;
  dataDir: string;
  workspacePath?: string;
  standalone?: boolean;
  position?: number;
  archivedAt?: number;
  boardView?: TaskfoldBoardViewSettings;
  metadata?: AntigravityProjectMetadata;
};

export type AntigravityRegistryFile = {
  version: 1;
  projects: AntigravityRegistryProjectEntry[];
  uiPrefs: AntigravityUiPrefs;
};

export type TaskfoldCardSessionRecord = {
  conversationId: string;
  createdAt: number;
  surface: string;
  title?: string;
};

export type AntigravityCardSessionsFile = {
  version: 1;
  sessions: Record<string, TaskfoldCardSessionRecord[]>;
};

export type OpenBoardProjectSummary = {
  key: string;
  name: string;
  boardId: string;
  workspacePath?: string;
  total: number;
  active: number;
};

export type OpenBoardPayload = {
  ok: true;
  focusedProjectKey?: string;
  initialCardId?: string;
  initialScreen?: TaskfoldScreen;
  workspacePath?: string;
  projectsSummary: OpenBoardProjectSummary[];
  uiPrefs: AntigravityUiPrefs;
};

export type AppRpcConflictPayload = {
  cardId: string;
  expectedRevision: number;
  latestCard: TaskfoldCard;
  reason: string;
};

export type AppRpcResponse =
  | { ok: true; result: unknown }
  | { ok: false; conflict: AppRpcConflictPayload }
  | { ok: false; error: { code: string; message: string } };

export type AppChangesResponse = {
  changed: boolean;
  cursor: AntigravityChangeCursor;
};

export type AntigravityDispatchPrepareResult = {
  mode?: "card" | "feature" | "frontier" | "skill";
  cardId?: string;
  displayId?: string;
  featureSlug?: string;
  skill?: string;
  projectKey: string;
  title: string;
  prompt: string;
  contextSummary: string;
  workspacePath?: string;
};
