import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { initTaskfoldProject } from "@taskfold/cli/project.js";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import { createTaskfoldFileStores } from "@taskfold/core/file-store.js";
import { TaskfoldDispatchStore } from "@taskfold/core/store-dispatch.js";
import { createAntigravityProjectRegistry } from "../packages/antigravity/src/project_registry.ts";
import { createAntigravityRpcRouter } from "../packages/antigravity/src/rpc_router.ts";
import { cardFilePath, cleanupTempDirs, makeTempDir, makeTempGitRepo } from "./helpers/cli-harness.js";

afterAll(() => {
  cleanupTempDirs();
});

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

function git(cwd: string, ...args: string[]): string {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"]) {
    delete env[key];
  }
  return execFileSync(
    "git",
    ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args],
    {
      cwd,
      encoding: "utf8",
      stdio: "pipe",
      env,
    },
  ).trim();
}

function makeRegistry() {
  const pluginDataDir = makeTempDir("taskfold-ag-data-");
  const registry = createAntigravityProjectRegistry({ dataDir: pluginDataDir });
  return { pluginDataDir, registry };
}

function createNamedRepo(folderName: string): string {
  const parent = makeTempDir("taskfold-ag-parent-");
  const repo = path.join(parent, folderName);
  fs.mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  initTaskfoldProject(repo);
  return fs.realpathSync(repo);
}

