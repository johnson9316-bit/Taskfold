// TASK-8：VS Code 扩展进程的 method 映射、卡片 CAS 与冲突三选一的各个分支。
//
// 数据用真实的临时 git 仓库 + core 文件存储（与 CLI 同样的打开方式）；界面交互（冲突框、diff、
// 打开文件）用 TaskfoldVscodeUi 替身记录调用并按用例给出用户的选择；LOCKED 由另一个真实进程
// 持卡锁制造（test/helpers/cli-lock-holder.ts）。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { initTaskfoldProject } from "@taskfold/cli/project.js";
import { taskfoldCardLockPath } from "@taskfold/core/file-store-locks.js";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import { taskfoldExtensionStrings } from "../packages/vscode/src/l10n.ts";
import {
  boardViewStateKey,
  createTaskfoldVscodeMethods,
  toWebviewError,
  type TaskfoldConflictChoice,
  type TaskfoldVscodeUi,
} from "../packages/vscode/src/methods.ts";
import { TaskfoldProjectRegistry, type TaskfoldWorkspaceFolder } from "../packages/vscode/src/projects.ts";
import {
  cardFilePath,
  cleanupTempDirs,
  holdLockInAnotherProcess,
  makeTempDir,
  makeTempGitRepo,
} from "./helpers/cli-harness.js";

afterAll(() => {
  cleanupTempDirs();
});

const strings = taskfoldExtensionStrings("en");

function fakeUi(choices: Array<TaskfoldConflictChoice | undefined> = []) {
  const queue = [...choices];
  const ui = {
    confirm: vi.fn(async () => true),
    chooseConflictResolution: vi.fn(async () => queue.shift()),
    showCardDiff: vi.fn(async () => undefined),
    openFile: vi.fn(async () => undefined),
  } satisfies TaskfoldVscodeUi;
  return ui;
}

function memento() {
  const values = new Map<string, unknown>();
  return {
    values,
    get: <T>(key: string) => values.get(key) as T | undefined,
    update: async (key: string, value: unknown) => {
      values.set(key, value);
    },
  };
}

function initRepo(name?: string): string {
  const repo = name ? path.join(makeTempDir("taskfold-vscode-"), name) : makeTempGitRepo();
  if (name) {
    fs.mkdirSync(repo);
  }
  initTaskfoldProject(repo);
  return repo;
}

function setup(folders: TaskfoldWorkspaceFolder[], ui: TaskfoldVscodeUi = fakeUi()) {
  const registry = new TaskfoldProjectRegistry(() => folders);
  const viewState = memento();
  const methods = createTaskfoldVscodeMethods({ registry, ui, viewState, strings });
  return { registry, viewState, methods, ui };
}

async function firstProject(methods: ReturnType<typeof setup>["methods"]) {
  const { projects } = (await methods.call("taskfold.projects.list", { includeArchived: true })) as {
    projects: Array<{ id: string; name: string }>;
  };
  return projects[0]!;
}

/** 不带 GIT_DIR 等变量（在 git hook 里跑测试时它们会让 git 无视 cwd）。 */
function git(cwd: string, ...args: string[]): string {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"]) {
    delete env[key];
  }
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    env,
  }).trim();
}

/** 初始化过 `.taskfold/` 的仓库：main 上一个初始提交，feature/x 上多一个提交（不在 main 上）。 */
function initRepoWithUnmergedFeature(): { repo: string; featureSha: string } {
  const repo = makeTempDir("taskfold-vscode-delivery-");
  git(repo, "init", "-q", "-b", "main");
  initTaskfoldProject(repo);
  git(repo, "commit", "-q", "--allow-empty", "-m", "initial");
  git(repo, "checkout", "-q", "-b", "feature/x");
  git(repo, "commit", "-q", "--allow-empty", "-m", "work on the thing");
  const featureSha = git(repo, "rev-parse", "HEAD");
  git(repo, "checkout", "-q", "main");
  return { repo, featureSha };
}

async function createCard(methods: ReturnType<typeof setup>["methods"], projectId: string, extra = {}) {
  const { card } = (await methods.call("taskfold.cards.create", {
    boardId: projectId,
    title: "Card",
    notes: "original body",
    status: "todo",
    priority: "normal",
    ...extra,
  })) as { card: TaskfoldCard };
  return card;
}

