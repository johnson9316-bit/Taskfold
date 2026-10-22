// card-88：卡片结构化问题的 core 部分。覆盖 store 的 askQuestion / answerQuestions / withdrawQuestion、
// 写入信任门、预算裁剪、claim 门控，以及 card-questions.ts 对手改坏条目的只读规范化。
// 格式版本的惰性升级见 file-store-questions-format.test.ts，派发过滤见 dispatcher.test.ts。
import { describe, expect, it } from "vitest";
import type {
  PersistedTaskfoldAttachment,
  PersistedTaskfoldBoard,
  PersistedTaskfoldCard,
  PersistedTaskfoldMilestone,
  PersistedTaskfoldNotificationSubscription,
  PersistedTaskfoldProjectDocument,
} from "@taskfold/core/persistence-types.js";
import type { TaskfoldCard, TaskfoldMetadata, TaskfoldQuestion } from "@taskfold/core/contract/index.js";
import { TASKFOLD_QUESTION_STATUSES } from "@taskfold/core/contract/index.js";
import {
  capCardQuestions,
  cardQuestions,
  hasOpenQuestions,
  MAX_CARD_QUESTIONS,
  MAX_OPEN_CARD_QUESTIONS,
  MAX_OPEN_QUESTION_BYTES,
  MAX_QUESTION_ANSWER_LENGTH,
  MAX_QUESTION_TEXT_LENGTH,
  openQuestionBytes,
  openQuestions,
  parseTaskfoldQuestion,
} from "@taskfold/core/card-questions.js";
import { MAX_CARD_METADATA_BYTES } from "@taskfold/core/store-constants.js";
import { trimMetadataToBudget } from "@taskfold/core/store-normalizers.js";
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function freshCard(store: TaskfoldStore, title = "带问题的卡"): Promise<TaskfoldCard> {
  return await store.create({ title });
}

async function questionsOf(store: TaskfoldStore, id: string): Promise<TaskfoldQuestion[]> {
  return (await store.get(id))?.metadata?.questions ?? [];
}

/** 造一条结构完整的问题；测试按需覆盖字段（用于直接喂给纯函数）。 */
function question(overrides: Partial<TaskfoldQuestion> = {}): TaskfoldQuestion {
  return { id: "q-1", text: "用哪个方案？", status: "open", askedAt: 1_700_000_000_000, ...overrides };
}

describe("askQuestion", () => {
  it("记下一条 open 问题，返回的 question 与卡上存的一致", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const before = Date.now();

    const result = await store.askQuestion(card.id, { text: "  用 Redis 还是内存缓存？ ", askedBy: "agent-1" });

    expect(result.question).toMatchObject({
      text: "用 Redis 还是内存缓存？",
      status: "open",
      askedBy: "agent-1",
    });
    expect(result.question.id).toMatch(UUID);
    expect(result.question.askedAt).toBeGreaterThanOrEqual(before);
    expect(result.question.askedAt).toBeLessThanOrEqual(Date.now());
    expect(result.question.answer).toBeUndefined();
    expect(result.card.metadata?.questions).toEqual([result.question]);
    expect(await questionsOf(store, card.id)).toEqual([result.question]);
    expect(result.card.revision).toBeGreaterThan(card.revision);
  });

  it("askedBy 可省略；多次提问按先后追加，id 各不相同", async () => {
    const store = createStore();
    const card = await freshCard(store);

    const first = await store.askQuestion(card.id, { text: "第一问" });
    const second = await store.askQuestion(card.id, { text: "第二问" });

    expect(first.question).not.toHaveProperty("askedBy");
    expect(first.question.id).not.toBe(second.question.id);
    expect((await questionsOf(store, card.id)).map((entry) => entry.text)).toEqual(["第一问", "第二问"]);
  });

  it.each([
    ["空串", ""],
    ["纯空白", "   \n\t "],
    ["缺失", undefined],
    ["非字符串", 42],
  ])("文本为%s被拒绝，卡不被改动", async (_label, text) => {
    const store = createStore();
    const card = await freshCard(store);

    await expect(store.askQuestion(card.id, { text })).rejects.toThrow("question text is required");

    expect(await store.get(card.id)).toEqual(card);
  });

  it("文本恰好 1000 字可以，1001 字被拒绝", async () => {
    const store = createStore();
    const card = await freshCard(store);

    const ok = await store.askQuestion(card.id, { text: "问".repeat(MAX_QUESTION_TEXT_LENGTH) });
    expect(ok.question.text).toHaveLength(MAX_QUESTION_TEXT_LENGTH);

    await expect(store.askQuestion(card.id, { text: "问".repeat(MAX_QUESTION_TEXT_LENGTH + 1) })).rejects.toThrow(
      /1000 characters or fewer/,
    );
    expect(await questionsOf(store, card.id)).toHaveLength(1);
  });

  it("askedBy 超过 120 字被拒绝；卡不存在被拒绝", async () => {
    const store = createStore();
    const card = await freshCard(store);

    await expect(store.askQuestion(card.id, { text: "问", askedBy: "a".repeat(121) })).rejects.toThrow(
      /askedBy must be 120 characters or fewer/,
    );
    await expect(store.askQuestion("no-such-card", { text: "问" })).rejects.toThrow("card not found");
    expect(await questionsOf(store, card.id)).toEqual([]);
  });

  it("提问不受 claim 约束：有人认领的卡上不带 token 也能提问，claim 不受影响", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const claimed = await store.claim(card.id, { ownerId: "worker", ttlSeconds: 60 });

    await store.askQuestion(card.id, { text: "做到一半要确认", askedBy: "worker" });

    const after = await store.get(card.id);
    expect(after?.metadata?.claim).toMatchObject({ ownerId: "worker", token: claimed.token });
    expect(after?.metadata?.questions).toHaveLength(1);
  });
});

