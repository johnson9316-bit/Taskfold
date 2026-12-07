import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { initTaskfoldProject } from "@taskfold/cli/project.js";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import { createAntigravityProjectRegistry } from "../packages/antigravity/src/project_registry.ts";
import { createAntigravityRpcRouter } from "../packages/antigravity/src/rpc_router.ts";
import type { AntigravityDispatchPrepareResult, AppRpcResponse } from "../packages/antigravity/src/types.ts";
import { cardFilePath, cleanupTempDirs, makeTempDir } from "./helpers/cli-harness.js";

afterAll(() => {
  cleanupTempDirs();
});

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const FRONTEND_56_METHODS = [
  // 项目与视图（9）
  "taskfold.projects.list",
  "taskfold.projects.get",
  "taskfold.projects.create",
  "taskfold.projects.update",
  "taskfold.projects.boardView.update",
  "taskfold.projects.reorder",
  "taskfold.projects.archive",
  "taskfold.projects.restore",
  "taskfold.projects.delivery.verify",
  // 状态（3）
  "taskfold.statuses.save",
  "taskfold.statuses.delete",
  "taskfold.statuses.migrate",
  // 里程碑（6）
  "taskfold.projects.milestones.create",
  "taskfold.projects.milestones.update",
  "taskfold.projects.milestones.complete",
  "taskfold.projects.milestones.archive",
  "taskfold.projects.milestones.restore",
  "taskfold.projects.milestones.reorder",
  // 资料库与资产（11）
  "taskfold.projects.documents.list",
  "taskfold.projects.documents.read",
  "taskfold.projects.documents.create",
  "taskfold.projects.documents.update",
  "taskfold.projects.documents.write",
  "taskfold.projects.documents.reorder",
  "taskfold.projects.documents.hide",
  "taskfold.projects.documents.restore",
  "taskfold.projects.documents.delete",
  "taskfold.projects.documents.assets.add",
  "taskfold.projects.documents.assets.get",
  // 卡片核心、移动、流转与图片（13）
  "taskfold.cards.create",
  "taskfold.cards.update",
  "taskfold.cards.move",
  "taskfold.cards.moveMilestone",
  "taskfold.cards.moveProject",
  "taskfold.cards.archive",
  "taskfold.cards.delete",
  "taskfold.cards.comment",
  "taskfold.cards.block",
  "taskfold.cards.unblock",
  "taskfold.cards.promote",
  "taskfold.cards.images.add",
  "taskfold.cards.images.get",
  // 卡片关系、需求、来源、问答与交付证明（13）
  "taskfold.cards.requirement.set",
  "taskfold.cards.relation.create",
  "taskfold.cards.relation.delete",
  "taskfold.cards.sources.create",
  "taskfold.cards.sources.update",
  "taskfold.cards.sources.delete",
  "taskfold.cards.sources.reorder",
  "taskfold.cards.questions.answer",
  "taskfold.cards.questions.withdraw",
  "taskfold.cards.proof",
  "taskfold.cards.proof.delete",
  "taskfold.cards.artifact",
  "taskfold.cards.artifact.delete",
  // 打开原文件（1）
  "taskfold.cards.openFile",
] as const;

const ANTIGRAVITY_5_METHODS = [
  "taskfold.antigravity.prefs.get",
  "taskfold.antigravity.prefs.set",
  "taskfold.antigravity.dispatch.prepare",
  "taskfold.antigravity.dispatch.record",
  "taskfold.antigravity.sessions.list",
] as const;

const EXTRA_READONLY_METHODS = [
  "taskfold.statuses.list",
  "taskfold.projects.milestones.list",
] as const;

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

function makeGitRepoWithInitialCommit(name: string): string {
  const parent = makeTempDir("taskfold-rpc-repo-");
  const repo = path.join(parent, name);
  fs.mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  initTaskfoldProject(repo);
  git(repo, "commit", "-q", "--allow-empty", "-m", "initial");
  return fs.realpathSync(repo);
}