describe("projects", () => {
  it("资料库支持元数据与 Markdown/路径文档读写，拒绝过期 revision 和仓库外路径", async () => {
    const repo = initRepo();
    const { methods } = setup([{ name: "alpha", path: repo }]);
    const project = await firstProject(methods);
    const created = (await methods.call("taskfold.projects.documents.create", {
      boardId: project.id, key: "note", section: "project", type: "markdown", title: "Note", content: "one",
    })) as { document: { id: string; boardId: string } };
    expect(created.document.boardId).toBe(project.id);
    const read = (await methods.call("taskfold.projects.documents.read", { id: created.document.id })) as { preview: { content: string; revision: string } };
    expect(read.preview.content).toBe("one");
    const written = (await methods.call("taskfold.projects.documents.write", {
      id: created.document.id, content: "two", expectedRevision: read.preview.revision,
    })) as { preview: { content: string } };
    expect(written.preview.content).toBe("two");
    await expect(methods.call("taskfold.projects.documents.write", {
      id: created.document.id, content: "stale", expectedRevision: read.preview.revision,
    })).rejects.toThrow("changed");

    fs.mkdirSync(path.join(repo, "docs"));
    const target = path.join(repo, "docs", "spec.md");
    fs.writeFileSync(target, "before");
    const pathDoc = (await methods.call("taskfold.projects.documents.create", {
      boardId: project.id, key: "spec", section: "project", type: "path", title: "Spec", target,
    })) as { document: { id: string } };
    const pathRead = (await methods.call("taskfold.projects.documents.read", { id: pathDoc.document.id })) as { preview: { revision: string } };
    await methods.call("taskfold.projects.documents.write", {
      id: pathDoc.document.id, content: "after", expectedRevision: pathRead.preview.revision,
    });
    expect(fs.readFileSync(target, "utf8")).toBe("after");
    await methods.call("taskfold.projects.documents.update", { id: created.document.id, title: "Renamed" });
    await methods.call("taskfold.projects.documents.reorder", {
      boardId: project.id, documentIds: [pathDoc.document.id, created.document.id],
    });
    await methods.call("taskfold.projects.documents.hide", { id: created.document.id });
    await methods.call("taskfold.projects.documents.restore", { id: created.document.id });
    const listed = (await methods.call("taskfold.projects.documents.list", { boardId: project.id })) as { documents: Array<{ id: string }> };
    expect(listed.documents.map((document) => document.id)).toEqual([pathDoc.document.id, created.document.id]);

    const outside = path.join(makeTempDir("taskfold-outside-"), "outside.md");
    fs.writeFileSync(outside, "private");
    const outsideDoc = (await methods.call("taskfold.projects.documents.create", {
      boardId: project.id, key: "outside", section: "project", type: "path", title: "Outside", target: outside,
    })) as { document: { id: string } };
    await expect(methods.call("taskfold.projects.documents.read", { id: outsideDoc.document.id })).rejects.toThrow("outside");
    expect(await methods.call("taskfold.projects.documents.delete", { id: outsideDoc.document.id })).toEqual({ deleted: true });
  });
  it("one project per workspace folder with .taskfold/, named after the folder; none without it", async () => {
    const repo = initRepo();
    const bare = makeTempGitRepo();
    const { methods } = setup([
      { name: "alpha", path: repo },
      { name: "no-taskfold", path: bare },
    ]);
    const { projects } = (await methods.call("taskfold.projects.list")) as { projects: any[] };
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({ id: "alpha", name: "alpha" });

    const empty = setup([{ name: "no-taskfold", path: bare }]);
    expect(await empty.methods.call("taskfold.projects.list")).toEqual({ projects: [] });
  });

  it("two repos on the same `default` board get distinct project ids, and cards carry the project id", async () => {
    const first = initRepo("same");
    const second = initRepo("same");
    const { methods } = setup([
      { name: "same", path: first },
      { name: "same", path: second },
    ]);
    const { projects } = (await methods.call("taskfold.projects.list")) as { projects: any[] };
    expect(projects.map((project) => project.id)).toEqual(["same", "same-2"]);

    const card = await createCard(methods, "same-2");
    expect(card.metadata?.automation?.boardId).toBe("same-2");
    const { project } = (await methods.call("taskfold.projects.get", { id: "same-2" })) as { project: any };
    expect(project.board).toMatchObject({ id: "same-2", name: "same" });
    expect(project.cards.map((candidate: TaskfoldCard) => candidate.id)).toEqual([card.id]);
    // 卡片真正写进了第二个仓库、`default` board。
    const { project: other } = (await methods.call("taskfold.projects.get", { id: "same" })) as { project: any };
    expect(other.cards).toEqual([]);
    expect(fs.readdirSync(path.join(second, ".taskfold", "cards"))).toHaveLength(1);
  });

  it("cards.create ignores workspace / metadata fields the webview must not set", async () => {
    const repo = initRepo();
    const { methods, registry } = setup([{ name: "alpha", path: repo }]);
    const project = await firstProject(methods);
    const card = await createCard(methods, project.id, {
      workspace: { kind: "dir", path: "/etc" },
      workspaceAccess: { unrestricted: true },
      metadata: { archivedAt: 1 },
    });
    const stored = (await registry.byCardId(card.id)).card;
    expect(stored.metadata?.automation?.workspace).toBeUndefined();
    expect(stored.metadata?.automation?.workspaceAccess).toBeUndefined();
    expect(stored.metadata?.archivedAt).toBeUndefined();
  });

  it("cards.create / update carry labels; comment appends to the card; delete removes it", async () => {
    const repo = initRepo();
    const { methods, registry } = setup([{ name: "alpha", path: repo }]);
    const project = await firstProject(methods);
    const card = await createCard(methods, project.id, { labels: ["bug"] });
    expect(card.labels).toEqual(["bug"]);

    const updated = (await methods.call("taskfold.cards.update", { id: card.id, labels: ["bug", "p0"] })) as any;
    expect(updated.card.labels).toEqual(["bug", "p0"]);

    const commented = (await methods.call("taskfold.cards.comment", { id: card.id, body: "looks good" })) as any;
    expect(commented.card.metadata.comments.map((comment: { body: string }) => comment.body)).toEqual(["looks good"]);

    await methods.call("taskfold.cards.delete", { id: card.id });
    await expect(registry.byCardId(card.id)).rejects.toThrow();
  });

  it("statuses.list / save / migrate；projects.get 带着状态定义；新状态能当卡片状态", async () => {
    const repo = initRepo();
    const { methods } = setup([{ name: "alpha", path: repo }]);
    const project = await firstProject(methods);

    const listed = (await methods.call("taskfold.statuses.list", { boardId: project.id })) as any;
    expect(listed.statuses.map((status: { id: string }) => status.id)).toContain("todo");

    const saved = (await methods.call("taskfold.statuses.save", {
      boardId: project.id,
      statuses: [
        { id: "todo", category: "unstarted", default: true },
        { id: "doing", name: "开发中", category: "started" },
        { id: "done", category: "completed" },
      ],
    })) as any;
    expect(saved.statuses.map((status: { id: string }) => status.id)).toEqual(["todo", "doing", "done"]);
    expect(fs.readFileSync(path.join(repo, ".taskfold", "config.yml"), "utf8")).toMatch(/^format_version: 4$/m);

    const view = (await methods.call("taskfold.projects.get", { id: project.id })) as any;
    expect(view.project.statuses.map((status: { id: string }) => status.id)).toEqual(["todo", "doing", "done"]);

    const card = await createCard(methods, project.id);
    const moved = (await methods.call("taskfold.cards.move", { id: card.id, status: "doing" })) as any;
    expect(moved.card.status).toBe("doing");
    await expect(methods.call("taskfold.cards.move", { id: card.id, status: "running" })).rejects.toThrow(
      "status must be one of: todo, doing, done.",
    );

    const migrated = (await methods.call("taskfold.statuses.migrate", { boardId: project.id, dryRun: true })) as any;
    expect(migrated).toMatchObject({ dryRun: true, changed: false });

    // 删除还有卡在用的状态：必须给去处，卡先移走再删。
    await expect(methods.call("taskfold.statuses.delete", { boardId: project.id, id: "doing" })).rejects.toThrow(
      /used by 1 card/,
    );
    const removed = (await methods.call("taskfold.statuses.delete", {
      boardId: project.id,
      id: "doing",
      moveCardsTo: "todo",
    })) as any;
    expect(removed.moved).toBe(1);
    expect(removed.statuses.map((status: { id: string }) => status.id)).toEqual(["todo", "done"]);
    const after = (await methods.call("taskfold.projects.get", { id: project.id })) as any;
    expect(after.project.cards.find((entry: { id: string }) => entry.id === card.id).status).toBe("todo");
    expect(after.project.statusesConfigured).toBe(true);
  });

  it("cards.images.add / get store a pasted image under .taskfold/attachments/<card>/ without touching the card", async () => {
    const repo = initRepo();
    const { methods } = setup([{ name: "alpha", path: repo }]);
    const project = await firstProject(methods);
    const card = await createCard(methods, project.id);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

    const added = (await methods.call("taskfold.cards.images.add", {
      id: card.id,
      fileName: "paste.png",
      mimeType: "image/png",
      contentBase64: png.toString("base64"),
    })) as { name: string; ref: string; mimeType: string };

    expect(added.ref).toBe(`../attachments/${card.id}/${added.name}`);
    expect(fs.existsSync(path.join(repo, ".taskfold", "attachments", card.id, added.name))).toBe(true);
    const got = (await methods.call("taskfold.cards.images.get", { id: card.id, name: added.name })) as {
      mimeType: string;
      contentBase64: string;
    };
    expect(got.mimeType).toBe("image/png");
    expect(Buffer.from(got.contentBase64, "base64").equals(png)).toBe(true);
    await expect(methods.call("taskfold.cards.images.get", { id: card.id, name: "img-nope-000000.png" })).rejects.toThrow(
      /not found/,
    );
    await expect(methods.call("taskfold.cards.images.get", { id: card.id })).rejects.toThrow(/name is required/);

    await methods.call("taskfold.cards.delete", { id: card.id });
    expect(fs.existsSync(path.join(repo, ".taskfold", "attachments", card.id))).toBe(false);
  });

  it("documents.assets.add / get store a pasted image beside a Markdown file document, inside the project only", async () => {
    const repo = initRepo();
    const { methods } = setup([{ name: "alpha", path: repo }]);
    const project = await firstProject(methods);
    fs.mkdirSync(path.join(repo, "docs"));
    fs.writeFileSync(path.join(repo, "docs", "spec.md"), "# spec\n");
    fs.writeFileSync(path.join(repo, "docs", "plain.txt"), "x");
    const { document } = (await methods.call("taskfold.projects.documents.create", {
      boardId: project.id,
      key: "spec",
      section: "project",
      title: "Spec",
      type: "path",
      target: path.join(repo, "docs", "spec.md"),
    })) as { document: { id: string } };
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

    const added = (await methods.call("taskfold.projects.documents.assets.add", {
      id: document.id,
      fileName: "p.png",
      mimeType: "image/png",
      contentBase64: png.toString("base64"),
    })) as { ref: string; name: string };

    expect(added.ref).toBe(`spec.assets/${added.name}`);
    expect(fs.readFileSync(path.join(repo, "docs", "spec.assets", added.name)).equals(png)).toBe(true);
    const got = (await methods.call("taskfold.projects.documents.assets.get", { id: document.id, ref: added.ref })) as {
      mimeType: string;
      contentBase64: string;
    };
    expect(got.mimeType).toBe("image/png");
    expect(got.contentBase64).toBe(png.toString("base64"));
    // 逃出项目根的相对路径被拒。
    await expect(
      methods.call("taskfold.projects.documents.assets.get", { id: document.id, ref: "../../../outside.png" }),
    ).rejects.toThrow();
    await expect(
      methods.call("taskfold.projects.documents.assets.get", { id: document.id, ref: "https://evil.example/a.png" }),
    ).rejects.toThrow(/invalid document image reference/);
  });

  it("board view settings are kept in workspace state and survive a new registry", async () => {
    const repo = initRepo();
    const first = setup([{ name: "alpha", path: repo }]);
    const project = await firstProject(first.methods);
    const boardView = {
      views: [
        { id: "view-1", groupBy: "status", sortBy: "priority", sortDirection: "desc" },
        {
          id: "focus-billing",
          name: "Billing",
          filter: { requirementId: "card-uuid" },
          groupBy: "requirement",
          sortBy: "updatedAt",
          sortDirection: "asc",
          layout: "list",
        },
      ],
      activeViewId: "focus-billing",
    };
    await first.methods.call("taskfold.projects.boardView.update", { id: project.id, boardView });
    const [stored] = [...first.viewState.values.values()];
    // 存的是 core 规范化之后的样子：多视图原样保留（旧形状的单份设置则由 core 迁移）。
    expect(stored).toEqual(boardView);

    // 旧形状（VS Code 里存量的单份设置）照样能读：core 就地迁移成多视图。
    await first.viewState.update(boardViewStateKey((await first.registry.list())[0]!), {
      groupBy: "status",
      sortBy: "priority",
      sortDirection: "asc",
    });
    const migrated = await first.methods.call("taskfold.projects.get", { id: project.id });
    expect((migrated as { project: any }).project.board.boardView).toEqual({
      views: [{ id: "view-1", groupBy: "status", sortBy: "priority", sortDirection: "asc" }],
      activeViewId: "view-1",
    });

    // 重开 VS Code：新的 registry（core 的项目注册表是进程内存，已经没了），同一份 workspaceState。
    const registry = new TaskfoldProjectRegistry(() => [{ name: "alpha", path: repo }]);
    const methods = createTaskfoldVscodeMethods({ registry, ui: fakeUi(), viewState: first.viewState, strings });
    await methods.call("taskfold.projects.list");
    const { project: view } = (await methods.call("taskfold.projects.get", { id: project.id })) as { project: any };
    expect(view.board.boardView).toEqual({
      views: [{ id: "view-1", groupBy: "status", sortBy: "priority", sortDirection: "asc" }],
      activeViewId: "view-1",
    });
    expect(boardViewStateKey((await registry.list())[0]!)).toContain(fs.realpathSync(repo));
  });

  it("unsupported methods (project management and execution) fail with UNSUPPORTED", async () => {
    const repo = initRepo();
    const { methods } = setup([{ name: "alpha", path: repo }]);
    for (const method of [
      "taskfold.projects.create",
      "taskfold.projects.archive",
      "taskfold.projects.reorder",
      "taskfold.cards.moveProject",
      "taskfold.cards.execution.start",
    ]) {
      const error = await methods.call(method, {}).catch((caught: unknown) => caught);
      expect(toWebviewError(error, strings)).toMatchObject({ code: "UNSUPPORTED" });
    }
  });

  it("cards.openFile opens the card's Markdown file", async () => {
    const repo = initRepo();
    const ui = fakeUi();
    const { methods } = setup([{ name: "alpha", path: repo }], ui);
    const card = await createCard(methods, (await firstProject(methods)).id);
    await methods.call("taskfold.cards.openFile", { id: card.id });
    expect(ui.openFile).toHaveBeenCalledWith(cardFilePath(repo, card.id));
  });
});

