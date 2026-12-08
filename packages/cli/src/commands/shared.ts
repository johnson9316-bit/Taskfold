// CLI 各命令模块共用的参数类型、参数解析、人读格式化与领域校验辅助。
import fs from "node:fs";
import path from "node:path";
import { InvalidArgumentError } from "commander";
import {
  isValidTaskfoldBoardId,
  TASKFOLD_CARD_KINDS,
  TASKFOLD_PRIORITIES,
  TASKFOLD_PROJECT_DOCUMENT_SECTIONS,
  TASKFOLD_PROJECT_DOCUMENT_TYPES,
  type TaskfoldCard,
  type TaskfoldMilestone,
} from "@taskfold/core/contract/index.js";
import {
  acceptsStatusInput,
  TASKFOLD_STATUS_ID_PATTERN,
  type TaskfoldStatusRegistry,
} from "@taskfold/core/status-registry.js";
import { cardQuestions } from "@taskfold/core/card-questions.js";
import type { TaskfoldProjectStore } from "@taskfold/core/store-projects.js";
import {
  isoTime,
  readCardDisplayIds,
  SHORT_ID_LENGTH,
  toCardSummary,
  type CardDisplayIds,
  type TaskfoldCliSourceReference,
} from "../cards.js";
import { EVIDENCE_FORMS } from "../evidence.js";
import { TaskfoldCliError } from "../errors.js";
import { CliOutput, type CliWritable } from "../output.js";
import { openTaskfoldProject } from "../project.js";
import { toMilestoneView, type TaskfoldCliDocument } from "../records.js";

export type RunCliOptions = {
  /** 不含 `node` 与脚本路径的参数，如 `["list", "--json"]`。 */
  argv: readonly string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdout: CliWritable;
  stderr: CliWritable;
  /** `--notes-file -` 等读 stdin 时用。 */
  stdin?: AsyncIterable<string | Buffer>;
  /** 正在运行的 CLI 脚本的绝对路径（bin.ts 给出）；`hooks install` 把它写进 hook 命令。 */
  entryScript?: string;
};

export type JsonFlag = { json?: boolean };

// ---------------------------------------------------------------------------
// 参数解析（失败抛 InvalidArgumentError，commander 转成 INVALID_ARGUMENT）
// ---------------------------------------------------------------------------

/** 只检查写法；是不是该项目的状态要等打开项目、读到它的状态集之后才知道（见 assertKnownStatuses）。 */
export function parseStatus(value: string): string {
  if (!TASKFOLD_STATUS_ID_PATTERN.test(value)) {
    throw new InvalidArgumentError(`status must be a status id: lowercase letters, digits, "-" or "_".`);
  }
  return value;
}

export function parseStatusList(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map(parseStatus);
}

export function parsePriority(value: string): string {
  if (!(TASKFOLD_PRIORITIES as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(`priority must be one of: ${TASKFOLD_PRIORITIES.join(", ")}.`);
  }
  return value;
}

export function parseBoardId(value: string): string {
  const boardId = value.trim().toLowerCase();
  if (!isValidTaskfoldBoardId(boardId)) {
    throw new InvalidArgumentError("board id must match [a-z0-9][a-z0-9._-]{0,79}.");
  }
  return boardId;
}

export function parseRevision(value: string): number {
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(Number(value))) {
    throw new InvalidArgumentError("revision must be a non-negative integer.");
  }
  return Number(value);
}

