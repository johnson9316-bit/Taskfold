import { describe, expect, it } from "vitest";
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
import { keyedStore } from "./helpers/memory-keyed-store.js";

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

