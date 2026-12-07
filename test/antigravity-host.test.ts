// @vitest-environment jsdom
import type { McpUiHostCapabilities, McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  createAntigravityTaskfoldHost,
  type AntigravityTaskfoldHost,
  type AppTransportClient,
} from "../packages/ui/src/antigravity-host.ts";
import { mountAntigravityTaskfoldApp } from "../packages/ui/src/antigravity-index.ts";
import { bindTaskfoldHost } from "../packages/ui/src/host.ts";
import {
  createTaskfoldProjectUiState,
  renderTaskfoldProjects,
  type TaskfoldProjectViewController,
} from "../packages/ui/src/pages/projects/project-view.ts";

type ToolCallRecord = {
  name: string;
  arguments?: Record<string, unknown>;
};

function okRpc(result: unknown) {
  return {
    content: [{ type: "text", text: JSON.stringify({ ok: true, result }) }],
    structuredContent: { ok: true, result },
    isError: false,
  };
}

function conflictRpc(params: {
  cardId: string;
  expectedRevision: number;
  latestRevision: number;
  title?: string;
  reason?: string;
}) {
  const conflict = {
    cardId: params.cardId,
    expectedRevision: params.expectedRevision,
    reason: params.reason ?? "revision",
    latestCard: {
      id: params.cardId,
      title: params.title ?? "Conflict Card",
      status: "todo",
      priority: "normal",
      labels: [],
      position: 1000,
      createdAt: 1,
      updatedAt: 2,
      revision: params.latestRevision,
    },
  };
  return {
    content: [{ type: "text", text: JSON.stringify({ ok: false, conflict }) }],
    structuredContent: { ok: false, conflict },
    isError: false,
  };
}