describe("card CAS and the Reload / Overwrite / View Diff choice", () => {
  async function conflicted(choices: Array<TaskfoldConflictChoice | undefined>) {
    const repo = initRepo();
    const ui = fakeUi(choices);
    const { methods, registry } = setup([{ name: "alpha", path: repo }], ui);
    const project = await firstProject(methods);
    const card = await createCard(methods, project.id);
    // 别的进程（这里直接用同一个 core store 模拟 CLI）在前端读到之后改了这张卡。
    const { project: vscodeProject } = await registry.byCardId(card.id);
    const external = await vscodeProject.store.update(card.id, { title: "changed by CLI" });
    return { repo, ui, methods, registry, project, card, external, store: vscodeProject.store };
  }

  it("cards.update with the current revision writes without asking", async () => {
    const repo = initRepo();
    const ui = fakeUi();
    const { methods } = setup([{ name: "alpha", path: repo }], ui);
    const card = await createCard(methods, (await firstProject(methods)).id);
    const result = (await methods.call("taskfold.cards.update", {
      id: card.id,
      notes: "edited in VS Code",
      expectedRevision: card.revision,
    })) as any;
    expect(result.conflict).toBeUndefined();
    expect(result.card).toMatchObject({ notes: "edited in VS Code", revision: card.revision + 1 });
    expect(ui.chooseConflictResolution).not.toHaveBeenCalled();
  });

  it("Reload writes nothing and tells the webview to drop its changes", async () => {
    const { methods, card, external, store, ui } = await conflicted(["reload"]);
    const result = await methods.call("taskfold.cards.update", {
      id: card.id,
      notes: "edited in VS Code",
      expectedRevision: card.revision,
    });
    expect(result).toEqual({ conflict: "reloaded" });
    expect(ui.chooseConflictResolution).toHaveBeenCalledWith("changed by CLI");
    expect(await store.get(card.id)).toMatchObject({ notes: "original body", revision: external.revision });
  });

  it("Overwrite re-applies only the local changes on the latest revision", async () => {
    const { methods, card, external, store } = await conflicted(["overwrite"]);
    const result = (await methods.call("taskfold.cards.update", {
      id: card.id,
      notes: "edited in VS Code",
      expectedRevision: card.revision,
    })) as any;
    expect(result.conflict).toBe("overwritten");
    expect(await store.get(card.id)).toMatchObject({
      title: "changed by CLI",
      notes: "edited in VS Code",
      revision: external.revision + 1,
    });
  });

  it("View Diff shows disk vs local, then asks again", async () => {
    const { repo, methods, card, ui, store } = await conflicted(["diff", undefined]);
    const result = await methods.call("taskfold.cards.update", {
      id: card.id,
      notes: "edited in VS Code",
      expectedRevision: card.revision,
    });
    expect(result).toEqual({ conflict: "cancelled" });
    expect(ui.chooseConflictResolution).toHaveBeenCalledTimes(2);
    expect(ui.showCardDiff).toHaveBeenCalledTimes(1);
    const [diff] = ui.showCardDiff.mock.calls[0] as unknown as [{ diskPath: string; localContent: string }];
    expect(diff.diskPath).toBe(cardFilePath(repo, card.id));
    const disk = fs.readFileSync(diff.diskPath, "utf8");
    expect(disk).toContain("original body");
    expect(diff.localContent).toContain("edited in VS Code");
    expect(diff.localContent).toContain("changed by CLI");
    expect(diff.localContent).not.toContain("original body");
    expect((await store.get(card.id))?.notes).toBe("original body");
  });

  it("closing the dialog writes nothing and keeps the local changes", async () => {
    const { methods, card, external, store } = await conflicted([undefined]);
    expect(
      await methods.call("taskfold.cards.update", { id: card.id, notes: "x", expectedRevision: card.revision }),
    ).toEqual({ conflict: "cancelled" });
    expect((await store.get(card.id))?.revision).toBe(external.revision);
  });

  it("Overwrite that loses again to another write asks again", async () => {
    const { methods, card, store, ui } = await conflicted(["overwrite", "overwrite"]);
    let raced = false;
    ui.chooseConflictResolution.mockImplementation(async () => {
      if (!raced) {
        raced = true;
        // 用户在框里犹豫时，又有人写了一次：第一次 Overwrite 用的 revision 已经过期。
        await store.update(card.id, { priority: "high" });
      }
      return "overwrite";
    });
    const result = (await methods.call("taskfold.cards.update", {
      id: card.id,
      notes: "edited in VS Code",
      expectedRevision: card.revision,
    })) as any;
    expect(result.conflict).toBe("overwritten");
    expect(ui.chooseConflictResolution).toHaveBeenCalledTimes(2);
    expect(await store.get(card.id)).toMatchObject({ priority: "high", notes: "edited in VS Code" });
  });

  it("drag to another status column (cards.move) is a CAS too", async () => {
    const { methods, card, store, ui } = await conflicted(["reload"]);
    expect(
      await methods.call("taskfold.cards.move", { id: card.id, status: "review", expectedRevision: card.revision }),
    ).toEqual({ conflict: "reloaded" });
    expect((await store.get(card.id))?.status).toBe("todo");

    ui.chooseConflictResolution.mockResolvedValueOnce("overwrite");
    const result = (await methods.call("taskfold.cards.move", {
      id: card.id,
      status: "review",
      expectedRevision: card.revision,
    })) as any;
    expect(result).toMatchObject({ conflict: "overwritten", card: { status: "review", title: "changed by CLI" } });
  });

  it("drag to another milestone (cards.moveMilestone) is a CAS too, and only the dragged card changes", async () => {
    const { methods, card, store, ui, project } = await conflicted([]);
    const other = await createCard(methods, project.id, { title: "Other" });
    const { milestone } = (await methods.call("taskfold.projects.milestones.create", {
      boardId: project.id,
      title: "M1",
    })) as { milestone: { id: string } };

    ui.chooseConflictResolution.mockResolvedValueOnce("diff").mockResolvedValueOnce("overwrite");
    const result = (await methods.call("taskfold.cards.moveMilestone", {
      id: card.id,
      milestoneId: milestone.id,
      expectedRevision: card.revision,
    })) as any;
    expect(result).toMatchObject({ conflict: "overwritten", card: { milestoneId: milestone.id } });
    expect(ui.showCardDiff).toHaveBeenCalledTimes(1);
    expect(await store.get(other.id)).toMatchObject({ revision: other.revision });
    expect(await store.get(card.id)).toMatchObject({ milestoneId: milestone.id, title: "changed by CLI" });
  });

  it("another process holding the card lock is LOCKED with a retry message, no dialog", async () => {
    const repo = initRepo();
    const ui = fakeUi();
    const { methods } = setup([{ name: "alpha", path: repo }], ui);
    const card = await createCard(methods, (await firstProject(methods)).id);
    const holder = await holdLockInAnotherProcess(
      cardFilePath(repo, card.id),
      taskfoldCardLockPath(path.join(repo, ".taskfold", ".locks"), card.id),
    );
    let error: unknown;
    try {
      error = await methods
        .call("taskfold.cards.update", { id: card.id, notes: "x", expectedRevision: card.revision })
        .catch((caught: unknown) => caught);
    } finally {
      await holder.release();
    }
    expect(toWebviewError(error, strings)).toEqual({ code: "LOCKED", message: strings.locked });
    expect(ui.chooseConflictResolution).not.toHaveBeenCalled();
    // 放锁后同一个请求成功。
    const retried = (await methods.call("taskfold.cards.update", {
      id: card.id,
      notes: "x",
      expectedRevision: card.revision,
    })) as any;
    expect(retried.card.notes).toBe("x");
  }, 30_000);
});