describe("answerQuestions", () => {
  it("一次回答多条问题，没被点名的问题保持 open", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const q1 = (await store.askQuestion(card.id, { text: "一" })).question;
    const q2 = (await store.askQuestion(card.id, { text: "二" })).question;
    const q3 = (await store.askQuestion(card.id, { text: "三" })).question;
    const before = Date.now();

    const answered = await store.answerQuestions(card.id, {
      answers: [
        { questionId: q1.id, answer: "  选 A  " },
        { questionId: q2.id, answer: "选 B" },
      ],
      answeredBy: "john",
    });

    const [a1, a2, a3] = answered.metadata!.questions!;
    expect(a1).toMatchObject({ id: q1.id, text: "一", status: "answered", answer: "选 A", answeredBy: "john" });
    expect(a2).toMatchObject({ id: q2.id, status: "answered", answer: "选 B", answeredBy: "john" });
    expect(a1!.answeredAt).toBeGreaterThanOrEqual(before);
    expect(a1!.askedAt).toBe(q1.askedAt);
    expect(a3).toEqual(q3);
    expect(await questionsOf(store, card.id)).toEqual(answered.metadata!.questions);
    expect(hasOpenQuestions((await store.get(card.id))!)).toBe(true);
  });

  it("answeredBy 可省略", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const q = (await store.askQuestion(card.id, { text: "一" })).question;

    const answered = await store.answerQuestions(card.id, { answers: [{ questionId: q.id, answer: "好" }] });

    expect(answered.metadata!.questions![0]).not.toHaveProperty("answeredBy");
    expect(hasOpenQuestions(answered)).toBe(false);
  });

  describe("整体拒绝：一条都不写", () => {
    /** 卡上有 answered / withdrawn / 两条 open 问题。 */
    async function mixedCard() {
      const store = createStore();
      const card = await freshCard(store);
      const answered = (await store.askQuestion(card.id, { text: "已答" })).question;
      const withdrawn = (await store.askQuestion(card.id, { text: "已撤回" })).question;
      const open1 = (await store.askQuestion(card.id, { text: "待答一" })).question;
      const open2 = (await store.askQuestion(card.id, { text: "待答二" })).question;
      await store.answerQuestions(card.id, { answers: [{ questionId: answered.id, answer: "答过了" }] });
      await store.withdrawQuestion(card.id, { questionId: withdrawn.id });
      const snapshot = (await store.get(card.id))!;
      return { store, card, answered, withdrawn, open1, open2, snapshot };
    }

    it("批里含已答问题：拒绝，合法的那条也不生效", async () => {
      const { store, card, answered, open1, snapshot } = await mixedCard();

      await expect(
        store.answerQuestions(card.id, {
          answers: [
            { questionId: open1.id, answer: "不该落盘" },
            { questionId: answered.id, answer: "再答一次" },
          ],
        }),
      ).rejects.toThrow(`question is already answered: ${answered.id}`);

      expect(await store.get(card.id)).toEqual(snapshot);
    });

    it("批里含已撤回问题：拒绝，合法的那条也不生效", async () => {
      const { store, card, withdrawn, open1, snapshot } = await mixedCard();

      await expect(
        store.answerQuestions(card.id, {
          answers: [
            { questionId: withdrawn.id, answer: "回答已撤回的问题" },
            { questionId: open1.id, answer: "不该落盘" },
          ],
        }),
      ).rejects.toThrow(`question is already withdrawn: ${withdrawn.id}`);

      expect(await store.get(card.id)).toEqual(snapshot);
    });

    it("批里含不存在的问题 id：拒绝，合法的那条也不生效", async () => {
      const { store, card, open1, snapshot } = await mixedCard();

      await expect(
        store.answerQuestions(card.id, {
          answers: [
            { questionId: open1.id, answer: "不该落盘" },
            { questionId: "no-such-question", answer: "x" },
          ],
        }),
      ).rejects.toThrow("question not found on this card: no-such-question");

      expect(await store.get(card.id)).toEqual(snapshot);
    });

    it("别的卡上的问题 id 同样视为不存在", async () => {
      const { store, card, snapshot } = await mixedCard();
      const other = await freshCard(store, "另一张卡");
      const foreign = (await store.askQuestion(other.id, { text: "别处的问题" })).question;

      await expect(
        store.answerQuestions(card.id, { answers: [{ questionId: foreign.id, answer: "x" }] }),
      ).rejects.toThrow(/question not found/);

      expect(await store.get(card.id)).toEqual(snapshot);
      expect(await questionsOf(store, other.id)).toEqual([foreign]);
    });
  });

  it.each([
    ["answers 缺失", undefined],
    ["answers 为空数组", []],
    ["answers 不是数组", "好"],
  ])("%s：被拒绝", async (_label, answers) => {
    const store = createStore();
    const card = await freshCard(store);
    await store.askQuestion(card.id, { text: "一" });
    const snapshot = (await store.get(card.id))!;

    await expect(store.answerQuestions(card.id, { answers })).rejects.toThrow(/non-empty array/);

    expect(await store.get(card.id)).toEqual(snapshot);
  });

  it.each([
    ["回答为空串", (id: string) => ({ questionId: id, answer: "" })],
    ["回答纯空白", (id: string) => ({ questionId: id, answer: "  \n " })],
    ["缺 answer", (id: string) => ({ questionId: id })],
    ["缺 questionId", () => ({ answer: "好" })],
    ["条目不是对象", () => "好"],
  ])("空回答 / 残缺条目（%s）被拒绝，卡不被改动", async (_label, entry) => {
    const store = createStore();
    const card = await freshCard(store);
    const q = (await store.askQuestion(card.id, { text: "一" })).question;
    const snapshot = (await store.get(card.id))!;

    await expect(store.answerQuestions(card.id, { answers: [entry(q.id)] })).rejects.toThrow(
      "each answer needs a questionId and a non-empty answer",
    );

    expect(await store.get(card.id)).toEqual(snapshot);
  });

  it("回答超过 2000 字被拒绝；恰好 2000 字可以", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const q1 = (await store.askQuestion(card.id, { text: "一" })).question;
    const q2 = (await store.askQuestion(card.id, { text: "二" })).question;

    await expect(
      store.answerQuestions(card.id, {
        answers: [{ questionId: q1.id, answer: "答".repeat(MAX_QUESTION_ANSWER_LENGTH + 1) }],
      }),
    ).rejects.toThrow(/2000 characters or fewer/);
    expect(await questionsOf(store, card.id)).toEqual([q1, q2]);

    const answered = await store.answerQuestions(card.id, {
      answers: [{ questionId: q1.id, answer: "答".repeat(MAX_QUESTION_ANSWER_LENGTH) }],
    });
    expect(answered.metadata!.questions![0]!.answer).toHaveLength(MAX_QUESTION_ANSWER_LENGTH);
  });

  it("回答完不再有 open 问题", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const q = (await store.askQuestion(card.id, { text: "一" })).question;
    await store.answerQuestions(card.id, { answers: [{ questionId: q.id, answer: "好" }] });

    const after = (await store.get(card.id))!;
    expect(openQuestions(after)).toEqual([]);
    expect(hasOpenQuestions(after)).toBe(false);
  });
});

