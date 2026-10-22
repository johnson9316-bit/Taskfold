// 卡片上的结构化问题（card-88）：形状、上限与只读判断。**这个模块必须保持无 Node 依赖**，
// Control UI 与 CLI 都直接 import（理由同 board-view.ts 文件头）。写入只走 store 的
// askQuestion / answerQuestions / withdrawQuestion，规范化在 store-normalizers.ts 转调这里。
import {
  TASKFOLD_QUESTION_STATUSES,
  type TaskfoldCard,
  type TaskfoldQuestion,
  type TaskfoldQuestionStatus,
} from "./contract/index.js";

/** 每张卡保留的问题总数；超出时先丢最早的已结束问题。 */
export const MAX_CARD_QUESTIONS = 20;
/** 每张卡同时未答的问题数；再问会被拒绝，先等人回答。 */
export const MAX_OPEN_CARD_QUESTIONS = 5;
export const MAX_QUESTION_TEXT_LENGTH = 1000;
export const MAX_QUESTION_ANSWER_LENGTH = 2000;
export const MAX_QUESTION_ACTOR_LENGTH = 120;
/** 未答问题序列化后的总字节上限：未答问题不参与 24KB 预算裁剪，所以单独封顶。 */
export const MAX_OPEN_QUESTION_BYTES = 8 * 1024;

const encoder = new TextEncoder();

function text(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed && trimmed.length <= maxLength ? trimmed : undefined;
}

function timestamp(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : undefined;
}

/**
 * 把一条（可能被手改过的）问题记录规范成合法形状；缺 id / text / askedAt 或超长时返回 `null`。
 * `answered` 却没有回答的降级为 `open`，`withdrawn` 缺撤回时间的用提问时间补。
 */
export function parseTaskfoldQuestion(value: unknown): TaskfoldQuestion | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = text(record.id, 200);
  const body = text(record.text, MAX_QUESTION_TEXT_LENGTH);
  const askedAt = timestamp(record.askedAt);
  if (!id || !body || !askedAt) {
    return null;
  }
  const askedBy = text(record.askedBy, MAX_QUESTION_ACTOR_LENGTH);
  const answer = text(record.answer, MAX_QUESTION_ANSWER_LENGTH);
  const requested = (TASKFOLD_QUESTION_STATUSES as readonly string[]).includes(record.status as string)
    ? (record.status as TaskfoldQuestionStatus)
    : "open";
  const status: TaskfoldQuestionStatus = requested === "answered" && !answer ? "open" : requested;
  const question: TaskfoldQuestion = { id, text: body, status, askedAt, ...(askedBy ? { askedBy } : {}) };
  if (status === "answered") {
    const answeredBy = text(record.answeredBy, MAX_QUESTION_ACTOR_LENGTH);
    return {
      ...question,
      answer,
      answeredAt: timestamp(record.answeredAt) ?? askedAt,
      ...(answeredBy ? { answeredBy } : {}),
    };
  }
  if (status === "withdrawn") {
    return { ...question, withdrawnAt: timestamp(record.withdrawnAt) ?? askedAt };
  }
  return question;
}

/** 卡上的全部问题（按提问先后），手改坏的条目被跳过。 */
export function cardQuestions(card: Pick<TaskfoldCard, "metadata">): TaskfoldQuestion[] {
  const raw = card.metadata?.questions;
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .map(parseTaskfoldQuestion)
    .filter((question): question is TaskfoldQuestion => question !== null);
}

export function openQuestions(card: Pick<TaskfoldCard, "metadata">): TaskfoldQuestion[] {
  return cardQuestions(card).filter((question) => question.status === "open");
}

export function hasOpenQuestions(card: Pick<TaskfoldCard, "metadata">): boolean {
  return openQuestions(card).length > 0;
}

export function openQuestionBytes(questions: readonly TaskfoldQuestion[]): number {
  return encoder.encode(JSON.stringify(questions.filter((question) => question.status === "open"))).byteLength;
}

/**
 * 保留上限内的问题：未答问题全留，超出 {@link MAX_CARD_QUESTIONS} 时从最早的已结束问题丢起。
 */
export function capCardQuestions(questions: readonly TaskfoldQuestion[]): TaskfoldQuestion[] {
  let next = [...questions];
  while (next.length > MAX_CARD_QUESTIONS) {
    const index = next.findIndex((question) => question.status !== "open");
    if (index < 0) {
      break;
    }
    next = next.filter((_, at) => at !== index);
  }
  return next;
}