describe("card questions (card-88)", () => {
  function formatVersion(repo: string): string {
    return /^format_version:\s*(\S+)/m.exec(fs.readFileSync(path.join(repo, ".taskfold", "config.yml"), "utf8"))![1]!;
  }

  async function cardWithQuestions() {
    const repo = initRepo();
    const { methods, registry } = setup([{ name: "alpha", path: repo }]);
    const project = await firstProject(methods);
    const card = await createCard(methods, project.id);
    const { project: vscodeProject } = await registry.byCardId(card.id);
    const first = (await vscodeProject.store.askQuestion(card.id, { text: "用 Redis 还是内存缓存？", askedBy: "agent-1" })).question;
    const second = (await vscodeProject.store.askQuestion(card.id, { text: "要不要兼容旧接口？", askedBy: "agent-1" })).question;
    return { repo, methods, registry, project, card, store: vscodeProject.store, first, second };
  }

  it("the first question lazily upgrades .taskfold/config.yml to format_version 5", async () => {
    const repo = initRepo();
    const { methods, registry } = setup([{ name: "alpha", path: repo }]);
    const card = await createCard(methods, (await firstProject(methods)).id);
    expect(formatVersion(repo)).toBe("2");

    const { project } = await registry.byCardId(card.id);
    await project.store.askQuestion(card.id, { text: "用哪个方案？" });

    expect(formatVersion(repo)).toBe("5");
  });

  it("questions.answer answers several questions at once; answeredBy defaults to \"board\"", async () => {
    const { methods, card, store, first, second } = await cardWithQuestions();

    const result = (await methods.call("taskfold.cards.questions.answer", {
      id: card.id,
      answers: [
        { questionId: first.id, answer: "用 Redis" },
        { questionId: second.id, answer: "不用兼容" },
      ],
    })) as { card: TaskfoldCard };

    expect(result.card.metadata?.questions).toEqual([
      expect.objectContaining({ id: first.id, status: "answered", answer: "用 Redis", answeredBy: "board" }),
      expect.objectContaining({ id: second.id, status: "answered", answer: "不用兼容", answeredBy: "board" }),
    ]);
    // 写进了磁盘：重新读出来问题还是已回答。
    expect((await store.get(card.id))?.metadata?.questions?.map((question) => question.status)).toEqual([
      "answered",
      "answered",
    ]);
    const project = (await methods.call("taskfold.projects.get", { id: "alpha" })) as { project: { cards: TaskfoldCard[] } };
    expect(project.project.cards.find((entry) => entry.id === card.id)?.metadata?.questions).toHaveLength(2);
  });

  it("questions.answer keeps an explicit answeredBy and leaves unlisted questions open", async () => {
    const { methods, card, first, second } = await cardWithQuestions();

    const result = (await methods.call("taskfold.cards.questions.answer", {
      id: card.id,
      answers: [{ questionId: first.id, answer: "内存缓存" }],
      answeredBy: "alice",
    })) as { card: TaskfoldCard };

    const byId = new Map(result.card.metadata?.questions?.map((question) => [question.id, question]));
    expect(byId.get(first.id)).toMatchObject({ status: "answered", answeredBy: "alice" });
    expect(byId.get(second.id)).toMatchObject({ status: "open" });
  });

  it("questions.withdraw marks the question withdrawn; unknown or already closed questions are rejected", async () => {
    const { methods, card, store, first, second } = await cardWithQuestions();

    const result = (await methods.call("taskfold.cards.questions.withdraw", {
      id: card.id,
      questionId: first.id,
    })) as { card: TaskfoldCard };

    const byId = new Map(result.card.metadata?.questions?.map((question) => [question.id, question]));
    expect(byId.get(first.id)).toMatchObject({ status: "withdrawn" });
    expect(typeof byId.get(first.id)?.withdrawnAt).toBe("number");
    expect(byId.get(second.id)).toMatchObject({ status: "open" });

    await expect(
      methods.call("taskfold.cards.questions.withdraw", { id: card.id, questionId: first.id }),
    ).rejects.toThrow("already withdrawn");
    await expect(
      methods.call("taskfold.cards.questions.answer", { id: card.id, answers: [{ questionId: first.id, answer: "晚了" }] }),
    ).rejects.toThrow("already withdrawn");
    await expect(
      methods.call("taskfold.cards.questions.answer", {
        id: card.id,
        answers: [
          { questionId: second.id, answer: "会被连带拒绝吗" },
          { questionId: "no-such-question", answer: "x" },
        ],
      }),
    ).rejects.toThrow("question not found");
    // 整体拒绝：第二个问题没有被写成已回答。
    expect((await store.get(card.id))?.metadata?.questions?.map((question) => question.status)).toEqual([
      "withdrawn",
      "open",
    ]);
    await expect(methods.call("taskfold.cards.questions.answer", { id: "no-such-card", answers: [] })).rejects.toThrow();
  });
});