describe("withdrawQuestion", () => {
  it("把 open 问题改成 withdrawn 并带 withdrawnAt，其余字段不变", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const kept = (await store.askQuestion(card.id, { text: "留着", askedBy: "agent" })).question;
    const dropped = (await store.askQuestion(card.id, { text: "不用了", askedBy: "agent" })).question;
    const before = Date.now();

    const result = await store.withdrawQuestion(card.id, { questionId: dropped.id });

    const [first, second] = result.metadata!.questions!;
    expect(first).toEqual(kept);
    expect(second).toMatchObject({
      id: dropped.id,
      text: "不用了",
      askedAt: dropped.askedAt,
      askedBy: "agent",
      status: "withdrawn",
    });
    expect(second!.withdrawnAt).toBeGreaterThanOrEqual(before);
    expect(second).not.toHaveProperty("answer");
    expect(await questionsOf(store, card.id)).toEqual(result.metadata!.questions);
  });

  it("撤回已答 / 已撤回 / 不存在的问题被拒绝，卡不被改动", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const answered = (await store.askQuestion(card.id, { text: "已答" })).question;
    const withdrawn = (await store.askQuestion(card.id, { text: "已撤回" })).question;
    await store.answerQuestions(card.id, { answers: [{ questionId: answered.id, answer: "好" }] });
    await store.withdrawQuestion(card.id, { questionId: withdrawn.id });
    const snapshot = (await store.get(card.id))!;

    await expect(store.withdrawQuestion(card.id, { questionId: answered.id })).rejects.toThrow(
      `question is already answered: ${answered.id}`,
    );
    await expect(store.withdrawQuestion(card.id, { questionId: withdrawn.id })).rejects.toThrow(
      `question is already withdrawn: ${withdrawn.id}`,
    );
    await expect(store.withdrawQuestion(card.id, { questionId: "nope" })).rejects.toThrow(
      "question not found on this card: nope",
    );
    await expect(store.withdrawQuestion(card.id, {})).rejects.toThrow("questionId is required");

    expect(await store.get(card.id)).toEqual(snapshot);
  });

  it("撤回后不再算未答：可以 claim", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const q = (await store.askQuestion(card.id, { text: "要问吗" })).question;
    await expect(store.claim(card.id, { ownerId: "worker" })).rejects.toThrow("unanswered questions");

    await store.withdrawQuestion(card.id, { questionId: q.id });

    await expect(store.claim(card.id, { ownerId: "worker" })).resolves.toMatchObject({ token: expect.any(String) });
  });
});

