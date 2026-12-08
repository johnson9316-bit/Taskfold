// TASK-5 AC#1：`taskfold` CLI 的 `--json` 输出与错误码契约（需求/18 §4）。
//
// 全部用真实子进程跑构建出来的 bundle（test/helpers/cli-harness.ts），在临时 git 仓库上操作：
//   - 每个 kind 的 JSON 形状（键集合精确匹配，缺省值用 null/[]/false，不省略键）；
//   - 每个错误码：退出码、stdout 为空、stderr 恰好一行 `{schemaVersion, kind: "error", error}`；
//   - stdout 不是 TTY 时纯文本、无 ANSI 控制符；每个命令的 --help 带读写对象与示例。
// LOCKED 与「LOCKED 不被误报成 CONFLICT」在 test/cli-locking.test.ts（要另一个进程真实持锁）。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pickById } from "@taskfold/cli/cards.js";
import { TASKFOLD_CLI_EXIT_CODES, TaskfoldCliError, type TaskfoldCliErrorCode } from "@taskfold/cli/errors.js";
import { TASKFOLD_CLI_SCHEMA_VERSION } from "@taskfold/cli/version.js";
import {
  buildCliBundle,
  cardFilePath,
  cleanupTempDirs,
  makeTempDir,
  makeTempGitRepo,
  runCliProcess,
  runJson,
} from "./helpers/cli-harness.js";

const CARD_SUMMARY_KEYS = [
  "agentId",
  "archived",
  "boardId",
  "createdAt",
  "displayId",
  "id",
  "labels",
  "milestoneId",
  "phase",
  "priority",
  "revision",
  "shortId",
  "status",
  "title",
  "updatedAt",
];
const CARD_DETAIL_KEYS = [...CARD_SUMMARY_KEYS, "comments", "notes", "questions", "sourceReferences"].toSorted();
const COMMENT_KEYS = ["body", "createdAt", "id", "shortId", "updatedAt"].toSorted();
const SOURCE_KEYS = ["createdAt", "id", "label", "note", "position", "shortId", "target", "updatedAt"].toSorted();
const MILESTONE_KEYS = [
  "archivedAt",
  "boardId",
  "color",
  "completedAt",
  "createdAt",
  "description",
  "id",
  "position",
  "shortId",
  "state",
  "title",
  "updatedAt",
].toSorted();
const DOCUMENT_KEYS = [
  "boardId",
  "content",
  "createdAt",
  "hidden",
  "id",
  "key",
  "position",
  "section",
  "shortId",
  "source",
  "summary",
  "system",
  "target",
  "title",
  "type",
  "updatedAt",
].toSorted();

const COMMANDS = ["init", "list", "frontier", "show", "brief", "create", "update", "claim", "release", "comment", "delete", "attach", "boards", "ask", "answer", "wait", "submit", "verify", "setup-skills", "instructions", "guidelines"];
const COMMAND_GROUPS = ["milestone", "source", "docs", "questions", "hooks"];
/** 命令组里的叶子命令：各自的 --help 也要带读写对象与示例。 */
const SUBCOMMANDS = [
  ["milestone", "list"],
  ["milestone", "create"],
  ["milestone", "move-card"],
  ["milestone", "complete"],
  ["milestone", "archive"],
  ["milestone", "restore"],
  ["source", "list"],
  ["source", "add"],
  ["source", "update"],
  ["source", "remove"],
  ["docs", "list"],
  ["docs", "register"],
  ["docs", "update"],
  ["docs", "hide"],
  ["docs", "restore"],
  ["docs", "delete"],
  ["questions", "list"],
  ["questions", "withdraw"],
  ["hooks", "install"],
  ["hooks", "uninstall"],
  ["hooks", "status"],
  ["hook", "pre-tool-use"],
  ["hook", "session-start"],
  ["hook", "stop"],
];

let bundle: string;

beforeAll(() => {
  bundle = buildCliBundle();
}, 60_000);

afterAll(() => {
  cleanupTempDirs();
});

function keys(value: unknown): string[] {
  return Object.keys(value as object).toSorted();
}