describe("taskfold.projects.delivery.verify (card-90)", () => {
  async function submittedCard(featureSha: string, setupResult: ReturnType<typeof setup>) {
    const project = await firstProject(setupResult.methods);
    const card = await createCard(setupResult.methods, project.id, { title: "待验收的卡" });
    const todo = await createCard(setupResult.methods, project.id, { title: "还没开始" });
    const { project: vscodeProject } = await setupResult.registry.byCardId(card.id);
    const submitted = await vscodeProject.store.requestCompletion(card.id, {
      evidence: [{ kind: "commit", sha: featureSha }],
    });
    expect(submitted.target).toBe("review");
    return { project, card, todo };
  }

  it("unmerged while the evidence commit is only on a feature branch, merged once it lands on main", async () => {
    const { repo, featureSha } = initRepoWithUnmergedFeature();
    const harness = setup([{ name: "alpha", path: repo }]);
    const { project, card, todo } = await submittedCard(featureSha, harness);

    const { report } = (await harness.methods.call("taskfold.projects.delivery.verify", { boardId: project.id })) as {
      report: any;
    };

    expect(report.repoRoot).toBe(repo);
    expect(report.base).toEqual({ ref: "main", sha: git(repo, "rev-parse", "main") });
    // 只核对完成 / 待验收的卡。
    expect(report.results.map((result: { cardId: string }) => result.cardId)).toEqual([card.id]);
    expect(report.results.map((result: { cardId: string }) => result.cardId)).not.toContain(todo.id);
    expect(report.results[0]).toMatchObject({
      state: "unmerged",
      commits: [{ sha: featureSha, subject: "work on the thing", exists: true, inBase: false }],
    });

    git(repo, "merge", "-q", "--no-ff", "-m", "merge feature/x", "feature/x");
    const merged = (await harness.methods.call("taskfold.projects.delivery.verify", { boardId: project.id })) as {
      report: any;
    };
    expect(merged.report.results[0]).toMatchObject({
      cardId: card.id,
      state: "merged",
      commits: [{ sha: featureSha, inBase: true }],
    });
  });

  it("a second call with no change returns the cached report; a git or card change recomputes it", async () => {
    const { repo, featureSha } = initRepoWithUnmergedFeature();
    const harness = setup([{ name: "alpha", path: repo }]);
    const { project, card } = await submittedCard(featureSha, harness);
    const verify = async () =>
      ((await harness.methods.call("taskfold.projects.delivery.verify", { boardId: project.id })) as { report: unknown })
        .report;

    const first = await verify();
    expect(await verify()).toBe(first);

    // 卡片 revision 变了（加一条评论）：重新计算，结果内容不变。
    await harness.methods.call("taskfold.cards.comment", { id: card.id, body: "看过了" });
    const afterComment = await verify();
    expect(afterComment).not.toBe(first);
    expect((afterComment as { results: unknown }).results).toEqual((first as { results: unknown }).results);
    expect(await verify()).toBe(afterComment);

    // refs 变了（合入 main）：重新计算，状态跟着变。
    git(repo, "merge", "-q", "--no-ff", "-m", "merge feature/x", "feature/x");
    const afterMerge = (await verify()) as { results: Array<{ state: string }> };
    expect(afterMerge).not.toBe(afterComment);
    expect(afterMerge.results[0]!.state).toBe("merged");
  });

  it("reports not-a-repository / no-base instead of failing", async () => {
    const plain = makeTempDir("taskfold-vscode-plain-");
    initTaskfoldProject(plain);
    const plainHarness = setup([{ name: "plain", path: plain }]);
    const plainReport = (await plainHarness.methods.call("taskfold.projects.delivery.verify", {
      boardId: (await firstProject(plainHarness.methods)).id,
    })) as { report: unknown };
    expect(plainReport.report).toMatchObject({ repoRoot: null, base: null, reason: "not-a-repository", results: [] });

    // 是 git 仓库，但没有 main / master 也没有 origin/HEAD。
    const noBase = makeTempDir("taskfold-vscode-nobase-");
    git(noBase, "init", "-q", "-b", "trunk");
    git(noBase, "commit", "-q", "--allow-empty", "-m", "initial");
    initTaskfoldProject(noBase);
    const noBaseHarness = setup([{ name: "nobase", path: noBase }]);
    const noBaseReport = (await noBaseHarness.methods.call("taskfold.projects.delivery.verify", {
      boardId: (await firstProject(noBaseHarness.methods)).id,
    })) as { report: unknown };
    expect(noBaseReport.report).toMatchObject({ repoRoot: noBase, base: null, reason: "no-base" });
  });

  it("an unknown project key is rejected", async () => {
    const repo = initRepo();
    const { methods } = setup([{ name: "alpha", path: repo }]);
    await expect(methods.call("taskfold.projects.delivery.verify", { boardId: "no-such-project" })).rejects.toThrow(
      "project not found",
    );
  });
});

