// 卡片上的结构化问题（card-88）：`--json` 视图与 `wait` 的轮询。命令本身在 cli.ts 里注册。
import { cardQuestions } from "@taskfold/core/card-questions.js";
import type { TaskfoldCard, TaskfoldQuestion } from "@taskfold/core/contract/index.js";
import type { TaskfoldProjectStore } from "@taskfold/core/store-projects.js";
import { isoTime, pickById, SHORT_ID_LENGTH, type CardDisplayIds } from "./cards.js";
import { TaskfoldCliError } from "./errors.js";

/** 问题在 `--json` 里的形状（`question` / `question-list` / `question-wait` 输出的每一项）。 */
export type TaskfoldCliQuestion = {
  id: string;
  shortId: string;
  cardId: string;
  displayId: string | null;
  text: string;
  status: TaskfoldQuestion["status"];
  askedAt: string;
  askedBy: string | null;
  answer: string | null;
  answeredAt: string | null;
  answeredBy: string | null;
  withdrawnAt: string | null;
};

export function toQuestionView(
  card: TaskfoldCard,
  question: TaskfoldQuestion,
  displayIds: CardDisplayIds,
): TaskfoldCliQuestion {
  return {
    id: question.id,
    shortId: question.id.slice(0, SHORT_ID_LENGTH),
    cardId: card.id,
    displayId: displayIds.get(card.id) ?? card.displayId ?? null,
    text: question.text,
    status: question.status,
    askedAt: isoTime(question.askedAt),
    askedBy: question.askedBy ?? null,
    answer: question.answer ?? null,
    answeredAt: question.answeredAt === undefined ? null : isoTime(question.answeredAt),
    answeredBy: question.answeredBy ?? null,
    withdrawnAt: question.withdrawnAt === undefined ? null : isoTime(question.withdrawnAt),
  };
}

export function toQuestionViews(card: TaskfoldCard, displayIds: CardDisplayIds): TaskfoldCliQuestion[] {
  return cardQuestions(card).map((question) => toQuestionView(card, question, displayIds));
}

/** 按完整 id 或唯一前缀在卡上找一条问题；不存在 NOT_FOUND，前缀命中多条 AMBIGUOUS。 */
export function pickQuestion(card: TaskfoldCard, idOrPrefix: string): TaskfoldQuestion {
  return pickById(cardQuestions(card), idOrPrefix, "question");
}

/**
 * 没给 `--question` 时要回答哪一条：卡上恰好一条未答问题就是它；没有未答问题 REJECTED，
 * 多条时 AMBIGUOUS（列出候选，让调用方带上 `--question`）。
 */
export function pickOnlyOpenQuestion(card: TaskfoldCard): TaskfoldQuestion {
  const open = cardQuestions(card).filter((question) => question.status === "open");
  if (open.length === 1) {
    return open[0]!;
  }
  if (open.length === 0) {
    throw new TaskfoldCliError("REJECTED", "this card has no unanswered questions.", { cardId: card.id });
  }
  throw new TaskfoldCliError("AMBIGUOUS", "this card has several unanswered questions; pass --question <id>.", {
    cardId: card.id,
    matches: open.map((question) => question.id),
  });
}

export type QuestionWaitResult = { card: TaskfoldCard; questions: TaskfoldQuestion[]; waitedMs: number };

/**
 * 轮询卡片，直到要等的问题都不再是 `open`（已答或被撤回）。只调用 `store.get()`：不拿锁、不写盘，
 * 等待期间别的进程照常读写这张卡。`questionIds` 为空时等开始时卡上的全部未答问题；一条都没有就
 * 立即返回最近答复的那条（agent 先 `ask`、人答完之后才 `wait` 也拿得到回答），连答过的都没有就返回
 * 空列表。超时抛 TIMEOUT，卡被删掉抛 NOT_FOUND。
 */
export async function waitForQuestions(
  store: TaskfoldProjectStore,
  cardId: string,
  questionIds: readonly string[],
  options: {
    timeoutMs: number;
    intervalMs: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<QuestionWaitResult> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const startedAt = now();
  let targets = [...questionIds];
  for (;;) {
    const card = await store.get(cardId);
    if (!card) {
      throw new TaskfoldCliError("NOT_FOUND", `card not found: ${cardId}`, { id: cardId });
    }
    const questions = cardQuestions(card);
    if (targets.length === 0) {
      targets = questions.filter((question) => question.status === "open").map((question) => question.id);
      if (targets.length === 0) {
        const latest = questions
          .filter((question) => question.status === "answered")
          .toSorted((left, right) => (right.answeredAt ?? 0) - (left.answeredAt ?? 0))[0];
        return { card, questions: latest ? [latest] : [], waitedMs: now() - startedAt };
      }
    }
    const waited = questions.filter((question) => targets.includes(question.id));
    const waitedMs = now() - startedAt;
    if (waited.every((question) => question.status !== "open")) {
      return { card, questions: waited, waitedMs };
    }
    if (waitedMs >= options.timeoutMs) {
      throw new TaskfoldCliError(
        "TIMEOUT",
        `no answer after ${Math.round(waitedMs / 1000)}s; run \`taskfold wait\` again later, or keep working on something else.`,
        { cardId, waitedMs, questionIds: waited.filter((question) => question.status === "open").map((question) => question.id) },
      );
    }
    await sleep(Math.min(options.intervalMs, options.timeoutMs - waitedMs));
  }
}