function createFakeAppClient(options: {
  hostCapabilities?: McpUiHostCapabilities;
  hostContext?: McpUiHostContext;
  onConnect?: (client: AppTransportClient) => void;
  onCallServerTool?: (
    params: { name: string; arguments?: Record<string, unknown> },
  ) => Promise<{
    content?: Array<{ type?: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  }>;
  onSendMessage?: AppTransportClient["sendMessage"];
  onUpdateModelContext?: AppTransportClient["updateModelContext"];
  onOpenLink?: AppTransportClient["openLink"];
  onRequest?: AppTransportClient["request"];
} = {}) {
  const toolCalls: ToolCallRecord[] = [];
  const connectOrder: string[] = [];

  const client: AppTransportClient = {
    ontoolinput: undefined,
    ontoolresult: undefined,
    ontoolcancelled: undefined,
    onhostcontextchanged: undefined,
    async connect() {
      // 校验 4 项回调必须在 connect() 之前全部注册完毕
      if (client.ontoolinput) connectOrder.push("ontoolinput");
      if (client.ontoolresult) connectOrder.push("ontoolresult");
      if (client.ontoolcancelled) connectOrder.push("ontoolcancelled");
      if (client.onhostcontextchanged) connectOrder.push("onhostcontextchanged");
      options.onConnect?.(client);
    },
    async close() {},
    getHostCapabilities() {
      return options.hostCapabilities;
    },
    getHostContext() {
      return options.hostContext;
    },
    async callServerTool(params) {
      toolCalls.push(params);
      if (options.onCallServerTool) {
        return await options.onCallServerTool(params);
      }
      if (params.name === "app_taskfold_rpc" && params.arguments?.method === "taskfold.antigravity.prefs.get") {
        return okRpc({ uiPrefs: {} });
      }
      if (params.name === "app_taskfold_rpc" && params.arguments?.method === "taskfold.projects.list") {
        return okRpc({ projects: [] });
      }
      return okRpc({});
    },
    sendMessage:
      options.onSendMessage ??
      vi.fn(async () => ({
        isError: false,
        _meta: { "com.google.antigravity/message": { conversationId: "conv-default-1" } },
      })),
    updateModelContext: options.onUpdateModelContext ?? vi.fn(async () => ({})),
    openLink: options.onOpenLink ?? vi.fn(async () => ({ isError: false })),
    request: options.onRequest ?? (vi.fn(async () => ({ isError: false })) as unknown as AppTransportClient["request"]),
  };

  return { client, toolCalls, connectOrder };
}

const hostsToDisconnect: AntigravityTaskfoldHost[] = [];
const disposers: Array<() => void> = [];

afterEach(() => {
  // 先清空 DOM 让 <taskfold-app> 触发 disconnectedCallback 并退订宿主事件，再解绑与断开宿主
  document.body.innerHTML = "";
  while (disposers.length > 0) {
    disposers.pop()!();
  }
  while (hostsToDisconnect.length > 0) {
    hostsToDisconnect.pop()!.disconnect();
  }
  delete document.documentElement.dataset.themeResolved;
  document.documentElement.removeAttribute("data-theme");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

describe("createAntigravityTaskfoldHost", () => {
  it("registers all 4 MCP App callbacks before connect() and prefetches prefs.get", async () => {
    const callbacksObservedBeforeConnect: Record<string, boolean> = {};
    const { client, toolCalls, connectOrder } = createFakeAppClient({
      hostCapabilities: { message: { text: {} }, openLinks: {} },
      hostContext: { theme: "dark", locale: "en-US" },
      onConnect(c) {
        callbacksObservedBeforeConnect.ontoolinput = typeof c.ontoolinput === "function";
        callbacksObservedBeforeConnect.ontoolresult = typeof c.ontoolresult === "function";
        callbacksObservedBeforeConnect.ontoolcancelled = typeof c.ontoolcancelled === "function";
        callbacksObservedBeforeConnect.onhostcontextchanged =
          typeof c.onhostcontextchanged === "function";
      },
      async onCallServerTool(params) {
        if (
          params.name === "app_taskfold_rpc" &&
          params.arguments?.method === "taskfold.antigravity.prefs.get"
        ) {
          return okRpc({ uiPrefs: { locale: "zh-CN", lastProjectKey: "alpha" } });
        }
        return okRpc({});
      },
    });

    const host = createAntigravityTaskfoldHost({
      appFactory: () => client,
      pollIntervalMs: 60_000,
    });
    hostsToDisconnect.push(host);

    expect(host.connected).toBe(false);
    await host.connect();
    expect(host.connected).toBe(true);

    expect(callbacksObservedBeforeConnect).toEqual({
      ontoolinput: true,
      ontoolresult: true,
      ontoolcancelled: true,
      onhostcontextchanged: true,
    });
    expect(connectOrder).toEqual([
      "ontoolinput",
      "ontoolresult",
      "ontoolcancelled",
      "onhostcontextchanged",
    ]);

    expect(toolCalls).toEqual([
      {
        name: "app_taskfold_rpc",
        arguments: { method: "taskfold.antigravity.prefs.get" },
      },
    ]);
    // 预读到的 uiPrefs.locale 优先级高于 hostContext.locale，ensure <taskfold-app> 挂载前就绪
    expect(host.locale.initial()).toBe("zh-CN");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.dataset.themeResolved).toBe("dark");
  });

  it("limits concurrent app.callServerTool invocations to Semaphore(3)", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const resolvers: Array<() => void> = [];

    const { client } = createFakeAppClient({
      async onCallServerTool(params) {
        if (params.arguments?.method === "taskfold.antigravity.prefs.get") {
          return okRpc({ uiPrefs: {} });
        }
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise<void>((resolve) => resolvers.push(resolve));
        inFlight -= 1;
        return okRpc({ echoed: params.arguments?.method });
      },
    });

    const host = createAntigravityTaskfoldHost({
      appFactory: () => client,
      pollIntervalMs: 60_000,
    });
    hostsToDisconnect.push(host);
    await host.connect();

    const pending = Array.from({ length: 6 }, (_, index) =>
      host.request(`taskfold.test.${index}`),
    );
    await flushMicrotasks();

    // 6 个并发请求最多同时有 3 个在途
    expect(inFlight).toBe(3);
    expect(maxInFlight).toBe(3);

    while (resolvers.length > 0 || pending.length > 0) {
      if (resolvers.length === 0) {
        await flushMicrotasks();
        continue;
      }
      const release = resolvers.shift()!;
      release();
      await flushMicrotasks();
      expect(maxInFlight).toBeLessThanOrEqual(3);
      if (resolvers.length === 0) {
        break;
      }
    }

    const results = await Promise.all(pending);
    expect(results).toHaveLength(6);
    expect(maxInFlight).toBe(3);
  });

  it("syncs data-theme, dataset.themeResolved, and CSS variables on onhostcontextchanged", async () => {
    const { client } = createFakeAppClient({
      hostContext: { theme: "light" },
    });
    const host = createAntigravityTaskfoldHost({
      appFactory: () => client,
      pollIntervalMs: 60_000,
    });
    hostsToDisconnect.push(host);
    await host.connect();

    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(document.documentElement.dataset.themeResolved).toBe("light");

    client.onhostcontextchanged?.({
      theme: "dark",
      styles: {
        variables: {
          "--color-background-primary": "#0d1117",
          "--color-text-primary": "#f0f6fc",
        } as NonNullable<McpUiHostContext["styles"]>["variables"],
      },
    });

    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.dataset.themeResolved).toBe("dark");
    expect(document.documentElement.style.getPropertyValue("--color-background-primary")).toBe(
      "#0d1117",
    );
    expect(document.documentElement.style.getPropertyValue("--color-text-primary")).toBe(
      "#f0f6fc",
    );
  });

  it("mounts Reload / Overwrite / Cancel conflict modal inside <taskfold-app> and loops on repeated Overwrite collisions", async () => {
    let attempt = 0;
    const seenRevisions: Array<unknown> = [];
    const { client } = createFakeAppClient({
      async onCallServerTool(params) {
        if (params.arguments?.method === "taskfold.antigravity.prefs.get") {
          return okRpc({ uiPrefs: {} });
        }
        if (params.arguments?.method === "taskfold.projects.list") {
          return okRpc({ projects: [] });
        }
        if (params.arguments?.method === "taskfold.cards.update") {
          const rpcParams = params.arguments.params as Record<string, unknown>;
          seenRevisions.push(rpcParams.expectedRevision);
          attempt += 1;
          if (attempt === 1) {
            return conflictRpc({
              cardId: "card-1",
              expectedRevision: 1,
              latestRevision: 5,
              title: "Changed v5",
            });
          }
          if (attempt === 2) {
            return conflictRpc({
              cardId: "card-1",
              expectedRevision: 5,
              latestRevision: 8,
              title: "Changed v8",
            });
          }
          return okRpc({
            card: { id: "card-1", title: "Changed v8", notes: rpcParams.notes, revision: 9 },
          });
        }
        return okRpc({});
      },
    });

    const host = createAntigravityTaskfoldHost({
      appFactory: () => client,
      pollIntervalMs: 60_000,
    });
    hostsToDisconnect.push(host);
    await host.connect();
    const unbind = bindTaskfoldHost(host);
    disposers.push(unbind);
    const taskfoldApp = document.createElement("taskfold-app");
    document.body.append(taskfoldApp);

    // 1. Overwrite 连续撞并发两次后第三次成功（for (;;) 循环以最新 revision 重试）
    const overwritePromise = host.request<{ conflict?: string; card?: { revision: number } }>(
      "taskfold.cards.update",
      { id: "card-1", notes: "local draft", expectedRevision: 1 },
    );

    await flushMicrotasks();
    let modal = taskfoldApp.querySelector('openclaw-modal-dialog[data-antigravity-modal="conflict"]');
    expect(modal).not.toBeNull();
    expect(modal?.parentElement).toBe(taskfoldApp);
    expect(modal?.textContent).toContain("Changed v5");
    modal!.querySelector<HTMLButtonElement>('[data-conflict-action="overwrite"]')!.click();

    await flushMicrotasks();
    modal = taskfoldApp.querySelector('openclaw-modal-dialog[data-antigravity-modal="conflict"]');
    expect(modal).not.toBeNull();
    expect(modal?.textContent).toContain("Changed v8");
    modal!.querySelector<HTMLButtonElement>('[data-conflict-action="overwrite"]')!.click();

    const overwriteResult = await overwritePromise;
    expect(overwriteResult).toMatchObject({
      conflict: "overwritten",
      card: { revision: 9 },
    });
    expect(seenRevisions).toEqual([1, 5, 8]);
    expect(taskfoldApp.querySelector("openclaw-modal-dialog")).toBeNull();

    // 2. Reload 分支
    attempt = 0;
    const reloadPromise = host.request("taskfold.cards.update", {
      id: "card-1",
      notes: "discard me",
      expectedRevision: 1,
    });
    await flushMicrotasks();
    modal = taskfoldApp.querySelector('openclaw-modal-dialog[data-antigravity-modal="conflict"]');
    modal!.querySelector<HTMLButtonElement>('[data-conflict-action="reload"]')!.click();
    await expect(reloadPromise).resolves.toEqual({ conflict: "reloaded" });

    // 3. Cancel / Esc 分支
    attempt = 0;
    const cancelByBtn = host.request("taskfold.cards.update", {
      id: "card-1",
      notes: "keep draft",
      expectedRevision: 1,
    });
    await flushMicrotasks();
    modal = taskfoldApp.querySelector('openclaw-modal-dialog[data-antigravity-modal="conflict"]');
    modal!.querySelector<HTMLButtonElement>('[data-conflict-action="cancel"]')!.click();
    await expect(cancelByBtn).resolves.toEqual({ conflict: "cancelled" });

    attempt = 0;
    const cancelByEsc = host.request("taskfold.cards.update", {
      id: "card-1",
      notes: "keep draft esc",
      expectedRevision: 1,
    });
    await flushMicrotasks();
    modal = taskfoldApp.querySelector('openclaw-modal-dialog[data-antigravity-modal="conflict"]');
    modal!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect(cancelByEsc).resolves.toEqual({ conflict: "cancelled" });
  });

  it("mounts confirm() modal inside <taskfold-app> and resolves false on Cancel or Escape", async () => {
    const { client } = createFakeAppClient();
    const host = createAntigravityTaskfoldHost({
      appFactory: () => client,
      pollIntervalMs: 60_000,
    });
    hostsToDisconnect.push(host);
    await host.connect();
    const unbind = bindTaskfoldHost(host);
    disposers.push(unbind);
    const taskfoldApp = document.createElement("taskfold-app") as HTMLElement & {
      requestUpdate?: () => void;
      updateComplete?: Promise<boolean>;
    };
    document.body.append(taskfoldApp);
    await taskfoldApp.updateComplete;

    // Confirm
    const pConfirm = host.confirm("Archive card?");
    // 模拟宿主收到外部变更导致 <taskfold-app> 在弹窗打开期间重渲染，弹窗不得丢失
    taskfoldApp.requestUpdate?.();
    await taskfoldApp.updateComplete;
    let dialog = taskfoldApp.querySelector('openclaw-modal-dialog[data-antigravity-modal="confirm"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.parentElement).toBe(taskfoldApp);
    expect(dialog?.textContent).toContain("Archive card?");
    dialog!.querySelector<HTMLButtonElement>('[data-confirm-action="confirm"]')!.click();
    await expect(pConfirm).resolves.toBe(true);

    // Cancel button
    const pCancel = host.confirm("Delete card?");
    dialog = taskfoldApp.querySelector('openclaw-modal-dialog[data-antigravity-modal="confirm"]');
    dialog!.querySelector<HTMLButtonElement>('[data-confirm-action="cancel"]')!.click();
    await expect(pCancel).resolves.toBe(false);

    // Escape key
    const pEsc = host.confirm("Delete milestone?");
    dialog = taskfoldApp.querySelector('openclaw-modal-dialog[data-antigravity-modal="confirm"]');
    dialog!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect(pEsc).resolves.toBe(false);
    expect(taskfoldApp.querySelector("openclaw-modal-dialog")).toBeNull();
  });

  it("differentiates aux_pane vs global surfaces for openCardFile, dispatchCard, and attachCardContext", async () => {
    // A. aux_pane surface (has message + updateModelContext capabilities)
    const auxSendMessage = vi.fn(async () => ({
      isError: false,
      _meta: { "com.google.antigravity/message": { conversationId: "conv-aux-99" } },
    }));
    const auxUpdateModelContext = vi.fn(async () => ({}));
    const auxHostRequest = vi.fn(async () => ({ isError: false }));

    const auxApp = createFakeAppClient({
      hostCapabilities: {
        message: { text: {} },
        updateModelContext: { text: {} },
      },
      onSendMessage: auxSendMessage,
      onUpdateModelContext: auxUpdateModelContext,
      onRequest: auxHostRequest as unknown as AppTransportClient["request"],
      async onCallServerTool(params) {
        const method = params.arguments?.method;
        if (method === "taskfold.antigravity.prefs.get") return okRpc({ uiPrefs: {} });
        if (method === "taskfold.cards.openFile") {
          return okRpc({
            path: "/repo/.taskfold/cards/card-1 - test.md",
            uri: "file:///repo/.taskfold/cards/card-1%20-%20test.md",
          });
        }
        if (method === "taskfold.antigravity.dispatch.prepare") {
          return okRpc({
            cardId: "card-1",
            projectKey: "alpha",
            title: "Test Card",
            prompt: "Work on Taskfold card-1",
            contextSummary: "# Taskfold Card Context\nCard id: card-1",
          });
        }
        if (method === "taskfold.antigravity.dispatch.record") {
          return okRpc({
            sessions: [{ conversationId: "conv-aux-99", createdAt: 1, surface: "aux_pane" }],
          });
        }
        return okRpc({});
      },
    });

    const auxHost = createAntigravityTaskfoldHost({
      appFactory: () => auxApp.client,
      pollIntervalMs: 60_000,
    });
    hostsToDisconnect.push(auxHost);
    await auxHost.connect();

    expect(auxHost.capabilities.openCardFile).toBe(true);
    expect(auxHost.agentBridge?.canDispatchSession).toBe(true);
    expect(auxHost.agentBridge?.canUpdateContext).toBe(true);

    // openCardFile -> toggle-aux-pane
    const fileInfo = await auxHost.request<{ path: string; uri: string }>("taskfold.cards.openFile", {
      id: "card-1",
    });
    expect(fileInfo.uri).toBe("file:///repo/.taskfold/cards/card-1%20-%20test.md");
    expect(auxHostRequest).toHaveBeenCalledWith(
      {
        method: "com.google.antigravity/toggle-aux-pane",
        params: { tabType: "fileView", uri: "file:///repo/.taskfold/cards/card-1%20-%20test.md" },
      },
      expect.anything(),
    );

    // dispatchCard default -> sends directly to current running conversation (no _meta, no dispatch.record)
    const currentDispatch = await auxHost.agentBridge!.dispatchCard("card-1");
    expect(currentDispatch).toEqual({
      mode: "current_conversation",
      cardId: "card-1",
      title: "Test Card",
      prompt: "Work on Taskfold card-1",
    });
    expect(auxSendMessage).toHaveBeenCalledWith({
      role: "user",
      content: [{ type: "text", text: "Work on Taskfold card-1" }],
    });
    expect(
      auxApp.toolCalls.some(
        (call) =>
          call.name === "app_taskfold_rpc" &&
          call.arguments?.method === "taskfold.antigravity.dispatch.record",
      ),
    ).toBe(false);

    // dispatchCard({ target: "new" }) -> sendMessage(target:"new") + dispatch.record
    const dispatchRes = await auxHost.agentBridge!.dispatchCard("card-1", { target: "new" });
    expect(dispatchRes).toEqual({
      mode: "background_conversation",
      conversationId: "conv-aux-99",
      cardId: "card-1",
      title: "Test Card",
      prompt: "Work on Taskfold card-1",
    });
    expect(auxSendMessage).toHaveBeenCalledWith({
      role: "user",
      content: [{ type: "text", text: "Work on Taskfold card-1" }],
      _meta: { "com.google.antigravity/message": { target: "new" } },
    });
    expect(
      auxApp.toolCalls.some(
        (call) =>
          call.name === "app_taskfold_rpc" &&
          call.arguments?.method === "taskfold.antigravity.dispatch.record" &&
          (call.arguments?.params as Record<string, unknown>)?.conversationId === "conv-aux-99",
      ),
    ).toBe(true);

    // attachCardContext -> updateModelContext
    await auxHost.agentBridge!.attachCardContext("card-1");
    expect(auxUpdateModelContext).toHaveBeenCalledWith({
      content: [{ type: "text", text: "# Taskfold Card Context\nCard id: card-1" }],
    });

    // B. global surface (no message or updateModelContext capabilities)
    const writeTextMock = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    const globalApp = createFakeAppClient({
      hostCapabilities: { openLinks: {} },
      async onCallServerTool(params) {
        const method = params.arguments?.method;
        if (method === "taskfold.antigravity.prefs.get") return okRpc({ uiPrefs: {} });
        if (method === "taskfold.antigravity.dispatch.prepare") {
          return okRpc({
            cardId: "card-2",
            projectKey: "alpha",
            title: "Global Card",
            prompt: "Fallback clipboard prompt",
            contextSummary: "summary",
          });
        }
        return okRpc({});
      },
    });
    const globalHost = createAntigravityTaskfoldHost({
      appFactory: () => globalApp.client,
      pollIntervalMs: 60_000,
    });
    hostsToDisconnect.push(globalHost);
    await globalHost.connect();

    expect(globalHost.capabilities.openCardFile).toBe(false);
    expect(globalHost.agentBridge?.canDispatchSession).toBe(false);
    expect(globalHost.agentBridge?.canUpdateContext).toBe(false);

    await expect(globalHost.request("taskfold.cards.openFile", { id: "card-2" })).rejects.toThrow(
      "unavailable in global view",
    );
    await expect(globalHost.agentBridge!.attachCardContext("card-2")).rejects.toThrow(
      "unavailable in this view",
    );

    const fallbackRes = await globalHost.agentBridge!.dispatchCard("card-2");
    expect(fallbackRes).toEqual({
      mode: "clipboard",
      cardId: "card-2",
      title: "Global Card",
      prompt: "Fallback clipboard prompt",
    });
    expect(writeTextMock).toHaveBeenCalledWith("Fallback clipboard prompt");
  });

  it("updates route from open_board ontoolresult and persists lastProjectKey on setProject", async () => {
    const { client, toolCalls } = createFakeAppClient();
    const host = createAntigravityTaskfoldHost({
      appFactory: () => client,
      pollIntervalMs: 60_000,
    });
    hostsToDisconnect.push(host);
    await host.connect();

    const routeChanges = vi.fn();
    const unsubscribe = host.route!.subscribe(routeChanges);

    client.ontoolresult?.({
      isError: false,
      structuredContent: {
        ok: true,
        focusedProjectKey: "repo-alpha",
        initialScreen: "graph",
        initialCardId: "card-uuid-42",
        projectsSummary: [],
        uiPrefs: {},
      },
    });

    expect(routeChanges).toHaveBeenCalledTimes(1);
    expect(host.route?.projectId).toBe("repo-alpha");
    expect(host.route?.screen).toBe("graph");
    expect(host.route?.cardId).toBe("card-uuid-42");

    // 重复相同 toolresult 不重复 emit
    client.ontoolresult?.({
      isError: false,
      structuredContent: {
        ok: true,
        focusedProjectKey: "repo-alpha",
        initialScreen: "graph",
        initialCardId: "card-uuid-42",
        projectsSummary: [],
        uiPrefs: {},
      },
    });
    expect(routeChanges).toHaveBeenCalledTimes(1);

    host.route!.setProject("repo-beta");
    await flushMicrotasks();
    expect(toolCalls).toContainEqual({
      name: "app_taskfold_rpc",
      arguments: {
        method: "taskfold.antigravity.prefs.set",
        params: { lastProjectKey: "repo-beta" },
      },
    });

    unsubscribe();
  });

  it("intercepts Markdown http(s) links inside <taskfold-app> and forwards them to app.openLink", async () => {
    const openLinkMock = vi.fn(async () => ({ isError: false }));
    const { client } = createFakeAppClient({
      hostCapabilities: { openLinks: {}, message: { text: {} } },
      onOpenLink: openLinkMock,
    });

    const mounted = await mountAntigravityTaskfoldApp({
      appFactory: () => client,
      pollIntervalMs: 60_000,
    });
    disposers.push(mounted.dispose);

    const httpsLink = document.createElement("a");
    httpsLink.setAttribute("href", "https://example.com/guide");
    httpsLink.textContent = "Guide";

    const httpLink = document.createElement("a");
    httpLink.setAttribute("href", "http://localhost:3000/status");
    httpLink.textContent = "Status";

    const customLink = document.createElement("a");
    customLink.setAttribute("href", "conversation://conv-1");
    customLink.textContent = "Conversation";

    mounted.app.append(httpsLink, httpLink, customLink);

    const httpsClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    httpsLink.dispatchEvent(httpsClick);
    expect(httpsClick.defaultPrevented).toBe(true);

    const httpClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    httpLink.dispatchEvent(httpClick);
    expect(httpClick.defaultPrevented).toBe(true);

    const customClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    let customDefaultPreventedByInterceptor: boolean | undefined;
    const suppressJsdomNavigation = (event: Event) => {
      customDefaultPreventedByInterceptor = event.defaultPrevented;
      event.preventDefault();
    };
    document.body.addEventListener("click", suppressJsdomNavigation);
    customLink.dispatchEvent(customClick);
    document.body.removeEventListener("click", suppressJsdomNavigation);
    expect(customDefaultPreventedByInterceptor).toBe(false);

    await flushMicrotasks();
    expect(openLinkMock).toHaveBeenCalledTimes(2);
    expect(openLinkMock).toHaveBeenNthCalledWith(1, { url: "https://example.com/guide" });
    expect(openLinkMock).toHaveBeenNthCalledWith(2, { url: "http://localhost:3000/status" });
  });

  it("polls app_taskfold_changes while visible and emits changes event when changed: true", async () => {
    vi.useFakeTimers();
    let pollStep = 0;
    const cursorsSent: Array<unknown> = [];

    const { client } = createFakeAppClient({
      async onCallServerTool(params) {
        if (params.name === "app_taskfold_changes") {
          cursorsSent.push(params.arguments?.cursor);
          pollStep += 1;
          if (pollStep === 1) {
            return {
              structuredContent: { changed: false, cursor: { epoch: "ep-1", revision: 1 } },
              isError: false,
            };
          }
          return {
            structuredContent: { changed: true, cursor: { epoch: "ep-1", revision: 2 } },
            isError: false,
          };
        }
        return okRpc({ uiPrefs: {} });
      },
    });

    const host = createAntigravityTaskfoldHost({
      appFactory: () => client,
      pollIntervalMs: 1000,
    });
    hostsToDisconnect.push(host);
    await host.connect();

    const events: unknown[] = [];
    const unsubscribe = host.subscribe((event) => events.push(event));

    await vi.advanceTimersByTimeAsync(1000);
    expect(events).toEqual([]);
    expect(cursorsSent[0]).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1000);
    expect(events).toEqual([{ type: "changes" }]);
    expect(cursorsSent[1]).toEqual({ epoch: "ep-1", revision: 1 });

    unsubscribe();
    await vi.advanceTimersByTimeAsync(2000);
    expect(pollStep).toBe(2);
  });
});

