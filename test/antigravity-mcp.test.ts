import fs from "node:fs";
import path from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { initTaskfoldProject } from "@taskfold/cli/project.js";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import { createTaskfoldMcpServer, TASKFOLD_APP_RESOURCE_URI } from "../packages/antigravity/src/mcp_server.ts";
import { cardFilePath, cleanupTempDirs, makeTempDir, makeTempGitRepo } from "./helpers/cli-harness.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

afterAll(() => {
  cleanupTempDirs();
});

async function connectTestMcp(options: { appHtmlPath?: string } = {}) {
  const dataDir = makeTempDir("taskfold-mcp-data-");
  const { server, registry, rpcRouter } = createTaskfoldMcpServer({
    dataDir,
    ...(options.appHtmlPath ? { appHtmlPath: options.appHtmlPath } : {}),
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  cleanups.push(async () => {
    await client.close();
    await server.close();
  });
  return { client, server, registry, rpcRouter, dataDir };
}

function makeRepoWithProject(name = "repo"): string {
  const parent = makeTempDir("taskfold-mcp-repo-");
  const repo = path.join(parent, name);
  fs.mkdirSync(repo, { recursive: true });
  initTaskfoldProject(repo);
  return fs.realpathSync(repo);
}

describe("Taskfold MCP Server (Client + InMemoryTransport)", () => {
  it("lists 8 model-visible tools, 2 app-only tools, and exposes open_board _meta.ui & entrypoints", async () => {
    const { client } = await connectTestMcp();
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));

    const expectedModelTools = [
      "open_board",
      "taskfold_list",
      "taskfold_read",
      "taskfold_create",
      "taskfold_update",
      "taskfold_move",
      "taskfold_claim",
      "taskfold_complete",
    ];
    const expectedAppTools = ["app_taskfold_rpc", "app_taskfold_changes"];

    expect([...byName.keys()].toSorted()).toEqual(
      [...expectedModelTools, ...expectedAppTools].toSorted(),
    );

    const openBoard = byName.get("open_board")!;
    expect(openBoard._meta).toMatchObject({
      ui: { resourceUri: TASKFOLD_APP_RESOURCE_URI },
      "ui/resourceUri": TASKFOLD_APP_RESOURCE_URI,
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "Taskfold" },
          { type: "global", title: "Taskfold" },
        ],
      },
    });

    for (const toolName of expectedModelTools) {
      if (toolName !== "open_board") {
        expect(byName.get(toolName)?._meta).toMatchObject({
          ui: { visibility: ["model"] },
        });
      }
    }

    for (const toolName of expectedAppTools) {
      expect(byName.get(toolName)?._meta).toMatchObject({
        ui: { visibility: ["app"] },
      });
    }
  });

  it("reads ui://taskfold/board.html resource with text/html;profile=mcp-app MIME type", async () => {
    const htmlDir = makeTempDir("taskfold-mcp-html-");
    const customHtml = path.join(htmlDir, "board.html");
    fs.writeFileSync(customHtml, "<!DOCTYPE html><html><body><taskfold-app></taskfold-app></body></html>");

    const { client } = await connectTestMcp({ appHtmlPath: customHtml });
    const resources = await client.listResources();
    expect(resources.resources).toEqual([
      expect.objectContaining({
        uri: TASKFOLD_APP_RESOURCE_URI,
        mimeType: "text/html;profile=mcp-app",
        _meta: {
          ui: {
            prefersBorder: false,
            permissions: { clipboardWrite: {} },
          },
        },
      }),
    ]);

    const read = await client.readResource({ uri: TASKFOLD_APP_RESOURCE_URI });
    expect(read.contents).toHaveLength(1);
    expect(read.contents[0]).toMatchObject({
      uri: TASKFOLD_APP_RESOURCE_URI,
      mimeType: "text/html;profile=mcp-app",
      text: expect.stringContaining("<taskfold-app>"),
      _meta: {
        ui: {
          prefersBorder: false,
          permissions: { clipboardWrite: {} },
        },
      },
    });

    // 校验 TASKFOLD_APP_HTML 环境变量覆盖路径
    const envHtml = path.join(htmlDir, "env-board.html");
    fs.writeFileSync(envHtml, "<!DOCTYPE html><html><body>env-override</body></html>");
    const prevEnv = process.env.TASKFOLD_APP_HTML;
    process.env.TASKFOLD_APP_HTML = envHtml;
    try {
      const { client: envClient } = await connectTestMcp();
      const envRead = await envClient.readResource({ uri: TASKFOLD_APP_RESOURCE_URI });
      expect((envRead.contents[0] as { text?: string })?.text).toContain("env-override");
    } finally {
      if (prevEnv === undefined) {
        delete process.env.TASKFOLD_APP_HTML;
      } else {
        process.env.TASKFOLD_APP_HTML = prevEnv;
      }
    }
  });

  it("open_board({}) returns lightweight OpenBoardPayload (< 1 MiB) and avoids silent init on bare workspace", async () => {
    const { client } = await connectTestMcp();
    const emptyRes = await client.callTool({ name: "open_board", arguments: {} });
    expect(emptyRes.isError).toBe(false);
    const payload = emptyRes.structuredContent as Record<string, unknown>;
    expect(payload).toEqual({
      ok: true,
      projectsSummary: [],
      uiPrefs: {},
    });
    expect(Buffer.byteLength(JSON.stringify(payload), "utf8")).toBeLessThan(1024 * 1024);

    // 传入尚未初始化的仓库路径，不静默创建 .taskfold/
    const bareRepo = makeTempGitRepo();
    const bareRes = await client.callTool({
      name: "open_board",
      arguments: { workspacePath: bareRepo },
    });
    expect(bareRes.isError).toBe(false);
    expect(fs.existsSync(path.join(bareRepo, ".taskfold"))).toBe(false);
    expect(bareRes.structuredContent).toMatchObject({
      ok: true,
      initialScreen: "overview",
      projectsSummary: [],
    });

    // 传入已初始化仓库 + displayId + screen 时聚焦并返回轻量摘要
    const repo = makeRepoWithProject("focused-repo");
    const created = await client.callTool({
      name: "taskfold_create",
      arguments: {
        workspacePath: repo,
        title: "Open board target",
        notes: "A".repeat(4000),
      },
    });
    const createdCard = (created.structuredContent as { card: TaskfoldCard }).card;
    expect(createdCard.displayId).toBe("card-1");
    const focusedRes = await client.callTool({
      name: "open_board",
      arguments: {
        workspacePath: repo,
        cardId: createdCard.displayId,
        screen: "graph",
      },
    });
    expect(focusedRes.isError).toBe(false);
    expect(focusedRes.structuredContent).toMatchObject({
      ok: true,
      focusedProjectKey: "focused-repo",
      initialCardId: createdCard.id,
      initialScreen: "graph",
      projectsSummary: [
        expect.objectContaining({
          key: "focused-repo",
          boardId: "default",
          workspacePath: repo,
          total: 1,
          active: 1,
        }),
      ],
    });
    expect(Buffer.byteLength(JSON.stringify(focusedRes.structuredContent), "utf8")).toBeLessThan(
      1024 * 1024,
    );
  });

  it("supports the full model tool lifecycle (list/read with card-N & short prefix/create/update/move/claim/complete) with claim token redaction", async () => {
    const repo = makeRepoWithProject("workflow-repo");
    const { client, registry } = await connectTestMcp();
    const [proj] = await registry.registerWorkspaceIfInitialized(repo);
    const milestone = await proj!.store.createMilestone({
      boardId: proj!.boardId,
      title: "Delivery Cycle",
    });

    // taskfold_create
    const createRes = await client.callTool({
      name: "taskfold_create",
      arguments: {
        workspacePath: repo,
        title: "Build MCP tools",
        notes: "Initial acceptance criteria",
        priority: "high",
        labels: ["mcp", "antigravity"],
      },
    });
    expect(createRes.isError).toBe(false);
    const created = (createRes.structuredContent as { projectKey: string; card: TaskfoldCard }).card;
    expect(created.displayId).toBe("card-1");

    // taskfold_list
    const listRes = await client.callTool({
      name: "taskfold_list",
      arguments: { projectKey: proj!.key, phase: "todo" },
    });
    expect(listRes.isError).toBe(false);
    expect(listRes.structuredContent).toMatchObject({
      cards: [
        expect.objectContaining({
          id: created.id,
          displayId: "card-1",
          shortId: created.id.slice(0, 8),
          title: "Build MCP tools",
          priority: "high",
        }),
      ],
    });

    // taskfold_update (by card-N)
    const updateRes = await client.callTool({
      name: "taskfold_update",
      arguments: {
        projectKey: proj!.key,
        cardId: "card-1",
        notes: "Updated notes with delivery facts",
        delivery: {
          objective: "Expose 8 tools",
          implementationState: "code_complete",
        },
      },
    });
    expect(updateRes.isError).toBe(false);
    expect((updateRes.structuredContent as { card: TaskfoldCard }).card.notes).toBe(
      "Updated notes with delivery facts",
    );

    // taskfold_move: block -> unblock -> promote -> milestoneId
    const blockRes = await client.callTool({
      name: "taskfold_move",
      arguments: {
        projectKey: proj!.key,
        cardId: created.id.slice(0, 8),
        action: "block",
        blockReason: "Need API spec",
      },
    });
    expect(blockRes.isError).toBe(false);
    expect((blockRes.structuredContent as { card: TaskfoldCard }).card.metadata?.blocked?.reason).toBe(
      "Need API spec",
    );

    const unblockRes = await client.callTool({
      name: "taskfold_move",
      arguments: {
        projectKey: proj!.key,
        cardId: "card-1",
        action: "unblock",
      },
    });
    expect(unblockRes.isError).toBe(false);
    expect((unblockRes.structuredContent as { card: TaskfoldCard }).card.metadata?.blocked).toBeUndefined();

    const promoteRes = await client.callTool({
      name: "taskfold_move",
      arguments: {
        projectKey: proj!.key,
        cardId: "card-1",
        action: "promote",
        milestoneId: milestone.id,
        position: 500,
      },
    });
    expect(promoteRes.isError).toBe(false);
    const promoted = (promoteRes.structuredContent as { card: TaskfoldCard }).card;
    expect(promoted.milestoneId).toBe(milestone.id);
    expect(promoted.metadata?.dispatchReady).toBe(true);

    // taskfold_claim
    const claimRes = await client.callTool({
      name: "taskfold_claim",
      arguments: {
        projectKey: proj!.key,
        cardId: "card-1",
        ownerId: "worker-1",
        ttlSeconds: 300,
      },
    });
    expect(claimRes.isError).toBe(false);
    const claimPayload = claimRes.structuredContent as { token: string; card: TaskfoldCard };
    expect(claimPayload.token).toBeTruthy();
    expect(claimPayload.card.status).toBe("claimed");
    // 卡片对象中的 claim.token 必须已脱敏，但保留 ownerId
    expect(claimPayload.card.metadata?.claim?.ownerId).toBe("worker-1");
    expect(claimPayload.card.metadata?.claim?.token).toBe("[redacted]");

    // taskfold_read (短前缀 + card-N 均支持，且对 claim.token 脱敏)
    const readByDisplay = await client.callTool({
      name: "taskfold_read",
      arguments: { projectKey: proj!.key, cardId: "card-1" },
    });
    expect(readByDisplay.isError).toBe(false);
    const readByPrefix = await client.callTool({
      name: "taskfold_read",
      arguments: { projectKey: proj!.key, cardId: created.id.slice(0, 8) },
    });
    expect(readByPrefix.isError).toBe(false);
    const readCard = (readByPrefix.structuredContent as { card: TaskfoldCard; workerContext: string });
    expect(readCard.card.id).toBe(created.id);
    expect(readCard.card.metadata?.claim?.token).toBe("[redacted]");
    expect(readCard.workerContext).toContain("Updated notes with delivery facts");
    // 完整响应文本/JSON 不应泄露 secret token
    expect(JSON.stringify(readByDisplay)).not.toContain(claimPayload.token);

    // taskfold_complete (含 proof)
    const completeRes = await client.callTool({
      name: "taskfold_complete",
      arguments: {
        projectKey: proj!.key,
        cardId: "card-1",
        token: claimPayload.token,
        summary: "Implemented and verified",
        proof: {
          status: "passed",
          label: "Integration test",
          command: "npx vitest run",
          note: "All assertions passed",
        },
      },
    });
    expect(completeRes.isError).toBe(false);
    const completedCard = (completeRes.structuredContent as { card: TaskfoldCard }).card;
    expect(completedCard.status).toBe("resolved");
    expect(completedCard.metadata?.automation?.summary).toBe("Implemented and verified");
    expect(completedCard.metadata?.proof).toHaveLength(1);
    expect(completedCard.metadata?.proof?.[0]).toMatchObject({
      status: "passed",
      label: "Integration test",
      command: "npx vitest run",
    });
    expect(completedCard.metadata?.claim).toBeUndefined();
  });

  it("app_taskfold_rpc returns isError: false with full structuredContent.conflict on revision mismatch", async () => {
    const repo = makeRepoWithProject("rpc-conflict-repo");
    const { client, registry } = await connectTestMcp();
    const [proj] = await registry.registerWorkspaceIfInitialized(repo);
    const card = await proj!.store.create({
      boardId: proj!.boardId,
      title: "Conflict Candidate",
      notes: "v1",
    });
    const staleRevision = card.revision;

    // 另一端修改并认领卡片，推进 revision
    const claimed = await proj!.store.claim(card.id, { ownerId: "external-cli" });

    const rpcRes = await client.callTool({
      name: "app_taskfold_rpc",
      arguments: {
        method: "taskfold.cards.update",
        params: {
          id: card.id,
          notes: "stale UI edit",
          expectedRevision: staleRevision,
        },
      },
    });

    // 遇冲突时 MCP isError 必须为 false，确保前端能拦截弹窗而不是直接抛通用异常
    expect(rpcRes.isError).toBe(false);
    expect(rpcRes.structuredContent).toMatchObject({
      ok: false,
      conflict: {
        cardId: card.id,
        expectedRevision: staleRevision,
        reason: "revision",
        latestCard: {
          id: card.id,
          revision: claimed.card.revision,
          metadata: {
            automation: { boardId: proj!.key },
          },
        },
      },
    });
    const latestCard = (
      rpcRes.structuredContent as { conflict: { latestCard: TaskfoldCard } }
    ).conflict.latestCard;
    expect(latestCard.metadata?.claim?.token).toBe("[redacted]");
    expect(JSON.stringify(rpcRes)).not.toContain(claimed.token);
  });

  it("app_taskfold_changes perceives external disk edits across multiple independent view cursors", async () => {
    const repo = makeRepoWithProject("changes-repo");
    const { client, registry } = await connectTestMcp();
    const [proj] = await registry.registerWorkspaceIfInitialized(repo);
    const card = await proj!.store.create({
      boardId: proj!.boardId,
      title: "Watch Me",
    });

    const initGlobal = (
      await client.callTool({ name: "app_taskfold_changes", arguments: {} })
    ).structuredContent as { changed: boolean; cursor: { epoch: string; revision: number } };
    const initAux = (
      await client.callTool({ name: "app_taskfold_changes", arguments: {} })
    ).structuredContent as { changed: boolean; cursor: { epoch: string; revision: number } };

    expect(initGlobal.changed).toBe(false);
    expect(initAux).toEqual(initGlobal);

    // 外部直接编辑 .md 文件
    const mdPath = cardFilePath(repo, card.id);
    const content = fs.readFileSync(mdPath, "utf8");
    const future = new Date(Date.now() + 2000);
    fs.writeFileSync(mdPath, content.replace("title: Watch Me", "title: Watch Me Edited"));
    fs.utimesSync(mdPath, future, future);

    const pollGlobal = (
      await client.callTool({
        name: "app_taskfold_changes",
        arguments: { cursor: initGlobal.cursor },
      })
    ).structuredContent as { changed: boolean; cursor: { epoch: string; revision: number } };
    expect(pollGlobal.changed).toBe(true);
    expect(pollGlobal.cursor.revision).toBeGreaterThan(initGlobal.cursor.revision);

    const pollAux = (
      await client.callTool({
        name: "app_taskfold_changes",
        arguments: { cursor: initAux.cursor },
      })
    ).structuredContent as { changed: boolean; cursor: { epoch: string; revision: number } };
    expect(pollAux.changed).toBe(true);
    expect(pollAux.cursor).toEqual(pollGlobal.cursor);

    const pollIdle = (
      await client.callTool({
        name: "app_taskfold_changes",
        arguments: { cursor: pollAux.cursor },
      })
    ).structuredContent as { changed: boolean; cursor: { epoch: string; revision: number } };
    expect(pollIdle).toEqual({ changed: false, cursor: pollGlobal.cursor });
  });

  it("open_board rejects non-existent or non-directory workspacePath instead of treating it as uninitialized", async () => {
    const { client } = await connectTestMcp();
    const parent = makeTempDir("taskfold-mcp-missing-");
    const missingDir = path.join(parent, "does-not-exist");

    const missingRes = await client.callTool({
      name: "open_board",
      arguments: { workspacePath: missingDir },
    });
    expect(missingRes.isError).toBe(true);
    expect((missingRes.content[0] as { text?: string })?.text).toContain("Workspace directory does not exist");

    // 已初始化仓库下不存在的子目录也不能向上回退误匹配主仓
    const repo = makeRepoWithProject("real-repo");
    const missingSubdirRes = await client.callTool({
      name: "open_board",
      arguments: { workspacePath: path.join(repo, "missing-subdir") },
    });
    expect(missingSubdirRes.isError).toBe(true);
    expect((missingSubdirRes.content[0] as { text?: string })?.text).toContain(
      "Workspace directory does not exist",
    );

    // 传入普通文件路径同样报错
    const filePath = path.join(parent, "not-a-dir.txt");
    fs.writeFileSync(filePath, "hello");
    const fileRes = await client.callTool({
      name: "open_board",
      arguments: { workspacePath: filePath },
    });
    expect(fileRes.isError).toBe(true);
    expect((fileRes.content[0] as { text?: string })?.text).toContain("Workspace directory does not exist");
  });

  it("open_board({}) restores valid lastProjectKey, respects explicit screen:'overview', and clears invalid/archived keys", async () => {
    const { client, registry, rpcRouter } = await connectTestMcp();
    const repo = makeRepoWithProject("last-proj");
    const [proj] = await registry.registerWorkspaceIfInitialized(repo);
    expect(proj).toBeDefined();
    registry.setUiPrefs({ lastProjectKey: proj!.key });

    // 无参调用自动恢复最近项目与看板视图
    const restored = await client.callTool({ name: "open_board", arguments: {} });
    expect(restored.isError).toBe(false);
    expect(restored.structuredContent).toMatchObject({
      ok: true,
      focusedProjectKey: proj!.key,
      initialScreen: "board",
      uiPrefs: { lastProjectKey: proj!.key },
    });

    // 指定其他页面（非 overview）同样恢复 lastProjectKey
    const restoredGraph = await client.callTool({
      name: "open_board",
      arguments: { screen: "graph" },
    });
    expect(restoredGraph.isError).toBe(false);
    expect(restoredGraph.structuredContent).toMatchObject({
      ok: true,
      focusedProjectKey: proj!.key,
      initialScreen: "graph",
    });

    // 显式传 screen: "overview" 时保留回总览页的能力，且不清除有效 lastProjectKey
    const explicitOverview = await client.callTool({
      name: "open_board",
      arguments: { screen: "overview" },
    });
    expect(explicitOverview.isError).toBe(false);
    expect(explicitOverview.structuredContent).toMatchObject({
      ok: true,
      initialScreen: "overview",
      uiPrefs: { lastProjectKey: proj!.key },
    });
    expect((explicitOverview.structuredContent as Record<string, unknown>).focusedProjectKey).toBeUndefined();

    // 归档该项目后，无参调用降级回 overview 并清除无效 lastProjectKey
    const archiveRes = await rpcRouter.call("taskfold.projects.archive", {
      id: proj!.key,
      archived: true,
    });
    expect(archiveRes.ok).toBe(true);

    const afterArchive = await client.callTool({ name: "open_board", arguments: {} });
    expect(afterArchive.isError).toBe(false);
    expect(afterArchive.structuredContent).toMatchObject({
      ok: true,
      initialScreen: "overview",
      uiPrefs: {},
    });
    expect((afterArchive.structuredContent as Record<string, unknown>).focusedProjectKey).toBeUndefined();
    expect(registry.getUiPrefs().lastProjectKey).toBeUndefined();

    // 不存在的 lastProjectKey 同样降级并清除
    registry.setUiPrefs({ lastProjectKey: "nonexistent-key" });
    const afterMissingKey = await client.callTool({ name: "open_board", arguments: {} });
    expect(afterMissingKey.isError).toBe(false);
    expect(afterMissingKey.structuredContent).toMatchObject({
      ok: true,
      initialScreen: "overview",
      uiPrefs: {},
    });
    expect(registry.getUiPrefs().lastProjectKey).toBeUndefined();

    // 数据目录在磁盘上被移除时同样降级并清除
    const vanishedRepo = makeRepoWithProject("vanished-proj");
    const [vanished] = await registry.registerWorkspaceIfInitialized(vanishedRepo);
    registry.setUiPrefs({ lastProjectKey: vanished!.key });
    fs.rmSync(vanished!.dataDir, { recursive: true, force: true });

    const afterDeletedDir = await client.callTool({ name: "open_board", arguments: {} });
    expect(afterDeletedDir.isError).toBe(false);
    expect(afterDeletedDir.structuredContent).toMatchObject({
      ok: true,
      initialScreen: "overview",
      uiPrefs: {},
    });
    expect(registry.getUiPrefs().lastProjectKey).toBeUndefined();
  });
});
