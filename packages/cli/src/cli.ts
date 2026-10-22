// `taskfold` CLI 的命令定义（需求/18 §4）。只暴露卡片的增删改查与状态流转，不暴露执行
// （claim / dispatch / launch 等）。`runCli` 不碰 process 全局（cwd、流、环境都由调用方给），
// 便于进程内测试；bin.ts 负责接上真实进程。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Command, CommanderError, InvalidArgumentError } from "commander";
import {
  isValidTaskfoldBoardId,
  TASKFOLD_CARD_KINDS,
  TASKFOLD_PRIORITIES,
  TASKFOLD_PROJECT_DOCUMENT_SECTIONS,
  TASKFOLD_PROJECT_DOCUMENT_TYPES,
  TASKFOLD_STATUS_CATEGORIES,
  TASKFOLD_STATUS_ROLES,
  type TaskfoldCard,
  type TaskfoldMilestone,
  type TaskfoldStatusCategory,
  type TaskfoldStatusDefinition,
  type TaskfoldStatusRole,
} from "@taskfold/core/contract/index.js";
import {
  acceptsStatusInput,
  isRetiredTaskfoldStatusId,
  TASKFOLD_STATUS_ID_PATTERN,
  type TaskfoldStatusRegistry,
} from "@taskfold/core/status-registry.js";
import { cardPhase } from "@taskfold/core/card-phase.js";
import { cardQuestions } from "@taskfold/core/card-questions.js";
import { buildTaskfoldBrief } from "@taskfold/core/board-brief.js";
import { deliveryTargetCards, verifyTaskfoldDelivery } from "@taskfold/core/delivery-verify.js";
import { cardBoardId } from "@taskfold/core/store-card-helpers.js";
import type { TaskfoldProjectStore } from "@taskfold/core/store-projects.js";
import {
  boardsInUse,
  defaultBoardFor,
  projectRootOf,
  pickById,
  readCardDisplayIds,
  resolveCard,
  resolveCreateBoard,
  SHORT_ID_LENGTH,
  toCardDetail,
  toCardSummary,
  toSourceReferenceView,
  toSourceReferenceViews,
  updateCardWithRetry,
  type CardDisplayIds,
  type TaskfoldCliSourceReference,
} from "./cards.js";
import { renderBriefLines, toBriefView } from "./brief.js";
import { EVIDENCE_FORMS, parseEvidenceArguments } from "./evidence.js";
import { TASKFOLD_CLI_EXIT_CODES, TaskfoldCliError, TaskfoldCliExit, toCliError } from "./errors.js";
import {
  DEFAULT_GUIDELINE_FILES,
  renderInstructions,
  writeGuidelines,
} from "./guidelines.js";
import { CliOutput, type CliWritable } from "./output.js";
import {
  pickOnlyOpenQuestion,
  pickQuestion,
  toQuestionView,
  toQuestionViews,
  waitForQuestions,
  type QuestionWaitResult,
  type TaskfoldCliQuestion,
} from "./questions.js";
import { findTaskfoldDataDir, gitTopLevel, initTaskfoldProject, openTaskfoldProject } from "./project.js";
import {
  checkTaskfoldWrite,
  installedTaskfoldHooks,
  mergeTaskfoldHooks,
  readSessionRecord,
  removeTaskfoldHooks,
  startSession,
  stopReminder,
  TASKFOLD_HOOK_EVENTS,
  taskfoldHookCommands,
  taskfoldOnPath,
} from "./hooks.js";
import {
  resolveDocument,
  resolveMilestone,
  resolveMilestoneOption,
  toDocumentView,
  toMilestoneView,
  type TaskfoldCliDocument,
} from "./records.js";
import { TASKFOLD_CLI_VERSION } from "./version.js";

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

const UNSUPPORTED_PATHS_NOTE =
  "Not supported: WSL drvfs paths (/mnt/c/...) and \\\\wsl$ paths -- file locks there are\n" +
  "misreported as compromised. Keep the repository on a native Linux/macOS/Windows filesystem.";

// ---------------------------------------------------------------------------
// 参数解析（失败抛 InvalidArgumentError，commander 转成 INVALID_ARGUMENT）
// ---------------------------------------------------------------------------

/** 只检查写法；是不是该项目的状态要等打开项目、读到它的状态集之后才知道（见 assertKnownStatuses）。 */
function parseStatus(value: string): string {
  if (!TASKFOLD_STATUS_ID_PATTERN.test(value)) {
    throw new InvalidArgumentError(`status must be a status id: lowercase letters, digits, "-" or "_".`);
  }
  return value;
}

function parseStatusList(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map(parseStatus);
}

function parsePriority(value: string): string {
  if (!(TASKFOLD_PRIORITIES as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(`priority must be one of: ${TASKFOLD_PRIORITIES.join(", ")}.`);
  }
  return value;
}

function parseBoardId(value: string): string {
  const boardId = value.trim().toLowerCase();
  if (!isValidTaskfoldBoardId(boardId)) {
    throw new InvalidArgumentError("board id must match [a-z0-9][a-z0-9._-]{0,79}.");
  }
  return boardId;
}

function parseRevision(value: string): number {
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(Number(value))) {
    throw new InvalidArgumentError("revision must be a non-negative integer.");
  }
  return Number(value);
}

