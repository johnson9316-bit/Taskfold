// 卡片与看板核心命令：init、list、show、create、update、submit、delete、attach、brief、verify、boards。
import fs from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { TASKFOLD_CARD_KINDS, TASKFOLD_PRIORITIES, type TaskfoldCard } from "@taskfold/core/contract/index.js";
import { isRetiredTaskfoldStatusId } from "@taskfold/core/status-registry.js";
import { cardPhase } from "@taskfold/core/card-phase.js";
import { buildTaskfoldBrief } from "@taskfold/core/board-brief.js";
import { computeTaskfoldFrontier, isScratchCard } from "@taskfold/core/board-frontier.js";
import { deliveryTargetCards, verifyTaskfoldDelivery } from "@taskfold/core/delivery-verify.js";
import { cardBoardId } from "@taskfold/core/store-card-helpers.js";
import { renderBriefLines, toBriefView } from "../brief.js";
import {
  boardsInUse,
  defaultBoardFor,
  projectRootOf,
  readCardDisplayIds,
  resolveCard,
  resolveCreateBoard,
  SHORT_ID_LENGTH,
  toCardDetail,
  toCardSummary,
  updateCardWithRetry,
} from "../cards.js";
import { parseEvidenceArguments } from "../evidence.js";
import { TaskfoldCliError } from "../errors.js";
import type { CliOutput } from "../output.js";
import { initTaskfoldProject } from "../project.js";
import { resolveMilestoneOption } from "../records.js";
import {
  assertKnownStatuses,
  assertNotCompletingDirectly,
  cardLine,
  collect,
  exclusive,
  helpText,
  moveCardToMilestone,
  parseBoardId,
  parseKind,
  parsePriority,
  parseRevision,
  parseStatus,
  parseStatusList,
  printCardDetail,
  readTextSource,
  splitList,
  withProject,
  type JsonFlag,
  type RunCliOptions,
} from "./shared.js";

