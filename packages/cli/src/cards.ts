// 卡片的读写与 `--json` 视图。只用 core 的卡片增删改查与状态流转，不碰执行
// （claim / dispatch / launch 等，需求/18 §3.2）。
import fs from "node:fs";
import path from "node:path";
import { resolveTaskfoldCardByIdOrPrefix } from "@taskfold/core/card-lookup.js";
import { projectPath } from "@taskfold/core/file-store-project-paths.js";
import { extractTaskfoldSectionUuid } from "@taskfold/core/markdown-card-format.js";
import { cardPhase } from "@taskfold/core/card-phase.js";
import type { TaskfoldCard, TaskfoldComment, TaskfoldSourceReference } from "@taskfold/core/contract/index.js";
import { UNCONFIGURED_STATUS_REGISTRY, type TaskfoldStatusRegistry } from "@taskfold/core/status-registry.js";
import { cardBoardId } from "@taskfold/core/store-card-helpers.js";
import { TaskfoldRevisionConflictError } from "@taskfold/core/store-core.js";
import type { TaskfoldCardPatch } from "@taskfold/core/store-inputs.js";
import type { TaskfoldProjectStore } from "@taskfold/core/store-projects.js";
import { TaskfoldCliError, toCliError } from "./errors.js";
import { toQuestionViews, type TaskfoldCliQuestion } from "./questions.js";

/** 卡片在 `--json` 输出里的形状（`card-list` 的每一项）。字段集合是契约的一部分：缺省值用
 * `null`/`[]`/`false`，不省略键。 */
