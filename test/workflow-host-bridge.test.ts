// @vitest-environment jsdom
import type { McpUiHostCapabilities, McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  TaskfoldHost,
  TaskfoldHostEvent,
  TaskfoldRoute,
  TaskfoldScreen,
  TaskfoldWorkflowEnvReport,
} from "../packages/ui/src/host.ts";
import type { TaskfoldProjectViewController } from "../packages/ui/src/pages/projects/project-view-types.ts";

let latestController: TaskfoldProjectViewController | undefined;

vi.mock("../packages/ui/src/pages/projects/project-view.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../packages/ui/src/pages/projects/project-view.ts")>();
  return {
    ...actual,
    renderTaskfoldProjects: (controller: TaskfoldProjectViewController) => {
      latestController = controller;
      return actual.renderTaskfoldProjects(controller);
    },
  };
});

import {
  createAntigravityTaskfoldHost,
  type AntigravityTaskfoldHost,
  type AppTransportClient,
} from "../packages/ui/src/antigravity-host.ts";
import { bindTaskfoldHost } from "../packages/ui/src/host.ts";
import { en } from "../packages/ui/src/i18n/locales/en.ts";
import { zh_CN } from "../packages/ui/src/i18n/locales/zh-CN.ts";
import "../packages/ui/src/project-host.ts";

function okRpc(result: unknown) {
  return {
    content: [{ type: "text", text: JSON.stringify({ ok: true, result }) }],
    structuredContent: { ok: true, result },
    isError: false,
  };
}

function makeEnvReport(
  overrides: {
    workspacePath?: string;
    projectKey?: string;
    hasDocsAgentsTracker?: boolean;
    featureCount?: number;
    totalIssues?: number;
    frontierCount?: number;
    blockedCount?: number;
    completedCount?: number;
    features?: TaskfoldWorkflowEnvReport["scratch"]["features"];
  } = {},
): TaskfoldWorkflowEnvReport {
  return {
    checkedAt: 1_700_000_000_000,
    ...(overrides.workspacePath ? { workspacePath: overrides.workspacePath } : {}),
    ...(overrides.projectKey ? { projectKey: overrides.projectKey } : {}),
    globalSkills: {
      totalExpected: 27,
      installedCount: 27,
      installedSkills: ["setup-matt-pocock-skills", "grill-with-docs", "wayfinder"],
      missingSkills: [],
      agentsDirPath: "/home/user/.agents/skills",
    },
    repo: {
      hasDocsAgentsTracker: overrides.hasDocsAgentsTracker ?? false,
      hasDocsAgentsTriageLabels: overrides.hasDocsAgentsTracker ?? false,
      hasDocsAgentsDomain: overrides.hasDocsAgentsTracker ?? false,
      ...(overrides.hasDocsAgentsTracker ? { trackerKind: "local" as const } : {}),
      hasGlossary: overrides.hasDocsAgentsTracker ?? false,
      hasAdrDir: false,
      hasTaskfoldDir: Boolean(overrides.projectKey),
      hasScratchDir: (overrides.featureCount ?? 0) > 0,
    },
    scratch: {
      featureCount: overrides.featureCount ?? 0,
      totalIssues: overrides.totalIssues ?? 0,
      frontierCount: overrides.frontierCount ?? 0,
      blockedCount: overrides.blockedCount ?? 0,
      completedCount: overrides.completedCount ?? 0,
      features: overrides.features ?? [],
    },
    mcpConnected: true,
  };
}

function createFakeAppClient(options: {
  hostCapabilities?: McpUiHostCapabilities;
  hostContext?: McpUiHostContext;
  onCallServerTool?: (params: {
    name: string;
    arguments?: Record<string, unknown>;
  }) => Promise<{
    content?: Array<{ type?: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  }>;
  onSendMessage?: AppTransportClient["sendMessage"];
} = {}) {
  const toolCalls: Array<{ name: string; arguments?: Record<string, unknown> }> = [];
  const client: AppTransportClient = {
    ontoolinput: undefined,
    ontoolresult: undefined,
    ontoolcancelled: undefined,
    onhostcontextchanged: undefined,
    async connect() {},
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
      if (params.arguments?.method === "taskfold.antigravity.prefs.get") {
        return okRpc({ uiPrefs: { locale: "en" } });
      }
      if (params.arguments?.method === "taskfold.projects.list") {
        return okRpc({ projects: [] });
      }
      return okRpc({});
    },
    sendMessage:
      options.onSendMessage ??
      vi.fn(async () => ({
        isError: false,
        _meta: { "com.google.antigravity/message": { conversationId: "conv-skill-1" } },
      })),
    updateModelContext: vi.fn(async () => ({})),
    openLink: vi.fn(async () => ({ isError: false })),
    request: vi.fn(async () => ({ isError: false })) as unknown as AppTransportClient["request"],
  };
  return { client, toolCalls };
}

