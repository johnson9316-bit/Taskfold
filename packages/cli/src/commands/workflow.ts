// 结构化问题与问答等待命令（card-88）：ask、answer、wait、questions（list / withdraw）。
import type { Command } from "commander";
import type { TaskfoldStatusRegistry } from "@taskfold/core/status-registry.js";
import { resolveCard, SHORT_ID_LENGTH, toCardSummary, type CardDisplayIds } from "../cards.js";
import { TaskfoldCliError } from "../errors.js";
import type { CliOutput } from "../output.js";
import {
  pickOnlyOpenQuestion,
  pickQuestion,
  toQuestionView,
  toQuestionViews,
  waitForQuestions,
  type QuestionWaitResult,
  type TaskfoldCliQuestion,
} from "../questions.js";
import {
  helpText,
  parseBoardId,
  parseWaitSeconds,
  readTextSource,
  withProject,
  type JsonFlag,
  type RunCliOptions,
} from "./shared.js";

/** `wait` 默认等多久：赶在 Claude Code 的 Bash 工具默认 2 分钟超时之前返回。 */
const DEFAULT_WAIT_TIMEOUT_S = 100;
const MAX_WAIT_TIMEOUT_S = 3600;
const DEFAULT_WAIT_INTERVAL_S = 2;

export function registerWorkflowCommands(program: Command, run: RunCliOptions, out: CliOutput): void {
  // 结构化问题（card-88）：agent 卡在需要人决定的地方时用 `ask` 记下，人在看板上回答，
  // `wait` 轮询拿到回答。问题存在卡片 md 里（随 Git 走）；首次提问把项目升到格式版本 5。

  const questionLine = (question: TaskfoldCliQuestion): string => {
    const head = `${out.dim(question.shortId)}  ${question.status.padEnd(9)} ${question.displayId ?? question.cardId.slice(0, SHORT_ID_LENGTH)}  ${question.text}`;
    if (question.status === "answered") {
      return `${head}\n${out.dim("          answer:")} ${question.answer}`;
    }
    return head;
  };

  const printWaitResult = (
    result: QuestionWaitResult,
    displayIds: CardDisplayIds,
    registry: TaskfoldStatusRegistry,
    options: JsonFlag,
  ) => {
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
}