function parseKind(value: string): string {
  if (!(TASKFOLD_CARD_KINDS as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(`kind must be one of: ${TASKFOLD_CARD_KINDS.join(", ")}.`);
  }
  return value;
}

function parseDocumentSection(value: string): string {
  if (!(TASKFOLD_PROJECT_DOCUMENT_SECTIONS as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(`section must be one of: ${TASKFOLD_PROJECT_DOCUMENT_SECTIONS.join(", ")}.`);
  }
  return value;
}

function parseDocumentType(value: string): string {
  if (!(TASKFOLD_PROJECT_DOCUMENT_TYPES as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(`type must be one of: ${TASKFOLD_PROJECT_DOCUMENT_TYPES.join(", ")}.`);
  }
  return value;
}

/** `wait` 默认等多久：赶在 Claude Code 的 Bash 工具默认 2 分钟超时之前返回。 */
const DEFAULT_WAIT_TIMEOUT_S = 100;
const MAX_WAIT_TIMEOUT_S = 3600;
const DEFAULT_WAIT_INTERVAL_S = 2;

function parseWaitSeconds(min: number, max: number): (value: string) => number {
  return (value) => {
    const seconds = Number(value.trim());
    if (!/^\d+(\.\d+)?$/.test(value.trim()) || seconds < min || seconds > max) {
      throw new InvalidArgumentError(`must be a number of seconds between ${min} and ${max}.`);
    }
    return seconds;
  };
}

function collect(value: string, previous: string[] | undefined): string[] {
  return [...(previous ?? []), value];
}

function splitList(value: string | undefined): string[] | undefined {
  return value
    ?.split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function exclusive(options: Record<string, unknown>, a: string, b: string, flagA: string, flagB: string): void {
  if (options[a] !== undefined && options[b] !== undefined) {
    throw new TaskfoldCliError("INVALID_ARGUMENT", `${flagA} and ${flagB} cannot be used together.`);
  }
}

async function readAll(stream: AsyncIterable<string | Buffer> | undefined): Promise<string> {
  if (!stream) {
    return "";
  }
  let text = "";
  for await (const chunk of stream) {
    text += typeof chunk === "string" ? chunk : chunk.toString("utf8");
  }
  return text;
}

async function readTextSource(source: string, run: RunCliOptions, flag: string): Promise<string> {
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

/** 阻塞 / 已派发 / 定时未到：这三种阶段在状态列里看不出来，行尾标出。 */
function phaseNote(phase: string): string {
  return phase === "blocked" || phase === "ready" || phase === "scheduled" ? `  (${phase})` : "";
}

function cardLine(out: CliOutput, card: TaskfoldCard, displayIds: CardDisplayIds, registry: TaskfoldStatusRegistry): string {
  const view = toCardSummary(card, displayIds, registry);
  const labels = view.labels.length ? `  [${view.labels.join(", ")}]` : "";
  const archived = view.archived ? "  (archived)" : "";
  return `${out.dim(view.displayId ?? view.shortId)}  ${out.status(view.status, 9)} ${view.priority.padEnd(6)}  ${view.boardId}  ${view.title}${labels}${phaseNote(view.phase)}${archived}`;
}

function milestoneLine(out: CliOutput, milestone: TaskfoldMilestone): string {
  const view = toMilestoneView(milestone);
  return `${out.dim(view.shortId)}  ${view.state.padEnd(9)}  ${view.title}`;
}

function sourceLine(out: CliOutput, source: TaskfoldCliSourceReference): string {
  const line = `${out.dim(source.shortId)}  ${source.label}  ${source.target}`;
  return source.note ? `${line}\n${out.dim("          note:")} ${source.note}` : line;
}

function documentLine(out: CliOutput, view: TaskfoldCliDocument): string {
  return `${out.dim(view.shortId)}  ${view.section.padEnd(11)} ${view.key.padEnd(22)} ${view.title}${view.hidden ? "  (hidden)" : ""}`;
}

function printCardDetail(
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
  for (const [key, value] of rows) {
    out.line(`  ${out.dim(key.padEnd(9))} ${value}`);
  }
  out.line();
  out.line(view.notes || out.dim("(no notes)"));
  for (const question of open) {
    out.line();
    out.line(`${out.bold("Unanswered:")} ${question.text}  ${out.dim(question.id.slice(0, SHORT_ID_LENGTH))}`);
  }
}

// ---------------------------------------------------------------------------
// 命令
// ---------------------------------------------------------------------------

type JsonFlag = { json?: boolean };

function helpText(sections: { reads?: string; writes?: string; examples: string[] }): string {
  const lines = ["", "Reads/writes:"];
  lines.push(`  Reads:  ${sections.reads ?? "nothing"}`);
  lines.push(`  Writes: ${sections.writes ?? "nothing"}`);
  lines.push("", "Examples:");
  for (const example of sections.examples) {
    lines.push(`  $ ${example}`);
  }
  return lines.join("\n");
}

/** 打开 `cwd` 所属仓库的 `.taskfold/`，跑一个命令。 */
async function withProject<T>(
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
function assertKnownStatuses(registry: TaskfoldStatusRegistry, statuses: readonly string[]): void {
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
 * CLI 是 AI 写卡片的通道（card-89）：agent 不能用 `--status` 直接把卡改成完成类状态或 review，
 * 只能 `taskfold submit` 附证据申请完成，由人在看板上批准。`card` 为 `undefined` 时是新建卡片。
 */
function assertNotCompletingDirectly(registry: TaskfoldStatusRegistry, status: string, card: string | undefined): void {
  const isReview = registry.has(status) && registry.get(status)?.role === "review";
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
async function moveCardToMilestone(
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
function assertDocumentBodyFlags(type: string, flags: { target?: string; content?: string }): void {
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

function buildProgram(run: RunCliOptions, out: CliOutput): Command {
  const program = new Command("taskfold");
  program
    .description(
      "Read and write the Taskfold task cards stored in this repository's .taskfold/ directory.\n\n" +
        "Output is human-readable text by default (plain, without colors, when stdout is not a " +
        "terminal) and a single JSON object with --json. Failures exit non-zero and print a JSON " +
        "error object on stderr. AI agents: run `taskfold instructions` for the full guide.",
    )
    .version(TASKFOLD_CLI_VERSION, "-V, --version", "print the CLI version")
    .helpOption("-h, --help", "show help for a command")
    .exitOverride()
    .configureOutput({
      writeOut: (text) => run.stdout.write(text),
      writeErr: (text) => run.stderr.write(text),
      // commander 自己的错误提示不打印：统一由 runCli 以 JSON 写到 stderr。
      outputError: () => {},
    })
    .addHelpText(
      "after",
      [
        "",
        "Exit codes (the stderr JSON carries error.code):",
        ...(Object.keys(TASKFOLD_CLI_EXIT_CODES) as Array<keyof typeof TASKFOLD_CLI_EXIT_CODES>).map(
          (code) => `  ${String(TASKFOLD_CLI_EXIT_CODES[code]).padEnd(2)} ${code}`,
        ),
        "",
        "Getting started:",
        "  $ taskfold init          # once per repository",
        "  $ taskfold guidelines    # add the AI usage block to AGENTS.md and CLAUDE.md",
        '  $ taskfold create "My first card"',
        "",
        UNSUPPORTED_PATHS_NOTE,
      ].join("\n"),
    );

  program
    .command("init")
    .description("create .taskfold/ at the root of this git repository's main checkout (safe to rerun)")
    .option("--json", "print one JSON object (kind: init)")
    .addHelpText(
      "after",
      helpText({
        reads: "<repo>/.taskfold/config.yml if it already exists",
        writes:
          "<repo>/.taskfold/ -- config.yml (format_version), .gitignore, cards/ and the other data\n" +
          "          directories, .runtime/changes.log. Nothing outside .taskfold/. Inside a git worktree\n" +
          "          it initializes the main checkout. Outside git it uses the current directory.",
        examples: ["taskfold init", "taskfold init --json"],
      }),
    )
    .action((options: JsonFlag) => {
      const result = initTaskfoldProject(run.cwd);
      if (options.json) {
        out.json("init", result);
        return;
      }
      out.line(`${result.created ? "Initialized" : "Already initialized:"} Taskfold in ${result.dataDir}`);
      out.line("Next: run `taskfold guidelines` to add the AI usage block to AGENTS.md and CLAUDE.md.");
    });

  program
    .command("list")
    .description("list cards (archived cards are hidden unless --include-archived)")
    .option("--status <statuses>", "only these statuses, comma-separated (see `taskfold statuses`)", parseStatusList)
    .option("--label <label>", "only cards carrying this label")
    .option("--board <id>", "only cards on this board (default: all boards)", parseBoardId)
    .option("--include-archived", "include archived cards")
    .option("--json", "print one JSON object (kind: card-list)")
    .addHelpText(
      "after",
      helpText({
        reads: "all cards under .taskfold/cards/",
        examples: ["taskfold list", "taskfold list --status todo,running --json", "taskfold list --label docs --board default"],
      }),
    )
    .action(
      async (options: JsonFlag & { status?: string[]; label?: string; board?: string; includeArchived?: boolean }) => {
        await withProject(
          run,
          async (store, displayIds, _dataDir, registry) => {
            assertKnownStatuses(registry, options.status ?? []);
            // 旧的 ready / scheduled / blocked 现在是阶段不是状态：`--status ready` 筛"已派发"的卡。
            const matchesStatus = (card: TaskfoldCard) =>
              !options.status?.length ||
              options.status.some((status) =>
                isRetiredTaskfoldStatusId(status) && !registry.has(status)
                  ? cardPhase(card, registry) === status
                  : card.status === status,
              );
            const cards = (await store.list(options.board ? { boardId: options.board } : {})).filter(
              (card) =>
                (options.includeArchived || !card.metadata?.archivedAt) &&
                matchesStatus(card) &&
                (!options.label || card.labels.includes(options.label)),
            );
            if (options.json) {
              out.json("card-list", { boardId: options.board ?? null, cards: cards.map((card) => toCardSummary(card, displayIds, registry)) });
              return;
            }
            if (cards.length === 0) {
              out.line("No cards.");
            }
            for (const card of cards) {
              out.line(cardLine(out, card, displayIds, registry));
            }
          }
        );
      },
    );

  program
    .command("show")
    .argument("<id>", "card UUID, unique UUID prefix, or card-N display number")
    .description("show one card, including its notes (the card body) and current revision")
    .option("--json", "print one JSON object (kind: card)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card's file under .taskfold/cards/",
        examples: ["taskfold show card-1", "taskfold show 1a2b3c4d --json"],
      }),
    )
    .action(async (id: string, options: JsonFlag) => {
      await withProject(
        run,
        async (store, displayIds, dataDir, registry) => {
          const card = await resolveCard(store, id, displayIds);
          if (options.json) {
            out.json("card", { card: toCardDetail(card, displayIds, registry, dataDir) });
            return;
          }
          printCardDetail(out, card, displayIds, registry);
        }
      );
    });

  program
    .command("create")
    .argument("<title...>", "card title (several words are joined with spaces)")
    .description("create a card")
    .option("--notes <text>", "card body")
    .option("--notes-file <path>", "read the card body from a file (- for stdin)")
    .option("--status <status>", "initial status (default: the project's default, normally todo; see `taskfold statuses`)", parseStatus)
    .option("--priority <priority>", `priority (${TASKFOLD_PRIORITIES.join(", ")})`, parsePriority, "normal")
    .option("--labels <items>", "comma-separated labels")
    .option("--agent <id>", "assigned agent id")
    .option(
      "--kind <kind>",
      `card kind (${TASKFOLD_CARD_KINDS.join(", ")}; "requirement" makes it a requirement card)`,
      parseKind,
    )
    .option(
      "--requirement <id>",
      "put the card under this requirement card (uuid, unique prefix, or card-N); implies its board",
    )
    .option(
      "--milestone <id>",
      "put the card in this active milestone (id or unique prefix; see `taskfold milestone list`)",
    )
    .option(
      "--board <id>",
      "board to put the card on (default: the only board already in use, or 'default' in an empty repository)",
      parseBoardId,
    )
    .option("--json", "print one JSON object (kind: card)")
    .addHelpText(
      "after",
      helpText({
        reads: "existing cards (to pick the default board) and the board's milestones",
        writes: "a new card file under .taskfold/cards/ and its state under .taskfold/.runtime/",
        examples: [
          'taskfold create "Fix the login redirect"',
          'taskfold create "Write release notes" --labels docs,release --priority high --json',
          'taskfold create "Investigate flaky test" --notes-file notes.md --status backlog',
          'taskfold create "Billing" --kind requirement',
          'taskfold create "Invoices" --kind requirement --requirement card-12',
          'taskfold create "Ship the beta build" --milestone 7f3a9c21',
        ],
      }),
    )
    .action(
      async (
        titleWords: string[],
        options: JsonFlag & {
          notes?: string;
          notesFile?: string;
          status?: string;
          priority: string;
          labels?: string;
          agent?: string;
          kind?: string;
          requirement?: string;
          milestone?: string;
          board?: string;
        },
      ) => {
        exclusive(options, "notes", "notesFile", "--notes", "--notes-file");
        const parsedKind = options.kind === undefined ? undefined : parseKind(options.kind);
        const notes =
          options.notesFile !== undefined ? await readTextSource(options.notesFile, run, "--notes-file") : options.notes;
        await withProject(
          run,
          async (store, displayIds, dataDir, registry) => {
            if (options.status !== undefined) {
              assertKnownStatuses(registry, [options.status]);
              assertNotCompletingDirectly(registry, options.status, undefined);
            }
            // 挂需求时默认落在需求卡所在的 board（避免“repo 里有多个 board”的误报 AMBIGUOUS）。
            const requirement = options.requirement
              ? await resolveCard(store, options.requirement, displayIds)
              : undefined;
            const boardId = await resolveCreateBoard(
              store,
              options.board ?? (requirement ? cardBoardId(requirement) : undefined),
            );
            // store.create 不校验里程碑：在这里确认它存在、在这个 board 上、还是 active（与 moveMilestone 同一条规则）。
            const milestone =
              options.milestone === undefined
                ? undefined
                : await resolveMilestoneOption(store, boardId, options.milestone);
            if (milestone && milestone.state !== "active") {
              throw new TaskfoldCliError(
                "REJECTED",
                "target milestone must be an active milestone in the current project.",
                { milestoneId: milestone.id, state: milestone.state },
              );
            }
            const created = await store.create({
              title: titleWords.join(" "),
              notes,
              status: options.status,
              priority: options.priority,
              labels: splitList(options.labels),
              agentId: options.agent,
              boardId,
              ...(parsedKind ? { kind: parsedKind } : {}),
              ...(requirement ? { requirementId: requirement.id } : {}),
              ...(milestone ? { milestoneId: milestone.id } : {}),
            });
            // 按落盘后的样子输出：md 里 created_date 只到分钟，不重读的话这里的 createdAt 与之后
            // `show` 看到的不一致。
            const card = (await store.get(created.id)) ?? created;
            displayIds = readCardDisplayIds(dataDir);
            if (options.json) {
              out.json("card", { card: toCardDetail(card, displayIds, registry, dataDir) });
              return;
            }
            printCardDetail(out, card, displayIds, registry);
          }
        );
      },
    );

  program
    .command("update")
    .argument("<id>", "card UUID, unique UUID prefix, or card-N display number")
    .description(
      "change a card. Field flags are incremental and need no revision; replacing the whole " +
        "body (--notes / --notes-file) requires --expect-revision",
    )
    .option("--title <title>", "new title")
    .option("--status <status>", "move to this status (see `taskfold statuses`)", parseStatus)
    .option("--priority <priority>", `new priority (${TASKFOLD_PRIORITIES.join(", ")})`, parsePriority)
    .option("--add-label <label>", "add a label (repeatable)", collect)
    .option("--remove-label <label>", "remove a label (repeatable)", collect)
    .option("--agent <id>", 'assign an agent ("" clears it)')
    .option(
      "--requirement <id>",
      'move the card under this requirement card (uuid, unique prefix, or card-N; "" detaches it)',
    )
    .option(
      "--milestone <id>",
      "move the card into this active milestone (id or unique prefix; see `taskfold milestone list`), or 'unassigned' to take it out of every milestone",
    )
    .option("--append-notes <text>", "append a paragraph to the card body")
    .option("--append-notes-file <path>", "append a paragraph read from a file (- for stdin)")
    .option("--notes <text>", "replace the whole card body (needs --expect-revision)")
    .option("--notes-file <path>", "replace the whole card body from a file, - for stdin (needs --expect-revision)")
    .option(
      "--expect-revision <n>",
      "only write if the card is still at this revision (from `show --json`); otherwise CONFLICT",
      parseRevision,
    )
    .option("--json", "print one JSON object (kind: card)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card's file under .taskfold/cards/",
        writes:
          "that card's file and its state under .taskfold/.runtime/. Field flags are applied to the\n" +
          "          latest version of the card (re-read and retried on a concurrent write), so other\n" +
          "          fields changed meanwhile are kept.",
        examples: [
          "taskfold update 1a2b3c4d --status running",
          'taskfold update 1a2b3c4d --append-notes "Root cause: stale cache key." --add-label bug',
          "taskfold update 1a2b3c4d --status cancelled --json",
          "taskfold update 1a2b3c4d --notes-file body.md --expect-revision 7 --json",
          "taskfold update 1a2b3c4d --requirement card-12",
          'taskfold update 1a2b3c4d --requirement ""',
          "taskfold update 1a2b3c4d --milestone 7f3a9c21",
          "taskfold update 1a2b3c4d --milestone unassigned",
        ],
      }),
    )
    .action(
      async (
        id: string,
        options: JsonFlag & {
          title?: string;
          status?: string;
          priority?: string;
          addLabel?: string[];
          removeLabel?: string[];
          agent?: string;
          requirement?: string;
          milestone?: string;
          appendNotes?: string;
          appendNotesFile?: string;
          notes?: string;
          notesFile?: string;
          expectRevision?: number;
        },
      ) => {
        exclusive(options, "notes", "notesFile", "--notes", "--notes-file");
        exclusive(options, "appendNotes", "appendNotesFile", "--append-notes", "--append-notes-file");
        const addLabels = options.addLabel ?? [];
        const removeLabels = options.removeLabel ?? [];
        const replacesBody = options.notes !== undefined || options.notesFile !== undefined;
        const appendsBody = options.appendNotes !== undefined || options.appendNotesFile !== undefined;
        if (replacesBody && appendsBody) {
          throw new TaskfoldCliError("INVALID_ARGUMENT", "replace the body or append to it, not both.");
        }
        if (replacesBody && options.expectRevision === undefined) {
          throw new TaskfoldCliError(
            "REVISION_REQUIRED",
            "replacing the whole body needs --expect-revision <n>; read it with `taskfold show <id> --json`.",
          );
        }
        const notes =
          options.notesFile !== undefined ? await readTextSource(options.notesFile, run, "--notes-file") : options.notes;
        const appendNotes =
          options.appendNotesFile !== undefined
            ? await readTextSource(options.appendNotesFile, run, "--append-notes-file")
            : options.appendNotes;
        const hasFieldChange =
          options.title !== undefined ||
          options.status !== undefined ||
          options.priority !== undefined ||
          options.agent !== undefined ||
          addLabels.length > 0 ||
          removeLabels.length > 0 ||
          notes !== undefined ||
          appendNotes !== undefined;
        // `--requirement ""` 是"移回未归属"，所以按“给没给这个 flag”判定，不是按值。
        const hasRequirementChange = options.requirement !== undefined;
        const hasMilestoneChange = options.milestone !== undefined;
        if (!hasFieldChange && !hasRequirementChange && !hasMilestoneChange) {
          throw new TaskfoldCliError(
            "INVALID_ARGUMENT",
            "nothing to update; pass at least one of --title, --status, --priority, --add-label, " +
              "--remove-label, --agent, --requirement, --milestone, --append-notes, --notes.",
          );
        }
        await withProject(
          run,
          async (store, displayIds, dataDir, registry) => {
            if (options.status !== undefined) {
              assertKnownStatuses(registry, [options.status]);
              assertNotCompletingDirectly(registry, options.status, id);
            }
            const target = await resolveCard(store, id, displayIds);
            const requirement = hasRequirementChange && options.requirement
              ? await resolveCard(store, options.requirement, displayIds)
              : undefined;
            // 里程碑同样先解析：id 找不到时在写任何字段之前就报错。`undefined` = 给了 `unassigned`。
            const milestone =
              options.milestone === undefined
                ? undefined
                : await resolveMilestoneOption(store, cardBoardId(target), options.milestone);
            // 字段先写：`--expect-revision` 的校验在 updateCardWithRetry 里，不匹配时一个字都不写，
            // 挂在后面的需求 / 里程碑移动不会发生。
            let card = hasFieldChange
              ? await updateCardWithRetry(
                  store,
                  target.id,
                  (current) => ({
                    ...(options.title !== undefined ? { title: options.title } : {}),
                    ...(options.status !== undefined ? { status: options.status } : {}),
                    ...(options.priority !== undefined ? { priority: options.priority } : {}),
                    ...(options.agent !== undefined ? { agentId: options.agent } : {}),
                    ...(addLabels.length || removeLabels.length
                      ? {
                          labels: [
                            ...current.labels,
                            ...addLabels.filter((label) => !current.labels.includes(label)),
                          ].filter((label) => !removeLabels.includes(label)),
                        }
                      : {}),
                    ...(notes !== undefined ? { notes } : {}),
                    ...(appendNotes !== undefined
                      ? { notes: current.notes?.trim() ? `${current.notes.trimEnd()}\n\n${appendNotes}` : appendNotes }
                      : {}),
                  }),
                  options.expectRevision,
                )
              : target;
            if (hasRequirementChange || hasMilestoneChange) {
              if (!hasFieldChange && options.expectRevision !== undefined && target.revision !== options.expectRevision) {
                throw new TaskfoldCliError(
                  "CONFLICT",
                  `card ${target.id} is at revision ${target.revision}, not ${options.expectRevision}`,
                  { id: target.id, currentRevision: target.revision },
                );
              }
              if (hasRequirementChange) {
                card = await store.setCardRequirement(card.id, requirement?.id);
              }
              if (hasMilestoneChange) {
                card = await moveCardToMilestone(store, card, milestone);
              }
            }
            if (options.json) {
              out.json("card", { card: toCardDetail(card, displayIds, registry, dataDir) });
              return;
            }
            printCardDetail(out, card, displayIds, registry);
          }
        );
      },
    );

  program
    .command("submit")
    .argument("<card>", "card UUID, unique UUID prefix, or card-N display number")
    .description(
      "ask for a card to be completed: attach evidence and move it to review (a human approves it on the board); " +
        "in a project without a review status the card is completed directly",
    )
    .requiredOption(
      "--evidence <ref>",
      `what proves the work, repeatable: a commit SHA (or HEAD), a ./path in the repository, or an http(s) URL`,
      collect,
    )
    .option("--summary <text>", "what changed, recorded as a comment on the card")
    .option("--summary-file <path>", "read the summary from a file (- for stdin)")
    .option("--json", "print one JSON object (kind: submission)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card's file under .taskfold/cards/; git, to check commits",
        writes: "that card's file (status, proof, a comment) and its state under .taskfold/.runtime/",
        examples: [
          'taskfold submit card-12 --evidence HEAD --summary "Redirect /login to /signin; tests added."',
          "taskfold submit card-12 --evidence 1a2b3c4 --evidence ./docs/login.md --evidence https://example.com/pr/7 --json",
        ],
      }),
    )
    .action(async (id: string, options: JsonFlag & { evidence: string[]; summary?: string; summaryFile?: string }) => {
      exclusive(options, "summary", "summaryFile", "--summary", "--summary-file");
      const summary =
        options.summaryFile !== undefined ? await readTextSource(options.summaryFile, run, "--summary-file") : options.summary;
      await withProject(run, async (store, displayIds, dataDir, registry) => {
        const evidence = parseEvidenceArguments(options.evidence, { cwd: run.cwd, projectRoot: projectRootOf(dataDir) });
        const card = await resolveCard(store, id, displayIds);
        const result = await store.requestCompletion(card.id, { evidence, summary });
        const evidenceViews = evidence.map((entry) => ({
          kind: entry.kind,
          value: entry.kind === "commit" ? entry.sha : entry.kind === "path" ? entry.path : entry.url,
        }));
        if (options.json) {
          out.json("submission", {
            target: result.target,
            evidence: evidenceViews,
            card: toCardDetail(result.card, displayIds, registry, dataDir),
          });
          return;
        }
        const ref = displayIds.get(card.id) ?? card.id.slice(0, SHORT_ID_LENGTH);
        out.line(
          result.target === "review"
            ? `Submitted ${ref} for review with ${evidence.length} piece(s) of evidence; a human approves it on the board.`
            : `Completed ${ref} with ${evidence.length} piece(s) of evidence (this project has no review status).`,
        );
      });
    });

  program
    .command("delete")
    .argument("<id>", "card UUID, unique UUID prefix, or card-N display number")
    .description("delete a card permanently (its file and runtime state)")
    .option("--json", "print one JSON object (kind: card-deleted)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card's file under .taskfold/cards/",
        writes:
          "removes that file and its state under .taskfold/.runtime/, and drops links to it from\n" +
          "          other cards",
        examples: ["taskfold delete 1a2b3c4d", "taskfold delete 1a2b3c4d --json"],
      }),
    )
    .action(async (id: string, options: JsonFlag) => {
      await withProject(
        run,
        async (store, displayIds, _dataDir, registry) => {
          const card = await resolveCard(store, id, displayIds);
          const { deleted } = await store.delete(card.id);
          if (!deleted) {
            throw new TaskfoldCliError("NOT_FOUND", `card not found: ${card.id}`, { id: card.id });
          }
          if (options.json) {
            out.json("card-deleted", { id: card.id });
            return;
          }
          out.line(`Deleted ${card.id} (${card.title})`);
        }
      );
    });

  program
    .command("attach")
    .argument("<id>", "card UUID, unique UUID prefix, or card-N display number")
    .argument("<file...>", "image file(s): png, jpg, gif, webp, avif or bmp")
    .description(
      "store image(s) in the card's folder under .taskfold/attachments/ and print the Markdown to reference them",
    )
    .option("--append-notes", "also append the image Markdown to the card body")
    .option("--json", "print one JSON object (kind: card-images)")
    .addHelpText(
      "after",
      helpText({
        reads: "the image files you pass, and the card's file under .taskfold/cards/",
        writes:
          ".taskfold/attachments/<card uuid>/<name>.<ext> (the first image upgrades the project to\n" +
          "          format_version 3: older Taskfold clients become read-only for it). With --append-notes,\n" +
          "          also the card's file. There is no size limit.",
        examples: [
          "taskfold attach card-3 shot.png",
          "taskfold attach card-3 a.png b.png --append-notes --json",
        ],
      }),
    )
    .action(async (id: string, files: string[], options: JsonFlag & { appendNotes?: boolean }) => {
      await withProject(
        run,
        async (store, displayIds, dataDir, registry) => {
          const target = await resolveCard(store, id, displayIds);
          const images: Array<{
            file: string;
            name: string;
            ref: string;
            markdown: string;
            mimeType: string;
            byteSize: number;
          }> = [];
          for (const file of files) {
            let bytes: Buffer;
            try {
              bytes = fs.readFileSync(path.resolve(run.cwd, file));
            } catch (error) {
              throw new TaskfoldCliError("INVALID_ARGUMENT", `cannot read ${file}: ${(error as Error).message}`);
            }
            let stored;
            try {
              stored = await store.addCardImage(target.id, {
                fileName: path.basename(file),
                contentBase64: bytes.toString("base64"),
              });
            } catch (error) {
              // 非图片 / 空文件是输入问题，不是内部错误。
              if (/^card image /.test((error as Error).message)) {
                throw new TaskfoldCliError("INVALID_ARGUMENT", `${file}: ${(error as Error).message}`);
              }
              throw error;
            }
            const alt = path.basename(file, path.extname(file));
            images.push({
              file,
              name: stored.name,
              ref: stored.ref,
              markdown: `![${alt}](${stored.ref})`,
              mimeType: stored.mimeType,
              byteSize: stored.byteSize,
            });
          }
          let card: TaskfoldCard | undefined;
          if (options.appendNotes) {
            const addition = images.map((image) => image.markdown).join("\n\n");
            card = await updateCardWithRetry(store, target.id, (current) => ({
              notes: current.notes?.trim() ? `${current.notes.trimEnd()}\n\n${addition}` : addition,
            }));
          }
          if (options.json) {
            out.json("card-images", {
              cardId: target.id,
              images,
              card: card ? toCardDetail(card, displayIds, registry, dataDir) : null,
            });
            return;
          }
          for (const image of images) {
            out.line(image.markdown);
          }
        }
      );
    });

  program
    .command("brief")
    .description(
      "summarize the board in at most 25 lines: waiting for answers, in progress, blocked, assigned to you, next up",
    )
    .option("--agent <id>", "your agent id: adds 'Assigned to you' and leaves out cards assigned to someone else")
    .option("--board <id>", "only cards on this board (default: all boards)", parseBoardId)
    .option("--json", "print one JSON object (kind: brief)")
    .addHelpText(
      "after",
      helpText({
        reads: "all cards under .taskfold/cards/",
        examples: ["taskfold brief", "taskfold brief --agent claude --json"],
      }),
    )
    .action(async (options: JsonFlag & { agent?: string; board?: string }) => {
      await withProject(run, async (store, displayIds, _dataDir, registry) => {
        // 依赖要按全部卡判断（父卡可以在别的看板上、可以已归档），看板只限定摘要哪些卡。
        const brief = buildTaskfoldBrief(await store.list(), registry, { agentId: options.agent, boardId: options.board });
        if (options.json) {
          out.json("brief", toBriefView(brief, displayIds, registry));
          return;
        }
        for (const line of renderBriefLines(brief, displayIds)) {
          out.line(line);
        }
      });
    });

  program
    .command("verify")
    .argument("[card]", "check only this card (UUID, unique prefix, or card-N)")
    .description(
      "check with git whether done and in-review cards really shipped: are their commits (submit evidence, " +
        "or commits whose subject mentions card-N) on the main branch? Read-only; exits 0",
    )
    .option("--base <ref>", "branch that counts as shipped (default: origin/HEAD, else main, else master)")
    .option("--all", "also list cards that are merged or have no linked commits")
    .option("--json", "print one JSON object (kind: delivery-check; always lists every checked card)")
    .addHelpText(
      "after",
      helpText({
        reads: "all cards under .taskfold/cards/; the repository's git history (log, cat-file, rev-list)",
        examples: ["taskfold verify", "taskfold verify card-12 --base origin/release --json"],
      }),
    )
    .action(async (id: string | undefined, options: JsonFlag & { base?: string; all?: boolean }) => {
      await withProject(run, async (store, displayIds, dataDir, registry) => {
        const withDisplayId = (card: TaskfoldCard): TaskfoldCard =>
          card.displayId || !displayIds.has(card.id) ? card : { ...card, displayId: displayIds.get(card.id) };
        const cards = id
          ? [await resolveCard(store, id, displayIds)]
          : deliveryTargetCards(await store.list(), registry);
        const report = await verifyTaskfoldDelivery({
          repoRoot: projectRootOf(dataDir),
          cards: cards.map(withDisplayId),
          base: options.base,
        });
        if (options.base && report.reason === "no-base") {
          throw new TaskfoldCliError("INVALID_ARGUMENT", `--base: no such ref: ${options.base}`);
        }
        const byId = new Map(cards.map((card) => [card.id, card]));
        const results = report.results.map((result) => {
          const card = byId.get(result.cardId)!;
          return {
            ...result,
            displayId: displayIds.get(card.id) ?? null,
            title: card.title,
            phase: cardPhase(card, registry),
          };
        });
        if (options.json) {
          out.json("delivery-check", {
            repoRoot: report.repoRoot,
            base: report.base,
            reason: report.reason ?? null,
            results,
          });
          return;
        }
        if (report.reason === "not-a-repository") {
          out.line("Not a git repository: nothing to check.");
          return;
        }
        if (report.reason === "no-base") {
          out.line("No main branch found (origin/HEAD, main or master); pass --base <ref>.");
          return;
        }
        const attention = results.filter((result) => result.state === "unmerged" || result.state === "missing");
        const none = results.filter((result) => result.state === "none").length;
        out.line(
          `Delivery check against ${report.base!.ref} (${report.base!.sha.slice(0, 7)}): ${results.length} card(s) checked, ` +
            `${attention.length} need attention${none ? `, ${none} without linked commits` : ""}.`,
        );
        const shown = options.all ? results : attention;
        for (const result of shown) {
          const ref = result.displayId ?? result.cardId.slice(0, SHORT_ID_LENGTH);
          const commit = result.commits.find((entry) => entry.inBase !== true) ?? result.commits[0];
          const detail =
            result.state === "missing"
              ? `evidence commit ${result.commits.find((entry) => !entry.exists)?.sha.slice(0, 7)} no longer exists`
              : result.state === "unmerged"
                ? `${commit!.sha.slice(0, 7)} ${commit!.subject ? `"${commit!.subject}" ` : ""}is not on ${report.base!.ref}`
                : result.state === "none"
                  ? "no commit mentions this card"
                  : `${result.commits.filter((entry) => entry.inBase).length} commit(s) on ${report.base!.ref}${result.staleEvidence ? " (evidence commit was rewritten)" : ""}`;
          out.line(`  ${ref}  ${result.state.padEnd(8)}  ${result.title}  -- ${detail}`);
        }
        if (!options.all && none > 0) {
          out.line("Put the card in commit subjects (card-12: ...) or submit with --evidence; --all lists every card.");
        }
      });
    });

  program
    .command("boards")
    .description("list the boards that have cards, with counts, and the default board for `create`")
    .option("--json", "print one JSON object (kind: board-list)")
    .addHelpText(
      "after",
      helpText({
        reads: "all cards under .taskfold/cards/",
        examples: ["taskfold boards", "taskfold boards --json"],
      }),
    )
    .action(async (options: JsonFlag) => {
      await withProject(
        run,
        async (store, displayIds, _dataDir, registry) => {
          const cards = await store.list();
          const inUse = new Set(boardsInUse(cards));
          const defaultBoardId = defaultBoardFor(cards) ?? null;
          const boards = (await store.listBoards()).boards
            .filter((board) => inUse.has(board.id) || board.id === defaultBoardId)
            .map((board) => ({
              id: board.id,
              total: board.total,
              active: board.active,
              archived: board.archived,
              byStatus: board.byStatus,
            }));
          if (options.json) {
            out.json("board-list", { defaultBoardId, boards });
            return;
          }
          for (const board of boards) {
            const marker = board.id === defaultBoardId ? "*" : " ";
            out.line(`${marker} ${board.id}  total ${board.total}  active ${board.active}  archived ${board.archived}`);
          }
          if (defaultBoardId === null) {
            out.line("Several boards are in use: pass --board <id> to `create`.");
          }
        }
      );
    });

  // 结构化问题（card-88）：agent 卡在需要人决定的地方时用 `ask` 记下，人在看板上回答，
  // `wait` 轮询拿到回答。问题存在卡片 md 里（随 Git 走）；首次提问把项目升到格式版本 5。

  const questionLine = (question: TaskfoldCliQuestion): string => {
    const head = `${out.dim(question.shortId)}  ${question.status.padEnd(9)} ${question.displayId ?? question.cardId.slice(0, SHORT_ID_LENGTH)}  ${question.text}`;
    if (question.status === "answered") {
      return `${head}\n${out.dim("          answer:")} ${question.answer}`;
    }
    return head;
  };

  const printWaitResult = (result: QuestionWaitResult, displayIds: CardDisplayIds, registry: TaskfoldStatusRegistry, options: JsonFlag) => {
    const questions = result.questions.map((question) => toQuestionView(result.card, question, displayIds));
    if (options.json) {
      out.json("question-wait", {
        card: toCardSummary(result.card, displayIds, registry),
        questions,
        waitedMs: result.waitedMs,
      });
      return;
    }
    if (questions.length === 0) {
      out.line("No unanswered questions on this card.");
    }
    for (const question of questions) {
      out.line(questionLine(question));
    }
  };

  const waitOptions = (command: Command, defaults: { timeout: boolean }): Command =>
    command
      .option(
        "--timeout <seconds>",
        `give up after this many seconds (default ${DEFAULT_WAIT_TIMEOUT_S}${defaults.timeout ? "" : ", with --wait"}; 0 checks once)`,
        parseWaitSeconds(0, MAX_WAIT_TIMEOUT_S),
      )
      .option("--interval <seconds>", `seconds between checks (default ${DEFAULT_WAIT_INTERVAL_S})`, parseWaitSeconds(0.2, 60));

  waitOptions(
    program
      .command("ask")
      .argument("<card>", "card UUID, unique UUID prefix, or card-N display number")
      .argument("<text...>", "the question (several words are joined with spaces)")
      .description("record a question on a card for a human to answer on the board (the card cannot be claimed until it is answered)")
      .option("--from <name>", "who is asking, e.g. your agent name (shown next to the question)")
      .option("--wait", "after asking, wait for the answer like `taskfold wait`"),
    { timeout: false },
  )
    .option("--json", "print one JSON object (kind: question; with --wait, kind: question-wait)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card's file under .taskfold/cards/",
        writes:
          "the card's file (its list of questions) and its state under .taskfold/.runtime/; the first question\n" +
          "          in a repository raises format_version in .taskfold/config.yml to 5",
        examples: [
          'taskfold ask card-12 "Keep the old /login route, or redirect it to /signin?"',
          'taskfold ask card-12 "Which database should the cache use?" --from claude --wait --json',
        ],
      }),
    )
    .action(
      async (
        id: string,
        words: string[],
        options: JsonFlag & { from?: string; wait?: boolean; timeout?: number; interval?: number },
      ) => {
        await withProject(run, async (store, displayIds, _dataDir, registry) => {
          const card = await resolveCard(store, id, displayIds);
          const { card: updated, question } = await store.askQuestion(card.id, {
            text: words.join(" "),
            askedBy: options.from,
          });
          if (options.wait) {
            const result = await waitForQuestions(store, card.id, [question.id], {
              timeoutMs: (options.timeout ?? DEFAULT_WAIT_TIMEOUT_S) * 1000,
              intervalMs: (options.interval ?? DEFAULT_WAIT_INTERVAL_S) * 1000,
            });
            printWaitResult(result, displayIds, registry, options);
            return;
          }
          const view = toQuestionView(updated, question, displayIds);
          if (options.json) {
            out.json("question", { question: view });
            return;
          }
          out.line(`Asked ${questionLine(view)}`);
          out.line(
            `Wait for the answer with: taskfold wait ${view.displayId ?? view.cardId} --question ${view.shortId}`,
          );
        });
      },
    );

  program
    .command("answer")
    .argument("<card>", "card UUID, unique UUID prefix, or card-N display number")
    .argument("[text...]", "the answer (several words are joined with spaces)")
    .description("answer a question on a card (normally a human answers on the board)")
    .option("--question <id>", "question id or unique prefix (default: the card's only unanswered question)")
    .option("--text-file <path>", "read the answer from a file (- for stdin)")
    .option("--from <name>", "who is answering (default: cli)")
    .option("--json", "print one JSON object (kind: question)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card's file under .taskfold/cards/",
        writes: "the card's file (its list of questions) and its state under .taskfold/.runtime/",
        examples: [
          'taskfold answer card-12 "Redirect it; the old route goes away in 2.0."',
          "taskfold answer card-12 --question 1a2b3c4d --text-file answer.md --json",
        ],
      }),
    )
    .action(async (id: string, words: string[], options: JsonFlag & { question?: string; textFile?: string; from?: string }) => {
      if (words.length > 0 && options.textFile !== undefined) {
        throw new TaskfoldCliError("INVALID_ARGUMENT", "pass the answer as text or --text-file, not both.");
      }
      const answer = options.textFile !== undefined ? await readTextSource(options.textFile, run, "--text-file") : words.join(" ");
      if (!answer.trim()) {
        throw new TaskfoldCliError("INVALID_ARGUMENT", "the answer must not be empty.");
      }
      await withProject(run, async (store, displayIds) => {
        const card = await resolveCard(store, id, displayIds);
        const question = options.question ? pickQuestion(card, options.question) : pickOnlyOpenQuestion(card);
        const updated = await store.answerQuestions(card.id, {
          answers: [{ questionId: question.id, answer }],
          answeredBy: options.from ?? "cli",
        });
        const view = toQuestionView(updated, pickQuestion(updated, question.id), displayIds);
        if (options.json) {
          out.json("question", { question: view });
          return;
        }
        out.line(`Answered ${questionLine(view)}`);
      });
    });

  waitOptions(
    program
      .command("wait")
      .argument("<card>", "card UUID, unique UUID prefix, or card-N display number")
      .description(
        "wait until a card's questions are answered (or withdrawn); polls the card file without locking it",
      )
      .option("--question <id>", "wait for this question only (default: every unanswered question on the card)"),
    { timeout: true },
  )
    .option("--json", "print one JSON object (kind: question-wait)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card's file under .taskfold/cards/, every --interval seconds until --timeout",
        examples: [
          "taskfold wait card-12",
          "taskfold wait card-12 --question 1a2b3c4d --timeout 300 --json",
        ],
      }),
    )
    .action(async (id: string, options: JsonFlag & { question?: string; timeout?: number; interval?: number }) => {
      await withProject(run, async (store, displayIds, _dataDir, registry) => {
        const card = await resolveCard(store, id, displayIds);
        const questionIds = options.question ? [pickQuestion(card, options.question).id] : [];
        const result = await waitForQuestions(store, card.id, questionIds, {
          timeoutMs: (options.timeout ?? DEFAULT_WAIT_TIMEOUT_S) * 1000,
          intervalMs: (options.interval ?? DEFAULT_WAIT_INTERVAL_S) * 1000,
        });
        printWaitResult(result, displayIds, registry, options);
      });
    });

  const questionsCommand = program
    .command("questions")
    .description("list the questions on cards, or withdraw one");

  questionsCommand
    .command("list", { isDefault: true })
    .description("list unanswered questions across the repository (--all includes answered and withdrawn)")
    .option("--all", "include answered and withdrawn questions")
    .option("--card <id>", "only this card's questions")
    .option("--board <id>", "only cards on this board", parseBoardId)
    .option("--json", "print one JSON object (kind: question-list)")
    .addHelpText(
      "after",
      helpText({
        reads: "all cards under .taskfold/cards/",
        examples: ["taskfold questions", "taskfold questions list --all --card card-12 --json"],
      }),
    )
    .action(async (options: JsonFlag & { all?: boolean; card?: string; board?: string }) => {
      await withProject(run, async (store, displayIds) => {
        const cards = options.card
          ? [await resolveCard(store, options.card, displayIds)]
          : (await store.list(options.board ? { boardId: options.board } : {})).filter((card) => !card.metadata?.archivedAt);
        const questions = cards
          .flatMap((card) => toQuestionViews(card, displayIds))
          .filter((question) => options.all || question.status === "open")
          .toSorted((left, right) => left.askedAt.localeCompare(right.askedAt));
        if (options.json) {
          out.json("question-list", { questions });
          return;
        }
        if (questions.length === 0) {
          out.line(options.all ? "No questions." : "No unanswered questions.");
        }
        for (const question of questions) {
          out.line(questionLine(question));
        }
      });
    });

  questionsCommand
    .command("withdraw")
    .argument("<card>", "card UUID, unique UUID prefix, or card-N display number")
    .requiredOption("--question <id>", "question id or unique prefix (see `taskfold questions`)")
    .description("withdraw an unanswered question you no longer need answered")
    .option("--json", "print one JSON object (kind: question)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card's file under .taskfold/cards/",
        writes: "the card's file (its list of questions) and its state under .taskfold/.runtime/",
        examples: ["taskfold questions withdraw card-12 --question 1a2b3c4d"],
      }),
    )
    .action(async (id: string, options: JsonFlag & { question: string }) => {
      await withProject(run, async (store, displayIds) => {
        const card = await resolveCard(store, id, displayIds);
        const question = pickQuestion(card, options.question);
        const updated = await store.withdrawQuestion(card.id, { questionId: question.id });
        const view = toQuestionView(updated, pickQuestion(updated, question.id), displayIds);
        if (options.json) {
          out.json("question", { question: view });
          return;
        }
        out.line(`Withdrew ${questionLine(view)}`);
      });
    });

  // 里程碑 / 来源资料 / 资料库：宿主没有网关（如 VS Code）时，AI 也要能建里程碑、挂来源、登记文档。
  // 都是 core 已有能力的薄封装，校验与错误语义全部沿用 store。

  const milestoneCommand = program
    .command("milestone")
    .description("list, create, complete and archive a board's milestones, and move cards between them");

  milestoneCommand
    .command("list")
    .description("list a board's milestones in board order")
    .option(
      "--board <id>",
      "board to list (default: the only board already in use, or 'default' in an empty repository)",
      parseBoardId,
    )
    .option("--json", "print one JSON object (kind: milestone-list)")
    .addHelpText(
      "after",
      helpText({
        reads: "the milestone files under .taskfold/milestones/ and the cards (to pick the default board)",
        examples: ["taskfold milestone list", "taskfold milestone list --board flowboard --json"],
      }),
    )
    .action(async (options: JsonFlag & { board?: string }) => {
      await withProject(run, async (store) => {
        const boardId = await resolveCreateBoard(store, options.board);
        const { milestones } = await store.listMilestones(boardId);
        if (options.json) {
          out.json("milestone-list", { boardId, milestones: milestones.map(toMilestoneView) });
          return;
        }
        if (milestones.length === 0) {
          out.line("No milestones.");
        }
        for (const milestone of milestones) {
          out.line(milestoneLine(out, milestone));
        }
      });
    });

  milestoneCommand
    .command("create")
    .argument("<board>", "board id the milestone belongs to", parseBoardId)
    .argument("<title...>", "milestone title (several words are joined with spaces)")
    .description("create an active milestone after the board's last one")
    .option("--json", "print one JSON object (kind: milestone)")
    .addHelpText(
      "after",
      helpText({
        writes: "a new milestone file under .taskfold/milestones/",
        examples: [
          'taskfold milestone create flowboard "File Storage Migration"',
          'taskfold milestone create default "Beta release" --json',
        ],
      }),
    )
    .action(async (boardId: string, titleWords: string[], options: JsonFlag) => {
      await withProject(run, async (store) => {
        const milestone = await store.createMilestone({ boardId, title: titleWords.join(" ") });
        if (options.json) {
          out.json("milestone", { milestone: toMilestoneView(milestone) });
          return;
        }
        out.line(`Created milestone ${milestoneLine(out, milestone)}`);
      });
    });

  milestoneCommand
    .command("move-card")
    .argument("<card>", "card UUID, unique UUID prefix, or card-N display number")
    .requiredOption(
      "--milestone <id>",
      "target milestone (id or unique prefix), or 'unassigned' to take the card out of every milestone",
    )
    .description("move a card into a milestone; it goes to the end of that milestone's cards")
    .option("--json", "print one JSON object (kind: card)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card's file under .taskfold/cards/ and the board's milestones",
        writes: "that card's file (milestone and position) and its state under .taskfold/.runtime/",
        examples: [
          "taskfold milestone move-card card-12 --milestone 7f3a9c21",
          "taskfold milestone move-card card-12 --milestone unassigned --json",
        ],
      }),
    )
    .action(async (id: string, options: JsonFlag & { milestone: string }) => {
      await withProject(run, async (store, displayIds, dataDir, registry) => {
        const target = await resolveCard(store, id, displayIds);
        const milestone = await resolveMilestoneOption(store, cardBoardId(target), options.milestone);
        const card = await moveCardToMilestone(store, target, milestone);
        if (options.json) {
          out.json("card", { card: toCardDetail(card, displayIds, registry, dataDir) });
          return;
        }
        printCardDetail(out, card, displayIds, registry);
      });
    });

  const milestoneTransitions = [
    {
      name: "complete",
      summary: "mark an active milestone completed (every card in it must be done or cancelled)",
      done: "Completed",
      run: (store: TaskfoldProjectStore, id: string) => store.completeMilestone(id),
    },
    {
      name: "archive",
      summary: "archive a milestone (restorable with `taskfold milestone restore`)",
      done: "Archived",
      run: (store: TaskfoldProjectStore, id: string) => store.archiveMilestone(id),
    },
    {
      name: "restore",
      summary: "make an archived or completed milestone active again",
      done: "Restored",
      run: (store: TaskfoldProjectStore, id: string) => store.restoreMilestone(id),
    },
  ] as const;
  for (const transition of milestoneTransitions) {
    milestoneCommand
      .command(transition.name)
      .argument("<id>", "milestone id or unique prefix (see `taskfold milestone list`)")
      .description(transition.summary)
      .option("--json", "print one JSON object (kind: milestone)")
      .addHelpText(
        "after",
        helpText({
          reads: "the board's milestones and (for complete) its cards",
          writes: "the milestone's file under .taskfold/milestones/",
          examples: [`taskfold milestone ${transition.name} 7f3a9c21`, `taskfold milestone ${transition.name} 7f3a9c21 --json`],
        }),
      )
      .action(async (id: string, options: JsonFlag) => {
        await withProject(run, async (store) => {
          const target = await resolveMilestone(store, id);
          const milestone = await transition.run(store, target.id);
          if (options.json) {
            out.json("milestone", { milestone: toMilestoneView(milestone) });
            return;
          }
          out.line(`${transition.done} milestone ${milestoneLine(out, milestone)}`);
        });
      });
  }

  const sourceCommand = program
    .command("source")
    .description("list or change a card's source references: labelled pointers to the documents, files or URLs it came from");

  const printSource = (cardId: string, source: TaskfoldCliSourceReference, verb: string, options: JsonFlag) => {
    if (options.json) {
      out.json("source", { cardId, source });
      return;
    }
    out.line(`${verb} source ${sourceLine(out, source)}`);
  };

  sourceCommand
    .command("list")
    .argument("<card>", "card UUID, unique UUID prefix, or card-N display number")
    .description("list a card's source references")
    .option("--json", "print one JSON object (kind: source-list)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card's file under .taskfold/cards/",
        examples: ["taskfold source list card-12", "taskfold source list card-12 --json"],
      }),
    )
    .action(async (id: string, options: JsonFlag) => {
      await withProject(run, async (store, displayIds, dataDir) => {
        const card = await resolveCard(store, id, displayIds);
        const sources = toSourceReferenceViews(card, dataDir);
        if (options.json) {
          out.json("source-list", { cardId: card.id, sources });
          return;
        }
        if (sources.length === 0) {
          out.line("No source references.");
        }
        for (const source of sources) {
          out.line(sourceLine(out, source));
        }
      });
    });

  sourceCommand
    .command("add")
    .argument("<card>", "card UUID, unique UUID prefix, or card-N display number")
    .requiredOption("--label <text>", "short label shown for the source")
    .requiredOption(
      "--target <path|url>",
      "where the source is: a project-relative path starting with ./, or a URL (one line, up to 2000 characters)",
    )
    .option("--note <text>", "optional note about the source")
    .description("attach a source reference to a card")
    .option("--json", "print one JSON object (kind: source)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card's file under .taskfold/cards/",
        writes: "the card's file (its list of source references) and its state under .taskfold/.runtime/",
        examples: [
          'taskfold source add card-12 --label "Design doc" --target ./.taskfold/documents/需求/24-子需求与子看板.md',
          'taskfold source add card-12 --label "Upstream issue" --target https://example.com/issues/7 --note "context" --json',
        ],
      }),
    )
    .action(async (id: string, options: JsonFlag & { label: string; target: string; note?: string }) => {
      await withProject(run, async (store, displayIds, dataDir) => {
        const card = await resolveCard(store, id, displayIds);
        const known = new Set((card.sourceReferences ?? []).map((reference) => reference.id));
        const updated = await store.addSourceReference(card.id, {
          label: options.label,
          target: options.target,
          note: options.note,
        });
        const added = (updated.sourceReferences ?? []).find((reference) => !known.has(reference.id))!;
        printSource(card.id, toSourceReferenceView(added, dataDir), "Added", options);
      });
    });

  sourceCommand
    .command("update")
    .argument("<card>", "card UUID, unique UUID prefix, or card-N display number")
    .requiredOption("--source <id>", "source reference id or unique prefix (see `taskfold source list`)")
    .option("--label <text>", "new label")
    .option("--target <path|url>", "new target (one line, up to 2000 characters)")
    .option("--note <text>", 'new note ("" clears it)')
    .description("change a source reference; only the fields you pass change")
    .option("--json", "print one JSON object (kind: source)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card's file under .taskfold/cards/",
        writes: "the card's file (its list of source references) and its state under .taskfold/.runtime/",
        examples: [
          'taskfold source update card-12 --source 66e094d1 --label "Design doc (final)"',
          'taskfold source update card-12 --source 66e094d1 --note "" --json',
        ],
      }),
    )
    .action(async (id: string, options: JsonFlag & { source: string; label?: string; target?: string; note?: string }) => {
      if (options.label === undefined && options.target === undefined && options.note === undefined) {
        throw new TaskfoldCliError("INVALID_ARGUMENT", "nothing to update; pass at least one of --label, --target, --note.");
      }
      await withProject(run, async (store, displayIds, dataDir) => {
        const card = await resolveCard(store, id, displayIds);
        const reference = pickById(card.sourceReferences ?? [], options.source, "source reference");
        const updated = await store.updateSourceReference(card.id, {
          sourceReferenceId: reference.id,
          label: options.label,
          target: options.target,
          note: options.note,
        });
        const changed = (updated.sourceReferences ?? []).find((entry) => entry.id === reference.id)!;
        printSource(card.id, toSourceReferenceView(changed, dataDir), "Updated", options);
      });
    });

  sourceCommand
    .command("remove")
    .argument("<card>", "card UUID, unique UUID prefix, or card-N display number")
    .requiredOption("--source <id>", "source reference id or unique prefix (see `taskfold source list`)")
    .description("remove a source reference from a card (the document or URL it points to is not touched)")
    .option("--json", "print one JSON object (kind: source-deleted)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card's file under .taskfold/cards/",
        writes: "the card's file (its list of source references) and its state under .taskfold/.runtime/",
        examples: ["taskfold source remove card-12 --source 66e094d1", "taskfold source remove card-12 --source 66e094d1 --json"],
      }),
    )
    .action(async (id: string, options: JsonFlag & { source: string }) => {
      await withProject(run, async (store, displayIds) => {
        const card = await resolveCard(store, id, displayIds);
        const reference = pickById(card.sourceReferences ?? [], options.source, "source reference");
        await store.deleteSourceReference(card.id, { sourceReferenceId: reference.id });
        if (options.json) {
          out.json("source-deleted", { cardId: card.id, id: reference.id });
          return;
        }
        out.line(`Removed source ${reference.id.slice(0, SHORT_ID_LENGTH)}  ${reference.label}`);
      });
    });

  const docsCommand = program
    .command("docs")
    .description(
      "list or change the project's document library: a registry in .taskfold/documents/ that records where " +
        "documents are. It never creates or edits the files or URLs the entries point to",
    );

  const printDocument = (document: TaskfoldCliDocument, verb: string, options: JsonFlag) => {
    if (options.json) {
      out.json("document", { document });
      return;
    }
    out.line(`${verb} document ${documentLine(out, document)}`);
  };

  docsCommand
    .command("list")
    .argument("<board>", "board id", parseBoardId)
    .description("list a board's registered documents by section")
    .option("--hidden", "include hidden documents")
    .option("--json", "print one JSON object (kind: document-list)")
    .addHelpText(
      "after",
      helpText({
        reads: "the registry entries under .taskfold/documents/",
        examples: ["taskfold docs list flowboard", "taskfold docs list flowboard --hidden --json"],
      }),
    )
    .action(async (boardId: string, options: JsonFlag & { hidden?: boolean }) => {
      await withProject(run, async (store, _displayIds, dataDir) => {
        const { documents } = await store.listProjectDocuments(boardId, { includeHidden: options.hidden === true });
        const views = documents.map((document) => toDocumentView(document, dataDir));
        if (options.json) {
          out.json("document-list", { boardId, documents: views });
          return;
        }
        if (views.length === 0) {
          out.line("No documents.");
        }
        for (const view of views) {
          out.line(documentLine(out, view));
        }
      });
    });

  docsCommand
    .command("register")
    .argument("<board>", "board id the document belongs to", parseBoardId)
    .requiredOption(
      "--key <key>",
      "key, unique in the board: lowercase letters, digits, '.', '_' or '-' (the file. and ai. prefixes are reserved)",
    )
    .requiredOption("--section <section>", `library section: ${TASKFOLD_PROJECT_DOCUMENT_SECTIONS.join(", ")}`, parseDocumentSection)
    .requiredOption("--title <title>", "document title")
    .requiredOption("--type <type>", `document type: ${TASKFOLD_PROJECT_DOCUMENT_TYPES.join(", ")}`, parseDocumentType)
    .option(
      "--target <path|url>",
      "path / link / secret_ref documents: the file path (project-relative paths start with ./), the URL, or the reference name",
    )
    .option("--content <text>", "markdown / json documents: the inline content (json must be valid)")
    .option("--content-file <path>", "markdown / json documents: read the inline content from a file (- for stdin)")
    .option("--summary <text>", "one-line description")
    .description("register a document; to point at a file in the repository use --type path --target ./<path>")
    .option("--json", "print one JSON object (kind: document)")
    .addHelpText(
      "after",
      helpText({
        reads: "the board's existing entries (key conflicts are refused)",
        writes: ".taskfold/documents/<key>.json, the registry entry only",
        examples: [
          'taskfold docs register flowboard --key spec.billing --section knowledge --type path --title "Billing spec" --target ./.taskfold/documents/需求/30-billing.md',
          'taskfold docs register flowboard --key kb.glossary --section knowledge --type markdown --title "Glossary" --content-file glossary.md --json',
        ],
      }),
    )
    .action(
      async (
        boardId: string,
        options: JsonFlag & {
          key: string;
          section: string;
          title: string;
          type: string;
          target?: string;
          content?: string;
          contentFile?: string;
          summary?: string;
        },
      ) => {
        exclusive(options, "content", "contentFile", "--content", "--content-file");
        const content =
          options.contentFile !== undefined ? await readTextSource(options.contentFile, run, "--content-file") : options.content;
        assertDocumentBodyFlags(options.type, { target: options.target, content });
        await withProject(run, async (store, _displayIds, dataDir) => {
          const document = await store.createProjectDocument({
            boardId,
            key: options.key,
            section: options.section,
            type: options.type,
            title: options.title,
            summary: options.summary,
            target: options.target,
            content,
          });
          printDocument(toDocumentView(document, dataDir), "Registered", options);
        });
      },
    );

  docsCommand
    .command("update")
    .argument("<id>", "document id or unique prefix (see `taskfold docs list`)")
    .option("--title <title>", "new title")
    .option("--summary <text>", 'new summary ("" clears it)')
    .option("--type <type>", `new document type: ${TASKFOLD_PROJECT_DOCUMENT_TYPES.join(", ")}`, parseDocumentType)
    .option("--target <path|url>", "new target (path / link / secret_ref documents)")
    .option("--content <text>", "new inline content (markdown / json documents)")
    .option("--content-file <path>", "read the new inline content from a file (- for stdin)")
    .description("change a registered document; only the fields you pass change (key and section are fixed)")
    .option("--json", "print one JSON object (kind: document)")
    .addHelpText(
      "after",
      helpText({
        reads: "the registry entry under .taskfold/documents/",
        writes: ".taskfold/documents/<key>.json, the registry entry only",
        examples: [
          'taskfold docs update 4f2a91c0 --title "Billing spec (v2)"',
          "taskfold docs update 4f2a91c0 --target ./.taskfold/documents/需求/30-billing-v2.md --json",
        ],
      }),
    )
    .action(
      async (
        id: string,
        options: JsonFlag & {
          title?: string;
          summary?: string;
          type?: string;
          target?: string;
          content?: string;
          contentFile?: string;
        },
      ) => {
        exclusive(options, "content", "contentFile", "--content", "--content-file");
        const content =
          options.contentFile !== undefined ? await readTextSource(options.contentFile, run, "--content-file") : options.content;
        if (
          options.title === undefined &&
          options.summary === undefined &&
          options.type === undefined &&
          options.target === undefined &&
          content === undefined
        ) {
          throw new TaskfoldCliError(
            "INVALID_ARGUMENT",
            "nothing to update; pass at least one of --title, --summary, --type, --target, --content.",
          );
        }
        await withProject(run, async (store, _displayIds, dataDir) => {
          const existing = await resolveDocument(store, id);
          assertDocumentBodyFlags(options.type ?? existing.type, { target: options.target, content });
          const document = await store.updateProjectDocument(existing.id, {
            title: options.title,
            summary: options.summary,
            type: options.type,
            target: options.target,
            content,
          });
          printDocument(toDocumentView(document, dataDir), "Updated", options);
        });
      },
    );

  for (const visibility of [
    { name: "hide", hidden: true, summary: "hide a document from the library (restorable with `taskfold docs restore`)", done: "Hid" },
    { name: "restore", hidden: false, summary: "show a hidden document in the library again", done: "Restored" },
  ] as const) {
    docsCommand
      .command(visibility.name)
      .argument("<id>", "document id or unique prefix (see `taskfold docs list --hidden`)")
      .description(visibility.summary)
      .option("--json", "print one JSON object (kind: document)")
      .addHelpText(
        "after",
        helpText({
          reads: "the registry entry under .taskfold/documents/",
          writes: ".taskfold/documents/<key>.json, the registry entry only",
          examples: [`taskfold docs ${visibility.name} 4f2a91c0`, `taskfold docs ${visibility.name} 4f2a91c0 --json`],
        }),
      )
      .action(async (id: string, options: JsonFlag) => {
        await withProject(run, async (store, _displayIds, dataDir) => {
          const existing = await resolveDocument(store, id);
          const document = await store.hideProjectDocument(existing.id, visibility.hidden);
          printDocument(toDocumentView(document, dataDir), visibility.done, options);
        });
      });
  }

  docsCommand
    .command("delete")
    .argument("<id>", "document id or unique prefix (see `taskfold docs list --hidden`)")
    .description("delete a registry entry (the file or URL it points to is not touched)")
    .option("--json", "print one JSON object (kind: document-deleted)")
    .addHelpText(
      "after",
      helpText({
        reads: "the registry entry under .taskfold/documents/",
        writes: "removes .taskfold/documents/<key>.json",
        examples: ["taskfold docs delete 4f2a91c0", "taskfold docs delete 4f2a91c0 --json"],
      }),
    )
    .action(async (id: string, options: JsonFlag) => {
      await withProject(run, async (store) => {
        const existing = await resolveDocument(store, id);
        const { deleted } = await store.deleteProjectDocument(existing.id);
        if (!deleted) {
          throw new TaskfoldCliError("NOT_FOUND", `document not found: ${existing.id}`, { id: existing.id });
        }
        if (options.json) {
          out.json("document-deleted", { id: existing.id });
          return;
        }
        out.line(`Deleted document ${existing.key} (${existing.title})`);
      });
    });

  const statusesCommand = program
    .command("statuses")
    .description(
      "show or change the project's statuses. Categories are fixed (unstarted, started, completed, cancelled); " +
        "the statuses inside them are the project's own and live in .taskfold/config.yml",
    );

  const printStatuses = (out2: CliOutput, statuses: readonly TaskfoldStatusDefinition[]) => {
    for (const status of statuses) {
      const flags = [status.role ? `role=${status.role}` : "", status.default ? "default" : ""].filter(Boolean);
      out2.line(
        `${status.id.padEnd(14)} ${status.category.padEnd(10)} ${(status.name ?? "").padEnd(12)} ${flags.join(" ")}`.trimEnd(),
      );
    }
  };
  const parseCategory = (value: string): TaskfoldStatusCategory => {
    if (!(TASKFOLD_STATUS_CATEGORIES as readonly string[]).includes(value)) {
      throw new InvalidArgumentError(`category must be one of: ${TASKFOLD_STATUS_CATEGORIES.join(", ")}.`);
    }
    return value as TaskfoldStatusCategory;
  };
  const parseRole = (value: string): TaskfoldStatusRole | "none" => {
    if (value !== "none" && !(TASKFOLD_STATUS_ROLES as readonly string[]).includes(value)) {
      throw new InvalidArgumentError(`role must be one of: ${TASKFOLD_STATUS_ROLES.join(", ")}, none.`);
    }
    return value as TaskfoldStatusRole | "none";
  };
  const findStatus = (list: readonly TaskfoldStatusDefinition[], statusId: string): number => {
    const index = list.findIndex((status) => status.id === statusId);
    if (index === -1) {
      throw new TaskfoldCliError("NOT_FOUND", `status not found: ${statusId}`, { status: statusId });
    }
    return index;
  };
  /** 角色与默认状态在项目里只能各有一个：给新状态设置时从原来的那个上摘掉。 */
  const takeExclusive = (
    list: TaskfoldStatusDefinition[],
    target: TaskfoldStatusDefinition,
    flags: { role?: TaskfoldStatusRole; makeDefault?: boolean },
  ) => {
    for (const status of list) {
      if (status.id === target.id) continue;
      if (flags.role && status.role === flags.role) delete status.role;
      if (flags.makeDefault && status.default) delete status.default;
    }
  };
  const saveAndPrint = async (
    store: TaskfoldProjectStore,
    next: TaskfoldStatusDefinition[],
    options: JsonFlag,
  ) => {
    const saved = await store.saveStatuses(undefined, next);
    if (options.json) {
      out.json("status-list", { configured: true, statuses: saved });
      return;
    }
    printStatuses(out, saved);
  };

  statusesCommand
    .command("list", { isDefault: true })
    .description("list the project's statuses in board order")
    .option("--json", "print one JSON object (kind: status-list)")
    .action(async (options: JsonFlag) => {
      await withProject(run, async (store, _displayIds, _dataDir, registry) => {
        const configured = await store.hasStatusConfig(undefined);
        const statuses = await store.listStatuses(undefined);
        if (options.json) {
          out.json("status-list", { configured, statuses });
          return;
        }
        printStatuses(out, statuses);
        if (!configured) {
          out.line("Defaults: run `taskfold migrate` to write this project's own statuses.");
        }
      });
    });

  statusesCommand
    .command("add")
    .argument("<id>", "status id (lowercase letters, digits, - or _)")
    .requiredOption("--category <category>", `category: ${TASKFOLD_STATUS_CATEGORIES.join(", ")}`, parseCategory)
    .option("--name <name>", "display name (default: a built-in name for the standard ids)")
    .option("--color <color>", "board column accent, e.g. #2563eb")
    .option("--role <role>", `engine role: ${TASKFOLD_STATUS_ROLES.join(", ")} (moves it from the status that has it)`, parseRole)
    .option("--default", "make this the status new cards start in (unstarted only)")
    .option("--before <id>", "insert before this status (default: after the last status of the same category)")
    .option("--json", "print one JSON object (kind: status-list)")
    .addHelpText("after", helpText({ writes: ".taskfold/config.yml (statuses; first write upgrades format_version to 4)", examples: ["taskfold statuses add testing --category started --name Testing --before review"] }))
    .action(async (statusId: string, options: JsonFlag & {
      category: TaskfoldStatusCategory;
      name?: string;
      color?: string;
      role?: TaskfoldStatusRole | "none";
      default?: boolean;
      before?: string;
    }) => {
      if (!TASKFOLD_STATUS_ID_PATTERN.test(statusId)) {
        throw new TaskfoldCliError("INVALID_ARGUMENT", `status id must match ${TASKFOLD_STATUS_ID_PATTERN}.`);
      }
      await withProject(run, async (store, _displayIds, _dataDir, registry) => {
        const list = (await store.listStatuses(undefined)).map((status) => ({ ...status }));
        if (list.some((status) => status.id === statusId)) {
          throw new TaskfoldCliError("REJECTED", `status already exists: ${statusId}`, { status: statusId });
        }
        const created: TaskfoldStatusDefinition = {
          id: statusId,
          category: options.category,
          ...(options.name ? { name: options.name } : {}),
          ...(options.color ? { color: options.color } : {}),
          ...(options.role && options.role !== "none" ? { role: options.role } : {}),
          ...(options.default ? { default: true } : {}),
        };
        takeExclusive(list, created, { role: created.role, makeDefault: options.default === true });
        const lastOfCategory = list.findLastIndex((status) => status.category === options.category);
        const at = options.before !== undefined ? findStatus(list, options.before) : lastOfCategory + 1;
        list.splice(at, 0, created);
        await saveAndPrint(store, list, options);
      });
    });

  statusesCommand
    .command("edit")
    .argument("<id>", "status id")
    .option("--name <name>", 'display name ("" clears it)')
    .option("--category <category>", `category: ${TASKFOLD_STATUS_CATEGORIES.join(", ")}`, parseCategory)
    .option("--color <color>", 'column accent ("" clears it)')
    .option("--role <role>", `engine role: ${TASKFOLD_STATUS_ROLES.join(", ")}, or none to clear`, parseRole)
    .option("--default", "make this the status new cards start in (unstarted only)")
    .option("--json", "print one JSON object (kind: status-list)")
    .action(async (statusId: string, options: JsonFlag & {
      name?: string;
      category?: TaskfoldStatusCategory;
      color?: string;
      role?: TaskfoldStatusRole | "none";
      default?: boolean;
    }) => {
      await withProject(run, async (store, _displayIds, _dataDir, registry) => {
        const list = (await store.listStatuses(undefined)).map((status) => ({ ...status }));
        const status = list[findStatus(list, statusId)]!;
        if (options.name !== undefined) {
          if (options.name === "") delete status.name;
          else status.name = options.name;
        }
        if (options.color !== undefined) {
          if (options.color === "") delete status.color;
          else status.color = options.color;
        }
        if (options.category !== undefined) status.category = options.category;
        if (options.role !== undefined) {
          if (options.role === "none") delete status.role;
          else status.role = options.role;
        }
        if (options.default) status.default = true;
        if (status.category !== "unstarted") delete status.default;
        takeExclusive(list, status, {
          ...(status.role ? { role: status.role } : {}),
          makeDefault: options.default === true,
        });
        await saveAndPrint(store, list, options);
      });
    });

  statusesCommand
    .command("move")
    .argument("<id>", "status id")
    .option("--before <id>", "put it before this status")
    .option("--after <id>", "put it after this status")
    .option("--json", "print one JSON object (kind: status-list)")
    .action(async (statusId: string, options: JsonFlag & { before?: string; after?: string }) => {
      exclusive(options, "before", "after", "--before", "--after");
      if (options.before === undefined && options.after === undefined) {
        throw new TaskfoldCliError("INVALID_ARGUMENT", "pass --before <id> or --after <id>.");
      }
      await withProject(run, async (store, _displayIds, _dataDir, registry) => {
        const list = (await store.listStatuses(undefined)).map((status) => ({ ...status }));
        const [moving] = list.splice(findStatus(list, statusId), 1);
        const anchor = findStatus(list, (options.before ?? options.after)!);
        list.splice(options.before !== undefined ? anchor : anchor + 1, 0, moving!);
        await saveAndPrint(store, list, options);
      });
    });

  statusesCommand
    .command("remove")
    .argument("<id>", "status id")
    .option("--move-cards-to <id>", "move the cards that use it to this status first (required when any do)")
    .option("--json", "print one JSON object (kind: status-list)")
    .action(async (statusId: string, options: JsonFlag & { moveCardsTo?: string }) => {
      await withProject(run, async (store, _displayIds, _dataDir, registry) => {
        findStatus(registry.list, statusId);
        const { statuses, moved } = await store.deleteStatus(undefined, statusId, {
          ...(options.moveCardsTo !== undefined ? { moveCardsTo: options.moveCardsTo } : {}),
        });
        if (options.json) {
          out.json("status-list", { configured: true, statuses, moved });
          return;
        }
        printStatuses(out, statuses);
        if (moved > 0) {
          out.line(`Moved ${moved} card(s) to ${options.moveCardsTo}.`);
        }
      });
    });

  program
    .command("migrate")
    .description(
      "migrate this repository's .taskfold/ to the status model (fixed categories + per-project statuses): " +
        "writes the project's `statuses` into config.yml and rewrites legacy ready / scheduled / blocked cards. " +
        "Safe to rerun; backs up first",
    )
    .option("--dry-run", "only print what would change; write nothing")
    .option("--json", "print one JSON object (kind: migration)")
    .addHelpText(
      "after",
      helpText({
        reads: "all cards under .taskfold/cards/ and the statuses in .taskfold/config.yml",
        writes:
          "<repo>/.taskfold/config.yml (statuses, format_version 4) and the cards that still carry a legacy\n" +
          "          status. A copy of cards/, milestones/ and config.yml goes to .taskfold/.runtime/backup-<time>/\n" +
          "          first. Older Taskfold versions open a migrated project read-only.",
        examples: ["taskfold migrate --dry-run", "taskfold migrate", "taskfold migrate --json"],
      }),
    )
    .action(async (options: JsonFlag & { dryRun?: boolean }) => {
      await withProject(run, async (store) => {
        const report = await store.migrateStatusModel(undefined, { dryRun: options.dryRun === true });
        if (options.json) {
          out.json("migration", report as unknown as Record<string, unknown>);
          return;
        }
        const counts = Object.entries(report.usage)
          .map(([status, count]) => `${status} ${count}`)
          .join(", ");
        out.line(`${report.total} cards: ${counts || "none"}`);
        out.line(`Statuses: ${report.statuses.map((status) => `${status.id} (${status.category})`).join(", ")}`);
        if (report.rewrites.length === 0 && !report.dryRun && !report.changed) {
          out.line("Already migrated; nothing to change.");
          return;
        }
        for (const rewrite of report.rewrites) {
          out.line(`  ${report.dryRun ? "would rewrite" : "rewrote"} ${rewrite.cardId}: ${rewrite.from} -> ${rewrite.to}`);
        }
        if (report.dryRun) {
          out.line("Dry run: nothing was written.");
          return;
        }
        if (report.backupDir) {
          out.line(`Backup: ${report.backupDir}`);
        }
        if (report.conflicts.length > 0) {
          out.line(`${report.conflicts.length} cards changed during the migration; run \`taskfold migrate\` again.`);
        }
      });
    });

  program
    .command("instructions")
    .description("print the detailed usage guide for AI agents (Markdown)")
    .option("--json", "print one JSON object (kind: instructions)")
    .addHelpText("after", helpText({ examples: ["taskfold instructions", "taskfold instructions --json"] }))
    .action((options: JsonFlag) => {
      const text = renderInstructions();
      if (options.json) {
        out.json("instructions", { version: TASKFOLD_CLI_VERSION, text });
        return;
      }
      run.stdout.write(text);
    });

  // Claude Code hook（card-86）：`hooks` 装 / 卸 / 查，`hook <事件>` 是 Claude Code 回调的入口。

  const claudeSettingsPath = (): string => {
    const dataDir = findTaskfoldDataDir(run.cwd);
    if (!dataDir) {
      throw new TaskfoldCliError("NOT_INITIALIZED", "no .taskfold/ in this repository; run `taskfold init` first.");
    }
    return path.join(path.dirname(dataDir), ".claude", "settings.local.json");
  };

  const readClaudeSettings = (file: string): Record<string, unknown> => {
    if (!fs.existsSync(file)) {
      return {};
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // 落到下面的报错
    }
    throw new TaskfoldCliError("REJECTED", `${file} is not a JSON object; fix it by hand first (nothing was changed).`, { path: file });
  };

  const writeClaudeSettings = (file: string, settings: Record<string, unknown>): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`);
    fs.renameSync(temp, file);
  };

  const hooksReport = (file: string, action: string) => {
    const installed = installedTaskfoldHooks(readClaudeSettings(file));
    const ignored = spawnSync("git", ["check-ignore", "-q", file], { cwd: path.dirname(file), stdio: "ignore" }).status === 0;
    return {
      path: file,
      action,
      hooks: Object.fromEntries(TASKFOLD_HOOK_EVENTS.map((event) => [event, installed[event] ?? null])),
      gitIgnored: ignored,
    };
  };

  const printHooksReport = (report: ReturnType<typeof hooksReport>, options: JsonFlag) => {
    if (options.json) {
      out.json("hooks", report);
      return;
    }
    out.line(
      report.action === "removed"
        ? `removed   Taskfold hooks from ${report.path}`
        : `${report.action.padEnd(9)} ${report.path}`,
    );
    for (const event of TASKFOLD_HOOK_EVENTS) {
      out.line(`  ${event.padEnd(14)} ${report.hooks[event] ? "installed" : "-"}`);
    }
    if (!report.gitIgnored && Object.values(report.hooks).some(Boolean)) {
      out.line("Note: this file holds machine-specific paths; add .claude/settings.local.json to .gitignore.");
    }
  };

  const hooksCommand = program
    .command("hooks")
    .description(
      "install Claude Code hooks that keep agents on the CLI: block direct edits of .taskfold/ files, " +
        "print `taskfold brief` at session start, remind once to record progress",
    );

  hooksCommand
    .command("install")
    .description("add (or refresh) the Taskfold hooks in the main checkout's .claude/settings.local.json")
    .option("--agent <id>", "agent id passed to the session-start brief (adds 'Assigned to you')")
    .option("--json", "print one JSON object (kind: hooks)")
    .addHelpText(
      "after",
      helpText({
        reads: "<repo>/.claude/settings.local.json",
        writes:
          "<repo>/.claude/settings.local.json: merges three hook entries (PreToolUse, SessionStart, Stop) that run\n" +
          "          this CLI by absolute path; other settings and hooks are kept. Rerunning updates them in place.",
        examples: ["taskfold hooks install", "taskfold hooks install --agent claude --json"],
      }),
    )
    .action((options: JsonFlag & { agent?: string }) => {
      if (!run.entryScript) {
        throw new TaskfoldCliError("REJECTED", "hooks install must run from the taskfold executable (no script path known).");
      }
      const file = claudeSettingsPath();
      const settings = readClaudeSettings(file);
      const commands = taskfoldHookCommands({ node: process.execPath, script: fs.realpathSync(run.entryScript) }, { agent: options.agent });
      const merged = mergeTaskfoldHooks(settings, commands);
      const existed = fs.existsSync(file);
      if (merged.changed) {
        writeClaudeSettings(file, merged.settings);
      }
      printHooksReport(hooksReport(file, merged.changed ? (existed ? "updated" : "created") : "unchanged"), options);
    });

  hooksCommand
    .command("uninstall")
    .description("remove the Taskfold hooks from .claude/settings.local.json (other hooks and settings are kept)")
    .option("--json", "print one JSON object (kind: hooks)")
    .addHelpText(
      "after",
      helpText({
        reads: "<repo>/.claude/settings.local.json",
        writes: "<repo>/.claude/settings.local.json, only if it has Taskfold hooks",
        examples: ["taskfold hooks uninstall", "taskfold hooks uninstall --json"],
      }),
    )
    .action((options: JsonFlag) => {
      const file = claudeSettingsPath();
      const removed = removeTaskfoldHooks(readClaudeSettings(file));
      if (removed.changed) {
        writeClaudeSettings(file, removed.settings);
      }
      printHooksReport(hooksReport(file, removed.changed ? "removed" : "unchanged"), options);
    });

  hooksCommand
    .command("status")
    .description("show which Taskfold hooks are installed in .claude/settings.local.json")
    .option("--json", "print one JSON object (kind: hooks)")
    .addHelpText(
      "after",
      helpText({
        reads: "<repo>/.claude/settings.local.json",
        examples: ["taskfold hooks status", "taskfold hooks status --json"],
      }),
    )
    .action((options: JsonFlag) => {
      printHooksReport(hooksReport(claudeSettingsPath(), "status"), options);
    });

  // Claude Code 回调入口：stdin 是事件 JSON。自己出错一律放行（退出 1，非阻塞），参数也宽松接收，
  // 免得 commander 的参数错误（退出 2）被 Claude Code 当成「拦下」。
  const hookCommand = program
    .command("hook", { hidden: true })
    .description("Claude Code hook entry point (installed by `taskfold hooks install`)");

  const runHook = async (body: (input: Record<string, unknown>, cwd: string) => Promise<void>) => {
    let input: Record<string, unknown>;
    try {
      const parsed = JSON.parse(await readAll(run.stdin)) as unknown;
      input = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return;
    }
    const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : run.cwd;
    try {
      await body(input, cwd);
    } catch (error) {
      if (error instanceof TaskfoldCliExit) {
        throw error;
      }
      run.stderr.write(`taskfold hook: ${(error as Error).message}\n`);
      throw new TaskfoldCliExit(1);
    }
  };

  // hook 文案里的命令写 `taskfold`；它不在 PATH 上时（例如直接用仓库里构建的 bundle）补一句真实的调用方式。
  const cliInvocation = () => (taskfoldOnPath(run.env) || !run.entryScript ? "taskfold" : `node ${run.entryScript}`);
  const cliNote = () => {
    const cli = cliInvocation();
    return cli === "taskfold" ? "" : ` (\`taskfold\` is not on PATH here: run it as \`${cli}\`.)`;
  };

  const hookSubcommand = (name: string, description: string) =>
    hookCommand
      .command(name)
      .description(description)
      .allowUnknownOption()
      .allowExcessArguments()
      .addHelpText("after", helpText({ reads: "the hook event JSON on stdin", examples: [`taskfold hook ${name} < event.json`] }));

  hookSubcommand("pre-tool-use", "block Edit / Write / MultiEdit / NotebookEdit on Taskfold-managed files (exit 2)").action(async () => {
    await runHook(async (input, cwd) => {
      const toolInput = input.tool_input && typeof input.tool_input === "object" ? (input.tool_input as Record<string, unknown>) : {};
      const target = typeof toolInput.file_path === "string" ? toolInput.file_path : toolInput.notebook_path;
      if (typeof target !== "string" || !target) {
        return;
      }
      const verdict = checkTaskfoldWrite(target, cwd);
      if (verdict.block) {
        run.stderr.write(`${verdict.reason}${cliNote()}\n`);
        throw new TaskfoldCliExit(2);
      }
    });
  });

  hookSubcommand("session-start", "record the session start and print `taskfold brief`")
    .option("--agent <id>", "agent id for the brief")
    .action(async (options: { agent?: string }) => {
      await runHook(async (input, cwd) => {
        const dataDir = findTaskfoldDataDir(cwd);
        if (!dataDir) {
          return;
        }
        // 同一会话 resume / compact / clear 会再次触发：保留最初的起点与「已提醒」标记。
        const sessionId = typeof input.session_id === "string" ? input.session_id : "unknown";
        if (!readSessionRecord(dataDir, sessionId)) {
          startSession(dataDir, sessionId, cwd);
        }
        const cli = cliInvocation();
        const { store } = openTaskfoldProject(cwd);
        const registry = await store.statusRegistryFor(undefined);
        const brief = buildTaskfoldBrief(await store.list(), registry, { agentId: options.agent });
        out.line(
          `This repository tracks its tasks with Taskfold (.taskfold/). Read and write cards only through the CLI ` +
            `(\`${cli}\`; \`${cli} instructions\` has the full guide). Direct edits of the files Taskfold manages ` +
            "(cards, milestones, config.yml, the document registry) are blocked; document bodies under " +
            ".taskfold/documents/ stay editable.",
        );
        for (const line of renderBriefLines(brief, readCardDisplayIds(dataDir))) {
          out.line(line);
        }
      });
    });

  hookSubcommand("stop", "remind once per session to record progress on a card").action(async () => {
    await runHook(async (input, cwd) => {
      const dataDir = findTaskfoldDataDir(cwd);
      if (!dataDir) {
        return;
      }
      const reason = stopReminder(dataDir, typeof input.session_id === "string" ? input.session_id : "unknown", cwd, {
        stopHookActive: input.stop_hook_active === true,
      });
      if (reason) {
        run.stdout.write(`${JSON.stringify({ decision: "block", reason: `${reason}${cliNote()}` })}\n`);
      }
    });
  });

  program
    .command("guidelines")
    .argument("[files...]", `files to update (default: ${DEFAULT_GUIDELINE_FILES.join(" and ")} at the repository root)`)
    .description(
      "insert or update the short, versioned Taskfold block in AGENTS.md / CLAUDE.md; rerunning " +
        "replaces the block in place instead of appending another one",
    )
    .option("--json", "print one JSON object (kind: guidelines)")
    .addHelpText(
      "after",
      helpText({
        reads: "the target files",
        writes:
          "each target file: the text between <!-- TASKFOLD GUIDELINES START vX --> and\n" +
          "          <!-- TASKFOLD GUIDELINES END -->, appended if absent; a missing file is created.\n" +
          "          Nothing else in the file changes. Does not need .taskfold/.",
        examples: ["taskfold guidelines", "taskfold guidelines CLAUDE.md --json", "taskfold guidelines docs/AGENTS.md"],
      }),
    )
    .action((files: string[], options: JsonFlag) => {
      const targets = files.length
        ? files.map((file) => path.resolve(run.cwd, file))
        : DEFAULT_GUIDELINE_FILES.map((file) => path.join(gitTopLevel(run.cwd) ?? path.resolve(run.cwd), file));
      const results = writeGuidelines(targets);
      if (options.json) {
        out.json("guidelines", { version: TASKFOLD_CLI_VERSION, files: results });
        return;
      }
      for (const result of results) {
        out.line(`${result.action.padEnd(9)} ${result.path}`);
      }
      out.line("Using Claude Code? `taskfold hooks install` makes agents stick to the CLI (see `taskfold hooks --help`).");
    });

  return program;
}

/** 跑一次 CLI，返回退出码。任何失败都在 stderr 输出一行 JSON 错误对象。 */
export async function runCli(run: RunCliOptions): Promise<number> {
  const out = new CliOutput(run.stdout, run.stderr, run.env);
  const program = buildProgram(run, out);
  try {
    await program.parseAsync(run.argv.length === 0 ? ["--help"] : [...run.argv], { from: "user" });
    return 0;
  } catch (error) {
    if (error instanceof TaskfoldCliExit) {
      return error.exitCode;
    }
    if (error instanceof CommanderError) {
      if (error.exitCode === 0) {
        return 0;
      }
      const usage = new TaskfoldCliError("INVALID_ARGUMENT", error.message.replace(/^error: /, ""));
      out.error(usage);
      return usage.exitCode;
    }
    const cliError = toCliError(error);
    out.error(cliError);
    return cliError.exitCode;
  }
}