describe("未答问题上限", () => {
  it(`未答最多 ${MAX_OPEN_CARD_QUESTIONS} 条，第 6 条被拒绝且不落盘`, async () => {
    const store = createStore();
    const card = await freshCard(store);
    const asked: TaskfoldQuestion[] = [];
    for (let index = 1; index <= MAX_OPEN_CARD_QUESTIONS; index += 1) {
      asked.push((await store.askQuestion(card.id, { text: `问题 ${index}` })).question);
    }

    await expect(store.askQuestion(card.id, { text: "问题 6" })).rejects.toThrow(
      /already has 5 unanswered questions/,
    );

    expect(await questionsOf(store, card.id)).toEqual(asked);
  });

  it("回答或撤回会腾出名额；已答 / 已撤回的问题不占未答名额", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const asked: TaskfoldQuestion[] = [];
    for (let index = 1; index <= MAX_OPEN_CARD_QUESTIONS; index += 1) {
      asked.push((await store.askQuestion(card.id, { text: `问题 ${index}` })).question);
    }

    await store.answerQuestions(card.id, { answers: [{ questionId: asked[0]!.id, answer: "好" }] });
    await expect(store.askQuestion(card.id, { text: "问题 6" })).resolves.toBeTruthy();
    await expect(store.askQuestion(card.id, { text: "问题 7" })).rejects.toThrow(/unanswered questions/);

    await store.withdrawQuestion(card.id, { questionId: asked[1]!.id });
    await expect(store.askQuestion(card.id, { text: "问题 7" })).resolves.toBeTruthy();

    const all = await questionsOf(store, card.id);
    expect(all).toHaveLength(7);
    expect(all.filter((entry) => entry.status === "open")).toHaveLength(MAX_OPEN_CARD_QUESTIONS);
  });

  it("未答问题合计超过 8KB 被拒绝（接近 1000 字的中文问题）", async () => {
    const store = createStore();
    const card = await freshCard(store);
    // 中文 3 字节/字，一条约 3KB：两条约 6KB 还在上限内，第三条越过 8KB。
    const text = (label: string) => `${label}${"问".repeat(MAX_QUESTION_TEXT_LENGTH - label.length)}`;
    await store.askQuestion(card.id, { text: text("甲") });
    await store.askQuestion(card.id, { text: text("乙") });
    expect(openQuestionBytes(await questionsOf(store, card.id))).toBeLessThanOrEqual(MAX_OPEN_QUESTION_BYTES);

    await expect(store.askQuestion(card.id, { text: text("丙") })).rejects.toThrow(
      /unanswered questions on this card are too long/,
    );

    const stored = await questionsOf(store, card.id);
    expect(stored.map((entry) => entry.text[0])).toEqual(["甲", "乙"]);
  });

  it("8KB 只数未答问题：答完之后可以继续问大问题", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const big = "问".repeat(MAX_QUESTION_TEXT_LENGTH);
    const first = (await store.askQuestion(card.id, { text: `甲${big.slice(1)}` })).question;
    const second = (await store.askQuestion(card.id, { text: `乙${big.slice(1)}` })).question;
    await expect(store.askQuestion(card.id, { text: `丙${big.slice(1)}` })).rejects.toThrow(/too long/);

    await store.answerQuestions(card.id, {
      answers: [
        { questionId: first.id, answer: "好" },
        { questionId: second.id, answer: "好" },
      ],
    });

    await expect(store.askQuestion(card.id, { text: `丙${big.slice(1)}` })).resolves.toBeTruthy();
  });
});

describe("写入信任门：只有 ask / answer / withdraw 能改问题", () => {
  const forged = (overrides: Partial<TaskfoldQuestion> = {}): TaskfoldQuestion => ({
    id: "forged-1",
    text: "伪造的问题",
    status: "open",
    askedAt: Date.now(),
    ...overrides,
  });

  it("通用 update 带 metadata.questions 被忽略：没有问题的卡不会凭空长出问题", async () => {
    const store = createStore();
    const card = await freshCard(store);

    const updated = await store.update(card.id, {
      metadata: { ...card.metadata, questions: [forged()] },
    });

    expect(updated.metadata?.questions).toBeUndefined();
    expect(await questionsOf(store, card.id)).toEqual([]);
    expect(hasOpenQuestions(updated)).toBe(false);
  });

  it("通用 update 改写 / 清空 / 追加已有问题都无效", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const open = (await store.askQuestion(card.id, { text: "真问题" })).question;
    const existing = (await store.get(card.id))!;

    // 伪造「已答」：把自己的 open 问题改成 answered 想绕过 claim 门
    const answeredForgery = await store.update(card.id, {
      metadata: {
        ...existing.metadata,
        questions: [{ ...open, status: "answered", answer: "自己答自己", answeredAt: Date.now() }],
      },
    });
    expect(answeredForgery.metadata?.questions).toEqual([open]);

    // 清空
    const cleared = await store.update(card.id, { metadata: { ...existing.metadata, questions: [] } });
    expect(cleared.metadata?.questions).toEqual([open]);

    // 显式 undefined
    const undefinedized = await store.update(card.id, {
      metadata: { ...existing.metadata, questions: undefined },
    });
    expect(undefinedized.metadata?.questions).toEqual([open]);

    // 追加
    const appended = await store.update(card.id, {
      metadata: { ...existing.metadata, questions: [open, forged()] },
    });
    expect(appended.metadata?.questions).toEqual([open]);

    expect(await questionsOf(store, card.id)).toEqual([open]);
    await expect(store.claim(card.id, { ownerId: "worker" })).rejects.toThrow("unanswered questions");
  });

  it("只带 questions 的最小 metadata 补丁同样被忽略，其余 metadata 不受影响", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const { question: open } = await store.askQuestion(card.id, { text: "真问题" });

    const updated = await store.update(card.id, { metadata: { questions: [] } as TaskfoldMetadata });

    expect(updated.metadata?.questions).toEqual([open]);
  });

  it("创建卡时 metadata.questions 被忽略", async () => {
    const store = createStore();

    const card = await store.create({ title: "新卡", metadata: { questions: [forged()] } as TaskfoldMetadata });

    expect(card.metadata?.questions).toBeUndefined();
    expect(await questionsOf(store, card.id)).toEqual([]);
  });

  it("block() / addProof() / unblock() 这类展开旧 metadata 的写入后问题仍在", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const answered = (await store.askQuestion(card.id, { text: "已答的" })).question;
    await store.askQuestion(card.id, { text: "待答的" });
    await store.answerQuestions(card.id, { answers: [{ questionId: answered.id, answer: "好" }] });
    const expected = await questionsOf(store, card.id);
    expect(expected.map((entry) => entry.status)).toEqual(["answered", "open"]);

    const blocked = await store.block(card.id, { reason: "等外部依赖" });
    expect(blocked.metadata?.blocked).toBeDefined();
    expect(blocked.metadata?.questions).toEqual(expected);

    const proved = await store.addProof(card.id, { status: "passed", label: "typecheck" });
    expect(proved.metadata?.proof).toHaveLength(1);
    expect(proved.metadata?.questions).toEqual(expected);

    const unblocked = await store.unblock(card.id);
    expect(unblocked.metadata?.questions).toEqual(expected);

    const retitled = await store.update(card.id, { title: "换个标题" });
    expect(retitled.metadata?.questions).toEqual(expected);

    expect(await questionsOf(store, card.id)).toEqual(expected);
  });

  it("并发提问靠 revision CAS 重试，不会互相覆盖", async () => {
    const store = createStore();
    const card = await freshCard(store);

    const results = await Promise.all(
      ["甲", "乙", "丙", "丁"].map(async (text) => await store.askQuestion(card.id, { text })),
    );

    const stored = await questionsOf(store, card.id);
    expect(stored.map((entry) => entry.id).toSorted()).toEqual(results.map((entry) => entry.question.id).toSorted());
  });
});

