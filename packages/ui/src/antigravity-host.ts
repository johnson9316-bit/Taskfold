// `TaskfoldHost` 的 Antigravity MCP App 实现。
//
// 本文件是 `packages/ui/src/` 中唯一允许导入 `@modelcontextprotocol/ext-apps` 的模块：
// - 在 `connect()` 之前注册 `ontoolinput` / `ontoolresult` / `ontoolcancelled` / `onhostcontextchanged`；
// - 用 `Semaphore(3)` 限流全部 `app.callServerTool` 调用，避开宿主 4 并发上限；
// - 主题变更同步写入 `applyDocumentTheme(theme)`、`document.documentElement.dataset.themeResolved`
//   及 `applyHostStyleVariables(...)`；
// - 并发写入冲突（`cards.update` / `cards.move` / `cards.moveMilestone`）通过挂载到 `<taskfold-app>`
//   内的 `<openclaw-modal-dialog>` 弹窗让用户选择 Reload / Overwrite / Cancel（Overwrite 用 `for (;;)` 循环重放）；
// - 仅在页面可见且存在 `subscribe` 订阅者时每 `pollIntervalMs`（默认 4000ms）轻量轮询 `app_taskfold_changes`。
import type {
  McpUiHostCapabilities,
  McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import { z } from "zod";
import "./components/modal-dialog.ts";
import type {
  TaskfoldAgentBridge,
  TaskfoldAgentDispatchOptions,
  TaskfoldAgentDispatchResult,
  TaskfoldAgentDispatchTarget,
  TaskfoldCardSessionRecord,
  TaskfoldHost,
  TaskfoldHostCapabilities,
  TaskfoldHostEvent,
  TaskfoldRoute,
  TaskfoldScreen,
  TaskfoldWorkflowEnvReport,
} from "./host.ts";
import {
  resolveInitialTaskfoldLocale,
  resolveTaskfoldLocale,
  type TaskfoldLocale,
} from "./i18n/index.ts";

// 严格 CSP 沙箱禁止 eval / new Function：必须在任何 Zod schema 初始化之前关闭 JIT，
// 且延后动态加载在模块顶层创建 Zod schema 的 `@modelcontextprotocol/ext-apps`，
// 避免 Zod 的 `allowsEval` 探测触发浏览器 `securitypolicyviolation` DOM 事件。
z.config({ jitless: true });

type ExtAppsModule = typeof import("@modelcontextprotocol/ext-apps");
let extAppsModule: ExtAppsModule | null = null;
let extAppsLoadPromise: Promise<ExtAppsModule> | null = null;

async function loadExtApps(): Promise<ExtAppsModule> {
  if (extAppsModule) {
    return extAppsModule;
  }
  extAppsLoadPromise ??= import("@modelcontextprotocol/ext-apps").then((mod) => {
    extAppsModule = mod;
    return mod;
  });
  return await extAppsLoadPromise;
}

const ToggleAuxPaneResultSchema = z
  .object({
    isError: z.boolean().optional(),
  })
  .passthrough();

const VALID_SCREENS = new Set<TaskfoldScreen>([
  "overview",
  "board",
  "graph",
  "workflow",
  "settings",
  "statuses",
  "documents",
  "trash",
]);

export type AntigravitySurface = "global" | "aux_pane" | "inline";

export interface AppTransportClient {
  ontoolinput: ((params: { arguments?: Record<string, unknown> }) => void) | undefined;
  ontoolresult:
    | ((params: {
        content?: Array<{ type?: string; text?: string }>;
        structuredContent?: Record<string, unknown>;
        isError?: boolean;
      }) => void)
    | undefined;
  ontoolcancelled: ((params: { reason?: string }) => void) | undefined;
  onhostcontextchanged: ((ctx: McpUiHostContext) => void) | undefined;
  connect(): Promise<void>;
  close?(): Promise<void>;
  getHostCapabilities(): McpUiHostCapabilities | undefined;
  getHostContext(): McpUiHostContext | undefined;
  callServerTool(params: {
    name: string;
    arguments?: Record<string, unknown>;
  }): Promise<{
    content?: Array<{ type?: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  }>;
  sendMessage(params: {
    role: "user";
    content: Array<{ type: "text"; text: string }>;
    _meta?: Record<string, unknown>;
  }): Promise<{ isError?: boolean; _meta?: Record<string, unknown>; [k: string]: unknown }>;
  updateModelContext(params: {
    content?: Array<{ type: "text"; text: string }>;
    structuredContent?: Record<string, unknown>;
  }): Promise<{ _meta?: Record<string, unknown>; [k: string]: unknown }>;
  openLink(params: { url: string }): Promise<{ isError?: boolean }>;
  request<T>(
    req: { method: string; params?: Record<string, unknown> },
    schema: z.ZodType<T>,
  ): Promise<T>;
}

export type AntigravityTaskfoldHostOptions = {
  appFactory?: () => AppTransportClient;
  appName?: string;
  appVersion?: string;
  maxConcurrentCalls?: number;
  pollIntervalMs?: number;
};

export type AntigravityTaskfoldHost = TaskfoldHost & {
  connect(): Promise<void>;
  disconnect(): void;
  openExternalLink(url: string): Promise<boolean>;
  readonly canOpenLinks: boolean;
};

type AntigravityUiPrefs = {
  locale?: TaskfoldLocale;
  lastProjectKey?: string;
};

type AppRpcConflict = {
  cardId: string;
  expectedRevision: number;
  latestCard?: TaskfoldCard;
  reason?: string;
};

type AppRpcOutcome =
  | { kind: "ok"; result: unknown }
  | { kind: "conflict"; conflict: AppRpcConflict };

type ChangeCursor = {
  epoch: string;
  revision: number;
};

type DispatchPrepareResponse = {
  mode?: "card" | "feature" | "frontier" | "skill";
  cardId?: string;
  displayId?: string;
  featureSlug?: string;
  skill?: string;
  title?: string;
  prompt: string;
  contextSummary?: string;
};

class Semaphore {
  private readonly maxConcurrency: number;
  private activeCount = 0;
  private readonly queue: Array<() => void> = [];

  constructor(maxConcurrency = 3) {
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
      throw new Error(`Invalid maxConcurrency: ${maxConcurrency}`);
    }
    this.maxConcurrency = maxConcurrency;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await task();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.activeCount < this.maxConcurrency) {
      this.activeCount += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.queue.push(() => {
        this.activeCount += 1;
        resolve();
      });
    });
  }

  private release(): void {
    this.activeCount = Math.max(0, this.activeCount - 1);
    const next = this.queue.shift();
    if (next) {
      next();
    }
  }
}