function stubDomForBoardRender() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
}

describe("Taskfold UI fixes & Antigravity compatibility", () => {
  it("previews link, json, and secret_ref documents without calling documents.read and updates target placeholder by type", async () => {
    stubDomForBoardRender();
    const openLinkMock = vi.fn(async () => ({ isError: false }));
    const documents = [
      {
        id: "doc-link",
        boardId: "alpha",
        key: "runbook-link",
        section: "knowledge",
        source: "project",
        type: "link",
        title: "Runbook URL",
        summary: "External deployment runbook",
        target: "https://example.com/runbook",
        position: 1000,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "doc-json",
        boardId: "alpha",
        key: "schema-json",
        section: "codebase",
        source: "project",
        type: "json",
        title: "Config JSON",
        summary: "Sample schema",
        content: '{"env":"prod","port":8080}',
        position: 2000,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "doc-secret",
        boardId: "alpha",
        key: "api-secret",
        section: "environment",
        source: "project",
        type: "secret_ref",
        title: "API Key",
        summary: "Managed in CI vault",
        target: "OPENAI_API_KEY",
        position: 3000,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "doc-md",
        boardId: "alpha",
        key: "notes-md",
        section: "project",
        source: "project",
        type: "markdown",
        title: "Architecture",
        content: "# Architecture\n\nDetails",
        position: 4000,
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const { client, toolCalls } = createFakeAppClient({
      hostCapabilities: { openLinks: {}, message: { text: {} } },
      hostContext: { locale: "en-US" },
      onOpenLink: openLinkMock,
      async onCallServerTool(params) {
        const method = params.arguments?.method;
        if (method === "taskfold.antigravity.prefs.get") {
          return okRpc({ uiPrefs: { locale: "en" } });
        }
        if (method === "taskfold.projects.list") {
          return okRpc({
            projects: [
              { id: "alpha", name: "Alpha", total: 1, active: 1, archived: 0, byStatus: { todo: 1 } },
            ],
          });
        }
        if (method === "taskfold.projects.get") {
          return okRpc({
            project: {
              board: { id: "alpha", name: "Alpha", createdAt: 1, updatedAt: 1 },
              milestones: [],
              cards: [],
              statuses: [
                { id: "todo", name: "To do", category: "unstarted", default: true },
                { id: "done", name: "Done", category: "completed" },
              ],
              statusesConfigured: true,
            },
          });
        }
        if (method === "taskfold.projects.documents.list") {
          return okRpc({ documents });
        }
        if (method === "taskfold.projects.documents.read") {
          const docId = (params.arguments?.params as Record<string, unknown>)?.id;
          if (docId === "doc-md") {
            return okRpc({
              preview: {
                document: documents[3],
                content: "# Architecture\n\nDetails",
                source: "stored",
                revision: "stored:1:abc",
              },
            });
          }
          throw new Error("only Markdown documents and Markdown file paths can be previewed.");
        }
        return okRpc({});
      },
    });

    const mounted = await mountAntigravityTaskfoldApp({
      appFactory: () => client,
      pollIntervalMs: 60_000,
    });
    disposers.push(mounted.dispose);

    client.ontoolresult?.({
      isError: false,
      structuredContent: {
        ok: true,
        focusedProjectKey: "alpha",
        initialScreen: "documents",
        projectsSummary: [],
        uiPrefs: {},
      },
    });

    const appEl = mounted.app as HTMLElement & { updateComplete: Promise<boolean> };
    const findDocBtn = (title: string) =>
      [...appEl.querySelectorAll<HTMLButtonElement>(".taskfold-project__document-index-item")].find(
        (btn) => btn.textContent?.trim() === title,
      );
    await vi.waitFor(() => {
      expect(findDocBtn("Runbook URL")).toBeDefined();
    });
    await appEl.updateComplete;

    // 1. link 文档预览：不调 documents.read，显示 summary 与可点击外链，无正文编辑按钮
    findDocBtn("Runbook URL")!.click();
    await flushMicrotasks();
    await appEl.updateComplete;
    const reader = appEl.querySelector(".taskfold-project__document-reader")!;
    expect(reader.querySelector(".tf-is-error")).toBeNull();
    expect(reader.textContent).toContain("External deployment runbook");
    const linkEl = reader.querySelector<HTMLAnchorElement>(
      'a[href="https://example.com/runbook"][target="_blank"][rel="noopener noreferrer"]',
    );
    expect(linkEl).not.toBeNull();
    expect(reader.textContent).not.toContain("Edit\n");
    expect(
      [...reader.querySelectorAll<HTMLButtonElement>(".taskfold-project__document-reader-actions button")].some(
        (btn) => btn.textContent?.trim() === "Edit",
      ),
    ).toBe(false);

    linkEl!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flushMicrotasks();
    expect(openLinkMock).toHaveBeenCalledWith({ url: "https://example.com/runbook" });

    // 2. json 文档预览：不调 documents.read，渲染格式化 <pre><code>
    findDocBtn("Config JSON")!.click();
    await flushMicrotasks();
    await appEl.updateComplete;
    const preCode = reader.querySelector("pre.taskfold-project__document-code code");
    expect(preCode).not.toBeNull();
    expect(preCode!.textContent).toBe('{\n  "env": "prod",\n  "port": 8080\n}');

    // 3. secret_ref 文档预览：不调 documents.read，渲染引用键名与 summary
    findDocBtn("API Key")!.click();
    await flushMicrotasks();
    await appEl.updateComplete;
    expect(reader.textContent).toContain("Managed in CI vault");
    expect(reader.querySelector(".taskfold-project__document-secret-ref code")?.textContent).toBe(
      "OPENAI_API_KEY",
    );

    expect(
      toolCalls.some(
        (call) =>
          call.name === "app_taskfold_rpc" &&
          call.arguments?.method === "taskfold.projects.documents.read",
      ),
    ).toBe(false);

    // 4. markdown 文档仍保留原有的 documents.read 路径与正文编辑按钮
    findDocBtn("Architecture")!.click();
    await flushMicrotasks(10);
    await appEl.updateComplete;
    expect(
      toolCalls.some(
        (call) =>
          call.name === "app_taskfold_rpc" &&
          call.arguments?.method === "taskfold.projects.documents.read" &&
          (call.arguments?.params as Record<string, unknown>)?.id === "doc-md",
      ),
    ).toBe(true);
    expect(
      [...reader.querySelectorAll<HTMLButtonElement>(".taskfold-project__document-reader-actions button")].some(
        (btn) => btn.textContent?.trim() === "Edit",
      ),
    ).toBe(true);

    // 5. 新增资料弹窗：pattern 在 /v 下合法，且 target placeholder 随类型变化
    const addDocBtn = [...appEl.querySelectorAll<HTMLButtonElement>("button")].find(
      (btn) => btn.textContent?.trim() === "Add document",
    );
    addDocBtn!.click();
    await appEl.updateComplete;

    const keyInput = appEl.querySelector<HTMLInputElement>('openclaw-modal-dialog input[name="key"]')!;
    expect(() => new RegExp(`^(?:${keyInput.pattern})$`, "v")).not.toThrow();

    const typeSelect = appEl.querySelector<HTMLSelectElement>('openclaw-modal-dialog select[name="type"]')!;
    const targetInput = appEl.querySelector<HTMLInputElement>('openclaw-modal-dialog input[name="target"]')!;
    expect(targetInput.placeholder).toBe("./docs/guide.md");

    typeSelect.value = "link";
    typeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    await appEl.updateComplete;
    expect(
      appEl.querySelector<HTMLInputElement>('openclaw-modal-dialog input[name="target"]')!.placeholder,
    ).toBe("https://...");
  });

  it("shows displayId and Board ID label in card detail, validates project id pattern under /v, removes Gateway copy, and gates promote on executionEnabled", async () => {
    stubDomForBoardRender();
    const { client } = createFakeAppClient({
      hostCapabilities: { message: { text: {} }, updateModelContext: { text: {} } },
      hostContext: { locale: "en-US" },
      async onCallServerTool(params) {
        const method = params.arguments?.method;
        if (method === "taskfold.antigravity.prefs.get") {
          return okRpc({ uiPrefs: { locale: "en" } });
        }
        if (method === "taskfold.projects.list") {
          return okRpc({
            projects: [
              { id: "alpha", name: "Alpha", total: 1, active: 1, archived: 0, byStatus: { todo: 1 } },
            ],
          });
        }
        if (method === "taskfold.projects.get") {
          return okRpc({
            project: {
              board: { id: "alpha", name: "Alpha", createdAt: 1, updatedAt: 1 },
              milestones: [],
              cards: [
                {
                  id: "card-uuid-7",
                  displayId: "card-7",
                  title: "Fix UI issues",
                  status: "todo",
                  priority: "normal",
                  labels: [],
                  position: 1000,
                  createdAt: 1,
                  updatedAt: 1,
                  revision: 1,
                  metadata: { automation: { boardId: "alpha" } },
                },
              ],
              statuses: [
                { id: "todo", name: "To do", category: "unstarted", default: true },
                { id: "done", name: "Done", category: "completed" },
              ],
              statusesConfigured: true,
            },
          });
        }
        if (method === "taskfold.antigravity.sessions.list") {
          return okRpc({ sessions: [] });
        }
        return okRpc({});
      },
    });

    const mounted = await mountAntigravityTaskfoldApp({
      appFactory: () => client,
      pollIntervalMs: 60_000,
    });
    disposers.push(mounted.dispose);

    client.ontoolresult?.({
      isError: false,
      structuredContent: {
        ok: true,
        focusedProjectKey: "alpha",
        initialScreen: "board",
        initialCardId: "card-uuid-7",
        projectsSummary: [],
        uiPrefs: {},
      },
    });

    const appEl = mounted.app as HTMLElement & { updateComplete: Promise<boolean> };
    await vi.waitFor(() => {
      expect(appEl.querySelector(".taskfold-project__detail-panel")).not.toBeNull();
    });
    await appEl.updateComplete;

    // 1. 详情弹窗头部展示 displayId，右栏使用 Board ID 标签，Antigravity 下不渲染 Queue for dispatch 但保留 Mark blocked
    const detailPanel = appEl.querySelector(".taskfold-project__detail-panel")!;
    expect(detailPanel.querySelector("header code.taskfold-project__card-id")?.textContent).toBe("card-7");
    const sideFieldLabels = [...detailPanel.querySelectorAll(".taskfold-project__detail-side .taskfold-project__detail-field > span")].map(
      (el) => el.textContent?.trim(),
    );
    expect(sideFieldLabels).toContain("Board ID");
    expect(sideFieldLabels).not.toContain("Projects");
    expect(detailPanel.querySelector(".taskfold-project__flow")?.textContent).toContain("Mark blocked");
    expect(detailPanel.querySelector(".taskfold-project__flow")?.textContent).not.toContain("Queue for dispatch");

    // 2. 切到 settings 检查 defaultWorkspaceHelp 无 Gateway 字样，新建项目弹窗 id pattern 在 /v 下合法
    detailPanel.querySelector<HTMLButtonElement>('header button[aria-label="Close"]')!.click();
    await appEl.updateComplete;
    const settingsBtn = [...appEl.querySelectorAll<HTMLButtonElement>(".taskfold-project__tabs button")].find(
      (btn) => btn.textContent?.trim() === "Settings",
    );
    settingsBtn!.click();
    await appEl.updateComplete;
    expect(appEl.textContent).not.toContain("Gateway");

    const newProjBtn = [...appEl.querySelectorAll<HTMLButtonElement>(".taskfold-project__topbar-actions button")].find(
      (btn) => btn.textContent?.trim() === "New project",
    );
    newProjBtn!.click();
    await appEl.updateComplete;
    const projIdInput = appEl.querySelector<HTMLInputElement>('openclaw-modal-dialog input[name="id"]')!;
    expect(() => new RegExp(`^(?:${projIdInput.pattern})$`, "v")).not.toThrow();

    // 3. 断连后提示不含 Gateway
    mounted.host.disconnect();
    await appEl.updateComplete;
    expect(appEl.textContent).toContain("Connecting to host...");
    expect(appEl.textContent).not.toContain("Gateway");

    // 4. OpenClaw 对照：executionEnabled: true 时 renderCardFlow 仍渲染 Queue for dispatch
    const state = createTaskfoldProjectUiState();
    state.loaded = true;
    state.screen = "board";
    state.selectedProjectId = "alpha";
    state.project = {
      board: { id: "alpha", name: "Alpha", createdAt: 1, updatedAt: 1 },
      milestones: [],
      cards: [
        {
          id: "card-uuid-7",
          displayId: "card-7",
          title: "OpenClaw Card",
          status: "todo",
          priority: "normal",
          labels: [],
          position: 1000,
          createdAt: 1,
          updatedAt: 1,
          revision: 1,
          metadata: { automation: { boardId: "alpha" } },
        },
      ],
      statuses: [
        { id: "todo", name: "To do", category: "unstarted", default: true },
        { id: "done", name: "Done", category: "completed" },
      ],
      statusesConfigured: true,
    };
    state.modal = { kind: "card-detail", cardId: "card-uuid-7" };
    const noop = () => {};
    const openclawController = {
      state,
      connected: true,
      executionEnabled: true,
      cardEditingEnabled: true,
      projectManagementEnabled: true,
      documentsEnabled: true,
      openCardFileEnabled: false,
      cardFlowEnabled: true,
      locale: "en",
      requestUpdate: noop,
      refresh: noop,
      setLocale: noop,
      selectProject: noop,
      setScreen: noop,
      openModal: noop,
      closeModal: noop,
      createProject: noop,
      updateProject: noop,
      archiveProject: noop,
      createCard: noop,
      cardImages: { upload: async () => "", stage: () => "", resolve: async () => undefined, isPending: () => false },
      updateCardStatus: noop,
      updateCardAgent: noop,
      updateCardPriority: noop,
      updateCardTitle: noop,
      updateCardLabels: noop,
      addCardComment: noop,
      blockCard: noop,
      unblockCard: noop,
      promoteCard: noop,
      saveStatuses: noop,
      deleteStatus: noop,
      previewStatusMigration: noop,
      migrateStatuses: noop,
      duplicateCard: noop,
      deleteCard: noop,
      archiveCard: noop,
      moveCardMilestone: noop,
      moveCardRequirement: noop,
      focusRequirement: noop,
      clearRequirementFocus: noop,
      saveBoardView: noop,
      deleteBoardView: noop,
      moveCardProject: noop,
      updateBoardView: noop,
      setGraphMode: noop,
      setGraphZoom: noop,
      createGraphRelation: noop,
      deleteGraphRelation: noop,
      selectMoveCardProjectTarget: noop,
      reorderProjects: noop,
      reorderMilestones: noop,
      reorderDocuments: noop,
      openDocument: noop,
      refreshDocument: noop,
      startDocumentEdit: noop,
      previewDocumentDraft: noop,
      cancelDocumentEdit: noop,
      saveDocumentContent: noop,
      documentImages: { upload: async () => "", resolve: async () => undefined },
      saveMilestone: noop,
      completeMilestone: noop,
      archiveMilestone: noop,
      saveDocument: noop,
      hideDocument: noop,
      deleteDocument: noop,
      updateCardDelivery: noop,
      beginDeliveryEdit: noop,
      startCardEdit: noop,
      cancelCardEdit: noop,
      saveCardEdit: noop,
      openCardFile: noop,
      prepareCardExecution: noop,
      startCardExecution: noop,
      refreshCardExecution: noop,
      steerCardExecution: noop,
      abortCardExecution: noop,
      createSourceReference: noop,
      updateSourceReference: noop,
      deleteSourceReference: noop,
      reorderSourceReferences: noop,
      addProof: noop,
      deleteProof: noop,
      addArtifact: noop,
      deleteArtifact: noop,
      answerQuestions: noop,
      withdrawQuestion: noop,
    } as unknown as TaskfoldProjectViewController;
    const container = document.createElement("div");
    render(renderTaskfoldProjects(openclawController), container);
    expect(container.querySelector(".taskfold-project__flow")?.textContent).toContain("Queue for dispatch");
  });

  it("enables Zod jitless mode before loading ext-apps so strict CSP never sees eval probes", async () => {
    expect(z.config().jitless).toBe(true);

    const OriginalFunction = globalThis.Function;
    const prevGlobalConfig = (globalThis as Record<string, unknown>).__zod_globalConfig;
    let emptyEvalProbeCount = 0;
    globalThis.Function = new Proxy(OriginalFunction, {
      construct(target, args, newTarget) {
        if (args.length === 1 && args[0] === "") {
          emptyEvalProbeCount += 1;
        }
        return Reflect.construct(target, args, newTarget);
      },
      apply(target, thisArg, args) {
        if (args.length === 1 && args[0] === "") {
          emptyEvalProbeCount += 1;
        }
        return Reflect.apply(target, thisArg, args);
      },
    });

    try {
      delete (globalThis as Record<string, unknown>).__zod_globalConfig;
      vi.resetModules();
      const freshHostMod = await import("../packages/ui/src/antigravity-host.ts");
      const freshZodMod = await import("zod");
      expect(freshZodMod.z.config().jitless).toBe(true);

      const { client } = createFakeAppClient({
        hostCapabilities: { message: { text: {} } },
        async onCallServerTool(params) {
          if (params.arguments?.method === "taskfold.cards.openFile") {
            return okRpc({ path: "/repo/.taskfold/cards/card-1.md", uri: "file:///repo/.taskfold/cards/card-1.md" });
          }
          return okRpc({ uiPrefs: {} });
        },
      });
      const freshHost = freshHostMod.createAntigravityTaskfoldHost({
        appFactory: () => client,
        pollIntervalMs: 60_000,
      });
      try {
        await freshHost.connect();
        await freshHost.request("taskfold.cards.openFile", { id: "card-1" });
      } finally {
        freshHost.disconnect();
      }
      expect(emptyEvalProbeCount).toBe(0);
    } finally {
      globalThis.Function = OriginalFunction;
      if (prevGlobalConfig !== undefined) {
        (globalThis as Record<string, unknown>).__zod_globalConfig = prevGlobalConfig;
      }
      vi.resetModules();
    }
  });
});