describe("预算裁剪与总数上限", () => {
  const ended = (index: number, extra: Partial<TaskfoldQuestion> = {}): TaskfoldQuestion => ({
    id: `ended-${index}`,
    text: `已结束 ${index}`,
    status: "answered",
    askedAt: 1_700_000_000_000 + index,
    answer: "答".repeat(10),
    answeredAt: 1_700_000_000_000 + index,
    ...extra,
  });

  const open = (index: number): TaskfoldQuestion => ({
    id: `open-${index}`,
    text: `未答 ${index}`,
    status: "open",
    askedAt: 1_700_000_000_000 + 100 + index,
  });

  const comments = (count: number, size: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: `comment-${index}`,
      body: "评".repeat(size),
      createdAt: 1_700_000_000_000 + index,
    }));

  const size = (metadata: TaskfoldMetadata) => Buffer.byteLength(JSON.stringify(metadata));

  describe("trimMetadataToBudget", () => {
    it("超过 24KB 时先丢最早的已结束问题，未答问题一条不丢", () => {
      // 每条已结束问题约 6KB（中文答案），4 条 + 2 条未答 ≈ 25KB，只需要丢最早的 1 条。
      const bigAnswer = "答".repeat(2000);
      // 最早的一条就是未答问题：被丢的必须是「最早的已结束问题」，而不是数组里的第一条
      const questions = [
        open(1),
        ended(1, { answer: bigAnswer }),
        ended(2, { answer: bigAnswer }),
        ended(3, { answer: bigAnswer }),
        open(2),
        ended(4, { answer: bigAnswer }),
      ];

      expect(size({ questions })).toBeGreaterThan(MAX_CARD_METADATA_BYTES);

      const trimmed = trimMetadataToBudget({ questions });

      const left = trimmed.questions!;
      expect(left.map((entry) => entry.id)).toEqual(["open-1", "ended-2", "ended-3", "open-2", "ended-4"]);
      expect(Buffer.byteLength(JSON.stringify(trimmed))).toBeLessThanOrEqual(MAX_CARD_METADATA_BYTES);
    });

    it("已结束问题按先后逐条丢，直到进预算；丢光之后才轮到更靠后的 comments", () => {
      const bigAnswer = "答".repeat(2000);
      const metadata: TaskfoldMetadata = {
        questions: [ended(1, { answer: bigAnswer }), ended(2, { answer: bigAnswer }), open(1), open(2)],
        // 约 22KB 的评论：单独不超预算，加上两条已结束问题（约 12KB）才超。
        comments: comments(22, 340),
      };

      expect(size({ comments: metadata.comments })).toBeLessThan(MAX_CARD_METADATA_BYTES);
      expect(size(metadata)).toBeGreaterThan(MAX_CARD_METADATA_BYTES);

      const trimmed = trimMetadataToBudget(metadata);

      expect(Buffer.byteLength(JSON.stringify(trimmed))).toBeLessThanOrEqual(MAX_CARD_METADATA_BYTES);
      expect(trimmed.questions!.map((entry) => entry.id)).toEqual(["open-1", "open-2"]);
      // 评论排在问题之后：问题丢完就已经进预算，评论全部保留。
      expect(trimmed.comments).toHaveLength(22);
    });

    it("排在问题之前的内容（workerLogs 等）先丢，已结束问题还在", () => {
      const bigAnswer = "答".repeat(2000);
      const questions = [ended(1, { answer: bigAnswer }), ended(2, { answer: bigAnswer }), open(1)];
      const workerLogs = Array.from({ length: 4 }, (_, index) => ({
        id: `log-${index}`,
        createdAt: 1_700_000_000_000 + index,
        message: "日".repeat(2000),
      }));

      expect(size({ questions })).toBeLessThan(MAX_CARD_METADATA_BYTES);
      expect(size({ questions, workerLogs } as TaskfoldMetadata)).toBeGreaterThan(MAX_CARD_METADATA_BYTES);

      const trimmed = trimMetadataToBudget({ questions, workerLogs } as TaskfoldMetadata);

      expect(Buffer.byteLength(JSON.stringify(trimmed))).toBeLessThanOrEqual(MAX_CARD_METADATA_BYTES);
      expect(trimmed.questions!.map((entry) => entry.id)).toEqual(["ended-1", "ended-2", "open-1"]);
      expect(trimmed.workerLogs?.length ?? 0).toBeLessThan(4);
    });

    it("已结束问题全丢光、其他内容还超预算：继续丢别的，未答问题始终保留", () => {
      const metadata: TaskfoldMetadata = {
        questions: [ended(1), ended(2), open(1), open(2), open(3)],
        comments: comments(40, 340),
      };

      expect(size({ comments: metadata.comments })).toBeGreaterThan(MAX_CARD_METADATA_BYTES);

      const trimmed = trimMetadataToBudget(metadata);

      expect(Buffer.byteLength(JSON.stringify(trimmed))).toBeLessThanOrEqual(MAX_CARD_METADATA_BYTES);
      expect(trimmed.questions).toEqual([open(1), open(2), open(3)]);
      expect(trimmed.comments!.length).toBeLessThan(40);
    });

    it("全是未答问题时 questions 不动", () => {
      const metadata: TaskfoldMetadata = {
        questions: [open(1), open(2)],
        comments: comments(40, 340),
      };

      expect(size(metadata)).toBeGreaterThan(MAX_CARD_METADATA_BYTES);

      expect(trimMetadataToBudget(metadata).questions).toEqual([open(1), open(2)]);
    });

    it("没超预算不裁剪", () => {
      const metadata: TaskfoldMetadata = { questions: [ended(1), open(1)] };

      expect(trimMetadataToBudget(metadata)).toEqual(metadata);
    });
  });

  it("经 store 写入：已答问题撑爆 24KB 时丢最早的已答问题，未答问题保留", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const answerFor = (label: string) => `${label}${"a".repeat(MAX_QUESTION_ANSWER_LENGTH - label.length)}`;
    const askedLabels: string[] = [];
    // 每批问 5 条再全部回答，每条回答约 2KB（ASCII）：三批共 15 条 ≈ 33KB，超过 24KB。
    for (let batch = 0; batch < 3; batch += 1) {
      const batchQuestions: TaskfoldQuestion[] = [];
      for (let index = 0; index < MAX_OPEN_CARD_QUESTIONS; index += 1) {
        const label = `b${batch}q${index}`;
        askedLabels.push(label);
        batchQuestions.push((await store.askQuestion(card.id, { text: `${label} ${"t".repeat(900)}` })).question);
      }
      await store.answerQuestions(card.id, {
        answers: batchQuestions.map((entry) => ({ questionId: entry.id, answer: answerFor(entry.text.split(" ")[0]!) })),
      });
    }
    const pending = (await store.askQuestion(card.id, { text: "还没人答的问题" })).question;

    const stored = (await store.get(card.id))!;
    const left = stored.metadata!.questions!;
    expect(Buffer.byteLength(JSON.stringify(stored.metadata))).toBeLessThanOrEqual(MAX_CARD_METADATA_BYTES);
    // 未答问题仍在，并且排在最后
    expect(left.at(-1)).toEqual(pending);
    // 留下的已答问题是「最近的那些」：标签按提问顺序，是 askedLabels 的一个后缀
    const keptLabels = left.slice(0, -1).map((entry) => entry.text.split(" ")[0]!);
    expect(keptLabels.length).toBeGreaterThan(0);
    expect(keptLabels.length).toBeLessThan(askedLabels.length);
    expect(keptLabels).toEqual(askedLabels.slice(askedLabels.length - keptLabels.length));
    expect(left.slice(0, -1).every((entry) => entry.status === "answered")).toBe(true);
  });

  describe("capCardQuestions：总数超过 20 条", () => {
    it("全是已结束问题：丢最早的，保留最近 20 条", () => {
      const questions = Array.from({ length: 25 }, (_, index) => ended(index));

      const capped = capCardQuestions(questions);

      expect(capped).toHaveLength(MAX_CARD_QUESTIONS);
      expect(capped.map((entry) => entry.id)).toEqual(questions.slice(5).map((entry) => entry.id));
    });

    it("夹着未答问题：未答问题一条不丢，只丢最早的已结束问题", () => {
      const questions = [
        open(1),
        ...Array.from({ length: 19 }, (_, index) => ended(index)),
        open(2),
        ended(100),
        ended(101, { status: "withdrawn", answer: undefined, answeredAt: undefined, withdrawnAt: 1 }),
      ];
      expect(questions).toHaveLength(23);

      const capped = capCardQuestions(questions);

      expect(capped).toHaveLength(MAX_CARD_QUESTIONS);
      expect(capped.filter((entry) => entry.status === "open").map((entry) => entry.id)).toEqual(["open-1", "open-2"]);
      // 丢掉的是最早的三条已结束问题 ended-0..ended-2
      expect(capped.map((entry) => entry.id)).not.toContain("ended-0");
      expect(capped.map((entry) => entry.id)).not.toContain("ended-2");
      expect(capped.map((entry) => entry.id)).toContain("ended-3");
      expect(capped.at(-1)!.id).toBe("ended-101");
      // 保持原有先后顺序
      expect(capped.map((entry) => entry.id)).toEqual(
        questions.filter((entry) => !["ended-0", "ended-1", "ended-2"].includes(entry.id)).map((entry) => entry.id),
      );
    });

    it("没有已结束问题可丢时原样返回（未答问题不被裁）", () => {
      const questions = Array.from({ length: 22 }, (_, index) => open(index));

      expect(capCardQuestions(questions)).toEqual(questions);
    });

    it("不超过 20 条不动，也不原地改输入", () => {
      const questions = Array.from({ length: MAX_CARD_QUESTIONS }, (_, index) => ended(index));
      const snapshot = structuredClone(questions);

      expect(capCardQuestions(questions)).toEqual(questions);
      capCardQuestions([...questions, ended(999)]);
      expect(questions).toEqual(snapshot);
    });
  });

  it("经 store 写入：问答超过 20 条时丢最早的已结束问题", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const ids: string[] = [];
    for (let index = 0; index < MAX_CARD_QUESTIONS + 3; index += 1) {
      const { question: asked } = await store.askQuestion(card.id, { text: `问题 ${index}` });
      ids.push(asked.id);
      await store.answerQuestions(card.id, { answers: [{ questionId: asked.id, answer: "好" }] });
    }
    const pending = (await store.askQuestion(card.id, { text: "未答" })).question;

    const stored = await questionsOf(store, card.id);

    expect(stored).toHaveLength(MAX_CARD_QUESTIONS);
    expect(stored.at(-1)).toEqual(pending);
    // 23 条已答 + 1 条未答 = 24，丢掉最早的 4 条已答
    expect(stored.slice(0, -1).map((entry) => entry.id)).toEqual(ids.slice(4));
  });
});