function inferSurface(
  hostCaps: McpUiHostCapabilities | undefined,
  rawCtx: McpUiHostContext | undefined,
): AntigravitySurface {
  if (!hostCaps?.message) {
    return "global";
  }
  const dims = rawCtx?.containerDimensions as
    | { maxHeight?: number; height?: number }
    | undefined;
  if (dims && typeof dims.maxHeight === "number") {
    return "inline";
  }
  return "aux_pane";
}

function extractTextContent(
  content: Array<{ type?: string; text?: string }> | undefined,
): string {
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text ?? "")
    .join("\n")
    .trim();
}

function extractToolPayload(result: {
  content?: Array<{ type?: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
} | undefined): unknown {
  if (!result) {
    return undefined;
  }
  if (result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const rawText = extractTextContent(result.content);
  if (!rawText) {
    return undefined;
  }
  try {
    return JSON.parse(rawText);
  } catch {
    return { text: rawText };
  }
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function parseScreen(value: unknown): TaskfoldScreen | undefined {
  return typeof value === "string" && VALID_SCREENS.has(value as TaskfoldScreen)
    ? (value as TaskfoldScreen)
    : undefined;
}

function isValidChangeCursor(value: unknown): value is ChangeCursor {
  return Boolean(
    value &&
      typeof value === "object" &&
      typeof (value as ChangeCursor).epoch === "string" &&
      Number.isSafeInteger((value as ChangeCursor).revision),
  );
}

function extractUiPrefs(raw: unknown): AntigravityUiPrefs {
  if (!raw || typeof raw !== "object") {
    return {};
  }
  const record = raw as Record<string, unknown>;
  const source =
    record.uiPrefs && typeof record.uiPrefs === "object"
      ? (record.uiPrefs as Record<string, unknown>)
      : record;
  const prefs: AntigravityUiPrefs = {};
  if (typeof source.locale === "string" && source.locale.trim()) {
    prefs.locale = resolveTaskfoldLocale(source.locale);
  }
  if (typeof source.lastProjectKey === "string" && source.lastProjectKey.trim()) {
    prefs.lastProjectKey = source.lastProjectKey.trim();
  }
  return prefs;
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
  textarea.className = "taskfold-antigravity-clipboard-fallback";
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

type ModalText = {
  confirmTitle: string;
  confirmOk: string;
  cancel: string;
  conflictTitle: string;
  conflictMessage: (title: string, latestRev: number | string, expectedRev: number | string) => string;
  conflictDetail: string;
  reload: string;
  overwrite: string;
};

const MODAL_STRINGS: Record<TaskfoldLocale, ModalText> = {
  en: {
    confirmTitle: "Confirm action",
    confirmOk: "Confirm",
    cancel: "Cancel",
    conflictTitle: "Write conflict",
    conflictMessage: (title, latestRev, expectedRev) =>
      `"${title}" was changed by someone else (latest revision v${latestRev}, your revision v${expectedRev}).`,
    conflictDetail:
      "Reload discards your unsaved edits and loads the latest card. Overwrite applies your edits on top of the latest version. Cancel keeps your local draft.",
    reload: "Reload",
    overwrite: "Overwrite",
  },
  "zh-CN": {
    confirmTitle: "确认操作",
    confirmOk: "确认",
    cancel: "取消",
    conflictTitle: "写入冲突",
    conflictMessage: (title, latestRev, expectedRev) =>
      `「${title}」在你打开之后已被其他人修改（最新版本 v${latestRev}，你的基准 v${expectedRev}）。`,
    conflictDetail:
      "重新加载：放弃本地未保存的修改并读取最新卡片；覆盖：以最新版本为基准重新写入你的修改；取消：保留当前编辑内容，稍后再提交。",
    reload: "重新加载",
    overwrite: "覆盖",
  },
};

function modalMountRoot(): Element | null {
  if (typeof document === "undefined") {
    return null;
  }
  return document.querySelector("taskfold-app") ?? document.body;
}

function showDomConfirmModal(message: string, locale: TaskfoldLocale): Promise<boolean> {
  const mountRoot = modalMountRoot();
  if (!mountRoot) {
    return Promise.resolve(false);
  }
  const strings = MODAL_STRINGS[locale];
  return new Promise<boolean>((resolve) => {
    const dialog = document.createElement("openclaw-modal-dialog");
    dialog.setAttribute("data-antigravity-modal", "confirm");

    const panel = document.createElement("section");
    panel.className = "taskfold-antigravity-dialog";
    panel.setAttribute("role", "document");

    const title = document.createElement("h3");
    title.className = "taskfold-antigravity-dialog__title";
    title.textContent = strings.confirmTitle;

    const body = document.createElement("p");
    body.className = "taskfold-antigravity-dialog__message";
    body.textContent = message;

    const actions = document.createElement("footer");
    actions.className = "taskfold-antigravity-dialog__actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "tf-btn";
    cancelBtn.setAttribute("data-confirm-action", "cancel");
    cancelBtn.textContent = strings.cancel;

    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "tf-btn tf-btn--primary";
    okBtn.setAttribute("data-confirm-action", "confirm");
    okBtn.textContent = strings.confirmOk;

    actions.append(cancelBtn, okBtn);
    panel.append(title, body, actions);
    dialog.append(panel);

    let settled = false;
    const finish = (confirmed: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      dialog.remove();
      resolve(confirmed);
    };

    cancelBtn.addEventListener("click", () => finish(false));
    okBtn.addEventListener("click", () => finish(true));
    dialog.addEventListener("modal-cancel", () => finish(false));
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) {
        finish(false);
      }
    });

    mountRoot.append(dialog);
    queueMicrotask(() => {
      if (dialog.isConnected) {
        okBtn.focus();
      }
    });
  });
}

function showDomConflictModal(
  conflict: AppRpcConflict,
  locale: TaskfoldLocale,
): Promise<"reload" | "overwrite" | "cancel"> {
  const mountRoot = modalMountRoot();
  if (!mountRoot) {
    return Promise.resolve("cancel");
  }
  const strings = MODAL_STRINGS[locale];
  const cardTitle = conflict.latestCard?.title ?? conflict.cardId;
  const latestRev =
    typeof conflict.latestCard?.revision === "number" ? conflict.latestCard.revision : "?";
  const expectedRev =
    typeof conflict.expectedRevision === "number" ? conflict.expectedRevision : "?";

  return new Promise<"reload" | "overwrite" | "cancel">((resolve) => {
    const dialog = document.createElement("openclaw-modal-dialog");
    dialog.setAttribute("data-antigravity-modal", "conflict");

    const panel = document.createElement("section");
    panel.className = "taskfold-antigravity-dialog";
    panel.setAttribute("role", "document");

    const title = document.createElement("h3");
    title.className = "taskfold-antigravity-dialog__title";
    title.textContent = strings.conflictTitle;

    const body = document.createElement("p");
    body.className = "taskfold-antigravity-dialog__message";
    body.textContent = strings.conflictMessage(cardTitle, latestRev, expectedRev);

    const detail = document.createElement("p");
    detail.className = "taskfold-antigravity-dialog__detail";
    detail.textContent = conflict.reason
      ? `${strings.conflictDetail} (${conflict.reason})`
      : strings.conflictDetail;

    const actions = document.createElement("footer");
    actions.className = "taskfold-antigravity-dialog__actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "tf-btn";
    cancelBtn.setAttribute("data-conflict-action", "cancel");
    cancelBtn.textContent = strings.cancel;

    const reloadBtn = document.createElement("button");
    reloadBtn.type = "button";
    reloadBtn.className = "tf-btn";
    reloadBtn.setAttribute("data-conflict-action", "reload");
    reloadBtn.textContent = strings.reload;

    const overwriteBtn = document.createElement("button");
    overwriteBtn.type = "button";
    overwriteBtn.className = "tf-btn tf-btn--primary";
    overwriteBtn.setAttribute("data-conflict-action", "overwrite");
    overwriteBtn.textContent = strings.overwrite;

    actions.append(cancelBtn, reloadBtn, overwriteBtn);
    panel.append(title, body, detail, actions);
    dialog.append(panel);

    let settled = false;
    const finish = (choice: "reload" | "overwrite" | "cancel") => {
      if (settled) {
        return;
      }
      settled = true;
      dialog.remove();
      resolve(choice);
    };

    cancelBtn.addEventListener("click", () => finish("cancel"));
    reloadBtn.addEventListener("click", () => finish("reload"));
    overwriteBtn.addEventListener("click", () => finish("overwrite"));
    dialog.addEventListener("modal-cancel", () => finish("cancel"));
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) {
        finish("cancel");
      }
    });

    mountRoot.append(dialog);
    queueMicrotask(() => {
      if (dialog.isConnected) {
        reloadBtn.focus();
      }
    });
  });
}

