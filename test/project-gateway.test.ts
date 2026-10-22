import { execFileSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import type { OpenClawPluginApi } from "../packages/openclaw/src/backend/api.js";
import type {
  PersistedTaskfoldAttachment,
  PersistedTaskfoldBoard,
  PersistedTaskfoldCard,
  PersistedTaskfoldMilestone,
  PersistedTaskfoldNotificationSubscription,
  PersistedTaskfoldProjectDocument,
} from "@taskfold/core/persistence-types.js";
import { registerTaskfoldGatewayMethods } from "../packages/openclaw/src/backend/src/gateway.js";
import { TaskfoldStore } from "../packages/openclaw/src/backend/src/store.js";
import { cleanupTempDirs, makeTempDir } from "./helpers/cli-harness.js";
import { keyedStore } from "./helpers/memory-keyed-store.js";

afterAll(() => {
  cleanupTempDirs();
});

function createStore(): TaskfoldStore {
  return new TaskfoldStore(keyedStore<PersistedTaskfoldCard>(), {
    boards: keyedStore<PersistedTaskfoldBoard>(),
    milestones: keyedStore<PersistedTaskfoldMilestone>(),
    documents: keyedStore<PersistedTaskfoldProjectDocument>(),
    subscriptions: keyedStore<PersistedTaskfoldNotificationSubscription>(),
    attachments: keyedStore<PersistedTaskfoldAttachment>(),
  });
}

type Registration = { handler: (request: any) => Promise<void>; options: { scope: string } };
type GatewayResponse = { ok: boolean; payload?: any; error?: any };

function registerAll(store: TaskfoldStore): Map<string, Registration> {
  const registrations = new Map<string, Registration>();
  const api = {
    runtime: {},
    registerGatewayMethod(name: string, handler: Registration["handler"], options: Registration["options"]) {
      registrations.set(name, { handler, options });
    },
  } as unknown as OpenClawPluginApi;
  registerTaskfoldGatewayMethods({ api, store });
  return registrations;
}

/** 调一次已注册的 handler，返回它恰好给出的那一条 respond。 */
async function call(
  registrations: Map<string, Registration>,
  name: string,
  params: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Promise<GatewayResponse> {
  const registration = registrations.get(name);
  if (!registration) {
    throw new Error(`${name} was not registered`);
  }
  const responses: GatewayResponse[] = [];
  await registration.handler({
    params,
    context: { getRuntimeConfig: () => ({}) },
    respond: (ok: boolean, payload?: unknown, error?: unknown) => responses.push({ ok, payload, error }),
    ...extra,
  });
  if (responses.length !== 1) {
    throw new Error(`${name}: expected exactly one response, got ${responses.length}`);
  }
  return responses[0]!;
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

/** main 上一个初始提交，feature/x 分支上多一个提交（不在 main 上）；返回仓库路径与那个提交的 SHA。 */
function repoWithUnmergedFeature(): { repo: string; featureSha: string } {
  const repo = makeTempDir("taskfold-gateway-delivery-");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "commit", "-q", "--allow-empty", "-m", "initial");
  git(repo, "checkout", "-q", "-b", "feature/x");
  git(repo, "commit", "-q", "--allow-empty", "-m", "work on the thing");
  const featureSha = git(repo, "rev-parse", "HEAD");
  git(repo, "checkout", "-q", "main");
  return { repo, featureSha };
}

describe("Taskfold M2 Gateway methods", () => {
  it("registers project, milestone, document, and structural move methods with write scopes", async () => {
    const registrations = new Map<
      string,
      { handler: (request: any) => Promise<void>; options: { scope: string } }
    >();
    const api = {
      runtime: {},
      registerGatewayMethod(name: string, handler: (request: any) => Promise<void>, options: any) {
        registrations.set(name, { handler, options });
      },
    } as unknown as OpenClawPluginApi;
    registerTaskfoldGatewayMethods({ api, store: createStore() });

    const writes = [
      "taskfold.projects.create",
      "taskfold.projects.update",
      "taskfold.projects.boardView.update",
      "taskfold.projects.reorder",
      "taskfold.projects.archive",
      "taskfold.projects.restore",
      "taskfold.projects.milestones.create",
      "taskfold.projects.milestones.reorder",
      "taskfold.projects.milestones.complete",
      "taskfold.projects.documents.create",
      "taskfold.projects.documents.write",
      "taskfold.projects.documents.reorder",
      "taskfold.projects.documents.delete",
      "taskfold.cards.sources.create",
      "taskfold.cards.sources.update",
      "taskfold.cards.sources.delete",
      "taskfold.cards.sources.reorder",
      "taskfold.cards.moveMilestone",
      "taskfold.cards.moveProject",
      "taskfold.cards.requirement.set",
      "taskfold.cards.execution.start",
      "taskfold.cards.execution.steer",
      "taskfold.cards.execution.abort",
      "taskfold.cards.questions.answer",
      "taskfold.cards.questions.withdraw",
    ];
    for (const name of writes) {
      expect(registrations.get(name)?.options.scope).toBe("operator.write");
    }
    expect(registrations.get("taskfold.projects.get")?.options.scope).toBe("operator.read");
    expect(registrations.get("taskfold.projects.documents.list")?.options.scope).toBe("operator.read");
    expect(registrations.get("taskfold.projects.documents.read")?.options.scope).toBe(
      "operator.read",
    );
    expect(registrations.get("taskfold.projects.delivery.verify")?.options.scope).toBe("operator.read");
    expect(registrations.get("taskfold.projects.documents.syncAiInstructions")).toBeUndefined();
    expect(registrations.get("taskfold.cards.execution.prepare")?.options.scope).toBe(
      "operator.read",
    );
    expect(registrations.get("taskfold.cards.execution.inspect")?.options.scope).toBe(
      "operator.read",
    );

    const responses: Array<{ ok: boolean; payload?: unknown }> = [];
    const create = registrations.get("taskfold.projects.create");
    if (!create) {
      throw new Error("project create method was not registered");
    }
    await create.handler({
      params: { id: "gateway-project", name: "Gateway project" },
      context: { getRuntimeConfig: () => ({}) },
      respond: (ok: boolean, payload?: unknown) => responses.push({ ok, payload }),
    });

    expect(responses).toHaveLength(1);
    expect(responses[0]).toMatchObject({
      ok: true,
      payload: { project: { board: { id: "gateway-project" } } },
    });
  });
});

describe("Gateway card questions (card-88)", () => {
  async function setupCard() {
    const store = createStore();
    const registrations = registerAll(store);
    const card = await store.create({ title: "带问题的卡" });
    const first = await store.askQuestion(card.id, { text: "用 Redis 还是内存缓存？", askedBy: "agent-1" });
    const second = await store.askQuestion(card.id, { text: "要不要兼容旧接口？", askedBy: "agent-1" });
    return { store, registrations, card, first: first.question, second: second.question };
  }

  it("registers answer / withdraw with write scope", () => {
    const registrations = registerAll(createStore());
    expect(registrations.get("taskfold.cards.questions.answer")?.options.scope).toBe("operator.write");
    expect(registrations.get("taskfold.cards.questions.withdraw")?.options.scope).toBe("operator.write");
  });

  it("answers several questions in one call; answeredBy defaults to \"board\" and the stored card agrees", async () => {
    const { store, registrations, card, first, second } = await setupCard();

    const response = await call(registrations, "taskfold.cards.questions.answer", {
      id: card.id,
      answers: [
        { questionId: first.id, answer: "用 Redis" },
        { questionId: second.id, answer: "不用兼容" },
      ],
    });

    expect(response.ok).toBe(true);
    const questions = response.payload.card.metadata.questions;
    expect(questions).toHaveLength(2);
    expect(questions).toEqual([
      expect.objectContaining({ id: first.id, status: "answered", answer: "用 Redis", answeredBy: "board" }),
      expect.objectContaining({ id: second.id, status: "answered", answer: "不用兼容", answeredBy: "board" }),
    ]);
    expect(questions.every((question: { answeredAt?: number }) => typeof question.answeredAt === "number")).toBe(true);
    const stored = await store.get(card.id);
    expect(stored?.metadata?.questions?.map((question) => question.status)).toEqual(["answered", "answered"]);
  });

  it("keeps an explicit answeredBy, and answers only the listed questions", async () => {
    const { registrations, card, first, second } = await setupCard();

    const response = await call(registrations, "taskfold.cards.questions.answer", {
      id: card.id,
      answers: [{ questionId: first.id, answer: "内存缓存" }],
      answeredBy: "alice",
    });

    expect(response.ok).toBe(true);
    const byId = new Map<string, any>(response.payload.card.metadata.questions.map((question: any) => [question.id, question]));
    expect(byId.get(first.id)).toMatchObject({ status: "answered", answeredBy: "alice" });
    expect(byId.get(second.id)).toMatchObject({ status: "open" });
    expect(byId.get(second.id).answer).toBeUndefined();
  });

  it("withdraw round trip: the question becomes withdrawn and cannot be answered afterwards", async () => {
    const { store, registrations, card, first, second } = await setupCard();

    const withdrawn = await call(registrations, "taskfold.cards.questions.withdraw", {
      id: card.id,
      questionId: first.id,
    });

    expect(withdrawn.ok).toBe(true);
    const byId = new Map<string, any>(withdrawn.payload.card.metadata.questions.map((question: any) => [question.id, question]));
    expect(byId.get(first.id)).toMatchObject({ status: "withdrawn" });
    expect(typeof byId.get(first.id).withdrawnAt).toBe("number");
    expect(byId.get(second.id)).toMatchObject({ status: "open" });

    const late = await call(registrations, "taskfold.cards.questions.answer", {
      id: card.id,
      answers: [{ questionId: first.id, answer: "晚了" }],
    });
    expect(late.ok).toBe(false);
    expect(late.error).toMatchObject({ code: "taskfold_error" });
    expect(late.error.message).toContain("already withdrawn");
    expect((await store.get(card.id))?.metadata?.questions?.[0]?.status).toBe("withdrawn");
  });

  it("responds with an error for an unknown question, an unknown card and a missing id; nothing is written", async () => {
    const { store, registrations, card, first } = await setupCard();
    const before = await store.get(card.id);

    // 多题里混进一条不存在的：整体拒绝，已存在的那条也不写。
    const unknownQuestion = await call(registrations, "taskfold.cards.questions.answer", {
      id: card.id,
      answers: [
        { questionId: first.id, answer: "会被连带拒绝吗" },
        { questionId: "no-such-question", answer: "x" },
      ],
    });
    expect(unknownQuestion.ok).toBe(false);
    expect(unknownQuestion.error).toMatchObject({ code: "taskfold_error" });
    expect(unknownQuestion.error.message).toContain("question not found");
    expect(await store.get(card.id)).toEqual(before);

    const unknownWithdraw = await call(registrations, "taskfold.cards.questions.withdraw", {
      id: card.id,
      questionId: "no-such-question",
    });
    expect(unknownWithdraw.ok).toBe(false);
    expect(unknownWithdraw.error.message).toContain("question not found");

    const unknownCard = await call(registrations, "taskfold.cards.questions.answer", {
      id: "no-such-card",
      answers: [{ questionId: first.id, answer: "x" }],
    });
    expect(unknownCard.ok).toBe(false);

    const noId = await call(registrations, "taskfold.cards.questions.withdraw", { questionId: first.id });
    expect(noId.ok).toBe(false);
    expect(noId.error.message).toContain("id is required");

    const emptyAnswers = await call(registrations, "taskfold.cards.questions.answer", { id: card.id, answers: [] });
    expect(emptyAnswers.ok).toBe(false);
    expect(await store.get(card.id)).toEqual(before);
  });
});

describe("Gateway taskfold.projects.delivery.verify (card-90)", () => {
  it("returns repoRoot null / not-a-repository when the project has no default workspace", async () => {
    const store = createStore();
    const registrations = registerAll(store);
    await store.createProject({ id: "no-repo", name: "No repo" });

    const response = await call(registrations, "taskfold.projects.delivery.verify", { boardId: "no-repo" });

    expect(response.ok).toBe(true);
    expect(response.payload.report).toMatchObject({
      repoRoot: null,
      base: null,
      reason: "not-a-repository",
      results: [],
    });
    expect(typeof response.payload.report.computedAt).toBe("number");
  });

  it("answers an invalid boardId with a taskfold_error instead of throwing", async () => {
    const registrations = registerAll(createStore());
    const response = await call(registrations, "taskfold.projects.delivery.verify", { boardId: "Not A Board!" });
    expect(response.ok).toBe(false);
    expect(response.error).toMatchObject({ code: "taskfold_error" });
    expect(response.error.message).toContain("board id");
  });

  it("reports base and per-card state from the project's git repo: unmerged, then merged, with the cache in between", async () => {
    const store = createStore();
    const registrations = registerAll(store);
    const { repo, featureSha } = repoWithUnmergedFeature();
    await store.createProject({ id: "repo-project", name: "Repo project", defaultWorkspace: { kind: "dir", path: repo } });
    const card = await store.create({ title: "已提交待验收", boardId: "repo-project" });
    const todo = await store.create({ title: "还没开始", boardId: "repo-project" });
    const submitted = await store.requestCompletion(card.id, { evidence: [{ kind: "commit", sha: featureSha }] });
    expect(submitted.target).toBe("review");

    const first = await call(registrations, "taskfold.projects.delivery.verify", { boardId: "repo-project" });

    expect(first.ok).toBe(true);
    const report = first.payload.report;
    expect(report.repoRoot).toBe(repo);
    expect(report.base).toEqual({ ref: "main", sha: git(repo, "rev-parse", "main") });
    // 只核对完成 / 待验收的卡：todo 的那张不在结果里。
    expect(report.results.map((result: { cardId: string }) => result.cardId)).toEqual([card.id]);
    expect(report.results.map((result: { cardId: string }) => result.cardId)).not.toContain(todo.id);
    expect(report.results[0]).toMatchObject({
      state: "unmerged",
      staleEvidence: false,
      commits: [{ sha: featureSha, subject: "work on the thing", sources: ["evidence"], exists: true, inBase: false }],
    });

    // refs 与卡片 revision 都没变：同一份结果（进程内缓存）。
    const cached = await call(registrations, "taskfold.projects.delivery.verify", { boardId: "repo-project" });
    expect(cached.payload.report).toBe(report);

    git(repo, "merge", "-q", "--no-ff", "-m", "merge feature/x", "feature/x");
    const merged = await call(registrations, "taskfold.projects.delivery.verify", { boardId: "repo-project" });
    expect(merged.payload.report).not.toBe(report);
    expect(merged.payload.report.results[0]).toMatchObject({
      cardId: card.id,
      state: "merged",
      commits: [{ sha: featureSha, inBase: true }],
    });
  });

  it("rejects a restricted client whose allowed workspaces do not contain the project's repo", async () => {
    const store = createStore();
    const registrations = registerAll(store);
    const { repo } = repoWithUnmergedFeature();
    const allowed = makeTempDir("taskfold-gateway-allowed-");
    await store.createProject({ id: "outside", name: "Outside", defaultWorkspace: { kind: "dir", path: repo } });

    const restricted = await call(
      registrations,
      "taskfold.projects.delivery.verify",
      { boardId: "outside" },
      {
        client: { connect: { scopes: ["operator.read"] } },
        context: { getRuntimeConfig: () => ({ agents: { list: [{ id: "main", default: true, workspace: allowed }] } }) },
      },
    );
    expect(restricted.ok).toBe(false);
    expect(restricted.error.message).toContain("outside the caller's allowed workspaces");

    // 同一个客户端，仓库在允许的工作区里就放行。
    const inside = await call(
      registrations,
      "taskfold.projects.delivery.verify",
      { boardId: "outside" },
      {
        client: { connect: { scopes: ["operator.read"] } },
        context: { getRuntimeConfig: () => ({ agents: { list: [{ id: "main", default: true, workspace: repo }] } }) },
      },
    );
    expect(inside.ok).toBe(true);
    expect(inside.payload.report.repoRoot).toBe(repo);
  });
});