describe("claim 门控：有未答问题的卡不能被认领", () => {
  it("claim() 被拒绝，回答后可以 claim", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const q = (await store.askQuestion(card.id, { text: "先确认这个" })).question;

    await expect(store.claim(card.id, { ownerId: "worker", ttlSeconds: 60 })).rejects.toThrow(
      /unanswered questions/,
    );
    const refused = (await store.get(card.id))!;
    expect(refused.metadata?.claim).toBeUndefined();

    await store.answerQuestions(card.id, { answers: [{ questionId: q.id, answer: "按 A 做" }] });

    const claimed = await store.claim(card.id, { ownerId: "worker", ttlSeconds: 60 });
    expect(claimed.card.metadata?.claim).toMatchObject({ ownerId: "worker", token: claimed.token });
    // 回答不会随认领消失：agent 之后还要读它
    expect(claimed.card.metadata?.questions).toMatchObject([{ id: q.id, status: "answered", answer: "按 A 做" }]);
  });

  it("只要还剩一条未答就继续拒绝", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const q1 = (await store.askQuestion(card.id, { text: "一" })).question;
    await store.askQuestion(card.id, { text: "二" });
    await store.answerQuestions(card.id, { answers: [{ questionId: q1.id, answer: "好" }] });

    await expect(store.claim(card.id, { ownerId: "worker" })).rejects.toThrow("card has unanswered questions");
  });

  it("claimExecution() 同样被拒绝，回答后可以", async () => {
    const store = createStore();
    const card = await freshCard(store);
    const q = (await store.askQuestion(card.id, { text: "先确认这个" })).question;
    const asked = (await store.get(card.id))!;

    await expect(
      store.claimExecution(card.id, { ownerId: "owner-a", expectedRevision: asked.revision }),
    ).rejects.toThrow(/unanswered questions/);
    expect((await store.get(card.id))?.metadata?.claim).toBeUndefined();

    const answered = await store.answerQuestions(card.id, { answers: [{ questionId: q.id, answer: "好" }] });
    const claimed = await store.claimExecution(card.id, { ownerId: "owner-a", expectedRevision: answered.revision });

    expect(claimed.card.metadata?.claim).toMatchObject({ ownerId: "owner-a", token: claimed.token });
  });

  it("没有问题的卡不受影响", async () => {
    const store = createStore();
    const card = await freshCard(store);

    await expect(store.claim(card.id, { ownerId: "worker" })).resolves.toMatchObject({ token: expect.any(String) });
  });

  it("已被认领的卡再提问后，别人重复认领得到的是 already claimed", async () => {
    const store = createStore();
    const card = await freshCard(store);
    await store.claim(card.id, { ownerId: "worker", ttlSeconds: 60 });
    await store.askQuestion(card.id, { text: "做到一半要确认" });

    await expect(store.claim(card.id, { ownerId: "other", ttlSeconds: 60 })).rejects.toThrow(
      "card already claimed by worker",
    );
  });
});