export function parseKind(value: string): string {
  if (!(TASKFOLD_CARD_KINDS as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(`kind must be one of: ${TASKFOLD_CARD_KINDS.join(", ")}.`);
  }
  return value;
}

export function parseDocumentSection(value: string): string {
  if (!(TASKFOLD_PROJECT_DOCUMENT_SECTIONS as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(`section must be one of: ${TASKFOLD_PROJECT_DOCUMENT_SECTIONS.join(", ")}.`);
  }
  return value;
}

export function parseDocumentType(value: string): string {
  if (!(TASKFOLD_PROJECT_DOCUMENT_TYPES as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(`type must be one of: ${TASKFOLD_PROJECT_DOCUMENT_TYPES.join(", ")}.`);
  }
  return value;
}

export function parseWaitSeconds(min: number, max: number): (value: string) => number {
  return (value) => {
    const seconds = Number(value.trim());
    if (!/^\d+(\.\d+)?$/.test(value.trim()) || seconds < min || seconds > max) {
      throw new InvalidArgumentError(`must be a number of seconds between ${min} and ${max}.`);
    }
    return seconds;
  };
}

export function collect(value: string, previous: string[] | undefined): string[] {
  return [...(previous ?? []), value];
}

export function splitList(value: string | undefined): string[] | undefined {
  return value
    ?.split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function exclusive(options: Record<string, unknown>, a: string, b: string, flagA: string, flagB: string): void {
  if (options[a] !== undefined && options[b] !== undefined) {
    throw new TaskfoldCliError("INVALID_ARGUMENT", `${flagA} and ${flagB} cannot be used together.`);
  }
}

export async function readAll(stream: AsyncIterable<string | Buffer> | undefined): Promise<string> {
  if (!stream) {
    return "";
  }
  let text = "";
  for await (const chunk of stream) {
    text += typeof chunk === "string" ? chunk : chunk.toString("utf8");
  }
  return text;
}

export async function readTextSource(source: string, run: RunCliOptions, flag: string): Promise<string> {
  if (source === "-") {
    return await readAll(run.stdin);
  }
  try {
    return fs.readFileSync(path.resolve(run.cwd, source), "utf8");
  } catch (error) {
    throw new TaskfoldCliError("INVALID_ARGUMENT", `${flag}: cannot read ${source}: ${(error as Error).message}`);
  }
}

// ---------------------------------------------------------------------------
// 人读文本
// ---------------------------------------------------------------------------

/** 阻塞 / 已派发 / 定时未到 / 待核验：这四种阶段在状态列里看不出来，行尾标出。 */
export function phaseNote(phase: string): string {
  return phase === "blocked" || phase === "ready" || phase === "scheduled" || phase === "review" ? `  (${phase})` : "";
}

export function cardLine(
  out: CliOutput,
  card: TaskfoldCard,
  displayIds: CardDisplayIds,
  registry: TaskfoldStatusRegistry,
): string {
  const view = toCardSummary(card, displayIds, registry);
  const labels = view.labels.length ? `  [${view.labels.join(", ")}]` : "";
  const archived = view.archived ? "  (archived)" : "";
  return `${out.dim(view.displayId ?? view.shortId)}  ${out.status(view.status, 15)} ${view.priority.padEnd(6)}  ${view.boardId}  ${view.title}${labels}${phaseNote(view.phase)}${archived}`;
}

export function milestoneLine(out: CliOutput, milestone: TaskfoldMilestone): string {
  const view = toMilestoneView(milestone);
  return `${out.dim(view.shortId)}  ${view.state.padEnd(9)}  ${view.title}`;
}

export function sourceLine(out: CliOutput, source: TaskfoldCliSourceReference): string {
  const line = `${out.dim(source.shortId)}  ${source.label}  ${source.target}`;
  return source.note ? `${line}\n${out.dim("          note:")} ${source.note}` : line;
}

export function documentLine(out: CliOutput, view: TaskfoldCliDocument): string {
  return `${out.dim(view.shortId)}  ${view.section.padEnd(11)} ${view.key.padEnd(22)} ${view.title}${view.hidden ? "  (hidden)" : ""}`;
}

export function printCardDetail(
  out: CliOutput,
  card: TaskfoldCard,
  displayIds: CardDisplayIds,
  registry: TaskfoldStatusRegistry,
): void {
  const view = { ...toCardSummary(card, displayIds, registry), notes: card.notes ?? "" };
  out.line(out.bold(view.title));
  const rows: Array<[string, string]> = [
    ["id", view.id],
    ["number", view.displayId ?? "-"],
    ["status", out.status(view.status)],
    ["phase", view.phase],
    ["priority", view.priority],
    ["labels", view.labels.length ? view.labels.join(", ") : "-"],
    ["agent", view.agentId ?? "-"],
    ["board", view.boardId],
    ["revision", String(view.revision)],
    ["created", view.createdAt],
    ["updated", view.updatedAt],
  ];
  if (view.archived) {
    rows.push(["archived", "yes"]);
  }
  const questions = cardQuestions(card);
  const open = questions.filter((question) => question.status === "open");
  if (questions.length > 0) {
    rows.push(["questions", `${open.length} unanswered, ${questions.length} total (taskfold questions --all --card ${view.displayId ?? view.shortId})`]);
  }
  const comments = card.metadata?.comments ?? [];
  if (comments.length > 0) {
    rows.push(["comments", String(comments.length)]);
  }
  for (const [key, value] of rows) {
    out.line(`  ${out.dim(key.padEnd(9))} ${value}`);
  }
  out.line();
  out.line(view.notes || out.dim("(no notes)"));
  if (comments.length > 0) {
    out.line();
    out.line(`${out.bold("Comments:")} (${comments.length})`);
    for (const comment of comments) {
      const [firstLine = "", ...restLines] = comment.body.split("\n");
      out.line(
        `  ${out.dim(isoTime(comment.createdAt))}  ${out.dim(comment.id.slice(0, SHORT_ID_LENGTH))}  ${firstLine}`,
      );
      for (const line of restLines) {
        out.line(`    ${line}`);
      }
    }
  }
  for (const question of open) {
    out.line();
    out.line(`${out.bold("Unanswered:")} ${question.text}  ${out.dim(question.id.slice(0, SHORT_ID_LENGTH))}`);
  }
}

export function helpText(sections: { reads?: string; writes?: string; examples: string[] }): string {
  const lines = ["", "Reads/writes:"];
  lines.push(`  Reads:  ${sections.reads ?? "nothing"}`);
  lines.push(`  Writes: ${sections.writes ?? "nothing"}`);
  lines.push("", "Examples:");
  for (const example of sections.examples) {
    lines.push(`  $ ${example}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// 项目打开与领域约束
// ---------------------------------------------------------------------------

/** 打开 `cwd` 所属仓库的 `.taskfold/`，跑一个命令。 */
export async function withProject<T>(
  run: RunCliOptions,
  body: (
    store: TaskfoldProjectStore,
    displayIds: CardDisplayIds,
    dataDir: string,
    registry: TaskfoldStatusRegistry,
  ) => Promise<T>,
): Promise<T> {
  const { store, dataDir } = openTaskfoldProject(run.cwd);
  // 状态集属于整个仓库（`.taskfold/config.yml`）：单项目后端不分看板，传不传 boardId 都一样。
  return await body(store, readCardDisplayIds(dataDir), dataDir, await store.statusRegistryFor(undefined));
}

/** 状态 id 必须在项目状态集里（旧的 ready / scheduled / blocked 仍接受，由 core 翻译成标记）。 */
export function assertKnownStatuses(registry: TaskfoldStatusRegistry, statuses: readonly string[]): void {
  for (const status of statuses) {
    if (!acceptsStatusInput(registry, status)) {
      throw new TaskfoldCliError("INVALID_ARGUMENT", `status must be one of: ${registry.ids.join(", ")}.`, {
        status,
        statuses: [...registry.ids],
      });
    }
  }
}

/**
 * CLI 是 AI 写卡片的通道（card-89）：agent 不能用 `--status` 直接把卡改成完成态（resolved / done）
 * 或 review，只能 `taskfold submit` 附证据申请完成，由人在看板上批准。`card` 为 `undefined` 时是新建卡片。
 */
export function assertNotCompletingDirectly(registry: TaskfoldStatusRegistry, status: string, card: string | undefined): void {
  const isReview = status.trim().toLowerCase() === "review";
  if (!registry.isCompleted(status) && !isReview) {
    return;
  }
  const fix = `taskfold submit ${card ?? "<card>"} --evidence ${EVIDENCE_FORMS} --summary "<what changed>"`;
  throw new TaskfoldCliError(
    "REJECTED",
    `--status ${status}: agents cannot complete a card or move it to review directly. ` +
      `${card ? "Submit it with evidence" : "Create the card, do the work, then submit it with evidence"}: ${fix}`,
    { status, fix },
  );
}

/** 把卡片挂到 `milestone` 下（`undefined` = 移出所有里程碑）。已经在那里就不动，免得白白把卡挤到列尾。 */
export async function moveCardToMilestone(
  store: TaskfoldProjectStore,
  card: TaskfoldCard,
  milestone: TaskfoldMilestone | undefined,
): Promise<TaskfoldCard> {
  if (card.milestoneId === milestone?.id) {
    return card;
  }
  await store.moveMilestone(card.id, { milestoneId: milestone?.id });
  // 按落盘后的样子输出（与 create 同理）。
  return (await store.get(card.id)) ?? card;
}

/**
 * 资料库文档的目标与内容二选一：markdown / json 存内联内容，path / link / secret_ref 存目标。
 * store 会把不属于这个类型的那一项直接丢掉（`--type markdown --target ./a.md` 登记出来是一条空文档），
 * 所以在这里先拦下。
 */
export function assertDocumentBodyFlags(type: string, flags: { target?: string; content?: string }): void {
  const inline = type === "markdown" || type === "json";
  if (inline && flags.target !== undefined) {
    throw new TaskfoldCliError(
      "INVALID_ARGUMENT",
      `${type} documents hold inline content (--content / --content-file), not a target; to point at a file in the repository use --type path.`,
    );
  }
  if (!inline && flags.content !== undefined) {
    throw new TaskfoldCliError(
      "INVALID_ARGUMENT",
      `--content / --content-file only apply to markdown and json documents; ${type} documents take --target.`,
    );
  }
}
