// 里程碑命令组：milestone（list、create、move-card、complete、archive、restore）。
import type { Command } from "commander";
import { cardBoardId } from "@taskfold/core/store-card-helpers.js";
import type { TaskfoldProjectStore } from "@taskfold/core/store-projects.js";
import { resolveCard, resolveCreateBoard, toCardDetail } from "../cards.js";
import type { CliOutput } from "../output.js";
import { resolveMilestone, resolveMilestoneOption, toMilestoneView } from "../records.js";
import {
  helpText,
  milestoneLine,
  moveCardToMilestone,
  parseBoardId,
  printCardDetail,
  withProject,
  type JsonFlag,
  type RunCliOptions,
} from "./shared.js";

export function registerMilestoneCommands(program: Command, run: RunCliOptions, out: CliOutput): void {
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
}