describe("cardQuestions：过滤与规范化手改坏的条目", () => {
  const cardWith = (questions: unknown): Pick<TaskfoldCard, "metadata"> => ({
    metadata: { questions } as TaskfoldMetadata,
  });
  const base = { id: "q", text: "问", askedAt: 1_700_000_000_000 };

  it("缺 id / 缺 text / 缺 askedAt / 超长 / 纯空白的条目被跳过，好条目原样保留", () => {
    const good = { ...base, id: "good", status: "open" };
    const parsed = cardQuestions(
      cardWith([
        { text: "缺 id", status: "open", askedAt: 1 },
        { id: "no-text", status: "open", askedAt: 1 },
        { id: "blank-text", text: "   ", status: "open", askedAt: 1 },
        { id: "no-asked-at", text: "缺时间", status: "open" },
        { id: "bad-asked-at", text: "时间不是正数", status: "open", askedAt: -5 },
        { id: "nan-asked-at", text: "时间是字符串", status: "open", askedAt: "yesterday" },
        { id: "long-text", text: "问".repeat(MAX_QUESTION_TEXT_LENGTH + 1), status: "open", askedAt: 1 },
        { id: "x".repeat(201), text: "id 太长", status: "open", askedAt: 1 },
        null,
        "字符串",
        42,
        ["数组"],
        good,
      ]),
    );

    expect(parsed).toEqual([good]);
  });

  it("status 缺失或未知按 open 处理", () => {
    const parsed = cardQuestions(
      cardWith([
        { ...base, id: "no-status" },
        { ...base, id: "weird", status: "pending" },
        { ...base, id: "non-string", status: 7 },
      ]),
    );

    expect(parsed.map((entry) => [entry.id, entry.status])).toEqual([
      ["no-status", "open"],
      ["weird", "open"],
      ["non-string", "open"],
    ]);
    expect(hasOpenQuestions(cardWith([{ ...base, status: "weird" }]))).toBe(true);
  });

  it("answered 但没有（有效）回答的降级为 open，且不带回答字段", () => {
    const parsed = cardQuestions(
      cardWith([
        { ...base, id: "no-answer", status: "answered", answeredAt: 5 },
        { ...base, id: "blank-answer", status: "answered", answer: "   ", answeredAt: 5 },
        { ...base, id: "answer-too-long", status: "answered", answer: "答".repeat(MAX_QUESTION_ANSWER_LENGTH + 1) },
      ]),
    );

    expect(parsed.map((entry) => entry.status)).toEqual(["open", "open", "open"]);
    for (const entry of parsed) {
      expect(entry.answer).toBeUndefined();
      expect(entry.answeredAt).toBeUndefined();
    }
  });

  it("answered 有回答但缺 answeredAt：用提问时间补；withdrawn 缺 withdrawnAt 同理", () => {
    const parsed = cardQuestions(
      cardWith([
        { ...base, id: "a", status: "answered", answer: "好", answeredBy: "john" },
        { ...base, id: "w", status: "withdrawn" },
      ]),
    );

    expect(parsed).toEqual([
      { ...base, id: "a", status: "answered", answer: "好", answeredAt: base.askedAt, answeredBy: "john" },
      { ...base, id: "w", status: "withdrawn", withdrawnAt: base.askedAt },
    ]);
  });

  it("文本去首尾空白；askedBy / answeredBy 超长或空白时省略；非答复状态不带回答字段", () => {
    const parsed = cardQuestions(
      cardWith([
        { ...base, id: "trim", text: "  问  ", status: "open", askedBy: "   ", answer: "漏进来的回答", answeredAt: 9 },
        { ...base, id: "long-actor", status: "open", askedBy: "a".repeat(121) },
      ]),
    );

    expect(parsed[0]).toEqual({ ...base, id: "trim", text: "问", status: "open" });
    expect(parsed[1]).not.toHaveProperty("askedBy");
  });

  it("metadata 缺失 / questions 不是数组：返回空数组，不抛", () => {
    expect(cardQuestions({})).toEqual([]);
    expect(cardQuestions({ metadata: {} })).toEqual([]);
    expect(cardQuestions(cardWith("手改成了字符串"))).toEqual([]);
    expect(cardQuestions(cardWith({ id: "q" }))).toEqual([]);
    expect(openQuestions({})).toEqual([]);
    expect(hasOpenQuestions({})).toBe(false);
  });

  it("保持原有先后顺序；openQuestions / hasOpenQuestions 只看 open", () => {
    const card = cardWith([
      { ...base, id: "1", status: "answered", answer: "好" },
      { ...base, id: "2", status: "open" },
      { ...base, id: "3", status: "withdrawn" },
      { ...base, id: "4", status: "open" },
    ]);

    expect(cardQuestions(card).map((entry) => entry.id)).toEqual(["1", "2", "3", "4"]);
    expect(openQuestions(card).map((entry) => entry.id)).toEqual(["2", "4"]);
    expect(hasOpenQuestions(card)).toBe(true);
    expect(hasOpenQuestions(cardWith([{ ...base, status: "withdrawn" }]))).toBe(false);
  });

  it("手改坏的 open 条目不会让卡被锁死：被跳过的条目不算未答", async () => {
    const store = createStore();
    const card = await freshCard(store);
    expect(hasOpenQuestions(cardWith([{ text: "缺 id", status: "open", askedAt: 1 }]))).toBe(false);
    await expect(store.claim(card.id, { ownerId: "worker" })).resolves.toBeTruthy();
  });

  it("parseTaskfoldQuestion：对象之外一律 null；问题状态枚举与契约一致", () => {
    expect(parseTaskfoldQuestion(undefined)).toBeNull();
    expect(parseTaskfoldQuestion(null)).toBeNull();
    expect(parseTaskfoldQuestion("q")).toBeNull();
    expect(parseTaskfoldQuestion([])).toBeNull();
    expect([...TASKFOLD_QUESTION_STATUSES]).toEqual(["open", "answered", "withdrawn"]);
    expect(parseTaskfoldQuestion(question())).toEqual(question());
  });
});
