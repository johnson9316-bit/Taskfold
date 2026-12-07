// 项目资料库命令组：docs（list、register、update、hide、restore、delete）。
import type { Command } from "commander";
import { TASKFOLD_PROJECT_DOCUMENT_SECTIONS, TASKFOLD_PROJECT_DOCUMENT_TYPES } from "@taskfold/core/contract/index.js";
import { TaskfoldCliError } from "../errors.js";
import type { CliOutput } from "../output.js";
import { resolveDocument, toDocumentView, type TaskfoldCliDocument } from "../records.js";
import {
  assertDocumentBodyFlags,
  documentLine,
  exclusive,
  helpText,
  parseBoardId,
  parseDocumentSection,
  parseDocumentType,
  readTextSource,
  withProject,
  type JsonFlag,
  type RunCliOptions,
} from "./shared.js";

export function registerDocsCommands(program: Command, run: RunCliOptions, out: CliOutput): void {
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
}
