// Taskfold 看板前端的宿主接口（`需求/18-多宿主架构.md` §5）。
//
// `packages/ui` 里的看板代码（`project-host.ts`、i18n）只经由这里的 `TaskfoldHost`
// 与宿主打交道，不直接碰 OpenClaw 的 `ControlUiHost`、`window.confirm` 或
// localStorage。第一个实现是 `openclaw-host.ts`（OpenClaw 原生 Control UI 注入），
// VS Code Webview 是第二个。本文件不得依赖任何宿主专属模块。
import type { TaskfoldLocalePreference } from "./i18n/index.ts";

/** 宿主推给前端的通知。 */
export type TaskfoldHostEvent =
  /** 宿主状态可能变了（前端目前只关心 `connected`），重新读取即可；允许重复、无变化地触发。 */
  | { type: "connection" }
  /** 看板数据有外部变更，前端应重新拉取。 */
  | { type: "changes" };

/** 宿主能力开关。关掉的能力，前端既不渲染对应界面，也不发对应请求。 */
export type TaskfoldHostCapabilities = {
  /**
   * 执行（派活）：卡片详情的执行区块、启动执行弹窗、`taskfold.cards.execution.*`，
   * 以及宿主自己的 `sessions.steer`、`chat.abort`。
   */
  readonly execution: boolean;
  /**
   * 卡片 CAS：`taskfold.cards.update` / `move` / `moveMilestone` 带上前端读到的 `expectedRevision`，
   * 宿主据此做比对，冲突时由宿主自己处理（VS Code 弹 Reload / Overwrite / View Diff），结果见
   * {@link TaskfoldCardWriteResult}。OpenClaw 网关的 move / moveMilestone 不接收这个参数，关闭。
   */
  readonly cardRevisionCheck: boolean;
  /** 卡片详情里的编辑模式（标题、正文）。保存走 `taskfold.cards.update` 并带基准 revision，宿主必须支持。 */
  readonly cardEditing: boolean;
  /**
   * 项目级管理：新建 / 归档 / 恢复 / 排序项目、「包含已归档」、项目设置页、跨项目移卡。
   * VS Code 的项目就是工作区里的文件夹，这些都没有意义，关闭。
   */
  readonly projectManagement: boolean;
  /** 资料库页（`taskfold.projects.documents.*`）。 */
  readonly documents: boolean;
  /** 卡片详情里「在编辑器中打开」原 md 文件（`taskfold.cards.openFile`）。 */
  readonly openCardFile: boolean;
  /**
   * 卡片流转动作：标记 / 解除阻塞、加入派发队列（`taskfold.cards.block` / `unblock` / `promote`）。
   * 这些是给 agent 调度用的；VS Code 不派活，关闭。
   */
  readonly cardFlow: boolean;
};

/**
 * 打开了 `cardRevisionCheck` 的宿主，对 `taskfold.cards.update` / `move` / `moveMilestone` 的返回。
 * 没有 `conflict`：一次写成。`conflict` 是用户在冲突框里的选择：
 * - `overwritten`：已在最新 revision 上重新应用了本地修改；
 * - `reloaded`：放弃本地修改，前端应丢掉草稿、重新读取；
 * - `cancelled`：什么都没写，本地草稿保留，可以再提交。
 */
export type TaskfoldCardWriteResult = {
  conflict?: "overwritten" | "reloaded" | "cancelled";
};

/** 看板可导航的页面视图（与 `project-view.ts` 的 `screen` 一致，不含 `"list"`）。 */
export type TaskfoldScreen =
  | "overview"
  | "board"
  | "graph"
  | "workflow"
  | "pstack"
  | "settings"
  | "documents"
  | "trash";

/** 向导页（Matt / pstack）不依赖已选项目，无项目时也可停留。 */
export function isTaskfoldGuideScreen(screen: TaskfoldScreen | undefined): screen is "workflow" | "pstack" {
  return screen === "workflow" || screen === "pstack";
}

/** 已派发到 Antigravity 后台对话的卡片会话记录（存插件数据区，不落盘进 Git 卡片文件）。 */
export type TaskfoldCardSessionRecord = {
  conversationId: string;
  createdAt: number;
  surface: string;
  title?: string;
};

export type TaskfoldAgentDispatchTarget = "current" | "new";

export type TaskfoldAgentDispatchOptions = {
  target?: TaskfoldAgentDispatchTarget;
  skill?: string;
};

/** 从卡片或特性向 Antigravity 对话派发（或降级复制到剪贴板）的结果。 */
export type TaskfoldAgentDispatchResult = {
  mode: "current_conversation" | "background_conversation" | "clipboard";
  conversationId?: string;
  prompt: string;
  cardId?: string;
  title?: string;
  skill?: string;
};

export type TaskfoldWorkflowGlobalSkillCheck = {
  readonly totalExpected: number;
  readonly installedCount: number;
  readonly installedSkills: string[];
  readonly missingSkills: string[];
  readonly agentsDirPath: string;
};

export type TaskfoldWorkflowScratchFeatureSummary = {
  readonly feature: string;
  readonly hasSpec: boolean;
  readonly hasMap: boolean;
  readonly issueCount: number;
  readonly frontierCount: number;
  readonly blockedCount: number;
  readonly completedCount: number;
};