export function registerCardCommands(program: Command, run: RunCliOptions, out: CliOutput): void {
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
          },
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
        },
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
          },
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
            const target = await resolveCard(store, id, displayIds);
            if (options.status !== undefined) {
              assertKnownStatuses(registry, [options.status]);
              if (!isScratchCard(target)) {
                assertNotCompletingDirectly(registry, options.status, id);
              }
            }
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
          },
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
        const ref = displayIds.get(card.id) ?? card.displayId ?? card.id.slice(0, SHORT_ID_LENGTH);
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
        async (store, displayIds, _dataDir, _registry) => {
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
        },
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
              if ((error as Error).message.startsWith("card image ")) {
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
        },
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
            displayId: displayIds.get(card.id) ?? card.displayId ?? null,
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
        async (store, _displayIds, _dataDir, _registry) => {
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
        },
      );
    });

  program
    .command("frontier")
    .description("list unblocked, unclaimed startable cards in frontier order")
    .option("--feature <slug>", "limit to one .scratch/<feature> slug")
    .option("--board <id>", "limit to this board", parseBoardId)
    .option("--json", "print one JSON object (kind: frontier)")
    .addHelpText(
      "after",
      helpText({
        reads: "cards under .scratch/*/issues/ and .taskfold/cards/",
        writes: "nothing (read-only)",
        examples: ["taskfold frontier", "taskfold frontier --feature auth --json"],
      }),
    )
    .action(async (options: JsonFlag & { feature?: string; board?: string }) => {
      await withProject(run, async (store, displayIds, _dataDir, registry) => {
        const cards = await store.list(options.board ? { boardId: options.board } : undefined);
        const frontier = computeTaskfoldFrontier(
          cards,
          registry,
          options.feature ? { feature: options.feature } : {},
        );
        const summaries = frontier.map((entry) => toCardSummary(entry.card, displayIds, registry));
        if (options.json) {
          out.json("frontier", {
            feature: options.feature ?? null,
            boardId: options.board ?? null,
            cards: summaries,
          });
          return;
        }
        if (summaries.length === 0) {
          out.line("No unblocked frontier cards available.");
          return;
        }
        for (const entry of frontier) {
          out.line(cardLine(out, entry.card, displayIds, registry));
        }
      });
    });

  program
    .command("claim")
    .argument("<id>", "card UUID, unique UUID prefix, card-N, or <feature>#<NN>")
    .description("claim an unblocked card with a TTL lock under .taskfold/")
    .option("--owner <name>", "owner / agent id (default: agent)", "agent")
    .option("--ttl <seconds>", "claim lease duration in seconds", (raw: string) => {
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new TaskfoldCliError("INVALID_ARGUMENT", "--ttl must be a positive integer.");
      }
      return parsed;
    })
    .option("--json", "print one JSON object (kind: claim)")
    .addHelpText(
      "after",
      helpText({
        reads: "the target card (.scratch/ or .taskfold/cards/)",
        writes: "claim lock & status in .taskfold/.runtime/ (lazily initializes .taskfold/ if needed)",
        examples: ["taskfold claim auth#01 --owner claude", "taskfold claim card-12 --ttl 900 --json"],
      }),
    )
    .action(async (id: string, options: JsonFlag & { owner: string; ttl?: number }) => {
      await withProject(run, async (store, displayIds, dataDir, registry) => {
        const target = await resolveCard(store, id, displayIds);
        const { card, token } = await store.claim(target.id, {
          ownerId: options.owner.trim() || "agent",
          ...(options.ttl !== undefined ? { ttlSeconds: options.ttl } : {}),
        });
        const latestDisplayIds = readCardDisplayIds(dataDir);
        const detail = toCardDetail(card, latestDisplayIds, registry, dataDir);
        if (options.json) {
          out.json("claim", { token, card: detail });
          return;
        }
        out.line(`Claimed ${detail.displayId ?? detail.shortId}  token=${token}`);
      });
    });

  program
    .command("release")
    .argument("<id>", "card UUID, unique UUID prefix, card-N, or <feature>#<NN>")
    .description("release an active claim lock on a card")
    .option("--token <token>", "claim token returned by `taskfold claim`")
    .option("--owner <name>", "claim owner id when --token is omitted")
    .option("--status <status>", "optional status to restore on release", parseStatus)
    .option("--json", "print one JSON object (kind: release)")
    .addHelpText(
      "after",
      helpText({
        reads: "the card and its runtime claim",
        writes: "clears runtime claim in .taskfold/ (and updates status when requested)",
        examples: ["taskfold release auth#01 --token <token>", "taskfold release card-12 --status todo --json"],
      }),
    )
    .action(
      async (
        id: string,
        options: JsonFlag & { token?: string; owner?: string; status?: string },
      ) => {
        await withProject(run, async (store, displayIds, dataDir, registry) => {
          const target = await resolveCard(store, id, displayIds);
          if (options.status !== undefined) {
            assertKnownStatuses(registry, [options.status]);
            if (!isScratchCard(target)) {
              assertNotCompletingDirectly(registry, options.status, id);
            }
          }
          const existingClaim = target.metadata?.claim;
          const card = await store.releaseClaim(target.id, {
            ...(options.token ? { token: options.token } : {}),
            ...(!options.token
              ? { ownerId: options.owner?.trim() || existingClaim?.ownerId || "agent" }
              : {}),
            ...(options.status !== undefined ? { status: options.status } : {}),
          });
          const latestDisplayIds = readCardDisplayIds(dataDir);
          const detail = toCardDetail(card, latestDisplayIds, registry, dataDir);
          if (options.json) {
            out.json("release", { card: detail });
            return;
          }
          out.line(`Released ${detail.displayId ?? detail.shortId} (${detail.status})`);
        });
      },
    );

  program
    .command("comment")
    .argument("<id>", "card UUID, unique UUID prefix, card-N, or <feature>#<NN>")
    .argument("<text...>", "comment body (several words are joined with spaces)")
    .description("append a comment to a card (writes under ## Comments for .scratch/ tickets)")
    .option("--author <name>", "author prefix to include in the comment")
    .option("--json", "print one JSON object (kind: card)")
    .addHelpText(
      "after",
      helpText({
        reads: "the target card",
        writes: "## Comments in .scratch/ issue file or metadata.comments in .taskfold/cards/",
        examples: ['taskfold comment auth#01 "Verified edge case" --author claude --json'],
      }),
    )
    .action(
      async (id: string, textWords: string[], options: JsonFlag & { author?: string }) => {
        const text = textWords.join(" ").trim();
        if (!text) {
          throw new TaskfoldCliError("INVALID_ARGUMENT", "comment text is required.");
        }
        const body = options.author?.trim() ? `${options.author.trim()}: ${text}` : text;
        await withProject(run, async (store, displayIds, dataDir, registry) => {
          const target = await resolveCard(store, id, displayIds);
          const updated = await store.addComment(target.id, { body });
          const latestDisplayIds = readCardDisplayIds(dataDir);
          if (options.json) {
            out.json("card", { card: toCardDetail(updated, latestDisplayIds, registry, dataDir) });
            return;
          }
          printCardDetail(out, updated, latestDisplayIds, registry);
        });
      },
    );
}