export type TaskfoldCliCardSummary = {
  id: string;
  shortId: string;
  displayId: string | null;
  title: string;
  status: string;
  /** 阶段：todo / scheduled / ready / running / review / blocked / done / cancelled（阻塞、已派发、定时未到
   * 是卡片标记，不是状态，所以只有 phase 里看得出来）。 */
  phase: string;
  priority: string;
  labels: string[];
  agentId: string | null;
  boardId: string;
  milestoneId: string | null;
  archived: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

/** 来源资料在 `--json` 里的形状：`card` 的 `sourceReferences` 每一项，也是 `source` 命令的输出。 */
export type TaskfoldCliSourceReference = {
  id: string;
  shortId: string;
  label: string;
  /** 单行的项目相对路径（`./` 开头）或 URL。 */
  target: string;
  note: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
};

/** 评论在 `--json` 里的形状（`card` 的 `comments` 每一项）。按录入顺序保留（旧在前）。 */
export type TaskfoldCliComment = {
  id: string;
  shortId: string;
  body: string;
  createdAt: string;
  updatedAt: string | null;
};

/** `card` 输出（show / create / update）：summary 再加正文、评论、来源资料与问题。 */
export type TaskfoldCliCardDetail = TaskfoldCliCardSummary & {
  notes: string;
  comments: TaskfoldCliComment[];
  sourceReferences: TaskfoldCliSourceReference[];
  /** 卡上的结构化问题（card-88），按提问先后。 */
  questions: TaskfoldCliQuestion[];
};

export const SHORT_ID_LENGTH = 8;

export function isoTime(epochMs: number): string {
  return Number.isFinite(epochMs) ? new Date(epochMs).toISOString() : new Date(0).toISOString();
}

export type CardDisplayIds = Map<string, string>;

/** 展示编号属于文件名，不在 `TaskfoldCard` 里；每次 CLI 命令扫描一次。 */
export function readCardDisplayIds(dataDir: string): CardDisplayIds {
  const ids: CardDisplayIds = new Map();
  for (const directory of [path.join(dataDir, "cards"), path.join(dataDir, "archive", "cards")]) {
    if (!fs.existsSync(directory)) continue;
    for (const name of fs.readdirSync(directory)) {
      const match = /^(card-\d+)(?:\s+-\s+.*)?\.md$/i.exec(name);
      if (!match) continue;
      const uuid = extractTaskfoldSectionUuid(fs.readFileSync(path.join(directory, name), "utf8"));
      if (uuid) ids.set(uuid, match[1]!.toLowerCase());
    }
  }
  return ids;
}

export function toCardSummary(
  card: TaskfoldCard,
  displayIds: CardDisplayIds = new Map(),
  registry: TaskfoldStatusRegistry = UNCONFIGURED_STATUS_REGISTRY,
): TaskfoldCliCardSummary {
  return {
    id: card.id,
    shortId: card.id.slice(0, SHORT_ID_LENGTH),
    displayId: displayIds.get(card.id) ?? card.displayId ?? null,
    title: card.title,
    status: card.status,
    phase: cardPhase(card, registry),
    priority: card.priority,
    labels: [...card.labels],
    agentId: card.agentId ?? null,
    boardId: cardBoardId(card),
    milestoneId: card.milestoneId ?? null,
    archived: Boolean(card.metadata?.archivedAt),
    revision: card.revision,
    createdAt: isoTime(card.createdAt),
    updatedAt: isoTime(card.updatedAt),
  };
}

/** 项目主 checkout 的根：`.taskfold/` 的上一级（与 core 的文件 store 算法一致）。 */
export function projectRootOf(dataDir: string): string {
  return path.dirname(dataDir);
}

/**
 * 磁盘上项目内的路径写作 `./x`，store 读出来时解析成了绝对路径。输出时还原成 `./x`：读到的就是写进去的，
 * 也不会把本机路径带进卡片和文档。URL 与项目外的路径原样输出。
 */
export function toSourceReferenceView(
  reference: TaskfoldSourceReference,
  dataDir: string,
): TaskfoldCliSourceReference {
  return {
    id: reference.id,
    shortId: reference.id.slice(0, SHORT_ID_LENGTH),
    label: reference.label,
    target: projectPath(projectRootOf(dataDir), reference.target, "write"),
    note: reference.note ?? null,
    position: reference.position,
    createdAt: isoTime(reference.createdAt),
    updatedAt: isoTime(reference.updatedAt),
  };
}

/** 卡片的来源资料，按 position 排好。 */
export function toSourceReferenceViews(card: TaskfoldCard, dataDir: string): TaskfoldCliSourceReference[] {
  return [...(card.sourceReferences ?? [])]
    .toSorted((left, right) => left.position - right.position)
    .map((reference) => toSourceReferenceView(reference, dataDir));
}

export function toCommentView(comment: TaskfoldComment): TaskfoldCliComment {
  return {
    id: comment.id,
    shortId: comment.id.slice(0, SHORT_ID_LENGTH),
    body: comment.body,
    createdAt: isoTime(comment.createdAt),
    updatedAt: comment.updatedAt === undefined ? null : isoTime(comment.updatedAt),
  };
}

/** 卡片上的评论列表，按存储顺序（旧在前）。 */
export function toCommentViews(card: TaskfoldCard): TaskfoldCliComment[] {
  return (card.metadata?.comments ?? []).map(toCommentView);
}

export function toCardDetail(
  card: TaskfoldCard,
  displayIds: CardDisplayIds,
  registry: TaskfoldStatusRegistry,
  dataDir: string,
): TaskfoldCliCardDetail {
  return {
    ...toCardSummary(card, displayIds, registry),
    notes: card.notes ?? "",
    comments: toCommentViews(card),
    sourceReferences: toSourceReferenceViews(card, dataDir),
    questions: toQuestionViews(card, displayIds),
  };
}

/** 在一组带 `id` 的记录里按完整 id 或唯一前缀找一条：没有 NOT_FOUND，前缀命中多条 AMBIGUOUS。`noun` 只用于报错。 */
export function pickById<T extends { id: string }>(items: readonly T[], idOrPrefix: string, noun: string): T {
  const query = idOrPrefix.trim();
  if (!query) {
    throw new TaskfoldCliError("INVALID_ARGUMENT", `${noun} id must not be empty.`);
  }
  const exact = items.find((item) => item.id === query);
  if (exact) {
    return exact;
  }
  const matches = items.filter((item) => item.id.startsWith(query));
  if (matches.length === 1) {
    return matches[0]!;
  }
  if (matches.length > 1) {
    throw new TaskfoldCliError("AMBIGUOUS", `${noun} id is ambiguous: ${query}`, {
      id: query,
      matches: matches.map((item) => item.id),
    });
  }
  throw new TaskfoldCliError("NOT_FOUND", `${noun} not found: ${query}`, { id: query });
}

/** 完整 id 或唯一前缀 → 卡片；不存在 NOT_FOUND，前缀命中多张 AMBIGUOUS。 */
export async function resolveCard(store: TaskfoldProjectStore, idOrPrefix: string, displayIds: CardDisplayIds = new Map()): Promise<TaskfoldCard> {
  const query = idOrPrefix.trim();
  if (!query) {
    throw new TaskfoldCliError("INVALID_ARGUMENT", "card id must not be empty.");
  }
  const exact = await store.get(query);
  if (exact) {
    return exact;
  }
  const cards = await store.list();
  if (/^card-\d+$/i.test(query)) {
    const matches = cards.filter(
      (candidate) => (displayIds.get(candidate.id) ?? candidate.displayId?.toLowerCase()) === query.toLowerCase(),
    );
    if (matches.length === 1) return matches[0]!;
    if (matches.length > 1) {
      throw new TaskfoldCliError("AMBIGUOUS", `card number is ambiguous: ${query}`, { id: query, matches: matches.map((card) => card.id) });
    }
  }
  const { card, error } = resolveTaskfoldCardByIdOrPrefix(cards, query);
  if (card) {
    return card;
  }
  const matches = cards.filter((candidate) => candidate.id.startsWith(query));
  if (matches.length > 1) {
    throw new TaskfoldCliError("AMBIGUOUS", error, { id: query, matches: matches.map((match) => match.id) });
  }
  throw new TaskfoldCliError("NOT_FOUND", `card not found: ${query}`, { id: query });
}

/** 仓库里有卡片的 board（去重、排序）。 */
export function boardsInUse(cards: readonly TaskfoldCard[]): string[] {
  return [...new Set(cards.map((card) => cardBoardId(card)))].toSorted();
}

/**
 * 新建卡片时没给 `--board` 用哪个 board：仓库里还没有卡片 → `default`；所有卡片都在同一个
 * board → 那个 board（例如 OpenClaw 按项目 id 建的卡）；卡片分属多个 board → 不猜，AMBIGUOUS。
 * 返回 `undefined` 表示有歧义。
 */
export function defaultBoardFor(cards: readonly TaskfoldCard[]): string | undefined {
  const boards = boardsInUse(cards);
  if (boards.length === 0) {
    return "default";
  }
  return boards.length === 1 ? boards[0] : undefined;
}

export async function resolveCreateBoard(
  store: TaskfoldProjectStore,
  requested: string | undefined,
): Promise<string> {
  if (requested !== undefined) {
    return requested;
  }
  const cards = await store.list();
  const board = defaultBoardFor(cards);
  if (board === undefined) {
    const boards = boardsInUse(cards);
    throw new TaskfoldCliError(
      "AMBIGUOUS",
      `this repository has cards on several boards (${boards.join(", ")}); pass --board <id>.`,
      { boards },
    );
  }
  return board;
}

/** 字段级增量更新时，revision 冲突最多重试几次（每次都重读卡片、在最新版本上重算 patch）。 */
const FIELD_UPDATE_MAX_ATTEMPTS = 3;

/**
 * 按 `buildPatch(最新的卡)` 更新一张卡，始终走 core 的 CAS（`expectedRevision`）。
 *
 * - 没给 `expectRevision`（字段级增量）：用刚读到的 revision 做 CAS；输给并发写入就重读、在新版本
 *   上重算 patch 再试（最多 {@link FIELD_UPDATE_MAX_ATTEMPTS} 次），别的进程改的字段不会被
 *   覆盖掉。锁失效（compromised）同样重试——那次写入已放弃，重读后重做是安全的。
 * - 给了 `expectRevision`（整体替换正文，或调用方要求严格校验）：只认这一个 revision，不重试。
 * - 等锁超时不重试：core 已经等过约 2 秒（需求/18 §3.4），直接报 LOCKED。
 */
export async function updateCardWithRetry(
  store: TaskfoldProjectStore,
  cardId: string,
  buildPatch: (card: TaskfoldCard) => TaskfoldCardPatch,
  expectRevision?: number,
): Promise<TaskfoldCard> {
  for (let attempt = 1; ; attempt += 1) {
    const current = await store.get(cardId);
    if (!current) {
      throw new TaskfoldCliError("NOT_FOUND", `card not found: ${cardId}`, { id: cardId });
    }
    const expectedRevision = expectRevision ?? current.revision;
    try {
      return await store.update(cardId, buildPatch(current), { expectedRevision });
    } catch (error) {
      if (!(error instanceof TaskfoldRevisionConflictError)) {
        throw error;
      }
      const retriable =
        expectRevision === undefined &&
        (error.reason === "revision" || error.reason === "lock-compromised") &&
        attempt < FIELD_UPDATE_MAX_ATTEMPTS;
      if (retriable) {
        continue;
      }
      const cliError = toCliError(error);
      if (cliError.code === "CONFLICT") {
        const latest = await store.get(cardId);
        throw new TaskfoldCliError(cliError.code, cliError.message, {
          ...cliError.details,
          currentRevision: latest?.revision ?? null,
        });
      }
      throw cliError;
    }
  }
}