describe("completing a card on the board is not gated by evidence (card-89)", () => {
  it("cards.move to a completed status works without evidence, with unanswered questions, and from review", async () => {
    const repo = initRepo();
    const { methods, registry } = setup([{ name: "alpha", path: repo }]);
    const project = await firstProject(methods);

    // 没有任何证据：直接移到完成。
    const bare = await createCard(methods, project.id, { title: "没有证据" });
    const bareDone = (await methods.call("taskfold.cards.move", { id: bare.id, status: "done" })) as any;
    expect(bareDone.conflict).toBeUndefined();
    expect(bareDone.card.status).toBe("done");

    // 有未答问题：agent 的 requestCompletion 被拒，人在看板上完成不拦。
    const asked = await createCard(methods, project.id, { title: "还有问题没答" });
    const { project: vscodeProject } = await registry.byCardId(asked.id);
    await vscodeProject.store.askQuestion(asked.id, { text: "先问一句" });
    await expect(
      vscodeProject.store.requestCompletion(asked.id, { evidence: [{ kind: "url", url: "https://example.com/pr/1" }] }),
    ).rejects.toThrow("unanswered questions");
    const askedDone = (await methods.call("taskfold.cards.move", { id: asked.id, status: "done" })) as any;
    expect(askedDone.card.status).toBe("done");

    // agent 提交证据进了 review：看板上批准（移到完成）照常。
    const reviewed = await createCard(methods, project.id, { title: "待验收" });
    const submitted = await vscodeProject.store.requestCompletion(reviewed.id, {
      evidence: [{ kind: "url", url: "https://example.com/pr/2" }],
    });
    expect(submitted.target).toBe("review");
    expect(submitted.card.status).toBe("review");
    const approved = (await methods.call("taskfold.cards.move", {
      id: reviewed.id,
      status: "done",
      expectedRevision: submitted.card.revision,
    })) as any;
    expect(approved.conflict).toBeUndefined();
    expect(approved.card.status).toBe("done");
    expect((await vscodeProject.store.get(reviewed.id))?.status).toBe("done");
  });
});