const hostsToDisconnect: AntigravityTaskfoldHost[] = [];
const disposers: Array<() => void> = [];

afterEach(() => {
  document.body.innerHTML = "";
  latestController = undefined;
  while (disposers.length > 0) {
    disposers.pop()!();
  }
  while (hostsToDisconnect.length > 0) {
    hostsToDisconnect.pop()!.disconnect();
  }
  delete document.documentElement.dataset.themeResolved;
  document.documentElement.removeAttribute("data-theme");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("antigravity-host workflow bridge", () => {
  it("tracks workflow screen and workspacePath from open_board and allows setScreen('workflow') without projectId", async () => {
    const { client } = createFakeAppClient();
    const host = createAntigravityTaskfoldHost({
      appFactory: () => client,
      pollIntervalMs: 60_000,
    });
    hostsToDisconnect.push(host);
    await host.connect();

    const routeChanges = vi.fn();
    const unsub = host.route!.subscribe(routeChanges);

    client.ontoolresult?.({
      isError: false,
      structuredContent: {
        ok: true,
        initialScreen: "workflow",
        workspacePath: "  /repos/uninitialized-app  ",
        projectsSummary: [],
        uiPrefs: {},
      },
    });

    expect(routeChanges).toHaveBeenCalledTimes(1);
    expect(host.route?.projectId).toBeUndefined();
    expect(host.route?.screen).toBe("workflow");
    expect(host.route?.workspacePath).toBe("/repos/uninitialized-app");

    // Duplicate payload does not re-emit
    client.ontoolresult?.({
      isError: false,
      structuredContent: {
        ok: true,
        initialScreen: "workflow",
        workspacePath: "/repos/uninitialized-app",
        projectsSummary: [],
        uiPrefs: {},
      },
    });
    expect(routeChanges).toHaveBeenCalledTimes(1);

    // Changing project to undefined does not clobber workflow screen, and setScreen("workflow") works without projectId
    host.route!.setScreen?.("overview");
    expect(host.route?.screen).toBe("overview");
    host.route!.setScreen?.("workflow");
    expect(host.route?.screen).toBe("workflow");
    host.route!.setProject(undefined);
    expect(host.route?.screen).toBe("workflow");

    // pstack 教程向导同样不依赖已选项目
    host.route!.setScreen?.("pstack");
    expect(host.route?.screen).toBe("pstack");
    host.route!.setProject(undefined);
    expect(host.route?.screen).toBe("pstack");

    unsub();
  });

  it("calls taskfold.antigravity.workflow.inspect via agentBridge.inspectWorkflowEnv", async () => {
    const expectedReport = makeEnvReport({
      workspacePath: "/repos/my-app",
      hasDocsAgentsTracker: true,
      featureCount: 1,
      totalIssues: 4,
      frontierCount: 2,
    });
    const { client, toolCalls } = createFakeAppClient({
      async onCallServerTool(params) {
        const method = params.arguments?.method;
        if (method === "taskfold.antigravity.prefs.get") {
          return okRpc({ uiPrefs: {} });
        }
        if (method === "taskfold.antigravity.workflow.inspect") {
          return okRpc({ report: expectedReport });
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

    // 1. Falls back to route.workspacePath when no explicit args provided
    client.ontoolresult?.({
      isError: false,
      structuredContent: {
        ok: true,
        initialScreen: "workflow",
        workspacePath: "/repos/my-app",
        projectsSummary: [],
        uiPrefs: {},
      },
    });
    const reportFromRoute = await host.agentBridge!.inspectWorkflowEnv!();
    expect(reportFromRoute).toEqual(expectedReport);
    expect(toolCalls).toContainEqual({
      name: "app_taskfold_rpc",
      arguments: {
        method: "taskfold.antigravity.workflow.inspect",
        params: { workspacePath: "/repos/my-app" },
      },
    });

    // 2. Explicit projectId passes projectKey without leaking stale route workspacePath
    await host.agentBridge!.inspectWorkflowEnv!({ projectId: "alpha" });
    expect(toolCalls).toContainEqual({
      name: "app_taskfold_rpc",
      arguments: {
        method: "taskfold.antigravity.workflow.inspect",
        params: { projectKey: "alpha" },
      },
    });
  });

  it("dispatches skills via agentBridge.dispatchSkill with current/new/clipboard modes", async () => {
    const sendMessageMock = vi.fn(async () => ({
      isError: false,
      _meta: { "com.google.antigravity/message": { conversationId: "conv-bg-7" } },
    }));
    const { client, toolCalls } = createFakeAppClient({
      hostCapabilities: { message: { text: {} } },
      onSendMessage: sendMessageMock,
      async onCallServerTool(params) {
        const method = params.arguments?.method;
        if (method === "taskfold.antigravity.prefs.get") {
          return okRpc({ uiPrefs: {} });
        }
        if (method === "taskfold.antigravity.dispatch.prepare") {
          const rpcParams = params.arguments?.params as Record<string, unknown>;
          return okRpc({
            mode: "skill",
            skill: rpcParams.skill,
            title: `Run ${String(rpcParams.skill)}`,
            prompt: `${String(rpcParams.skill)}\n\n${String(rpcParams.prompt ?? "Default")}`,
            contextSummary: "summary",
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

    const currentRes = await host.agentBridge!.dispatchSkill!({
      workspacePath: "/repos/new-app",
      skill: "/setup-matt-pocock-skills",
      prompt: "/setup-matt-pocock-skills",
      target: "current",
    });
    expect(toolCalls).toContainEqual({
      name: "app_taskfold_rpc",
      arguments: {
        method: "taskfold.antigravity.dispatch.prepare",
        params: {
          mode: "skill",
          skill: "/setup-matt-pocock-skills",
          workspacePath: "/repos/new-app",
          prompt: "/setup-matt-pocock-skills",
        },
      },
    });
    expect(sendMessageMock).toHaveBeenCalledWith({
      role: "user",
      content: [
        {
          type: "text",
          text: "/setup-matt-pocock-skills\n\n/setup-matt-pocock-skills",
        },
      ],
    });
    expect(currentRes).toMatchObject({
      mode: "current_conversation",
      skill: "/setup-matt-pocock-skills",
    });

    const newRes = await host.agentBridge!.dispatchSkill!({
      projectId: "alpha",
      skill: "/wayfinder",
      target: "new",
    });
    expect(sendMessageMock).toHaveBeenLastCalledWith({
      role: "user",
      content: [{ type: "text", text: "/wayfinder\n\nDefault" }],
      _meta: { "com.google.antigravity/message": { target: "new" } },
    });
    expect(newRes).toMatchObject({
      mode: "background_conversation",
      conversationId: "conv-bg-7",
      skill: "/wayfinder",
    });

    // Global surface without message capability falls back to clipboard
    const writeTextMock = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });
    const globalClient = createFakeAppClient({
      hostCapabilities: { openLinks: {} },
      async onCallServerTool(params) {
        if (params.arguments?.method === "taskfold.antigravity.prefs.get") {
          return okRpc({ uiPrefs: {} });
        }
        if (params.arguments?.method === "taskfold.antigravity.dispatch.prepare") {
          return okRpc({
            mode: "skill",
            skill: "/grill-with-docs",
            prompt: "/grill-with-docs\nStart interview",
          });
        }
        return okRpc({});
      },
    });
    const globalHost = createAntigravityTaskfoldHost({
      appFactory: () => globalClient.client,
      pollIntervalMs: 60_000,
    });
    hostsToDisconnect.push(globalHost);
    await globalHost.connect();

    const clipRes = await globalHost.agentBridge!.dispatchSkill!({
      workspacePath: "/repos/new-app",
      skill: "/grill-with-docs",
    });
    expect(clipRes.mode).toBe("clipboard");
    expect(writeTextMock).toHaveBeenCalledWith("/grill-with-docs\nStart interview");
  });
});

describe("project-host workflow controller", () => {
  function createMockHost(options: {
    initialScreen?: TaskfoldScreen;
    initialProjectId?: string;
    workspacePath?: string;
    inspectReport?: () => Promise<TaskfoldWorkflowEnvReport>;
    dispatchSkill?: NonNullable<TaskfoldHost["agentBridge"]>["dispatchSkill"];
  }) {
    const hostListeners = new Set<(event: TaskfoldHostEvent) => void>();
    const routeListeners = new Set<() => void>();
    let routeProjectId = options.initialProjectId;
    let routeScreen = options.initialScreen;
    let routeWorkspacePath = options.workspacePath;

    const inspectWorkflowEnv = vi.fn(
      options.inspectReport ?? (async () => makeEnvReport({ workspacePath: routeWorkspacePath })),
    );
    const dispatchSkill = vi.fn(
      options.dispatchSkill ??
        (async (input) => ({
          mode: "current_conversation" as const,
          prompt: input.prompt ?? input.skill,
          skill: input.skill,
        })),
    );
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
      get workspacePath() {
        return routeWorkspacePath;
      },
      setProject,
      setScreen,
      subscribe(listener) {
        routeListeners.add(listener);
        return () => routeListeners.delete(listener);
      },
    };

    const host: TaskfoldHost = {
      async request<T = unknown>(method: string): Promise<T> {
        if (method === "taskfold.projects.list") {
          return { projects: [] } as T;
        }
        return {} as T;
      },
      subscribe(listener) {
        hostListeners.add(listener);
        return () => hostListeners.delete(listener);
      },
      connected: true,
      locale: { initial: () => "en", persist() {} },
      confirm: async () => true,
      capabilities: {
        execution: false,
        cardRevisionCheck: true,
        cardEditing: true,
        projectManagement: true,
        documents: true,
        openCardFile: false,
        cardFlow: true,
      },
      route,
      agentBridge: {
        canDispatchSession: true,
        canUpdateContext: true,
        dispatchCard: vi.fn(),
        inspectWorkflowEnv,
        dispatchSkill,
        attachCardContext: vi.fn(),
        listCardSessions: vi.fn(async () => []),
      },
    };

    return {
      host,
      inspectWorkflowEnv,
      dispatchSkill,
      setProject,
      setScreen,
      emitHostEvent(event: TaskfoldHostEvent) {
        for (const l of hostListeners) l(event);
      },
      updateRoute(next: { projectId?: string; screen?: TaskfoldScreen; workspacePath?: string }) {
        routeProjectId = next.projectId;
        routeScreen = next.screen;
        routeWorkspacePath = next.workspacePath;
        for (const l of routeListeners) l();
      },
    };
  }

  it("supports workflow screen without projectId and auto-picks init/setup when uninitialized", async () => {
    const mock = createMockHost({
      initialScreen: "overview",
      workspacePath: "/repos/fresh",
      inspectReport: async () =>
        makeEnvReport({
          workspacePath: "/repos/fresh",
          hasDocsAgentsTracker: false,
        }),
    });
    disposers.push(bindTaskfoldHost(mock.host));

    const el = document.createElement("taskfold-app");
    document.body.append(el);

    await vi.waitFor(() => {
      expect(latestController?.state.workflowEnv).toBeTruthy();
      expect(latestController?.state.workflowEnvLoading).toBe(false);
    });

    expect(latestController!.state.screen).toBe("overview");
    expect(latestController!.state.workflowRoute).toBe("init");
    expect(latestController!.state.workflowSelectedNode).toBe("setup");
    expect(latestController!.state.workflowRouteAutoPicked).toBe(true);
    expect(mock.inspectWorkflowEnv).toHaveBeenCalledWith({ workspacePath: "/repos/fresh" });

    // Navigate to workflow without selectedProjectId -> allowed (not bounced back to overview)
    latestController!.setScreen("workflow");
    await vi.waitFor(() => {
      expect(latestController?.state.screen).toBe("workflow");
      expect(mock.inspectWorkflowEnv).toHaveBeenCalledTimes(2);
    });
    expect(mock.setScreen).toHaveBeenCalledWith("workflow");
    expect(mock.setProject).toHaveBeenCalledWith(undefined);

    // Dispatch skill without selectedProjectId uses route.workspacePath
    latestController!.dispatchSkillToAgent!(
      "/setup-matt-pocock-skills",
      "/setup-matt-pocock-skills",
      "current",
    );
    await vi.waitFor(() => {
      expect(mock.dispatchSkill).toHaveBeenCalledTimes(1);
      expect(latestController?.state.agentActionBusy).toBe(false);
      expect(latestController?.state.agentActionFeedback).toBeTruthy();
    });
    expect(mock.dispatchSkill).toHaveBeenCalledWith({
      workspacePath: "/repos/fresh",
      skill: "/setup-matt-pocock-skills",
      prompt: "/setup-matt-pocock-skills",
      target: "current",
    });
    expect(latestController!.state.agentActionFeedback).toContain("current running agent");

    // Dynamic route update switching to another uninitialized workspacePath re-evaluates auto-pick
    mock.inspectWorkflowEnv.mockResolvedValueOnce(
      makeEnvReport({
        workspacePath: "/repos/already-init",
        hasDocsAgentsTracker: true,
        featureCount: 1,
        totalIssues: 2,
        frontierCount: 1,
      }),
    );
    mock.updateRoute({
      projectId: undefined,
      screen: "workflow",
      workspacePath: "/repos/already-init",
    });
    await vi.waitFor(() => {
      expect(latestController?.state.workflowEnv?.workspacePath).toBe("/repos/already-init");
      expect(latestController?.state.workflowEnvLoading).toBe(false);
    });
    expect(latestController!.state.workflowRoute).toBe("clear_goal");
    expect(latestController!.state.workflowSelectedNode).toBe("implement");
  });

  it("auto-picks clear_goal + implement for active scratch/frontier and preserves manual route selection across changes", async () => {
    let report = makeEnvReport({
      workspacePath: "/repos/active-app",
      hasDocsAgentsTracker: true,
      featureCount: 1,
      totalIssues: 3,
      frontierCount: 2,
      blockedCount: 1,
      completedCount: 0,
      features: [
        {
          feature: "auth",
          hasSpec: true,
          hasMap: false,
          issueCount: 3,
          frontierCount: 2,
          blockedCount: 1,
          completedCount: 0,
        },
      ],
    });
    const mock = createMockHost({
      initialScreen: "workflow",
      workspacePath: "/repos/active-app",
      inspectReport: async () => report,
    });
    disposers.push(bindTaskfoldHost(mock.host));

    const el = document.createElement("taskfold-app");
    document.body.append(el);

    await vi.waitFor(() => {
      expect(latestController?.state.workflowEnv).toBeTruthy();
      expect(latestController?.state.workflowEnvLoading).toBe(false);
    });
    expect(latestController!.state.screen).toBe("workflow");
    expect(latestController!.state.workflowRoute).toBe("clear_goal");
    expect(latestController!.state.workflowSelectedNode).toBe("implement");

    // User switches route manually -> stays on foggy_goal/wayfinder even after changes refresh
    latestController!.selectWorkflowRoute!("foggy_goal");
    expect(latestController!.state.workflowRoute).toBe("foggy_goal");
    expect(latestController!.state.workflowSelectedNode).toBe("wayfinder");

    latestController!.selectWorkflowNode!("research");
    expect(latestController!.state.workflowSelectedNode).toBe("research");

    const callsBeforeChanges = mock.inspectWorkflowEnv.mock.calls.length;
    report = makeEnvReport({
      workspacePath: "/repos/active-app",
      hasDocsAgentsTracker: true,
      featureCount: 1,
      totalIssues: 3,
      frontierCount: 1,
      blockedCount: 0,
      completedCount: 2,
    });
    mock.emitHostEvent({ type: "changes" });

    await vi.waitFor(() => {
      expect(mock.inspectWorkflowEnv.mock.calls.length).toBeGreaterThan(callsBeforeChanges);
      expect(latestController!.state.workflowEnv?.scratch.completedCount).toBe(2);
    });
    expect(latestController!.state.workflowRoute).toBe("foggy_goal");
    expect(latestController!.state.workflowSelectedNode).toBe("research");
  });

  it("auto-picks clear_goal + grill-with-docs when initialized without active scratch and isolates workflowEnvError", async () => {
    let shouldFail = false;
    const mock = createMockHost({
      initialScreen: "workflow",
      workspacePath: "/repos/ready-app",
      inspectReport: async () => {
        if (shouldFail) {
          throw new Error("inspect failed");
        }
        return makeEnvReport({
          workspacePath: "/repos/ready-app",
          hasDocsAgentsTracker: true,
          featureCount: 0,
          totalIssues: 0,
          frontierCount: 0,
        });
      },
    });
    disposers.push(bindTaskfoldHost(mock.host));

    const el = document.createElement("taskfold-app");
    document.body.append(el);

    await vi.waitFor(() => {
      expect(latestController?.state.workflowEnv).toBeTruthy();
      expect(latestController?.state.workflowEnvLoading).toBe(false);
    });
    expect(latestController!.state.workflowRoute).toBe("clear_goal");
    expect(latestController!.state.workflowSelectedNode).toBe("grill-with-docs");

    shouldFail = true;
    latestController!.refreshWorkflowEnv!();
    await vi.waitFor(() => {
      expect(latestController?.state.workflowEnvError).toBe("inspect failed");
    });
    expect(latestController!.state.workflowEnvLoading).toBe(false);
    expect(latestController!.state.error).toBeNull();
  });

  it("auto-picks foggy_goal + wayfinder for map-only .scratch/ repos and recovers from bounced board navigation via overview CTA", async () => {
    const mock = createMockHost({
      initialScreen: "workflow",
      workspacePath: "/repos/foggy-app",
      inspectReport: async () =>
        makeEnvReport({
          workspacePath: "/repos/foggy-app",
          hasDocsAgentsTracker: true,
          featureCount: 1,
          totalIssues: 0,
          frontierCount: 0,
          features: [
            {
              feature: "big-rewrite",
              hasSpec: false,
              hasMap: true,
              issueCount: 0,
              frontierCount: 0,
              blockedCount: 0,
              completedCount: 0,
            },
          ],
        }),
    });
    disposers.push(bindTaskfoldHost(mock.host));

    const el = document.createElement("taskfold-app") as HTMLElement & {
      updateComplete: Promise<boolean>;
    };
    document.body.append(el);

    await vi.waitFor(() => {
      expect(latestController?.state.workflowEnv).toBeTruthy();
      expect(latestController?.state.workflowEnvLoading).toBe(false);
    });
    expect(latestController!.state.workflowRoute).toBe("foggy_goal");
    expect(latestController!.state.workflowSelectedNode).toBe("wayfinder");

    // Attempting open_board without selectedProjectId bounces back to overview,
    // and clicking the overview CTA re-enters workflow cleanly without state.project.
    latestController!.setScreen("board");
    await el.updateComplete;
    expect(latestController!.state.screen).toBe("overview");

    const openWorkflowCta = el.querySelector<HTMLButtonElement>(
      '[data-workflow-action="open-workflow"]',
    );
    expect(openWorkflowCta).not.toBeNull();
    openWorkflowCta!.click();
    await el.updateComplete;

    expect(latestController!.state.screen).toBe("workflow");
    expect(latestController!.state.project).toBeNull();
    expect(el.querySelector(".taskfold-workflow")).not.toBeNull();
    expect(el.querySelector(".taskfold-project__blank")).toBeNull();
  });
});

describe("workflow i18n keys", () => {
  it("provides workflow tab label and workflowView keys in both en and zh-CN", () => {
    const enProject = en.taskfoldProject as Record<string, unknown>;
    const zhProject = zh_CN.taskfoldProject as Record<string, unknown>;
    expect(enProject.workflow).toBe("Matt Guide");
    expect(zhProject.workflow).toBe("Matt 向导");

    const enWorkflowView = enProject.workflowView as Record<string, unknown>;
    const zhWorkflowView = zhProject.workflowView as Record<string, unknown>;
    expect(enWorkflowView.overviewCta).toBeTypeOf("string");
    expect(zhWorkflowView.overviewCta).toBeTypeOf("string");
    expect(enWorkflowView.loading).toBeTypeOf("string");
    expect(zhWorkflowView.loading).toBeTypeOf("string");
    expect(enWorkflowView.refresh).toBeTypeOf("string");
    expect(zhWorkflowView.refresh).toBeTypeOf("string");
    expect(enWorkflowView.setupShortcut).toBeTypeOf("string");
    expect(zhWorkflowView.setupShortcut).toBeTypeOf("string");
    expect(Object.keys((enWorkflowView.routes as Record<string, unknown>) ?? {})).toEqual([
      "init",
      "clear_goal",
      "small_change",
      "foggy_goal",
      "triage",
      "bug_diagnosis",
      "arch_health",
      "ask_matt",
    ]);
    expect(Object.keys((zhWorkflowView.routes as Record<string, unknown>) ?? {})).toEqual([
      "init",
      "clear_goal",
      "small_change",
      "foggy_goal",
      "triage",
      "bug_diagnosis",
      "arch_health",
      "ask_matt",
    ]);
  });
});