describe("AntigravityProjectRegistry", () => {
  it("isolates two distinct repositories that both use boardId 'default' via key <-> (dataDir, boardId)", async () => {
    const repoA = createNamedRepo("same");
    const repoB = createNamedRepo("same");
    const { registry } = makeRegistry();

    const [projA] = await registry.registerWorkspaceIfInitialized(repoA);
    const [projB] = await registry.registerWorkspaceIfInitialized(repoB);
    expect(projA?.boardId).toBe("default");
    expect(projB?.boardId).toBe("default");
    expect(projA?.key).toBe("same");
    expect(projB?.key).toBe("same-2");

    const router = createAntigravityRpcRouter(registry);
    const createdA = (await router.call("taskfold.cards.create", {
      boardId: projA!.key,
      title: "Card in Repo A",
    })) as { ok: true; result: { card: TaskfoldCard } };
    const createdB = (await router.call("taskfold.cards.create", {
      boardId: projB!.key,
      title: "Card in Repo B",
    })) as { ok: true; result: { card: TaskfoldCard } };

    expect(createdA.ok).toBe(true);
    expect(createdB.ok).toBe(true);
    expect(createdA.result.card.metadata?.automation?.boardId).toBe(projA!.key);
    expect(createdB.result.card.metadata?.automation?.boardId).toBe(projB!.key);

    // 磁盘上的 .md 各自落盘在对应仓库且仍保留真实的 boardId: "default"
    expect(fs.readFileSync(cardFilePath(repoA, createdA.result.card.id), "utf8")).toContain('"boardId": "default"');
    expect(fs.readFileSync(cardFilePath(repoB, createdB.result.card.id), "utf8")).toContain('"boardId": "default"');
    expect(fs.readdirSync(path.join(repoA, ".taskfold", "cards"))).toHaveLength(1);
    expect(fs.readdirSync(path.join(repoB, ".taskfold", "cards"))).toHaveLength(1);

    const viewA = (await router.call("taskfold.projects.get", { id: projA!.key })) as {
      ok: true;
      result: { project: { board: { id: string }; cards: TaskfoldCard[] } };
    };
    const viewB = (await router.call("taskfold.projects.get", { id: projB!.key })) as {
      ok: true;
      result: { project: { board: { id: string }; cards: TaskfoldCard[] } };
    };
    expect(viewA.result.project.board.id).toBe(projA!.key);
    expect(viewB.result.project.board.id).toBe(projB!.key);
    expect(viewA.result.project.cards.map((c) => c.id)).toEqual([createdA.result.card.id]);
    expect(viewB.result.project.cards.map((c) => c.id)).toEqual([createdB.result.card.id]);
  });

  it("auto-detects custom boardId 'flowboard' (and splits multi-board repositories cleanly)", async () => {
    const repo = createNamedRepo("taskfold-repo");
    const dataDir = path.join(repo, ".taskfold");
    const stores = createTaskfoldFileStores({ dataDir });
    const seedStore = new TaskfoldDispatchStore(stores.cards, stores);
    const cardFlow = await seedStore.create({ title: "Flowboard card", boardId: "flowboard" });
    const cardFlow2 = await seedStore.create({ title: "Flowboard archived card", boardId: "flowboard" });
    await seedStore.archive(cardFlow2.id, true);

    const { registry } = makeRegistry();
    const detected = await registry.registerWorkspaceIfInitialized(repo);
    expect(detected).toHaveLength(1);
    expect(detected[0]?.boardId).toBe("flowboard");

    const summaries = await registry.listOpenBoardSummaries();
    expect(summaries).toEqual([
      expect.objectContaining({
        key: detected[0]!.key,
        boardId: "flowboard",
        workspacePath: repo,
        total: 2,
        active: 1,
      }),
    ]);

    const router = createAntigravityRpcRouter(registry);
    const view = (await router.call("taskfold.projects.get", { id: detected[0]!.key })) as {
      ok: true;
      result: { project: { cards: TaskfoldCard[] } };
    };
    expect(view.result.project.cards.map((c) => c.id).toSorted()).toEqual(
      [cardFlow.id, cardFlow2.id].toSorted(),
    );

    // 若后续同一 .taskfold/ 内又出现了另一个 boardId（如 "side"），再次探测会拆出第二个项目入口
    await seedStore.create({ title: "Side board card", boardId: "side" });
    const reDetected = await registry.registerWorkspaceIfInitialized(repo);
    expect(reDetected.map((entry) => entry.boardId).toSorted()).toEqual(["flowboard", "side"]);
    expect(new Set(reDetected.map((entry) => entry.key)).size).toBe(2);
  });

  it("normalizes git worktree paths to the main checkout .taskfold/ without touching stale worktree copy", async () => {
    const root = makeTempDir("taskfold-ag-wt-");
    const main = path.join(root, "main");
    fs.mkdirSync(main, { recursive: true });
    git(main, "init", "-q", "-b", "main");
    initTaskfoldProject(main);

    const mainStores = createTaskfoldFileStores({ dataDir: path.join(main, ".taskfold") });
    const mainStore = new TaskfoldDispatchStore(mainStores.cards, mainStores);
    const seeded = await mainStore.create({ title: "Main checkout card", boardId: "flowboard" });

    git(main, "add", "-A");
    git(main, "commit", "-q", "-m", "seed");

    const worktree = path.join(root, "wt-feature");
    git(main, "worktree", "add", "-q", worktree, "-b", "feature/wt");
    const worktreeSubdir = path.join(worktree, "packages", "nested");
    fs.mkdirSync(worktreeSubdir, { recursive: true });

    // 主 checkout 发生新改动，使 worktree/.taskfold 成为过期快照
    await mainStore.update(seeded.id, { notes: "updated on main after worktree creation" });
    const worktreeCardSnapshot = fs.readFileSync(cardFilePath(worktree, seeded.id), "utf8");

    const { registry } = makeRegistry();
    const registered = await registry.registerWorkspaceIfInitialized(worktreeSubdir);
    expect(registered).toHaveLength(1);
    expect(registered[0]?.dataDir).toBe(path.join(main, ".taskfold"));
    expect(registered[0]?.workspacePath).toBe(main);

    const fetched = await registered[0]!.store.get(seeded.id);
    expect(fetched?.notes).toBe("updated on main after worktree creation");

    const createdViaWorktree = await registered[0]!.store.create({
      title: "Created via worktree registration",
      boardId: registered[0]!.boardId,
    });
    expect(fs.existsSync(cardFilePath(main, createdViaWorktree.id))).toBe(true);
    expect(fs.readFileSync(cardFilePath(worktree, seeded.id), "utf8")).toBe(worktreeCardSnapshot);
    expect(fs.existsSync(path.join(worktree, ".taskfold", ".locks"))).toBe(false);
  });

  it("never silently creates .taskfold/ for uninitialized directories unless explicitly created", async () => {
    const bareDir = makeTempGitRepo();
    const { registry } = makeRegistry();

    const found = await registry.registerWorkspaceIfInitialized(bareDir);
    expect(found).toEqual([]);
    expect(fs.existsSync(path.join(bareDir, ".taskfold"))).toBe(false);

    // 显式在总览页新建（existing 模式）才真正初始化 .taskfold/
    const created = await registry.createProject({
      id: "explicit-init",
      name: "Explicit Repo",
      projectMode: "existing",
      workspacePath: bareDir,
    });
    expect(created.board.id).toBe("explicit-init");
    expect(fs.existsSync(path.join(bareDir, ".taskfold", "config.yml"))).toBe(true);
  });

  it("enforces standalone project boundaries (rejects type:'path' docs and returns not-a-repository for delivery.verify)", async () => {
    const { pluginDataDir, registry } = makeRegistry();
    const created = await registry.createProject({
      id: "solo",
      name: "Standalone Board",
      projectMode: "new",
    });

    expect(created.board.defaultWorkspace).toBeUndefined();
    const entry = await registry.byKey("solo");
    expect(entry.standalone).toBe(true);
    expect(entry.workspacePath).toBeUndefined();
    expect(entry.dataDir).toBe(path.join(pluginDataDir, "standalone", "solo"));

    const router = createAntigravityRpcRouter(registry);

    // 拒绝绑定本地工作区
    const bindRes = await router.call("taskfold.projects.update", {
      id: "solo",
      defaultWorkspace: { kind: "dir", path: pluginDataDir },
    });
    expect(bindRes).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("standalone") },
    });

    // 拒绝创建 type: "path" 文档
    const createPathDoc = await router.call("taskfold.projects.documents.create", {
      boardId: "solo",
      key: "secret-probe",
      section: "project",
      type: "path",
      title: "Registry Probe",
      target: path.join(pluginDataDir, "registry.json"),
    });
    expect(createPathDoc).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("standalone") },
    });

    // 允许 markdown 文档，但禁止改 type 为 "path"
    const mdDoc = (await router.call("taskfold.projects.documents.create", {
      boardId: "solo",
      key: "notes",
      section: "project",
      type: "markdown",
      title: "Solo Notes",
      content: "hello",
    })) as { ok: true; result: { document: { id: string } } };
    expect(mdDoc.ok).toBe(true);

    const switchToPath = await router.call("taskfold.projects.documents.update", {
      id: mdDoc.result.document.id,
      type: "path",
      target: path.join(pluginDataDir, "registry.json"),
    });
    expect(switchToPath).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("standalone") },
    });

    // 即使底层意外出现遗留 path 文档，read 也拒绝访问 ${PLUGIN_DATA}
    const leakedMd = path.join(pluginDataDir, "secret.md");
    fs.writeFileSync(leakedMd, "# Secret plugin data\n");
    const forgedId = "forged-path-doc";
    await entry.stores.documents.register(forgedId, {
      version: 1,
      document: {
        id: forgedId,
        boardId: entry.boardId,
        key: "forged",
        section: "project",
        source: "project",
        type: "path",
        title: "Forged",
        target: leakedMd,
        position: 1000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    });
    const readForged = await router.call("taskfold.projects.documents.read", { id: forgedId });
    expect(readForged).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("standalone") },
    });

    // delivery.verify 返回固定安全占位结构
    const verifyRes = await router.call("taskfold.projects.delivery.verify", { boardId: "solo" });
    expect(verifyRes).toEqual({
      ok: true,
      result: {
        report: expect.objectContaining({
          repoRoot: null,
          base: null,
          reason: "not-a-repository",
          results: [],
        }),
      },
    });
  });

  it("hydrates defaultWorkspace for non-standalone projects so document auto-discovery works across restarts", async () => {
    const repo = createNamedRepo("docs-repo");
    fs.writeFileSync(path.join(repo, "README.md"), "# Project Docs\n");
    fs.writeFileSync(path.join(repo, "AGENTS.md"), "# Agent Rules\n");
    fs.mkdirSync(path.join(repo, "backend"), { recursive: true });
    fs.writeFileSync(path.join(repo, "backend", "AGENTS.md"), "# Backend Rules\n");

    const { pluginDataDir, registry } = makeRegistry();
    // 在 PLUGIN_DATA 放一份无关 md 文件，确保 standalone 不会误发现
    fs.writeFileSync(path.join(pluginDataDir, "LEAK.md"), "# Should never be discovered\n");

    const [registered] = await registry.registerWorkspaceIfInitialized(repo);
    expect(registered).toBeDefined();

    // 模拟重开进程：用同一 PLUGIN_DATA 创建全新的 registry 实例
    const restarted = createAntigravityProjectRegistry({ dataDir: pluginDataDir });
    const reopened = await restarted.byKey(registered!.key);
    const board = await reopened.stores.boards.lookup(reopened.boardId);
    expect(board?.board.defaultWorkspace).toEqual({ kind: "dir", path: repo });

    const { documents } = await reopened.store.listProjectDocuments(reopened.boardId);
    const titles = documents.map((doc) => doc.title);
    expect(titles).toContain("README");
    expect(titles).toContain("AGENTS");
    expect(documents.some((doc) => doc.source === "ai_system")).toBe(true);
    expect(documents.some((doc) => doc.source === "project")).toBe(true);

    // 对比：standalone 不触发资料库自动发现
    await restarted.createProject({ id: "clean-solo", name: "Clean Solo", projectMode: "new" });
    const solo = await restarted.byKey("clean-solo");
    const soloDocs = await solo.store.listProjectDocuments(solo.boardId);
    expect(soloDocs.documents).toEqual([]);
  });

  it("moves cards across projects atomically (copies card image dir and attachment blobs, rewrites boardId, deletes source)", async () => {
    const sourceRepo = createNamedRepo("source-repo");
    const targetRepo = createNamedRepo("target-repo");

    // 预置目标仓库使用自定义 boardId: "flowboard"
    const targetStores = createTaskfoldFileStores({ dataDir: path.join(targetRepo, ".taskfold") });
    const targetSeed = new TaskfoldDispatchStore(targetStores.cards, targetStores);
    await targetSeed.create({ title: "Existing target card", boardId: "flowboard" });
    const targetMilestone = await targetSeed.createMilestone({
      boardId: "flowboard",
      title: "Target Delivery",
    });

    const { registry } = makeRegistry();
    const [sourceProj] = await registry.registerWorkspaceIfInitialized(sourceRepo);
    const [targetProj] = await registry.registerWorkspaceIfInitialized(targetRepo);
    expect(sourceProj!.boardId).toBe("default");
    expect(targetProj!.boardId).toBe("flowboard");

    const png = Buffer.from(TINY_PNG_BASE64, "base64");
    const created = await sourceProj!.store.create({
      title: "Portable Card",
      boardId: sourceProj!.boardId,
      notes: "Before image",
    });
    const image = await sourceProj!.store.addCardImage(created.id, {
      fileName: "shot.png",
      mimeType: "image/png",
      contentBase64: png.toString("base64"),
    });
    const blobBytes = Buffer.from("binary-attachment-payload", "utf8");
    const attachmentMeta = {
      id: "att-move-1",
      cardId: created.id,
      createdAt: Date.now(),
      fileName: "payload.bin",
      byteSize: blobBytes.byteLength,
      mimeType: "application/octet-stream",
    };
    await sourceProj!.stores.attachments.register(attachmentMeta.id, {
      version: 1,
      attachment: attachmentMeta,
      contentBase64: blobBytes.toString("base64"),
    });
    const withImageAndAttachment: TaskfoldCard = {
      ...(await sourceProj!.store.get(created.id))!,
      notes: `Screenshot: ![shot](${image.ref})`,
      metadata: {
        ...(await sourceProj!.store.get(created.id))!.metadata,
        attachments: [attachmentMeta],
      },
    };
    await sourceProj!.stores.cards.register(created.id, {
      version: 1,
      card: withImageAndAttachment,
    });

    expect(
      fs.existsSync(path.join(sourceRepo, ".taskfold", "attachments", created.id, image.name)),
    ).toBe(true);
    expect(fs.existsSync(path.join(sourceRepo, ".taskfold", "attachments", attachmentMeta.id))).toBe(true);

    // 未指定目标里程碑或目标是需求层级卡时应拒绝
    await expect(
      registry.moveCardToProject({
        cardId: created.id,
        targetProjectKey: targetProj!.key,
      }),
    ).rejects.toThrow("target milestone is required");

    const reqCard = await sourceProj!.store.create({
      title: "Requirement Root",
      boardId: sourceProj!.boardId,
      kind: "requirement",
    });
    await expect(
      registry.moveCardToProject({
        cardId: reqCard.id,
        targetProjectKey: targetProj!.key,
        milestoneId: targetMilestone.id,
      }),
    ).rejects.toThrow("requirement hierarchy");

    const moved = await registry.moveCardToProject({
      cardId: created.id,
      targetProjectKey: targetProj!.key,
      milestoneId: targetMilestone.id,
    });

    expect(moved.targetProject.key).toBe(targetProj!.key);
    expect(moved.card.milestoneId).toBe(targetMilestone.id);
    expect(moved.card.metadata?.automation?.boardId).toBe("flowboard");

    // 源项目已清理卡片、图片目录与附件 blob
    expect(await sourceProj!.store.get(created.id)).toBeUndefined();
    expect(fs.existsSync(path.join(sourceRepo, ".taskfold", "attachments", created.id))).toBe(false);
    expect(fs.existsSync(path.join(sourceRepo, ".taskfold", "attachments", attachmentMeta.id))).toBe(false);

    // 目标项目磁盘改写为目标真实 boardId，且图片目录与附件 blob 完整可读
    const targetCardFile = cardFilePath(targetRepo, created.id);
    expect(fs.readFileSync(targetCardFile, "utf8")).toContain('"boardId": "flowboard"');
    expect(
      fs.existsSync(path.join(targetRepo, ".taskfold", "attachments", created.id, image.name)),
    ).toBe(true);
    const copiedImg = await targetProj!.store.getCardImage(created.id, image.name);
    expect(Buffer.from(copiedImg!.contentBase64, "base64").equals(png)).toBe(true);
    const copiedBlob = await targetProj!.stores.attachments.lookup(attachmentMeta.id);
    expect(Buffer.from(copiedBlob!.contentBase64, "base64").equals(blobBytes)).toBe(true);
  });

  it("reconcileExternalChanges() detects disk edits and serves multiple cursors (global / aux_pane) non-destructively", async () => {
    const repo = createNamedRepo("watch-repo");
    const { registry } = makeRegistry();
    const [proj] = await registry.registerWorkspaceIfInitialized(repo);
    const card = await proj!.store.create({ title: "Original External Watch", boardId: proj!.boardId });

    // 两个表面各自的初始游标
    const initPoll = await registry.pollChanges();
    expect(initPoll.changed).toBe(false);
    const cursorGlobal = initPoll.cursor;
    const cursorAux = initPoll.cursor;

    // 模拟外部编辑器绕过 store 直接修改卡片 markdown frontmatter title
    const mdPath = cardFilePath(repo, card.id);
    const rawMd = fs.readFileSync(mdPath, "utf8");
    const bumpedMtime = new Date(Date.now() + 2000);
    fs.writeFileSync(mdPath, rawMd.replace("title: Original External Watch", "title: Hand-edited Title"));
    fs.utimesSync(mdPath, bumpedMtime, bumpedMtime);

    // global 先轮询：触发 reconcileExternalChanges() 并感知变化
    const pollGlobal = await registry.pollChanges(cursorGlobal);
    expect(pollGlobal.changed).toBe(true);
    expect(pollGlobal.cursor.epoch).toBe(cursorGlobal.epoch);
    expect(pollGlobal.cursor.revision).toBeGreaterThan(cursorGlobal.revision);

    // aux_pane 随后用自己的旧游标轮询：同样看到 changed: true（互不吞事件）
    const pollAux = await registry.pollChanges(cursorAux);
    expect(pollAux.changed).toBe(true);
    expect(pollAux.cursor).toEqual(pollGlobal.cursor);

    // 双方携带最新游标再次轮询：无新变化（防自激）
    expect(await registry.pollChanges(pollGlobal.cursor)).toEqual({
      changed: false,
      cursor: pollGlobal.cursor,
    });
    expect(await registry.pollChanges(pollAux.cursor)).toEqual({
      changed: false,
      cursor: pollAux.cursor,
    });

    // 卡片已被重盖 revision 且保留外部修改的标题
    const reloaded = await proj!.store.get(card.id);
    expect(reloaded?.title).toBe("Hand-edited Title");
    expect(reloaded?.revision).toBe(card.revision + 1);

    // 旧 epoch 游标视为已失效，返回 changed: true
    expect(await registry.pollChanges({ epoch: "previous-process-epoch", revision: 99999 })).toEqual({
      changed: true,
      cursor: pollGlobal.cursor,
    });
  });

  it("persists uiPrefs and card-sessions.json under ${PLUGIN_DATA} without polluting .taskfold/cards/*.md", async () => {
    const repo = createNamedRepo("clean-git-repo");
    const { pluginDataDir, registry } = makeRegistry();
    const [proj] = await registry.registerWorkspaceIfInitialized(repo);
    const card = await proj!.store.create({ title: "Clean Card", boardId: proj!.boardId });
    const mdPath = cardFilePath(repo, card.id);
    const beforeMd = fs.readFileSync(mdPath, "utf8");

    const updatedPrefs = registry.setUiPrefs({
      locale: "zh-CN",
      lastProjectKey: proj!.key,
    });
    expect(updatedPrefs).toEqual({ locale: "zh-CN", lastProjectKey: proj!.key });

    const sessions = registry.recordCardSession(card.id, {
      conversationId: "conv-12345678-aaaa",
      surface: "aux_pane",
      title: card.title,
    });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      conversationId: "conv-12345678-aaaa",
      surface: "aux_pane",
      title: "Clean Card",
    });

    const registryFile = JSON.parse(fs.readFileSync(path.join(pluginDataDir, "registry.json"), "utf8"));
    expect(registryFile.uiPrefs).toEqual({ locale: "zh-CN", lastProjectKey: proj!.key });

    const sessionsFile = JSON.parse(
      fs.readFileSync(path.join(pluginDataDir, "card-sessions.json"), "utf8"),
    );
    expect(sessionsFile.sessions[card.id]).toHaveLength(1);

    // 用新实例从磁盘重读仍完整
    const reloadedRegistry = createAntigravityProjectRegistry({ dataDir: pluginDataDir });
    expect(reloadedRegistry.getUiPrefs()).toEqual({ locale: "zh-CN", lastProjectKey: proj!.key });
    expect(reloadedRegistry.listCardSessions(card.id)).toEqual(sessions);

    // Git 跟踪的 .taskfold/cards/*.md 字节零变化，metadata.links 不受污染
    const afterMd = fs.readFileSync(mdPath, "utf8");
    expect(afterMd).toBe(beforeMd);
    expect(afterMd).not.toContain("conv-12345678-aaaa");
    const storedCard = await proj!.store.get(card.id);
    expect(storedCard?.metadata?.links).toBeUndefined();
  });
});