async function expectOk<T = Record<string, unknown>>(
  called: Promise<AppRpcResponse>,
): Promise<T> {
  const res = await called;
  expect(res.ok, res.ok ? "" : JSON.stringify(res)).toBe(true);
  if (!res.ok) {
    throw new Error(`Expected ok response, got ${JSON.stringify(res)}`);
  }
  return res.result as T;
}

describe("AntigravityRpcRouter", () => {
  it("exposes and successfully executes all 56 taskfold.* methods, 2 readonly helpers, and 5 taskfold.antigravity.* methods", async () => {
    const repo = makeGitRepoWithInitialCommit("alpha");
    const targetRepo = makeGitRepoWithInitialCommit("beta");
    const pluginDataDir = makeTempDir("taskfold-rpc-data-");
    const registry = createAntigravityProjectRegistry({ dataDir: pluginDataDir });
    const router = createAntigravityRpcRouter(registry);

    expect(FRONTEND_56_METHODS).toHaveLength(56);
    expect(ANTIGRAVITY_5_METHODS).toHaveLength(5);
    for (const method of [...FRONTEND_56_METHODS, ...ANTIGRAVITY_5_METHODS, ...EXTRA_READONLY_METHODS]) {
      expect(router.methods).toContain(method);
    }

    const invoked = new Set<string>();
    const callOk = async <T = Record<string, unknown>>(
      method: string,
      params?: Record<string, unknown>,
    ): Promise<T> => {
      invoked.add(method);
      return await expectOk<T>(router.call(method, params));
    };

    // 1. 项目与视图（9）
    await callOk("taskfold.projects.create", {
      id: "alpha",
      name: "Alpha Repo",
      projectMode: "existing",
      workspacePath: repo,
    });
    await callOk("taskfold.projects.create", {
      id: "beta",
      name: "Beta Repo",
      projectMode: "existing",
      workspacePath: targetRepo,
    });
    const listedProjects = await callOk<{ projects: Array<{ id: string }> }>("taskfold.projects.list", {
      includeArchived: true,
    });
    expect(listedProjects.projects.map((p) => p.id)).toEqual(["alpha", "beta"]);

    const alphaProj = await callOk<{ project: { board: { id: string } } }>("taskfold.projects.get", {
      id: "alpha",
    });
    expect(alphaProj.project.board.id).toBe("alpha");

    await callOk("taskfold.projects.update", {
      id: "alpha",
      name: "Alpha Updated",
      description: "RPC test project",
    });
    await callOk("taskfold.projects.boardView.update", {
      id: "alpha",
      boardView: {
        views: [{ id: "view-1", groupBy: "status", sortBy: "priority", sortDirection: "desc" }],
        activeViewId: "view-1",
      },
    });
    await callOk("taskfold.projects.reorder", { ids: ["beta", "alpha"] });
    await callOk("taskfold.projects.archive", { id: "beta" });
    await callOk("taskfold.projects.restore", { id: "beta" });
    const verifyRes = await callOk<{ report: { repoRoot: string | null } }>("taskfold.projects.delivery.verify", {
      boardId: "alpha",
    });
    expect(verifyRes.report.repoRoot).toBe(repo);

    // 2. 状态（4）
    await callOk("taskfold.statuses.list", { boardId: "alpha" });
    await callOk("taskfold.statuses.save", {
      boardId: "alpha",
      statuses: [
        { id: "todo", category: "unstarted", default: true },
        { id: "doing", name: "Doing", category: "started" },
        { id: "review", category: "started" },
        { id: "done", category: "completed" },
      ],
    });
    await callOk("taskfold.statuses.migrate", { boardId: "alpha", dryRun: true });
    await callOk("taskfold.statuses.delete", { boardId: "alpha", id: "doing" });

    // 3. 里程碑（7）
    const { milestone: m1 } = await callOk<{ milestone: { id: string } }>(
      "taskfold.projects.milestones.create",
      { boardId: "alpha", title: "Milestone One", description: "first", color: "#2563eb" },
    );
    const { milestone: m2 } = await callOk<{ milestone: { id: string } }>(
      "taskfold.projects.milestones.create",
      { boardId: "alpha", title: "Milestone Two" },
    );
    const { milestone: betaMilestone } = await callOk<{ milestone: { id: string } }>(
      "taskfold.projects.milestones.create",
      { boardId: "beta", title: "Beta Milestone" },
    );
    await callOk("taskfold.projects.milestones.list", { boardId: "alpha" });
    await callOk("taskfold.projects.milestones.update", {
      id: m1.id,
      title: "Milestone One Renamed",
    });
    await callOk("taskfold.projects.milestones.reorder", {
      boardId: "alpha",
      milestoneIds: [m2.id, m1.id],
    });
    await callOk("taskfold.projects.milestones.archive", { id: m2.id });
    await callOk("taskfold.projects.milestones.restore", { id: m2.id });
    await callOk("taskfold.projects.milestones.complete", { id: m2.id });

    // 4. 资料库与资产（11）
    fs.mkdirSync(path.join(repo, "docs"), { recursive: true });
    const specPath = path.join(repo, "docs", "spec.md");
    fs.writeFileSync(specPath, "# Spec\n");
    const { document: mdDoc } = await callOk<{ document: { id: string } }>(
      "taskfold.projects.documents.create",
      {
        boardId: "alpha",
        key: "md-doc",
        section: "project",
        type: "markdown",
        title: "Markdown Doc",
        content: "v1",
      },
    );
    const { document: pathDoc } = await callOk<{ document: { id: string } }>(
      "taskfold.projects.documents.create",
      {
        boardId: "alpha",
        key: "path-doc",
        section: "project",
        type: "path",
        title: "Path Doc",
        target: specPath,
      },
    );
    await callOk("taskfold.projects.documents.list", { boardId: "alpha", includeHidden: true });
    await callOk("taskfold.projects.documents.update", { id: mdDoc.id, title: "Markdown Doc Updated" });
    const { preview: mdRead } = await callOk<{ preview: { revision: string } }>(
      "taskfold.projects.documents.read",
      { id: mdDoc.id },
    );
    await callOk("taskfold.projects.documents.write", {
      id: mdDoc.id,
      content: "v2",
      expectedRevision: mdRead.revision,
    });
    const { preview: pathRead } = await callOk<{ preview: { revision: string } }>(
      "taskfold.projects.documents.read",
      { id: pathDoc.id },
    );
    await callOk("taskfold.projects.documents.write", {
      id: pathDoc.id,
      content: "# Spec v2\n",
      expectedRevision: pathRead.revision,
    });
    expect(fs.readFileSync(specPath, "utf8")).toBe("# Spec v2\n");
    await callOk("taskfold.projects.documents.reorder", {
      boardId: "alpha",
      documentIds: [pathDoc.id, mdDoc.id],
    });
    await callOk("taskfold.projects.documents.hide", { id: mdDoc.id });
    await callOk("taskfold.projects.documents.restore", { id: mdDoc.id });
    const addedAsset = await callOk<{ ref: string }>("taskfold.projects.documents.assets.add", {
      id: pathDoc.id,
      fileName: "diagram.png",
      mimeType: "image/png",
      contentBase64: TINY_PNG_BASE64,
    });
    const gotAsset = await callOk<{ contentBase64: string }>("taskfold.projects.documents.assets.get", {
      id: pathDoc.id,
      ref: addedAsset.ref,
    });
    expect(gotAsset.contentBase64).toBe(TINY_PNG_BASE64);
    await callOk("taskfold.projects.documents.delete", { id: mdDoc.id });

    // 5. 卡片核心、移动、流转与图片（13）
    const { card: reqCard } = await callOk<{ card: TaskfoldCard }>("taskfold.cards.create", {
      boardId: "alpha",
      title: "Requirement Card",
      kind: "requirement",
      status: "todo",
      priority: "high",
    });
    const { card: c1 } = await callOk<{ card: TaskfoldCard }>("taskfold.cards.create", {
      boardId: "alpha",
      title: "Worker Card",
      notes: "Implement feature",
      status: "todo",
      priority: "normal",
      labels: ["backend"],
    });
    expect(c1.displayId).toMatch(/^card-\d+$/);
    const { card: c2 } = await callOk<{ card: TaskfoldCard }>("taskfold.cards.create", {
      boardId: "alpha",
      title: "Portable Card",
      status: "todo",
      priority: "normal",
    });
    const { card: c1Updated } = await callOk<{ card: TaskfoldCard }>("taskfold.cards.update", {
      id: c1.id,
      title: "Worker Card Updated",
      expectedRevision: c1.revision,
    });
    const { card: c1Moved } = await callOk<{ card: TaskfoldCard }>("taskfold.cards.move", {
      id: c1.id,
      status: "review",
      expectedRevision: c1Updated.revision,
    });
    await callOk("taskfold.cards.moveMilestone", {
      id: c1.id,
      milestoneId: m1.id,
      expectedRevision: c1Moved.revision,
    });
    await callOk("taskfold.cards.comment", { id: c1.id, body: "First comment" });
    await callOk("taskfold.cards.block", { id: c1.id, reason: "Waiting on spec" });
    await callOk("taskfold.cards.unblock", { id: c1.id });
    await callOk("taskfold.cards.promote", { id: c1.id, reason: "Ready for agent" });
    const imgAdded = await callOk<{ name: string; ref: string }>("taskfold.cards.images.add", {
      id: c1.id,
      fileName: "paste.png",
      mimeType: "image/png",
      contentBase64: TINY_PNG_BASE64,
    });
    const imgGot = await callOk<{ contentBase64: string }>("taskfold.cards.images.get", {
      id: c1.id,
      name: imgAdded.name,
    });
    expect(imgGot.contentBase64).toBe(TINY_PNG_BASE64);

    // 6. 卡片关系、需求、来源、问答与交付证明（13）
    await callOk("taskfold.cards.requirement.set", { id: c1.id, requirementId: reqCard.id });
    await callOk("taskfold.cards.relation.create", {
      id: c1.id,
      target: c2.id,
      type: "relates_to",
    });
    await callOk("taskfold.cards.relation.delete", {
      id: c1.id,
      target: c2.id,
      type: "relates_to",
    });

    const withSrc1 = await callOk<{ card: TaskfoldCard }>("taskfold.cards.sources.create", {
      id: c1.id,
      label: "Design",
      target: "docs/spec.md",
      note: "Primary spec",
    });
    const src1Id = withSrc1.card.sourceReferences![0]!.id;
    const withSrc2 = await callOk<{ card: TaskfoldCard }>("taskfold.cards.sources.create", {
      id: c1.id,
      label: "Notes",
      target: "README.md",
    });
    const src2Id = withSrc2.card.sourceReferences![1]!.id;
    await callOk("taskfold.cards.sources.update", {
      id: c1.id,
      sourceReferenceId: src1Id,
      label: "Design Updated",
    });
    await callOk("taskfold.cards.sources.reorder", {
      id: c1.id,
      sourceReferenceIds: [src2Id, src1Id],
    });
    await callOk("taskfold.cards.sources.delete", {
      id: c1.id,
      sourceReferenceId: src2Id,
    });

    const projAlpha = await registry.byKey("alpha");
    const q1 = (await projAlpha.store.askQuestion(c1.id, { text: "Question 1?" })).question;
    const q2 = (await projAlpha.store.askQuestion(c1.id, { text: "Question 2?" })).question;
    await callOk("taskfold.cards.questions.answer", {
      id: c1.id,
      answers: [{ questionId: q1.id, answer: "Answer 1" }],
    });
    await callOk("taskfold.cards.questions.withdraw", {
      id: c1.id,
      questionId: q2.id,
    });

    const withProof = await callOk<{ card: TaskfoldCard }>("taskfold.cards.proof", {
      id: c1.id,
      status: "passed",
      label: "Unit test",
      command: "npm test",
      note: "All green",
    });
    const proofId = withProof.card.metadata!.proof![0]!.id;
    await callOk("taskfold.cards.proof.delete", { id: c1.id, proofId });

    const withArtifact = await callOk<{ card: TaskfoldCard }>("taskfold.cards.artifact", {
      id: c1.id,
      label: "PR",
      url: "https://example.com/pr/1",
    });
    const artifactId = withArtifact.card.metadata!.artifacts![0]!.id;
    await callOk("taskfold.cards.artifact.delete", { id: c1.id, artifactId });

    // 7. 打开原文件（1）
    const openedFile = await callOk<{ path: string; uri: string }>("taskfold.cards.openFile", {
      id: c1.id,
    });
    const realCardPath = cardFilePath(repo, c1.id);
    expect(openedFile).toEqual({
      path: realCardPath,
      uri: pathToFileURL(realCardPath).toString(),
    });

    // 8. Antigravity 内部方法（5）
    await callOk("taskfold.antigravity.prefs.set", { locale: "zh-CN", lastProjectKey: "alpha" });
    const prefsGet = await callOk<{ uiPrefs: { locale?: string; lastProjectKey?: string } }>(
      "taskfold.antigravity.prefs.get",
    );
    expect(prefsGet.uiPrefs).toEqual({ locale: "zh-CN", lastProjectKey: "alpha" });

    const prepared = await callOk<AntigravityDispatchPrepareResult>(
      "taskfold.antigravity.dispatch.prepare",
      { cardId: c1.id },
    );
    expect(prepared.projectKey).toBe("alpha");
    expect(prepared.workspacePath).toBe(repo);
    expect(prepared.cardId).toBe(c1.id);

    const recorded = await callOk<{ sessions: Array<{ conversationId: string }> }>(
      "taskfold.antigravity.dispatch.record",
      { cardId: c1.id, conversationId: "conv-rpc-1", surface: "aux_pane", title: c1.title },
    );
    expect(recorded.sessions.map((s) => s.conversationId)).toEqual(["conv-rpc-1"]);
    const listedSessions = await callOk<{ sessions: Array<{ conversationId: string }> }>(
      "taskfold.antigravity.sessions.list",
      { cardId: c1.id },
    );
    expect(listedSessions.sessions).toEqual(recorded.sessions);

    // 跨项目移动、归档与删除收尾验证
    await callOk("taskfold.cards.moveProject", {
      id: c2.id,
      boardId: "beta",
      milestoneId: betaMilestone.id,
    });
    await callOk("taskfold.cards.archive", { id: c2.id, archived: true });
    await callOk("taskfold.cards.delete", { id: c2.id });

    // 确认所有 56 + 2 + 5 = 63 个方法全部真实调用成功
    for (const method of [...FRONTEND_56_METHODS, ...ANTIGRAVITY_5_METHODS, ...EXTRA_READONLY_METHODS]) {
      expect(invoked.has(method), `Missing invocation for ${method}`).toBe(true);
    }

    // 未知方法返回 UNSUPPORTED
    const unsupported = await router.call("taskfold.nonexistent.method", {});
    expect(unsupported).toMatchObject({
      ok: false,
      error: { code: "UNSUPPORTED" },
    });
  });

  it("returns structured conflict payloads on stale expectedRevision for cards.update, cards.move, and cards.moveMilestone (with token redacted)", async () => {
    const repo = makeGitRepoWithInitialCommit("cas-repo");
    const pluginDataDir = makeTempDir("taskfold-rpc-cas-");
    const registry = createAntigravityProjectRegistry({ dataDir: pluginDataDir });
    const router = createAntigravityRpcRouter(registry);

    await expectOk(
      router.call("taskfold.projects.create", {
        id: "cas",
        name: "CAS Repo",
        projectMode: "existing",
        workspacePath: repo,
      }),
    );
    const { milestone } = await expectOk<{ milestone: { id: string } }>(
      router.call("taskfold.projects.milestones.create", { boardId: "cas", title: "M1" }),
    );
    const { card } = await expectOk<{ card: TaskfoldCard }>(
      router.call("taskfold.cards.create", {
        boardId: "cas",
        title: "CAS Target",
        notes: "initial",
        status: "todo",
      }),
    );
    const staleRevision = card.revision;

    // 外部（CLI / 其他会话）认领并更新了卡片，写入 secret claim token 并推进 revision
    const project = await registry.byKey("cas");
    const claimed = await project.store.claim(card.id, { ownerId: "other-agent" });
    expect(claimed.token).toBeTruthy();

    // 1. cards.update 冲突
    const updateConflict = await router.call("taskfold.cards.update", {
      id: card.id,
      notes: "stale edit",
      expectedRevision: staleRevision,
    });
    expect(updateConflict).toMatchObject({
      ok: false,
      conflict: {
        cardId: card.id,
        expectedRevision: staleRevision,
        reason: "revision",
        latestCard: {
          id: card.id,
          revision: claimed.card.revision,
          metadata: {
            automation: { boardId: "cas" },
          },
        },
      },
    });
    if (!updateConflict.ok && "conflict" in updateConflict) {
      expect(updateConflict.conflict.latestCard.metadata?.claim?.token).toBe("[redacted]");
      expect(JSON.stringify(updateConflict)).not.toContain(claimed.token);
    }

    // 2. cards.move 冲突
    const moveConflict = await router.call("taskfold.cards.move", {
      id: card.id,
      status: "review",
      expectedRevision: staleRevision,
    });
    expect(moveConflict).toMatchObject({
      ok: false,
      conflict: {
        cardId: card.id,
        expectedRevision: staleRevision,
        reason: "revision",
        latestCard: { id: card.id, revision: claimed.card.revision },
      },
    });

    // 3. cards.moveMilestone 冲突
    const milestoneConflict = await router.call("taskfold.cards.moveMilestone", {
      id: card.id,
      milestoneId: milestone.id,
      expectedRevision: staleRevision,
    });
    expect(milestoneConflict).toMatchObject({
      ok: false,
      conflict: {
        cardId: card.id,
        expectedRevision: staleRevision,
        reason: "revision",
        latestCard: { id: card.id, revision: claimed.card.revision },
      },
    });
  });

  it("dispatch.prepare builds Antigravity workerContext without claiming the card or emitting 'OpenClaw'", async () => {
    const repo = makeGitRepoWithInitialCommit("dispatch-repo");
    const pluginDataDir = makeTempDir("taskfold-rpc-dispatch-");
    const registry = createAntigravityProjectRegistry({ dataDir: pluginDataDir });
    const router = createAntigravityRpcRouter(registry);

    await expectOk(
      router.call("taskfold.projects.create", {
        id: "disp",
        name: "Dispatch Repo",
        projectMode: "existing",
        workspacePath: repo,
      }),
    );
    const { card } = await expectOk<{ card: TaskfoldCard }>(
      router.call("taskfold.cards.create", {
        boardId: "disp",
        title: "Implement auth middleware",
        notes: "Add JWT check",
        status: "todo",
      }),
    );

    const prepared = await expectOk<AntigravityDispatchPrepareResult>(
      router.call("taskfold.antigravity.dispatch.prepare", { cardId: card.id }),
    );

    expect(prepared.cardId).toBe(card.id);
    expect(prepared.displayId).toMatch(/^card-\d+$/);
    expect(prepared.projectKey).toBe("disp");
    expect(prepared.workspacePath).toBe(repo);
    expect(prepared.title).toBe("Implement auth middleware");
    expect(prepared.prompt).toContain(repo);
    expect(prepared.prompt).toContain(prepared.displayId!);
    expect(prepared.prompt).toContain(`Project key: disp`);
    expect(prepared.prompt).toContain(`Card id: ${card.id}`);
    expect(prepared.prompt).toContain("taskfold_claim");
    expect(prepared.prompt).toContain('action: "block"');
    expect(prepared.prompt).toContain("taskfold_complete");
    expect(prepared.prompt).toContain("## Notes");
    expect(prepared.prompt).toContain("Add JWT check");
    expect(prepared.contextSummary).toContain("# Taskfold Card Context");
    expect(prepared.contextSummary).toContain(`Workspace path: ${repo}`);

    // 绝不出现 "OpenClaw" 字样（大小写均检查）
    expect(prepared.prompt).not.toMatch(/openclaw/i);
    expect(prepared.contextSummary).not.toMatch(/openclaw/i);

    // prepare 阶段绝不提前 claim() 锁卡
    const project = await registry.byKey("disp");
    const storedAfter = await project.store.get(card.id);
    expect(storedAfter?.metadata?.claim).toBeUndefined();
    expect(storedAfter?.status).toBe("todo");
    expect(storedAfter?.revision).toBe(card.revision);

    // 额外验证 standalone 项目的 dispatch.prepare 不附带 workspacePath 且说明为独立项目
    await expectOk(
      router.call("taskfold.projects.create", {
        id: "solo-disp",
        name: "Solo Dispatch",
        projectMode: "new",
      }),
    );
    const { card: soloCard } = await expectOk<{ card: TaskfoldCard }>(
      router.call("taskfold.cards.create", {
        boardId: "solo-disp",
        title: "Solo Task",
        status: "todo",
      }),
    );
    const soloPrepared = await expectOk<AntigravityDispatchPrepareResult>(
      router.call("taskfold.antigravity.dispatch.prepare", { cardId: soloCard.id }),
    );
    expect(soloPrepared.workspacePath).toBeUndefined();
    expect(soloPrepared.prompt).toContain("standalone Taskfold project");
    expect(soloPrepared.prompt).not.toMatch(/openclaw/i);
  });

  it("allows reading/writing main checkout relative ('./' and bare) and worktree documents when defaultWorkspace points to a git worktree", async () => {
    const parent = makeTempDir("taskfold-rpc-wt-");
    const mainRepo = path.join(parent, "main");
    fs.mkdirSync(mainRepo, { recursive: true });
    git(mainRepo, "init", "-q", "-b", "main");
    initTaskfoldProject(mainRepo);
    fs.writeFileSync(path.join(mainRepo, "README.md"), "# Main README\n");
    fs.writeFileSync(path.join(mainRepo, "GUIDE.md"), "# Main Guide\n");
    fs.writeFileSync(path.join(parent, "outside.md"), "# Outside Repo\n");
    git(mainRepo, "add", "-A");
    git(mainRepo, "commit", "-q", "-m", "initial docs");

    const wtRepo = path.join(parent, "wt-feature");
    git(mainRepo, "worktree", "add", "-q", wtRepo, "-b", "feature/wt");
    fs.writeFileSync(path.join(wtRepo, "WT_ONLY.md"), "# Worktree Doc\n");

    const realMain = fs.realpathSync(mainRepo);
    const realWt = fs.realpathSync(wtRepo);
    const pluginDataDir = makeTempDir("taskfold-rpc-wt-data-");
    const registry = createAntigravityProjectRegistry({ dataDir: pluginDataDir });
    const router = createAntigravityRpcRouter(registry);

    await expectOk(
      router.call("taskfold.projects.create", {
        id: "wt-proj",
        name: "Worktree Project",
        projectMode: "existing",
        workspacePath: realMain,
      }),
    );

    // 将 defaultWorkspace 绑定到同仓库下的 git worktree
    await expectOk(
      router.call("taskfold.projects.update", {
        id: "wt-proj",
        defaultWorkspace: { kind: "dir", path: realWt },
      }),
    );

    const { document: dotRelDoc } = await expectOk<{ document: { id: string } }>(
      router.call("taskfold.projects.documents.create", {
        boardId: "wt-proj",
        key: "dot-rel",
        section: "project",
        type: "path",
        title: "Dot Relative",
        target: "./README.md",
      }),
    );
    const { document: bareRelDoc } = await expectOk<{ document: { id: string } }>(
      router.call("taskfold.projects.documents.create", {
        boardId: "wt-proj",
        key: "bare-rel",
        section: "project",
        type: "path",
        title: "Bare Relative",
        target: "GUIDE.md",
      }),
    );
    const { document: wtDoc } = await expectOk<{ document: { id: string } }>(
      router.call("taskfold.projects.documents.create", {
        boardId: "wt-proj",
        key: "wt-only",
        section: "project",
        type: "path",
        title: "Worktree Only",
        target: path.join(realWt, "WT_ONLY.md"),
      }),
    );
    const { document: escapedAbsDoc } = await expectOk<{ document: { id: string } }>(
      router.call("taskfold.projects.documents.create", {
        boardId: "wt-proj",
        key: "z-escape-abs",
        section: "project",
        type: "path",
        title: "Escaped Abs Doc",
        target: path.join(parent, "outside.md"),
      }),
    );

    // ./README.md 与裸相对路径 GUIDE.md 均以主 checkout 为基准正常读写并附带资产
    const dotPreview = await expectOk<{ preview: { content: string; path?: string } }>(
      router.call("taskfold.projects.documents.read", { id: dotRelDoc.id }),
    );
    expect(dotPreview.preview.content).toBe("# Main README\n");
    expect(dotPreview.preview.path).toBe(path.join(realMain, "README.md"));

    const barePreview = await expectOk<{ preview: { content: string; revision: string; path?: string } }>(
      router.call("taskfold.projects.documents.read", { id: bareRelDoc.id }),
    );
    expect(barePreview.preview.content).toBe("# Main Guide\n");
    expect(barePreview.preview.path).toBe(path.join(realMain, "GUIDE.md"));

    await expectOk(
      router.call("taskfold.projects.documents.write", {
        id: bareRelDoc.id,
        content: "# Main Guide v2\n",
        expectedRevision: barePreview.preview.revision,
      }),
    );
    expect(fs.readFileSync(path.join(realMain, "GUIDE.md"), "utf8")).toBe("# Main Guide v2\n");

    const asset = await expectOk<{ ref: string }>(
      router.call("taskfold.projects.documents.assets.add", {
        id: bareRelDoc.id,
        fileName: "wt-check.png",
        mimeType: "image/png",
        contentBase64: TINY_PNG_BASE64,
      }),
    );
    const gotAsset = await expectOk<{ contentBase64: string }>(
      router.call("taskfold.projects.documents.assets.get", {
        id: bareRelDoc.id,
        ref: asset.ref,
      }),
    );
    expect(gotAsset.contentBase64).toBe(TINY_PNG_BASE64);

    // worktree 自身的路径同样允许读取
    const wtPreview = await expectOk<{ preview: { content: string; path?: string } }>(
      router.call("taskfold.projects.documents.read", { id: wtDoc.id }),
    );
    expect(wtPreview.preview.content).toBe("# Worktree Doc\n");
    expect(wtPreview.preview.path).toBe(path.join(realWt, "WT_ONLY.md"));

    // 越界路径（既不在主仓也不在 worktree）仍然拒绝
    const escapedAbsRead = await router.call("taskfold.projects.documents.read", { id: escapedAbsDoc.id });
    expect(escapedAbsRead).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("outside the workspace") },
    });

    // 相对越界路径在 documents.create 写入前即被拒绝，绝不落盘污染导致 documents.list 崩溃
    const escapedRelCreate = await router.call("taskfold.projects.documents.create", {
      boardId: "wt-proj",
      key: "z-escape-rel",
      section: "project",
      type: "path",
      title: "Escaped Rel Doc",
      target: "../outside.md",
    });
    expect(escapedRelCreate).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("escapes the project root") },
    });

    const passwdCreate = await router.call("taskfold.projects.documents.create", {
      boardId: "wt-proj",
      key: "z-escape-passwd",
      section: "project",
      type: "path",
      title: "Passwd Probe",
      target: "../../etc/passwd",
    });
    expect(passwdCreate).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("escapes the project root") },
    });

    const docsAfterEscaped = await expectOk<{ documents: Array<{ key: string }> }>(
      router.call("taskfold.projects.documents.list", {
        boardId: "wt-proj",
        includeHidden: true,
      }),
    );
    expect(docsAfterEscaped.documents.map((d) => d.key)).not.toContain("z-escape-rel");
    expect(docsAfterEscaped.documents.map((d) => d.key)).not.toContain("z-escape-passwd");
  });
});