export function createAntigravityTaskfoldHost(
  options: AntigravityTaskfoldHostOptions = {},
): AntigravityTaskfoldHost {
  const semaphore = new Semaphore(options.maxConcurrentCalls ?? 3);
  const pollIntervalMs = options.pollIntervalMs ?? 4_000;
  const listeners = new Set<(event: TaskfoldHostEvent) => void>();
  const routeListeners = new Set<() => void>();

  let app: AppTransportClient | null = null;
  let connectPromise: Promise<void> | null = null;
  let connected = false;
  let hostCaps: McpUiHostCapabilities | undefined;
  let hostContext: McpUiHostContext | undefined;
  let surface: AntigravitySurface = "global";
  let uiPrefs: AntigravityUiPrefs = {};

  let routeProjectId: string | undefined;
  let routeScreen: TaskfoldScreen | undefined;
  let routeCardId: string | undefined;
  let routeWorkspacePath: string | undefined;

  let pollGeneration = 0;
  let pollTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
  let changeCursor: ChangeCursor | undefined;

  const emit = (event: TaskfoldHostEvent) => {
    for (const listener of Array.from(listeners)) {
      listener(event);
    }
  };

  const emitRoute = () => {
    for (const listener of Array.from(routeListeners)) {
      listener();
    }
  };

  const currentLocale = (): TaskfoldLocale => {
    const browserLocale =
      typeof globalThis.navigator?.language === "string" ? globalThis.navigator.language : null;
    return resolveInitialTaskfoldLocale({
      storedLocale: uiPrefs.locale,
      hostLocale: hostContext?.locale,
      browserLocale,
    });
  };

  const applyHostContext = (ctx: McpUiHostContext | undefined) => {
    if (ctx) {
      hostContext = { ...hostContext, ...ctx };
    }
    hostCaps = app?.getHostCapabilities();
    surface = inferSurface(hostCaps, hostContext);

    if (typeof document !== "undefined") {
      const themeSource = ctx?.theme ?? hostContext?.theme;
      const resolvedTheme =
        themeSource === "dark" || themeSource === "light"
          ? themeSource
          : typeof window !== "undefined" &&
              window.matchMedia?.("(prefers-color-scheme: dark)")?.matches
            ? "dark"
            : "light";
      extAppsModule?.applyDocumentTheme(resolvedTheme);
      document.documentElement.dataset.themeResolved = resolvedTheme;

      const vars = ctx?.styles?.variables ?? hostContext?.styles?.variables;
      if (vars) {
        extAppsModule?.applyHostStyleVariables(vars);
      }
      if (ctx?.styles?.css?.fonts) {
        extAppsModule?.applyHostFonts(ctx.styles.css.fonts);
      }
    }
  };

  const callServerTool = async (
    name: string,
    args?: Record<string, unknown>,
  ): Promise<{
    content?: Array<{ type?: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  }> => {
    const client = app;
    if (!connected || !client) {
      throw new Error("Antigravity Taskfold host is not connected.");
    }
    return await semaphore.run(() =>
      client.callServerTool({
        name,
        arguments: args ?? {},
      }),
    );
  };

  const invokeAppRpcRaw = async (
    method: string,
    params?: Record<string, unknown>,
  ): Promise<AppRpcOutcome> => {
    const raw = await callServerTool("app_taskfold_rpc", {
      method,
      ...(params ? { params } : {}),
    });
    const payload = extractToolPayload(raw);

    if (raw.isError) {
      const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : undefined;
      const errObj =
        record?.error && typeof record.error === "object"
          ? (record.error as Record<string, unknown>)
          : undefined;
      const errMsg =
        nonEmptyString(errObj?.message) ??
        nonEmptyString(record?.error) ??
        nonEmptyString(extractTextContent(raw.content)) ??
        `MCP tool '${method}' failed.`;
      throw new Error(errMsg);
    }

    if (!payload || typeof payload !== "object") {
      throw new Error(`Invalid RPC response from '${method}'.`);
    }

    const record = payload as Record<string, unknown>;
    if (record.ok === true) {
      return { kind: "ok", result: record.result };
    }
    if (record.ok === false) {
      if (record.conflict && typeof record.conflict === "object") {
        return { kind: "conflict", conflict: record.conflict as AppRpcConflict };
      }
      const errObj =
        record.error && typeof record.error === "object"
          ? (record.error as Record<string, unknown>)
          : undefined;
      const errMsg =
        nonEmptyString(errObj?.message) ??
        nonEmptyString(record.message) ??
        nonEmptyString(errObj?.code) ??
        `RPC '${method}' failed.`;
      throw new Error(errMsg);
    }

    throw new Error(`Unexpected RPC envelope from '${method}'.`);
  };

  const invokeAppRpc = async <T = unknown>(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T> => {
    const first = await invokeAppRpcRaw(method, params);
    if (first.kind === "ok") {
      return first.result as T;
    }

    let currentConflict = first.conflict;
    for (;;) {
      const choice = await showDomConflictModal(currentConflict, currentLocale());
      if (choice === "reload") {
        return { conflict: "reloaded" } as T;
      }
      if (choice === "cancel") {
        return { conflict: "cancelled" } as T;
      }
      const latestRevision =
        typeof currentConflict.latestCard?.revision === "number"
          ? currentConflict.latestCard.revision
          : undefined;
      const retryParams: Record<string, unknown> = {
        ...params,
        ...(latestRevision !== undefined ? { expectedRevision: latestRevision } : {}),
      };
      const retry = await invokeAppRpcRaw(method, retryParams);
      if (retry.kind === "ok") {
        const base =
          retry.result && typeof retry.result === "object"
            ? (retry.result as Record<string, unknown>)
            : { result: retry.result };
        return { ...base, conflict: "overwritten" } as T;
      }
      currentConflict = retry.conflict;
    }
  };

  const handleToolResult = (result: {
    content?: Array<{ type?: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  }) => {
    if (result?.isError) {
      return;
    }
    const payload = extractToolPayload(result);
    if (!payload || typeof payload !== "object") {
      return;
    }
    const record = payload as Record<string, unknown>;
    if (record.uiPrefs && typeof record.uiPrefs === "object") {
      uiPrefs = { ...uiPrefs, ...extractUiPrefs(record.uiPrefs) };
    }

    const isOpenBoardResult =
      "focusedProjectKey" in record ||
      "initialScreen" in record ||
      "initialCardId" in record ||
      "projectsSummary" in record ||
      "workspacePath" in record;
    if (!isOpenBoardResult) {
      return;
    }

    const nextProjectId = nonEmptyString(record.focusedProjectKey);
    const nextScreen =
      parseScreen(record.initialScreen) ?? (nextProjectId ? "board" : "overview");
    const nextCardId = nonEmptyString(record.initialCardId);
    const nextWorkspacePath = nonEmptyString(record.workspacePath);

    const changed =
      nextProjectId !== routeProjectId ||
      nextScreen !== routeScreen ||
      nextCardId !== routeCardId ||
      nextWorkspacePath !== routeWorkspacePath;

    routeProjectId = nextProjectId;
    routeScreen = nextScreen;
    routeCardId = nextCardId;
    routeWorkspacePath = nextWorkspacePath;

    if (changed) {
      emitRoute();
    }
  };

  const stopPolling = () => {
    pollGeneration += 1;
    if (pollTimer !== undefined) {
      globalThis.clearTimeout(pollTimer);
      pollTimer = undefined;
    }
    changeCursor = undefined;
  };

  const scheduleNextPoll = (generation: number) => {
    if (generation !== pollGeneration || !connected || listeners.size === 0) {
      return;
    }
    pollTimer = globalThis.setTimeout(() => {
      void runPollTick(generation);
    }, pollIntervalMs);
  };

  const runPollTick = async (generation: number) => {
    pollTimer = undefined;
    if (generation !== pollGeneration || !connected || listeners.size === 0) {
      return;
    }
    const visible = typeof document === "undefined" || document.visibilityState === "visible";
    if (visible && app) {
      try {
        const raw = await callServerTool(
          "app_taskfold_changes",
          changeCursor ? { cursor: changeCursor } : {},
        );
        if (generation !== pollGeneration || !connected || listeners.size === 0) {
          return;
        }
        if (!raw.isError) {
          const payload = extractToolPayload(raw) as
            | { changed?: unknown; cursor?: unknown }
            | undefined;
          if (payload && isValidChangeCursor(payload.cursor)) {
            changeCursor = payload.cursor;
          }
          if (payload?.changed === true) {
            emit({ type: "changes" });
          }
        }
      } catch {
        // 轮询遇到临时错误时不破坏状态，等待下一轮调度
      }
    }
    scheduleNextPoll(generation);
  };

  const ensurePolling = () => {
    if (!connected || listeners.size === 0 || pollTimer !== undefined) {
      return;
    }
    const generation = ++pollGeneration;
    scheduleNextPoll(generation);
  };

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
    setProject(next) {
      if (next === routeProjectId) {
        return;
      }
      routeProjectId = next;
      if (!next) {
        if (routeScreen !== "workflow") {
          routeScreen = "overview";
        }
        routeCardId = undefined;
      } else if (!routeScreen || routeScreen === "overview") {
        routeScreen = "board";
      }
      if (connected) {
        void invokeAppRpc("taskfold.antigravity.prefs.set", {
          lastProjectKey: next ?? null,
        }).catch(() => {
          // 忽略偏好回写失败
        });
      }
    },
    setScreen(screen) {
      if (!VALID_SCREENS.has(screen)) {
        return;
      }
      if (screen !== "overview" && screen !== "workflow" && !routeProjectId) {
        return;
      }
      if (screen === routeScreen) {
        return;
      }
      routeScreen = screen;
    },
    openCard(cardId) {
      if (cardId === routeCardId) {
        return;
      }
      routeCardId = cardId;
    },
    subscribe(listener) {
      routeListeners.add(listener);
      return () => {
        routeListeners.delete(listener);
      };
    },
  };

  const sendPreparedPrompt = async (
    prepared: DispatchPrepareResponse,
    target: TaskfoldAgentDispatchTarget = "current",
    fallbackCardId?: string,
  ): Promise<TaskfoldAgentDispatchResult> => {
    const resolvedCardId = prepared.cardId ?? fallbackCardId;
    if (hostCaps?.message && connected && app) {
      try {
        const res = await app.sendMessage({
          role: "user",
          content: [{ type: "text", text: prepared.prompt }],
          ...(target === "new"
            ? { _meta: { "com.google.antigravity/message": { target: "new" } } }
            : {}),
        });
        if (!res?.isError) {
          if (target === "new") {
            const metaEntry = (
              res?._meta as Record<string, Record<string, unknown> | undefined> | undefined
            )?.["com.google.antigravity/message"];
            const conversationId = nonEmptyString(metaEntry?.conversationId);
            if (conversationId && resolvedCardId) {
              await invokeAppRpc("taskfold.antigravity.dispatch.record", {
                cardId: resolvedCardId,
                conversationId,
                surface,
                ...(prepared.title ? { title: prepared.title } : {}),
              }).catch(() => {
                // 派发已成功时不因落盘失败覆盖结果
              });
            }
            return {
              mode: "background_conversation",
              ...(conversationId ? { conversationId } : {}),
              prompt: prepared.prompt,
              ...(resolvedCardId ? { cardId: resolvedCardId } : {}),
              ...(prepared.title ? { title: prepared.title } : {}),
              ...(prepared.skill ? { skill: prepared.skill } : {}),
            };
          }
          return {
            mode: "current_conversation",
            prompt: prepared.prompt,
            ...(resolvedCardId ? { cardId: resolvedCardId } : {}),
            ...(prepared.title ? { title: prepared.title } : {}),
            ...(prepared.skill ? { skill: prepared.skill } : {}),
          };
        }
      } catch {
        // 发送会话消息失败时降级到剪贴板复制
      }
    }

    await copyTextToClipboard(prepared.prompt);
    return {
      mode: "clipboard",
      prompt: prepared.prompt,
      ...(resolvedCardId ? { cardId: resolvedCardId } : {}),
      ...(prepared.title ? { title: prepared.title } : {}),
      ...(prepared.skill ? { skill: prepared.skill } : {}),
    };
  };

  const agentBridge: TaskfoldAgentBridge = {
    get canDispatchSession() {
      return Boolean(hostCaps?.message);
    },
    get canUpdateContext() {
      return Boolean(hostCaps?.updateModelContext);
    },
    async dispatchCard(
      cardId: string,
      options: TaskfoldAgentDispatchOptions = {},
    ): Promise<TaskfoldAgentDispatchResult> {
      const prepared = await invokeAppRpc<DispatchPrepareResponse>(
        "taskfold.antigravity.dispatch.prepare",
        {
          cardId,
          ...(options.skill ? { skill: options.skill } : {}),
        },
      );
      return await sendPreparedPrompt(prepared, options.target ?? "current", cardId);
    },
    async dispatchFeature(input): Promise<TaskfoldAgentDispatchResult> {
      const prepared = await invokeAppRpc<DispatchPrepareResponse>(
        "taskfold.antigravity.dispatch.prepare",
        {
          mode: "feature",
          projectKey: input.projectId,
          ...(input.featureSlug ? { featureSlug: input.featureSlug } : {}),
          ...(input.milestoneId ? { milestoneId: input.milestoneId } : {}),
          skill: input.skill,
        },
      );
      return await sendPreparedPrompt(prepared, input.target ?? "current");
    },
    async dispatchFrontier(input): Promise<TaskfoldAgentDispatchResult> {
      const prepared = await invokeAppRpc<DispatchPrepareResponse>(
        "taskfold.antigravity.dispatch.prepare",
        {
          mode: "frontier",
          projectKey: input.projectId,
          ...(input.featureSlug ? { featureSlug: input.featureSlug } : {}),
        },
      );
      return await sendPreparedPrompt(prepared, input.target ?? "current");
    },
    async inspectWorkflowEnv(input = {}): Promise<TaskfoldWorkflowEnvReport> {
      const explicitProjectKey = nonEmptyString(input.projectId);
      const explicitWorkspacePath = nonEmptyString(input.workspacePath);
      const projectKey = explicitProjectKey ?? (explicitWorkspacePath ? undefined : routeProjectId);
      const workspacePath =
        explicitWorkspacePath ?? (explicitProjectKey ? undefined : routeWorkspacePath);
      const res = await invokeAppRpc<{ report?: TaskfoldWorkflowEnvReport }>(
        "taskfold.antigravity.workflow.inspect",
        {
          ...(projectKey ? { projectKey } : {}),
          ...(workspacePath ? { workspacePath } : {}),
        },
      );
      if (!res?.report || typeof res.report !== "object") {
        throw new Error("Invalid workflow environment inspection report.");
      }
      return res.report;
    },
    async dispatchSkill(input): Promise<TaskfoldAgentDispatchResult> {
      const explicitProjectKey = nonEmptyString(input.projectId);
      const explicitWorkspacePath = nonEmptyString(input.workspacePath);
      const projectKey = explicitProjectKey ?? (explicitWorkspacePath ? undefined : routeProjectId);
      const workspacePath =
        explicitWorkspacePath ?? (explicitProjectKey ? undefined : routeWorkspacePath);
      const prompt = nonEmptyString(input.prompt);
      const prepared = await invokeAppRpc<DispatchPrepareResponse>(
        "taskfold.antigravity.dispatch.prepare",
        {
          mode: "skill",
          skill: input.skill,
          ...(projectKey ? { projectKey } : {}),
          ...(workspacePath ? { workspacePath } : {}),
          ...(prompt ? { prompt } : {}),
        },
      );
      return await sendPreparedPrompt(prepared, input.target ?? "current");
    },
    async attachCardContext(cardId: string): Promise<void> {
      if (!connected || !app || !hostCaps?.updateModelContext) {
        throw new Error("Model context updates are unavailable in this view.");
      }
      const prepared = await invokeAppRpc<DispatchPrepareResponse>(
        "taskfold.antigravity.dispatch.prepare",
        { cardId },
      );
      const summary = nonEmptyString(prepared.contextSummary) ?? prepared.prompt;
      await app.updateModelContext({
        content: [{ type: "text", text: summary }],
      });
    },
    async listCardSessions(cardId: string): Promise<TaskfoldCardSessionRecord[]> {
      const res = await invokeAppRpc<
        { sessions?: TaskfoldCardSessionRecord[] } | TaskfoldCardSessionRecord[]
      >("taskfold.antigravity.sessions.list", { cardId });
      if (Array.isArray(res)) {
        return res;
      }
      return Array.isArray(res?.sessions) ? res.sessions : [];
    },
  };

  const capabilities: TaskfoldHostCapabilities = {
    execution: false,
    cardRevisionCheck: true,
    cardEditing: true,
    projectManagement: true,
    documents: true,
    get openCardFile() {
      return surface !== "global";
    },
    cardFlow: true,
  };

  return {
    async connect() {
      if (connected) {
        return;
      }
      if (connectPromise) {
        return connectPromise;
      }

      connectPromise = (async () => {
        const extApps = await loadExtApps();
        const client: AppTransportClient = options.appFactory
          ? options.appFactory()
          : (new extApps.App(
              {
                name: options.appName ?? "Taskfold",
                version: options.appVersion ?? "0.2.0",
              },
              {},
            ) as unknown as AppTransportClient);

        app = client;

        // 严格在 connect() 之前注册宿主通知回调，防止丢失首包工具输入/结果/上下文变更
        client.ontoolinput = () => {};
        client.ontoolresult = (result) => {
          handleToolResult(result);
        };
        client.ontoolcancelled = () => {};
        client.onhostcontextchanged = (ctx) => {
          applyHostContext(ctx);
        };

        await client.connect();
        connected = true;
        hostCaps = client.getHostCapabilities();
        hostContext = client.getHostContext();
        applyHostContext(hostContext);

        // 预读持久化 UI 偏好，确保 <taskfold-app> 挂载前 locale.initial() 已就绪
        try {
          const prefsRaw = await invokeAppRpc("taskfold.antigravity.prefs.get");
          uiPrefs = { ...extractUiPrefs(prefsRaw), ...uiPrefs };
        } catch {
          uiPrefs = { ...uiPrefs };
        }

        emit({ type: "connection" });
        ensurePolling();
      })();

      try {
        await connectPromise;
      } catch (error) {
        connected = false;
        connectPromise = null;
        throw error;
      }
    },

    disconnect() {
      const wasConnected = connected;
      connected = false;
      connectPromise = null;
      stopPolling();
      if (app) {
        app.ontoolinput = undefined;
        app.ontoolresult = undefined;
        app.ontoolcancelled = undefined;
        app.onhostcontextchanged = undefined;
        try {
          void app.close?.();
        } catch {
          // 忽略卸载关闭异常
        }
        app = null;
      }
      if (wasConnected) {
        emit({ type: "connection" });
      }
    },

    async request<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T> {
      if (method === "taskfold.cards.openFile") {
        if (surface === "global") {
          throw new Error("Opening card files in side pane is unavailable in global view.");
        }
        const fileInfo = await invokeAppRpc<{ path?: string; uri?: string }>(method, params);
        const uri = nonEmptyString(fileInfo?.uri);
        if (!uri) {
          throw new Error("Card file URI is unavailable.");
        }
        const client = app;
        if (!connected || !client) {
          throw new Error("Antigravity Taskfold host is not connected.");
        }
        const paneRes = await client.request(
          {
            method: "com.google.antigravity/toggle-aux-pane",
            params: { tabType: "fileView", uri },
          },
          ToggleAuxPaneResultSchema,
        );
        if (paneRes?.isError) {
          throw new Error("Host rejected opening the card file.");
        }
        return fileInfo as T;
      }
      return await invokeAppRpc<T>(method, params);
    },

    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1 && connected) {
        ensurePolling();
      }
      return () => {
        if (!listeners.delete(listener) || listeners.size > 0) {
          return;
        }
        stopPolling();
      };
    },

    get connected() {
      return connected;
    },

    locale: {
      initial() {
        return currentLocale();
      },
      persist(locale) {
        uiPrefs = { ...uiPrefs, locale };
        if (!connected) {
          return;
        }
        void invokeAppRpc("taskfold.antigravity.prefs.set", { locale }).catch(() => {
          // 忽略偏好回写失败
        });
      },
    },

    confirm(message) {
      return showDomConfirmModal(message, currentLocale());
    },

    capabilities,
    route,
    agentBridge,

    get canOpenLinks() {
      return Boolean(hostCaps?.openLinks);
    },

    async openExternalLink(url: string): Promise<boolean> {
      if (!/^https?:\/\//i.test(url)) {
        return false;
      }
      if (!connected || !app || !hostCaps?.openLinks) {
        return false;
      }
      try {
        const res = await app.openLink({ url });
        return !res?.isError;
      } catch {
        return false;
      }
    },
  };
}