export type TaskfoldWorkflowEnvReport = {
  readonly checkedAt: number;
  readonly workspacePath?: string;
  readonly projectKey?: string;
  readonly globalSkills: TaskfoldWorkflowGlobalSkillCheck;
  readonly repo: {
    readonly hasDocsAgentsTracker: boolean;
    readonly hasDocsAgentsTriageLabels: boolean;
    readonly hasDocsAgentsDomain: boolean;
    readonly trackerKind?: "local" | "github" | "gitlab" | "custom";
    readonly hasGlossary: boolean;
    readonly hasAdrDir: boolean;
    readonly hasTaskfoldDir: boolean;
    readonly hasScratchDir: boolean;
  };
  readonly scratch: {
    readonly featureCount: number;
    readonly totalIssues: number;
    readonly frontierCount: number;
    readonly blockedCount: number;
    readonly completedCount: number;
    readonly features: TaskfoldWorkflowScratchFeatureSummary[];
  };
  readonly mcpConnected: boolean;
};

/** 宿主可选提供的对话派发与上下文附着桥接（Antigravity MCP App 实现）。 */
export interface TaskfoldAgentBridge {
  readonly canDispatchSession: boolean;
  readonly canUpdateContext: boolean;
  dispatchCard(
    cardId: string,
    options?: TaskfoldAgentDispatchOptions,
  ): Promise<TaskfoldAgentDispatchResult>;
  dispatchFeature?(input: {
    projectId: string;
    featureSlug?: string;
    milestoneId?: string;
    skill: string;
    target?: TaskfoldAgentDispatchTarget;
  }): Promise<TaskfoldAgentDispatchResult>;
  dispatchFrontier?(input: {
    projectId: string;
    featureSlug?: string;
    target?: TaskfoldAgentDispatchTarget;
  }): Promise<TaskfoldAgentDispatchResult>;
  inspectWorkflowEnv?(input?: {
    projectId?: string;
    workspacePath?: string;
  }): Promise<TaskfoldWorkflowEnvReport>;
  dispatchSkill?(input: {
    projectId?: string;
    workspacePath?: string;
    skill: string;
    prompt?: string;
    target?: TaskfoldAgentDispatchTarget;
  }): Promise<TaskfoldAgentDispatchResult>;
  attachCardContext(cardId: string): Promise<void>;
  listCardSessions(cardId: string): Promise<TaskfoldCardSessionRecord[]>;
}

export interface TaskfoldHost {
  /** 按 method 名调用后端，失败时 reject（`Error.message` 直接展示给用户）。 */
  request<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  /** 订阅宿主通知；返回退订函数。注册时不会立即回调，初始状态由调用方自己读一次。 */
  subscribe(listener: (event: TaskfoldHostEvent) => void): () => void;
  /** 当前能否发请求；为 false 时前端禁用写操作并提示等待连接。 */
  readonly connected: boolean;
  /** 界面语言的初始值与回写。 */
  readonly locale: TaskfoldLocalePreference;
  /** 危险操作前的确认。用户取消或关闭对话框一律 resolve(false)，不 reject。 */
  confirm(message: string): Promise<boolean>;
  readonly capabilities: TaskfoldHostCapabilities;
  /**
   * 页面地址与「当前项目」的双向同步。有地址栏的宿主（OpenClaw：`?p.project=<id>`）提供它，
   * 这样每个项目都有可收藏、可分享的链接；VS Code 的项目就是工作区文件夹，没有这个概念。
   */
  readonly route?: TaskfoldRoute;
  /** 可选的宿主对话派发与上下文附着桥接（如 Antigravity MCP App）。 */
  readonly agentBridge?: TaskfoldAgentBridge;
}

export interface TaskfoldRoute {
  /** 地址里指定的项目 id；没有（总览页）则为 undefined。 */
  readonly projectId: string | undefined;
  /** 可选：宿主路由当前期望显示的子页面。 */
  readonly screen?: TaskfoldScreen;
  /** 可选：宿主路由当前期望打开的卡片详情弹窗 id。 */
  readonly cardId?: string;
  /** 可选：宿主当前打开的工作区路径（未初始化项目也可用于流程向导自检与派发）。 */
  readonly workspacePath?: string;
  /** 前端切换了项目（undefined 表示回到总览）：把它写进地址。与当前地址一致时不做事。 */
  setProject(projectId: string | undefined): void;
  /** 可选：前端切换子页面时同步宿主路由。 */
  setScreen?(screen: TaskfoldScreen): void;
  /** 可选：前端打开或关闭卡片详情弹窗时同步宿主路由。 */
  openCard?(cardId: string | undefined): void;
  /** 地址被外部改动（浏览器前进 / 后退、点了别的链接）时通知；返回退订函数。 */
  subscribe(listener: () => void): () => void;
}

let activeHost: TaskfoldHost | undefined;
let activeSignal: AbortSignal | undefined;

/**
 * 绑定当前宿主实现，返回解绑函数。`signal` 是宿主的生命周期信号（OpenClaw 在
 * 卸载插件时 abort），abort 之后 `taskfoldHost()` 立即抛错。
 */
export function bindTaskfoldHost(host: TaskfoldHost, signal?: AbortSignal): () => void {
  activeHost = host;
  activeSignal = signal;
  return () => {
    if (activeHost === host) {
      activeHost = undefined;
      activeSignal = undefined;
    }
  };
}

/**
 * 当前绑定的宿主。插件已停用（解绑或 `signal` 已 abort）时抛错，让残留的异步回调
 * 大声失败，而不是去碰一个过期的宿主。
 */
export function taskfoldHost(): TaskfoldHost {
  if (!activeHost || activeSignal?.aborted) {
    throw new Error("Taskfold is no longer active. Reload the plugin to continue.");
  }
  return activeHost;
}