function expectCardDetail(card: Record<string, unknown>): void {
  expect(keys(card)).toEqual(CARD_DETAIL_KEYS);
  expect(card.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(card.shortId).toBe((card.id as string).slice(0, 8));
  expect(card.displayId).toMatch(/^card-\d+$/);
  expect(typeof card.revision).toBe("number");
  expect(Number.isNaN(Date.parse(card.createdAt as string))).toBe(false);
  expect(typeof card.notes).toBe("string");
  expect(Array.isArray(card.comments)).toBe(true);
  expect(Array.isArray(card.sourceReferences)).toBe(true);
}

function expectMilestone(milestone: Record<string, unknown>): void {
  expect(keys(milestone)).toEqual(MILESTONE_KEYS);
  expect(milestone.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(milestone.shortId).toBe((milestone.id as string).slice(0, 8));
  expect(Number.isNaN(Date.parse(milestone.createdAt as string))).toBe(false);
}

async function initializedRepo(): Promise<string> {
  const repo = makeTempGitRepo();
  await runJson(bundle, ["init"], { cwd: repo });
  return repo;
}

async function expectError(
  args: readonly string[],
  cwd: string,
  code: TaskfoldCliErrorCode,
  input?: string,
): Promise<Record<string, any>> {
  const result = await runCliProcess(bundle, args, { cwd, input });
  expect(result.code).toBe(TASKFOLD_CLI_EXIT_CODES[code]);
  expect(result.code).not.toBe(0);
  expect(result.stdout).toBe("");
  const lines = result.stderr.trimEnd().split("\n");
  expect(lines).toHaveLength(1);
  const payload = JSON.parse(lines[0]!) as Record<string, any>;
  expect(keys(payload)).toEqual(["error", "kind", "schemaVersion"]);
  expect(payload.schemaVersion).toBe(TASKFOLD_CLI_SCHEMA_VERSION);
  expect(payload.kind).toBe("error");
  expect(keys(payload.error).filter((key) => key !== "details")).toEqual(["code", "message"]);
  expect(payload.error.code).toBe(code);
  expect(typeof payload.error.message).toBe("string");
  expect(payload.error.message.length).toBeGreaterThan(0);
  return payload.error;
}

/** 读卡片文件里的 TASKFOLD JSON，返回它的需求链接（contains / contained_by）指向。 */
function requirementsOf(repo: string, cardId: string): { contains: string[]; containedBy?: string } {
  const dir = path.join(repo, ".taskfold", "cards");
  for (const name of fs.readdirSync(dir)) {
    const block = /TASKFOLD:BEGIN -->\s*([\s\S]*?)\s*<!-- SECTION:TASKFOLD:END/.exec(
      fs.readFileSync(path.join(dir, name), "utf8"),
    );
    if (!block) continue;
    const parsed = JSON.parse(block[1]!) as {
      uuid?: string;
      metadata?: { links?: Array<{ type?: string; targetCardId?: string }> };
    };
    if (parsed.uuid !== cardId) continue;
    const links = (parsed.metadata?.links ?? []).filter((link) => link.targetCardId);
    const containedBy = links.find((link) => link.type === "contained_by")?.targetCardId;
    return {
      contains: links.filter((link) => link.type === "contains").map((link) => link.targetCardId!),
      ...(containedBy ? { containedBy } : {}),
    };
  }
  throw new Error(`card file for ${cardId} not found`);
}

describe("taskfold --json：每个 kind 的形状", () => {
  it("init：建出 config.yml（带 format_version）与 .gitignore，重跑幂等", async () => {
    const repo = makeTempGitRepo();
    const first = await runJson(bundle, ["init"], { cwd: repo });
    expect(keys(first)).toEqual(["created", "dataDir", "formatVersion", "kind", "schemaVersion"]);
    expect(first).toMatchObject({ schemaVersion: 1, kind: "init", created: true, formatVersion: 2 });
    expect(first.dataDir).toBe(path.join(repo, ".taskfold"));
    expect(fs.readFileSync(path.join(repo, ".taskfold", "config.yml"), "utf8")).toMatch(/^format_version: 2$/m);
    expect(fs.readFileSync(path.join(repo, ".taskfold", ".gitignore"), "utf8")).toContain(".runtime/");
    expect(fs.statSync(path.join(repo, ".taskfold", "cards")).isDirectory()).toBe(true);

    const again = await runJson(bundle, ["init"], { cwd: path.join(repo) });
    expect(again).toMatchObject({ kind: "init", created: false });
  });

  it("card（create / show / update）、card-list、card-deleted", async () => {
    const repo = await initializedRepo();
    const created = await runJson(bundle, ["create", "Write", "release", "notes", "--labels", "docs,release"], {
      cwd: repo,
    });
    expect(keys(created)).toEqual(["card", "kind", "schemaVersion"]);
    expect(created.kind).toBe("card");
    expectCardDetail(created.card);
    expect(created.card).toMatchObject({
      title: "Write release notes",
      status: "ready-for-agent",
      priority: "normal",
      labels: ["docs", "release"],
      agentId: null,
      boardId: "default",
      milestoneId: null,
      archived: false,
      revision: 1,
      notes: "",
      comments: [],
    });

    const shown = await runJson(bundle, ["show", created.card.shortId], { cwd: repo });
    expect(keys(shown)).toEqual(["card", "kind", "schemaVersion"]);
    expect(shown.card).toEqual(created.card);
    expect((await runJson(bundle, ["show", created.card.id], { cwd: repo })).card.id).toBe(created.card.id);
    expect((await runJson(bundle, ["show", created.card.displayId], { cwd: repo })).card.id).toBe(created.card.id);

    const updated = await runJson(
      bundle,
      ["update", created.card.displayId, "--status", "running", "--append-notes", "first", "--add-label", "x"],
      { cwd: repo },
    );
    expect(updated.kind).toBe("card");
    expectCardDetail(updated.card);
    expect(updated.card).toMatchObject({ status: "claimed", notes: "first", labels: ["docs", "release", "x"] });
    expect(updated.card.revision).toBe(created.card.revision + 1);

    const listed = await runJson(bundle, ["list"], { cwd: repo });
    expect(keys(listed)).toEqual(["boardId", "cards", "kind", "schemaVersion"]);
    expect(listed).toMatchObject({ kind: "card-list", boardId: null });
    expect(listed.cards).toHaveLength(1);
    expect(keys(listed.cards[0])).toEqual(CARD_SUMMARY_KEYS.toSorted());

    const deleted = await runJson(bundle, ["delete", created.card.displayId], { cwd: repo });
    expect(deleted).toEqual({ schemaVersion: 1, kind: "card-deleted", id: created.card.id });
    expect((await runJson(bundle, ["list"], { cwd: repo })).cards).toEqual([]);
  });

  it("create --kind requirement / --requirement：需求卡与子需求走 CLI 通道，挂载 / 换父 / 摘出都在卡片文件里", async () => {
    const repo = await initializedRepo();
    const root = await runJson(bundle, ["create", "Billing", "--kind", "requirement"], { cwd: repo });
    expect(root.card.title).toBe("Billing");
    const sub = await runJson(
      bundle,
      ["create", "Invoices", "--kind", "requirement", "--requirement", root.card.displayId],
      { cwd: repo },
    );
    const task = await runJson(bundle, ["create", "Print invoice", "--requirement", sub.card.displayId], {
      cwd: repo,
    });
    // 挂载是 `contains` / `contained_by` 成对链接，写进卡片的 TASKFOLD JSON。
    expect(requirementsOf(repo, root.card.id)).toEqual({ contains: [sub.card.id] });
    expect(requirementsOf(repo, sub.card.id)).toEqual({
      contains: [task.card.id],
      containedBy: root.card.id,
    });
    expect(requirementsOf(repo, task.card.id)).toEqual({ contains: [], containedBy: sub.card.id });

    // 换父：把任务从子需求下移到顶层需求下。
    await runJson(bundle, ["update", task.card.displayId, "--requirement", root.card.id], { cwd: repo });
    expect(requirementsOf(repo, task.card.id)).toEqual({ contains: [], containedBy: root.card.id });
    expect(requirementsOf(repo, sub.card.id)).toEqual({ contains: [], containedBy: root.card.id });

    // 字段与挂载一起给：两个都生效。
    const both = await runJson(
      bundle,
      ["update", task.card.displayId, "--status", "running", "--requirement", sub.card.id],
      { cwd: repo },
    );
    expect(both.card.status).toBe("claimed");
    expect(requirementsOf(repo, task.card.id).containedBy).toBe(sub.card.id);

    // 摘出：`--requirement ""` 移回未归属（只给这一个 flag 也算改动）。
    const detached = await runJson(bundle, ["update", task.card.displayId, "--requirement", ""], { cwd: repo });
    expect(detached.card.id).toBe(task.card.id);
    expect(requirementsOf(repo, task.card.id)).toEqual({ contains: [] });
    expect(requirementsOf(repo, root.card.id)).toEqual({ contains: [sub.card.id] });

    // 错误面：不存在的 id、任务卡当父、自挂、8 层硬限、成环。
    await expectError(["create", "x", "--requirement", "card-999"], repo, "NOT_FOUND");
    await expectError(["update", root.card.displayId, "--requirement", task.card.id], repo, "REJECTED");
    await expectError(["update", root.card.displayId, "--requirement", root.card.displayId], repo, "REJECTED");
    await expectError(["create", "bad kind", "--kind", "epic"], repo, "INVALID_ARGUMENT");
    let deepest = root.card.displayId;
    for (let level = 2; level <= 8; level += 1) {
      deepest = (
        await runJson(
          bundle,
          ["create", `L${level}`, "--kind", "requirement", "--requirement", deepest],
          { cwd: repo },
        )
      ).card.displayId;
    }
    await expectError(["create", "L9", "--kind", "requirement", "--requirement", deepest], repo, "REJECTED");
    await expectError(["update", root.card.displayId, "--requirement", deepest], repo, "REJECTED");
  });

  it("card-images（attach）：图片落到卡片文件夹，可选追加到 notes；非图片 / 缺文件报 INVALID_ARGUMENT", async () => {
    const repo = await initializedRepo();
    const created = await runJson(bundle, ["create", "有截图的卡"], { cwd: repo });
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    fs.writeFileSync(path.join(repo, "shot.png"), png);
    fs.writeFileSync(path.join(repo, "notes.txt"), "not an image");

    const attached = await runJson(bundle, ["attach", created.card.displayId, "shot.png"], { cwd: repo });
    expect(keys(attached)).toEqual(["card", "cardId", "images", "kind", "schemaVersion"]);
    expect(attached).toMatchObject({ kind: "card-images", cardId: created.card.id, card: null });
    expect(attached.images).toHaveLength(1);
    expect(keys(attached.images[0])).toEqual(["byteSize", "file", "markdown", "mimeType", "name", "ref"]);
    const [image] = attached.images;
    expect(image).toMatchObject({ file: "shot.png", mimeType: "image/png", byteSize: png.byteLength });
    expect(image.ref).toBe(`../attachments/${created.card.id}/${image.name}`);
    expect(image.markdown).toBe(`![shot](${image.ref})`);
    expect(fs.readFileSync(path.join(repo, ".taskfold", "attachments", created.card.id, image.name)).equals(png)).toBe(true);
    // 7 态写入将格式版本升到 4（高于图片目录所需的版本 3）。
    expect(fs.readFileSync(path.join(repo, ".taskfold", "config.yml"), "utf8")).toMatch(/^format_version: 4$/m);
    // 默认不动卡片。
    expect((await runJson(bundle, ["show", created.card.displayId], { cwd: repo })).card.notes).toBe("");

    const appended = await runJson(bundle, ["attach", created.card.displayId, "shot.png", "--append-notes"], { cwd: repo });
    expect(appended.card.notes).toBe(appended.images[0].markdown);
    expect(appended.card.revision).toBe(created.card.revision + 1);

    await expectError(["attach", created.card.displayId, "notes.txt"], repo, "INVALID_ARGUMENT");
    await expectError(["attach", created.card.displayId, "missing.png"], repo, "INVALID_ARGUMENT");
    await expectError(["attach", "card-999", "shot.png"], repo, "NOT_FOUND");

    await runJson(bundle, ["delete", created.card.displayId], { cwd: repo });
    expect(fs.existsSync(path.join(repo, ".taskfold", "attachments", created.card.id))).toBe(false);
  });

  it("board-list", async () => {
    const repo = await initializedRepo();
    await runJson(bundle, ["create", "a"], { cwd: repo });
    const boards = await runJson(bundle, ["boards"], { cwd: repo });
    expect(keys(boards)).toEqual(["boards", "defaultBoardId", "kind", "schemaVersion"]);
    expect(boards).toMatchObject({ kind: "board-list", defaultBoardId: "default" });
    expect(boards.boards).toHaveLength(1);
    expect(keys(boards.boards[0])).toEqual(["active", "archived", "byStatus", "id", "total"]);
    expect(boards.boards[0]).toMatchObject({ id: "default", total: 1, active: 1, archived: 0, byStatus: { "ready-for-agent": 1 } });
  });

  it("instructions 与 guidelines", async () => {
    const repo = makeTempGitRepo();
    const instructions = await runJson(bundle, ["instructions"], { cwd: repo });
    expect(keys(instructions)).toEqual(["kind", "schemaVersion", "text", "version"]);
    expect(instructions.kind).toBe("instructions");
    expect(instructions.text).toContain(`v${instructions.version}`);
    for (const group of COMMAND_GROUPS) {
      expect(instructions.text).toContain(`taskfold ${group}`);
    }

    const guidelines = await runJson(bundle, ["guidelines"], { cwd: repo });
    expect(keys(guidelines)).toEqual(["files", "kind", "schemaVersion", "version"]);
    expect(guidelines.kind).toBe("guidelines");
    expect(guidelines.version).toBe(instructions.version);
    expect(guidelines.files).toEqual([
      { path: path.join(repo, "AGENTS.md"), action: "created" },
      { path: path.join(repo, "CLAUDE.md"), action: "created" },
    ]);
  });
});

describe("taskfold milestone / source / docs：里程碑、来源资料、资料库（卡 67–69）", () => {
  it("milestone：create / list / move-card / complete / archive / restore，以及 create / update 的 --milestone", async () => {
    const repo = await initializedRepo();
    const first = await runJson(bundle, ["create", "First card"], { cwd: repo });

    const created = await runJson(bundle, ["milestone", "create", "default", "Beta", "release"], { cwd: repo });
    expect(keys(created)).toEqual(["kind", "milestone", "schemaVersion"]);
    expect(created.kind).toBe("milestone");
    expectMilestone(created.milestone);
    expect(created.milestone).toMatchObject({
      boardId: "default",
      title: "Beta release",
      state: "active",
      description: null,
      color: null,
      completedAt: null,
      archivedAt: null,
    });
    const beta = created.milestone;
    const ga = (await runJson(bundle, ["milestone", "create", "default", "GA"], { cwd: repo })).milestone;

    const listed = await runJson(bundle, ["milestone", "list"], { cwd: repo });
    expect(keys(listed)).toEqual(["boardId", "kind", "milestones", "schemaVersion"]);
    expect(listed).toMatchObject({ kind: "milestone-list", boardId: "default" });
    expect(listed.milestones.map((milestone: any) => milestone.title)).toEqual(["Beta release", "GA"]);
    listed.milestones.forEach(expectMilestone);
    const text = await runCliProcess(bundle, ["milestone", "list"], { cwd: repo });
    expect(text.stdout).toMatch(new RegExp(`^${beta.shortId} {2}active {5}Beta release$`, "m"));

    // move-card：唯一前缀、已经在里面时不动、unassigned 移出。
    const moved = await runJson(bundle, ["milestone", "move-card", first.card.displayId, "--milestone", beta.shortId], {
      cwd: repo,
    });
    expect(moved.kind).toBe("card");
    expectCardDetail(moved.card);
    expect(moved.card.milestoneId).toBe(beta.id);
    const again = await runJson(bundle, ["update", first.card.displayId, "--milestone", beta.id], { cwd: repo });
    expect(again.card.revision).toBe(moved.card.revision);
    const cleared = await runJson(bundle, ["update", first.card.displayId, "--milestone", "unassigned"], { cwd: repo });
    expect(cleared.card.milestoneId).toBeNull();

    // create --milestone，以及字段与里程碑一起给 update。
    const inGa = await runJson(bundle, ["create", "In GA", "--milestone", ga.shortId], { cwd: repo });
    expect(inGa.card.milestoneId).toBe(ga.id);
    const both = await runJson(
      bundle,
      ["update", inGa.card.displayId, "--status", "running", "--milestone", beta.id],
      { cwd: repo },
    );
    expect(both.card).toMatchObject({ status: "claimed", milestoneId: beta.id });

    // complete：里程碑里还有没办完的卡 → REJECTED；办完后成功；已完成的不再收卡。
    await expectError(["milestone", "complete", beta.shortId], repo, "REJECTED");
    // CLI 不能直接改成完成（card-89，需 submit）；取消同样算办完，milestone complete 接受。
    await runJson(bundle, ["update", inGa.card.displayId, "--status", "cancelled"], { cwd: repo });
    const completed = await runJson(bundle, ["milestone", "complete", beta.id], { cwd: repo });
    expect(completed.kind).toBe("milestone");
    expect(completed.milestone).toMatchObject({ id: beta.id, state: "completed" });
    expect(completed.milestone.completedAt).not.toBeNull();
    await expectError(["milestone", "complete", beta.id], repo, "REJECTED");
    await expectError(["create", "late", "--milestone", beta.id], repo, "REJECTED");
    await expectError(["update", first.card.displayId, "--milestone", beta.id], repo, "REJECTED");

    // archive / restore。
    const archived = await runJson(bundle, ["milestone", "archive", ga.shortId], { cwd: repo });
    expect(archived.milestone).toMatchObject({ id: ga.id, state: "archived" });
    expect(archived.milestone.archivedAt).not.toBeNull();
    const restored = await runJson(bundle, ["milestone", "restore", ga.shortId], { cwd: repo });
    expect(restored.milestone).toMatchObject({ id: ga.id, state: "active", archivedAt: null });

    // 错误面：找不到、非法 board id、卡不存在、变更为空。
    await expectError(["milestone", "complete", "deadbeef"], repo, "NOT_FOUND");
    await expectError(["create", "x", "--milestone", "deadbeef"], repo, "NOT_FOUND");
    await expectError(["update", first.card.displayId, "--milestone", "deadbeef"], repo, "NOT_FOUND");
    await expectError(["milestone", "create", "Bad Board", "x"], repo, "INVALID_ARGUMENT");
    await expectError(["milestone", "move-card", "card-999", "--milestone", "unassigned"], repo, "NOT_FOUND");
    await expectError(["milestone", "move-card", first.card.displayId], repo, "INVALID_ARGUMENT");
  });

  it("milestone list：--board 指定 board；卡片分属多个 board 又没给 --board → AMBIGUOUS", async () => {
    const repo = await initializedRepo();
    await runJson(bundle, ["create", "a", "--board", "alpha"], { cwd: repo });
    await runJson(bundle, ["create", "b", "--board", "beta"], { cwd: repo });
    await runJson(bundle, ["milestone", "create", "alpha", "Only in alpha"], { cwd: repo });
    const error = await expectError(["milestone", "list"], repo, "AMBIGUOUS");
    expect(error.details).toEqual({ boards: ["alpha", "beta"] });
    const alpha = await runJson(bundle, ["milestone", "list", "--board", "alpha"], { cwd: repo });
    expect(alpha.milestones.map((milestone: any) => milestone.title)).toEqual(["Only in alpha"]);
    expect((await runJson(bundle, ["milestone", "list", "--board", "beta"], { cwd: repo })).milestones).toEqual([]);
    // 里程碑只能挂在卡片自己的 board 的里程碑上。
    const alphaMilestone = alpha.milestones[0];
    const betaCard = await runJson(bundle, ["create", "c", "--board", "beta"], { cwd: repo });
    await expectError(["update", betaCard.card.displayId, "--milestone", alphaMilestone.id], repo, "NOT_FOUND");
  });

  it("source：add / list / update / remove，show --json 里的 sourceReferences，项目内路径以 ./ 往返", async () => {
    const repo = await initializedRepo();
    const { card } = await runJson(bundle, ["create", "Needs sources"], { cwd: repo });

    const added = await runJson(
      bundle,
      ["source", "add", card.displayId, "--label", "Design doc", "--target", "./docs/design.md", "--note", "first draft"],
      { cwd: repo },
    );
    expect(keys(added)).toEqual(["cardId", "kind", "schemaVersion", "source"]);
    expect(added).toMatchObject({ kind: "source", cardId: card.id });
    expect(keys(added.source)).toEqual(SOURCE_KEYS);
    expect(added.source).toMatchObject({ label: "Design doc", target: "./docs/design.md", note: "first draft" });
    const link = (
      await runJson(
        bundle,
        ["source", "add", card.displayId, "--label", "Issue", "--target", "https://example.com/issues/7"],
        { cwd: repo },
      )
    ).source;
    expect(link).toMatchObject({ target: "https://example.com/issues/7", note: null });
    // 项目内的绝对路径写进去也是 ./，磁盘上同样（store 读出来是绝对路径，CLI 还原）。
    const absolute = await runJson(
      bundle,
      ["source", "add", card.displayId, "--label", "Abs", "--target", path.join(repo, "src", "a.ts")],
      { cwd: repo },
    );
    expect(absolute.source.target).toBe("./src/a.ts");
    expect(fs.readFileSync(cardFilePath(repo, card.id), "utf8")).toContain('"target": "./docs/design.md"');

    // show --json 可见，且按添加顺序。
    const shown = await runJson(bundle, ["show", card.displayId], { cwd: repo });
    expectCardDetail(shown.card);
    expect(shown.card.sourceReferences.map((source: any) => [source.label, source.target])).toEqual([
      ["Design doc", "./docs/design.md"],
      ["Issue", "https://example.com/issues/7"],
      ["Abs", "./src/a.ts"],
    ]);
    shown.card.sourceReferences.forEach((source: any) => expect(keys(source)).toEqual(SOURCE_KEYS));

    const listed = await runJson(bundle, ["source", "list", card.displayId], { cwd: repo });
    expect(keys(listed)).toEqual(["cardId", "kind", "schemaVersion", "sources"]);
    expect(listed).toMatchObject({ kind: "source-list", cardId: card.id });
    expect(listed.sources).toEqual(shown.card.sourceReferences);
    const text = await runCliProcess(bundle, ["source", "list", card.displayId], { cwd: repo });
    expect(text.stdout).toContain(`${added.source.shortId}  Design doc  ./docs/design.md`);
    expect(text.stdout).toContain("note: first draft");

    // update：只改给了的字段；--note "" 清掉备注；用前缀指定。
    const updated = await runJson(
      bundle,
      ["source", "update", card.displayId, "--source", added.source.shortId, "--label", "Design doc (final)", "--note", ""],
      { cwd: repo },
    );
    expect(updated).toMatchObject({ kind: "source", cardId: card.id });
    expect(updated.source).toMatchObject({
      id: added.source.id,
      label: "Design doc (final)",
      target: "./docs/design.md",
      note: null,
    });

    const removed = await runJson(bundle, ["source", "remove", card.displayId, "--source", link.id], { cwd: repo });
    expect(removed).toEqual({ schemaVersion: 1, kind: "source-deleted", cardId: card.id, id: link.id });
    const after = await runJson(bundle, ["show", card.displayId], { cwd: repo });
    expect(after.card.sourceReferences.map((source: any) => source.id)).toEqual([added.source.id, absolute.source.id]);

    // 错误面：多行 target 被 store 拒绝；缺必填；找不到；没有要改的字段。
    await expectError(["source", "add", card.displayId, "--label", "x", "--target", "line1\nline2"], repo, "REJECTED");
    await expectError(["source", "add", card.displayId, "--label", "x"], repo, "INVALID_ARGUMENT");
    await expectError(["source", "update", card.displayId, "--source", "deadbeef", "--label", "y"], repo, "NOT_FOUND");
    await expectError(["source", "update", card.displayId, "--source", added.source.shortId], repo, "INVALID_ARGUMENT");
    await expectError(["source", "remove", card.displayId, "--source", "deadbeef"], repo, "NOT_FOUND");
    await expectError(["source", "list", "card-999"], repo, "NOT_FOUND");
  });

  it("docs：register / list / update / hide / restore / delete，path 文档只登记不建文件，markdown 文档存内联内容", async () => {
    const repo = await initializedRepo();
    const register = (key: string, ...rest: string[]) =>
      ["docs", "register", "default", "--key", key, "--section", "knowledge", "--title", "A title", ...rest];

    const registered = await runJson(
      bundle,
      [
        "docs", "register", "default", "--key", "spec.billing", "--section", "knowledge", "--type", "path",
        "--title", "Billing spec", "--target", "./docs/billing.md", "--summary", "How invoices work",
      ],
      { cwd: repo },
    );
    expect(keys(registered)).toEqual(["document", "kind", "schemaVersion"]);
    expect(registered.kind).toBe("document");
    expect(keys(registered.document)).toEqual(DOCUMENT_KEYS);
    expect(registered.document).toMatchObject({
      boardId: "default",
      key: "spec.billing",
      section: "knowledge",
      source: "project",
      type: "path",
      title: "Billing spec",
      summary: "How invoices work",
      target: "./docs/billing.md",
      content: null,
      hidden: false,
      system: false,
    });
    // 只登记：目标文件不会被创建；登记文件里存的是 ./ 形式。
    expect(fs.existsSync(path.join(repo, "docs", "billing.md"))).toBe(false);
    const registryFile = path.join(repo, ".taskfold", "documents", "spec.billing.json");
    expect(JSON.parse(fs.readFileSync(registryFile, "utf8")).target).toBe("./docs/billing.md");

    const glossary = (
      await runJson(bundle, register("kb.glossary", "--type", "markdown", "--content-file", "-"), {
        cwd: repo,
        input: "# Terms",
      })
    ).document;
    expect(glossary).toMatchObject({ type: "markdown", target: null, content: "# Terms" });
    const site = (
      await runJson(bundle, register("ref.site", "--type", "link", "--target", "https://example.com"), { cwd: repo })
    ).document;
    expect(site.target).toMatch(/^https:\/\/example\.com\/?$/);

    const listed = await runJson(bundle, ["docs", "list", "default"], { cwd: repo });
    expect(keys(listed)).toEqual(["boardId", "documents", "kind", "schemaVersion"]);
    expect(listed).toMatchObject({ kind: "document-list", boardId: "default" });
    expect(listed.documents.map((document: any) => document.key).toSorted()).toEqual([
      "kb.glossary",
      "ref.site",
      "spec.billing",
    ]);
    expect(listed.documents.find((document: any) => document.key === "spec.billing").target).toBe("./docs/billing.md");
    const text = await runCliProcess(bundle, ["docs", "list", "default"], { cwd: repo });
    expect(text.stdout).toMatch(new RegExp(`^${registered.document.shortId} {2}knowledge {3}spec\\.billing {11}Billing spec$`, "m"));

    // update：只改给了的字段（key / section 不可改）；--summary "" 清掉摘要；用前缀指定。
    const updated = await runJson(
      bundle,
      ["docs", "update", registered.document.shortId, "--title", "Billing spec v2", "--summary", ""],
      { cwd: repo },
    );
    expect(updated.document).toMatchObject({
      id: registered.document.id,
      title: "Billing spec v2",
      summary: null,
      target: "./docs/billing.md",
    });
    const reworded = await runJson(bundle, ["docs", "update", glossary.id, "--content", "# New terms"], { cwd: repo });
    expect(reworded.document).toMatchObject({ type: "markdown", content: "# New terms" });

    // hide / restore：隐藏的默认不列，--hidden 才列，仍能用前缀找到。
    const hid = await runJson(bundle, ["docs", "hide", registered.document.shortId], { cwd: repo });
    expect(hid.document).toMatchObject({ id: registered.document.id, hidden: true });
    const visibleKeys = (await runJson(bundle, ["docs", "list", "default"], { cwd: repo })).documents.map((d: any) => d.key);
    expect(visibleKeys).not.toContain("spec.billing");
    const allKeys = (await runJson(bundle, ["docs", "list", "default", "--hidden"], { cwd: repo })).documents.map((d: any) => d.key);
    expect(allKeys).toContain("spec.billing");
    const shown = await runJson(bundle, ["docs", "restore", registered.document.shortId], { cwd: repo });
    expect(shown.document).toMatchObject({ id: registered.document.id, hidden: false });

    // 错误面：key 冲突、保留前缀、枚举取值、目标 / 内容与类型不匹配、json 不合法、缺目标、没有要改的字段。
    await expectError(register("spec.billing", "--type", "path", "--target", "./x.md"), repo, "REJECTED");
    await expectError(register("ai.mine", "--type", "path", "--target", "./x.md"), repo, "REJECTED");
    await expectError(register("file.mine", "--type", "path", "--target", "./x.md"), repo, "REJECTED");
    await expectError(
      ["docs", "register", "default", "--key", "k1", "--section", "nope", "--title", "t", "--type", "path", "--target", "./x.md"],
      repo,
      "INVALID_ARGUMENT",
    );
    await expectError(register("k2", "--type", "bogus", "--target", "./x.md"), repo, "INVALID_ARGUMENT");
    await expectError(register("k3", "--type", "markdown", "--target", "./x.md"), repo, "INVALID_ARGUMENT");
    await expectError(register("k4", "--type", "path", "--content", "hi"), repo, "INVALID_ARGUMENT");
    await expectError(register("k5", "--type", "json", "--content", "{bad"), repo, "REJECTED");
    await expectError(register("k6", "--type", "path"), repo, "REJECTED");
    await expectError(["docs", "update", registered.document.id], repo, "INVALID_ARGUMENT");
    await expectError(["docs", "update", registered.document.id, "--content", "x"], repo, "INVALID_ARGUMENT");
    expect(fs.existsSync(path.join(repo, ".taskfold", "documents", "k3.json"))).toBe(false);

    // delete：删登记文件，不碰目标；再删报 NOT_FOUND。
    const deleted = await runJson(bundle, ["docs", "delete", registered.document.shortId], { cwd: repo });
    expect(deleted).toEqual({ schemaVersion: 1, kind: "document-deleted", id: registered.document.id });
    expect(fs.existsSync(registryFile)).toBe(false);
    await expectError(["docs", "delete", registered.document.shortId], repo, "NOT_FOUND");
    await expectError(["docs", "hide", "deadbeef"], repo, "NOT_FOUND");
  });
});

describe("pickById：完整 id 或唯一前缀", () => {
  const codeOf = (run: () => unknown): string | undefined => {
    try {
      run();
    } catch (error) {
      return (error as TaskfoldCliError).code;
    }
    return undefined;
  };

  it("完整 id 优先，唯一前缀命中一条，多条 AMBIGUOUS，没有 NOT_FOUND，空串 INVALID_ARGUMENT", () => {
    const items = [{ id: "aaa111" }, { id: "aab222" }, { id: "bbb333" }];
    expect(pickById(items, "bbb", "thing")).toBe(items[2]);
    expect(pickById(items, " aaa111 ", "thing")).toBe(items[0]);
    expect(codeOf(() => pickById(items, "aa", "thing"))).toBe("AMBIGUOUS");
    expect(codeOf(() => pickById(items, "zzz", "thing"))).toBe("NOT_FOUND");
    expect(codeOf(() => pickById(items, "  ", "thing"))).toBe("INVALID_ARGUMENT");
    // 完整 id 同时是别的 id 的前缀时，认完整的那个。
    const nested = [{ id: "abc" }, { id: "abcd" }];
    expect(pickById(nested, "abc", "thing")).toBe(nested[0]);
  });
});

describe("taskfold 错误码：stderr 结构化 JSON + 非零退出码", () => {
  it("NOT_INITIALIZED：仓库里没有 .taskfold/", async () => {
    await expectError(["list"], makeTempGitRepo(), "NOT_INITIALIZED");
  });

  it("INVALID_ARGUMENT：未知选项、非法取值、没有要改的字段", async () => {
    const repo = await initializedRepo();
    const { card } = await runJson(bundle, ["create", "a"], { cwd: repo });
    await expectError(["list", "--bogus"], repo, "INVALID_ARGUMENT");
    await expectError(["update", card.id, "--status", "finished"], repo, "INVALID_ARGUMENT");
    await expectError(["update", card.id], repo, "INVALID_ARGUMENT");
    await expectError(["frobnicate"], repo, "INVALID_ARGUMENT");
  });

  it("REVISION_REQUIRED：整体替换正文不带 --expect-revision", async () => {
    const repo = await initializedRepo();
    const { card } = await runJson(bundle, ["create", "a"], { cwd: repo });
    await expectError(["update", card.id, "--notes", "whole new body"], repo, "REVISION_REQUIRED");
    await expectError(["update", card.id, "--notes-file", "-"], repo, "REVISION_REQUIRED", "from stdin");
    expect((await runJson(bundle, ["show", card.id], { cwd: repo })).card.notes).toBe("");
  });

  it("NOT_FOUND：id 不存在", async () => {
    const repo = await initializedRepo();
    const error = await expectError(["show", "deadbeef"], repo, "NOT_FOUND");
    expect(error.details).toEqual({ id: "deadbeef" });
    await expectError(["delete", "deadbeef"], repo, "NOT_FOUND");
  });

  it("AMBIGUOUS：卡片分属多个 board 而 create 没给 --board", async () => {
    const repo = await initializedRepo();
    await runJson(bundle, ["create", "a", "--board", "alpha"], { cwd: repo });
    await runJson(bundle, ["create", "b", "--board", "beta"], { cwd: repo });
    const error = await expectError(["create", "c"], repo, "AMBIGUOUS");
    expect(error.details).toEqual({ boards: ["alpha", "beta"] });
    expect((await runJson(bundle, ["boards"], { cwd: repo })).defaultBoardId).toBeNull();
  });

  it("CONFLICT：--expect-revision 已过期，写入被拒，卡片不变", async () => {
    const repo = await initializedRepo();
    const { card } = await runJson(bundle, ["create", "a", "--notes", "original"], { cwd: repo });
    // 另一个写入者先改了一次，revision 前进。
    await runJson(bundle, ["update", card.id, "--status", "running"], { cwd: repo });
    const error = await expectError(
      ["update", card.id, "--notes", "stale overwrite", "--expect-revision", String(card.revision)],
      repo,
      "CONFLICT",
    );
    expect(error.details).toEqual({
      id: card.id,
      expectedRevision: card.revision,
      reason: "revision",
      currentRevision: card.revision + 1,
    });
    expect((await runJson(bundle, ["show", card.id], { cwd: repo })).card.notes).toBe("original");
  });

  it("FORMAT_TOO_NEW：config.yml 的格式比 CLI 新时写入被拒，读照常", async () => {
    const repo = await initializedRepo();
    await runJson(bundle, ["create", "a"], { cwd: repo });
    fs.writeFileSync(path.join(repo, ".taskfold", "config.yml"), "format_version: 999\n");
    await expectError(["create", "b"], repo, "FORMAT_TOO_NEW");
    await expectError(["init"], repo, "FORMAT_TOO_NEW");
    expect((await runJson(bundle, ["list"], { cwd: repo })).cards).toHaveLength(1);
  });

  it("REJECTED：core 拒绝了操作（空标题）", async () => {
    const repo = await initializedRepo();
    const { card } = await runJson(bundle, ["create", "a"], { cwd: repo });
    const error = await expectError(["update", card.id, "--title", ""], repo, "REJECTED");
    expect(error.message).toBe("title is required.");
  });

  it("TIMEOUT：wait 等到超时仍没有回答，退出码 9，details 带 waitedMs 与未答问题 id", async () => {
    const repo = await initializedRepo();
    const { card } = await runJson(bundle, ["create", "a"], { cwd: repo });
    const { question } = await runJson(bundle, ["ask", card.id, "Ready?"], { cwd: repo });
    const error = await expectError(["wait", card.id, "--timeout", "0.5", "--interval", "0.2"], repo, "TIMEOUT");
    expect(TASKFOLD_CLI_EXIT_CODES.TIMEOUT).toBe(9);
    expect(keys(error.details)).toEqual(["cardId", "questionIds", "waitedMs"]);
    expect(error.details).toMatchObject({ cardId: card.id, questionIds: [question.id] });
    expect(error.details.waitedMs).toBeGreaterThanOrEqual(500);
  });

  it("INTERNAL：意外的 I/O 错误（cards 目录变成了文件）", async () => {
    const repo = await initializedRepo();
    const cardsDir = path.join(repo, ".taskfold", "cards");
    fs.rmSync(cardsDir, { recursive: true });
    fs.writeFileSync(cardsDir, "");
    await expectError(["list"], repo, "INTERNAL");
  });
});

describe("taskfold 定位 .taskfold/", () => {
  it("在子目录里运行：往上找到仓库根的 .taskfold/", async () => {
    const repo = await initializedRepo();
    const sub = path.join(repo, "src", "deep");
    fs.mkdirSync(sub, { recursive: true });
    const { card } = await runJson(bundle, ["create", "from subdir"], { cwd: sub });
    expect((await runJson(bundle, ["show", card.id], { cwd: repo })).card.title).toBe("from subdir");
  });

  it("在 git worktree 里运行：init 与读写都落到主 checkout 的 .taskfold/，worktree 里不生成副本", async () => {
    const main = makeTempGitRepo();
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd: main, stdio: "pipe" });
    git("commit", "--allow-empty", "-q", "-m", "init");
    const worktree = path.join(makeTempDir("taskfold-cli-wt-"), "wt");
    git("worktree", "add", "-q", worktree, "-b", "feature");
    fs.mkdirSync(path.join(worktree, "only-in-worktree"));

    const init = await runJson(bundle, ["init"], { cwd: worktree });
    expect(init.dataDir).toBe(path.join(main, ".taskfold"));
    const { card } = await runJson(bundle, ["create", "from worktree"], { cwd: path.join(worktree, "only-in-worktree") });
    expect(fs.existsSync(path.join(worktree, ".taskfold"))).toBe(false);
    expect((await runJson(bundle, ["show", card.id], { cwd: main })).card.title).toBe("from worktree");
  });
});

