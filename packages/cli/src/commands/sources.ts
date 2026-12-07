// 卡片来源资料命令组：source（list、add、update、remove）。
import type { Command } from "commander";
import {
  pickById,
  resolveCard,
  SHORT_ID_LENGTH,
  toSourceReferenceView,
  toSourceReferenceViews,
  type TaskfoldCliSourceReference,
} from "../cards.js";
import { TaskfoldCliError } from "../errors.js";
import type { CliOutput } from "../output.js";
import { helpText, sourceLine, withProject, type JsonFlag, type RunCliOptions } from "./shared.js";

export function registerSourceCommands(program: Command, run: RunCliOptions, out: CliOutput): void {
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
}