describe("taskfold 文本输出与帮助", () => {
  it("stdout 不是 TTY 时是纯文本，没有任何 ANSI 控制符", async () => {
    const repo = await initializedRepo();
    const created = await runCliProcess(bundle, ["create", "Plain", "text"], { cwd: repo });
    expect(created.code).toBe(0);
    const listed = await runCliProcess(bundle, ["list"], { cwd: repo });
    expect(listed.code).toBe(0);
    expect(listed.stdout).toMatch(/^card-\d+ {2}ready-for-agent normal {2}default {2}Plain text$/m);
    for (const output of [created.stdout, listed.stdout]) {
      expect(output).not.toContain("\u001b[");
    }
  });

  it("show 输出 metadata.comments（JSON 与纯文本）", async () => {
    const repo = await initializedRepo();
    const { card } = await runJson(bundle, ["create", "Verify comment display"], { cwd: repo });
    const { createTaskfoldFileStores } = await import("@taskfold/core/file-store.js");
    const { TaskfoldProjectStore } = await import("@taskfold/core/store-projects.js");
    const stores = createTaskfoldFileStores({ dataDir: path.join(repo, ".taskfold") });
    const store = new TaskfoldProjectStore(stores.cards, stores);
    try {
      await store.addComment(card.id, { body: "UI feedback line 1\nUI feedback line 2" });
      await store.addComment(card.id, { body: "Follow-up screenshot ![shot](../attachments/c/s.png)" });
    } finally {
      stores.close();
    }

    const shown = await runJson(bundle, ["show", card.displayId], { cwd: repo });
    expectCardDetail(shown.card);
    expect(shown.card.comments).toHaveLength(2);
    for (const entry of shown.card.comments) {
      expect(keys(entry)).toEqual(COMMENT_KEYS);
      expect(entry.shortId).toBe(entry.id.slice(0, 8));
      expect(Number.isNaN(Date.parse(entry.createdAt))).toBe(false);
      expect(entry.updatedAt).toBeNull();
    }
    expect(shown.card.comments.map((entry: any) => entry.body)).toEqual([
      "UI feedback line 1\nUI feedback line 2",
      "Follow-up screenshot ![shot](../attachments/c/s.png)",
    ]);

    const text = await runCliProcess(bundle, ["show", card.displayId], { cwd: repo });
    expect(text.code).toBe(0);
    expect(text.stdout).toMatch(/^\s+comments\s+2$/m);
    expect(text.stdout).toContain("Comments: (2)");
    expect(text.stdout).toContain("UI feedback line 1");
    expect(text.stdout).toContain("    UI feedback line 2");
    expect(text.stdout).toContain("Follow-up screenshot ![shot](../attachments/c/s.png)");
  });

  it("每个命令的 --help 都带参数说明、读写对象与示例，退出码 0", async () => {
    const cwd = makeTempDir("taskfold-cli-help-");
    const root = await runCliProcess(bundle, ["--help"], { cwd });
    expect(root.code).toBe(0);
    for (const command of COMMANDS) {
      expect(root.stdout).toContain(command);
    }
    expect(root.stdout).toContain("/mnt/c");
    for (const command of COMMANDS) {
      const help = await runCliProcess(bundle, [command, "--help"], { cwd });
      expect(help.code, command).toBe(0);
      expect(help.stdout, command).toMatch(/Options:/);
      expect(help.stdout, command).toMatch(/Reads\/writes:\n {2}Reads: {2}.+\n {2}Writes: .+/);
      expect(help.stdout, command).toMatch(/Examples:\n {2}\$ taskfold /);
    }
    for (const group of COMMAND_GROUPS) {
      expect(root.stdout).toContain(group);
    }
    for (const subcommand of SUBCOMMANDS) {
      const name = subcommand.join(" ");
      const help = await runCliProcess(bundle, [...subcommand, "--help"], { cwd });
      expect(help.code, name).toBe(0);
      expect(help.stdout, name).toMatch(/Options:/);
      expect(help.stdout, name).toMatch(/Reads\/writes:\n {2}Reads: {2}.+\n {2}Writes: .+/);
      expect(help.stdout, name).toMatch(/Examples:\n {2}\$ taskfold /);
    }
  });
});
