// 给 AI 的指引（需求/18 §4）：注入 AGENTS.md / CLAUDE.md 的短标记块，与 `taskfold instructions`
// 打印的详细用法。两者的版本号都取 CLI 版本（version.ts），CLI 升级后重跑 `taskfold guidelines`
// 就地换成新版本的块。
import fs from "node:fs";
import path from "node:path";
import { TASKFOLD_PRIORITIES } from "@taskfold/core/contract/index.js";
import { MATTPOCOCK_STATUS_IDS } from "@taskfold/core/status-registry.js";
import { TASKFOLD_CLI_EXIT_CODES } from "./errors.js";
import { TaskfoldCliError } from "./errors.js";
import { TASKFOLD_CLI_SCHEMA_VERSION, TASKFOLD_CLI_VERSION } from "./version.js";

const START_PREFIX = "<!-- TASKFOLD GUIDELINES START";
const END_MARKER = "<!-- TASKFOLD GUIDELINES END -->";
/** 一整块：START（版本号可有可无，兼容手写的块）到最近的 END。 */
const BLOCK_PATTERN = /<!-- TASKFOLD GUIDELINES START(?: v[^\s>]*)? -->[\s\S]*?<!-- TASKFOLD GUIDELINES END -->/g;

/** 默认注入的文件（相对仓库根）：AGENTS.md 给 Codex 等，CLAUDE.md 给 Claude Code。 */
export const DEFAULT_GUIDELINE_FILES = ["AGENTS.md", "CLAUDE.md"] as const;

export const GUIDELINE_TARGETS = ["claude", "codex", "vscode", "antigravity", "dsh"] as const;
export type GuidelineTarget = (typeof GUIDELINE_TARGETS)[number];

const TARGET_GUIDELINE_FILE: Record<GuidelineTarget, string> = {
  claude: "CLAUDE.md",
  codex: "AGENTS.md",
  vscode: path.join(".github", "copilot-instructions.md"),
  antigravity: "AGENTS.md",
  dsh: "AGENTS.md",
};

/** 把客户端目标映射为仓库内的指引文件路径（`all` 去重并按 AGENTS / CLAUDE / Copilot 顺序返回）。 */
export function resolveGuidelineTargetFiles(repoRoot: string, target: GuidelineTarget | "all"): string[] {
  const relatives =
    target === "all"
      ? [...new Set([TARGET_GUIDELINE_FILE.codex, TARGET_GUIDELINE_FILE.claude, TARGET_GUIDELINE_FILE.vscode])]
      : [TARGET_GUIDELINE_FILE[target]];
  return relatives.map((rel) => path.join(repoRoot, rel));
}

export function renderGuidelinesBlock(version: string = TASKFOLD_CLI_VERSION): string {
  return [
    `${START_PREFIX} v${version} -->`,
    "## Taskfold task cards",
    "",
    "This repository tracks its tasks with Taskfold; the cards live under `.taskfold/`.",
    "",
    "- **Prefer Taskfold MCP tools (`taskfold_*`, `open_board`)** when connected; otherwise use the",
    "  **`taskfold` CLI**, which takes cross-process locks and checks revisions.",
    "  AI agents must use it; humans may hand-edit the Markdown, but keep the",
    "  `TASKFOLD` marker blocks intact and don't edit while a board or an agent is writing.",
    "- Run `taskfold instructions` for full CLI usage, or start with `taskfold brief` (`--json` to parse).",
    '- Quick CLI: `taskfold show <id>`, `taskfold create "<title>"`, `taskfold submit <id> --evidence <commit|./path|url>`.',
    "- Name projects/boards by purpose and milestones/phases by concrete goals or deliverables.",
    "  Avoid numbered names or prefixes (M1, M2, Phase 1, 阶段一); preserve user-specified names.",
    END_MARKER,
  ].join("\n");
}

export type GuidelinesAction = "created" | "inserted" | "updated" | "unchanged";

/**
 * 把标记块写进一份文本：没有块 → 追加到末尾；已有块 → 就地替换成当前版本（多份只留第一份的
 * 位置）；内容已一致 → unchanged。START/END 不成对时不猜，拒绝改动（REJECTED）。
 */
export function upsertGuidelinesBlock(existing: string | undefined): { content: string; action: GuidelinesAction } {
  const block = renderGuidelinesBlock();
  if (existing === undefined) {
    return { content: `${block}\n`, action: "created" };
  }
  const matches = [...existing.matchAll(BLOCK_PATTERN)];
  const starts = existing.split(START_PREFIX).length - 1;
  const ends = existing.split(END_MARKER).length - 1;
  if (starts !== matches.length || ends !== matches.length) {
    throw new TaskfoldCliError(
      "REJECTED",
      "found an unbalanced TASKFOLD GUIDELINES START/END marker; fix the file by hand, then rerun.",
    );
  }
  if (matches.length === 0) {
    const separator = existing.length === 0 ? "" : existing.endsWith("\n\n") ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
    return { content: `${existing}${separator}${block}\n`, action: "inserted" };
  }
  let content = "";
  let cursor = 0;
  matches.forEach((match, index) => {
    content += existing.slice(cursor, match.index) + (index === 0 ? block : "");
    cursor = match.index + match[0].length;
  });
  content += existing.slice(cursor);
  return { content, action: content === existing ? "unchanged" : "updated" };
}

export type GuidelinesFileResult = { path: string; action: GuidelinesAction };

/** 逐个文件注入。CLAUDE.md 常是指向 AGENTS.md 的符号链接：按真实路径去重，且写入跟随链接、不替换它。 */
export function writeGuidelines(files: readonly string[]): GuidelinesFileResult[] {
  const results: GuidelinesFileResult[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const absolute = path.resolve(file);
    let identity = absolute;
    try {
      identity = fs.realpathSync(absolute);
    } catch {
      // 还不存在：按给出的路径算。
    }
    if (seen.has(identity)) {
      continue;
    }
    seen.add(identity);
    let existing: string | undefined;
    try {
      existing = fs.readFileSync(absolute, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
    const { content, action } = upsertGuidelinesBlock(existing);
    if (action !== "unchanged") {
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      fs.writeFileSync(absolute, content);
    }
    results.push({ path: absolute, action });
  }
  return results;
}

function errorCodeRows(): string {
  const meaning: Record<keyof typeof TASKFOLD_CLI_EXIT_CODES, string> = {
    INVALID_ARGUMENT: "Bad flag or value. Fix the command.",
    REVISION_REQUIRED: "Replacing the body needs --expect-revision. Run `show --json`, then pass its revision.",
    NOT_INITIALIZED: "No .taskfold/ in this repository. Run `taskfold init` (once per repository).",
    NOT_FOUND: "No card, milestone, source reference or document with that id or prefix. Run the matching `list` command.",
    AMBIGUOUS: "The id prefix matches several records (use a longer one), or several boards exist (pass --board).",
    CONFLICT: "The card changed since the revision you used. Run `show --json`, redo your change on the new text, retry.",
    LOCKED: "Another process holds the lock. Wait a second and rerun the same command.",
    FORMAT_TOO_NEW: "The data was written by a newer Taskfold. Upgrade the CLI; do not edit files by hand.",
    REJECTED: "Taskfold refused the change (limits, status rules; finishing a card needs `submit`). Read `message` and `details.fix`.",
    TIMEOUT: "`wait` saw no answer before --timeout. Rerun `taskfold wait` later, or work on something else meanwhile.",
    INTERNAL: "Unexpected failure. Read `message`.",
  };
  return (Object.keys(TASKFOLD_CLI_EXIT_CODES) as Array<keyof typeof TASKFOLD_CLI_EXIT_CODES>)
    .map((code) => `| ${code} | ${TASKFOLD_CLI_EXIT_CODES[code]} | ${meaning[code]} |`)
    .join("\n");
}

/** `taskfold instructions` 的全文（Markdown）。 */
export function renderInstructions(): string {
  return `# Taskfold CLI instructions (v${TASKFOLD_CLI_VERSION})

Taskfold keeps task cards as Markdown files under \`.taskfold/\` at the root of the
repository's main checkout. **AI agents: prefer the Taskfold MCP tools (\`open_board\` and
\`taskfold_list/read/create/update/move/claim/complete\`) when connected, or use the \`taskfold\`
CLI otherwise.** Both take cross-process locks and check card revisions; direct file writes
bypass both and can silently overwrite a concurrent write. Hand edits are supported — the
store detects them and bumps the card's revision — but keep the \`TASKFOLD\` marker block intact
and never edit a file while a board or an agent is writing it.

## MCP & agent integrations

- **MCP server**: run \`taskfold mcp\` (or \`taskfold mcp serve\`) over stdio, or configure clients
  with \`taskfold mcp install [--client claude|codex|vscode|antigravity|dsh|all] [--scope project|user]\`.
- **Host-neutral skill**: install the \`taskfold-board\` skill with
  \`taskfold skill install [--target claude|codex|vscode|antigravity|dsh|all] [--scope project|user]\`.
- **Targeted guidelines**: \`taskfold guidelines --target <claude|codex|vscode|antigravity|dsh|all>\`
  writes the Taskfold block into \`AGENTS.md\`, \`CLAUDE.md\`, or \`.github/copilot-instructions.md\`.
- **PreToolUse / SessionStart / Stop hooks**: \`taskfold hooks install --target claude|codex|all\`
  configures Claude Code (\`.claude/settings.local.json\`) and/or Codex (\`.codex/hooks.json\`,
  including \`apply_patch\` write protection).

## Basics

- Run commands from anywhere inside the repository. Inside a git worktree they still read
  and write the main checkout's \`.taskfold/\`.
- Add \`--json\` whenever you need to parse the output. Every success prints one JSON object
  on stdout: \`{"schemaVersion": ${TASKFOLD_CLI_SCHEMA_VERSION}, "kind": "<kind>", ...}\`.
- Every failure exits non-zero and prints one JSON object on stderr:
  \`{"schemaVersion": ${TASKFOLD_CLI_SCHEMA_VERSION}, "kind": "error", "error": {"code": "<CODE>", "message": "...", "details": {...}}}\`.
  Branch on \`error.code\`, not on the message.
- Card ids are UUIDs. A unique prefix or the \`card-N\` \`displayId\` from \`list\` also works.
- Each card has a \`revision\` number that increases on every write.

## Naming

When proposing project or board names, describe the project or business purpose
(e.g. 'Customer Support Platform'). Name milestones or phases after concrete goals
or deliverables (e.g. 'File Storage Migration' or 'Authentication and Permissions').
Do not default to numbered names or add prefixes such as M1, M2, M3, Phase 1, or 阶段一,
even when existing names use that style. Preserve names explicitly specified by the
user and do not rename existing items unless asked.

## Commands

| Command | Reads / writes |
| --- | --- |
| \`taskfold init\` | creates \`.taskfold/\` (once per repository) |
| \`taskfold list [--status s1,s2] [--label l] [--board id] [--include-archived]\` | reads cards |
| \`taskfold frontier [--feature slug] [--board id]\` | reads unblocked, unclaimed startable cards in frontier order |
| \`taskfold show <id>\` | reads one card, including its notes |
| \`taskfold brief [--agent id] [--board id]\` | reads cards: a 25-line summary (waiting for answers, in progress, blocked, yours, next up). Run it first in a session |
| \`taskfold claim <id> [--owner name] [--ttl s]\` | claims a card with a TTL lock under \`.taskfold/\` |
| \`taskfold release <id> [--token t] [--status s]\` | releases an active claim lock |
| \`taskfold comment <id> <text...> [--author name]\` | appends a comment (\`## Comments\` on \`.scratch/\` cards) |
| \`taskfold setup-skills\` | non-destructively sets up \`docs/agents/*\` and guidelines for \`mattpocock/skills\` |
| \`taskfold create <title...> [--notes t \\| --notes-file f] [--status s] [--priority p] [--labels a,b] [--agent id] [--board id] [--kind requirement] [--requirement <id>] [--milestone <id>]\` | creates a card |
| \`taskfold update <id> [--title t] [--status s] [--priority p] [--add-label l] [--remove-label l] [--agent id] [--requirement <id>] [--milestone <id>] [--append-notes t \\| --append-notes-file f]\` | changes only the fields you pass |
| \`taskfold update <id> --notes t --expect-revision N\` (or \`--notes-file f\`) | replaces the whole notes body |
| \`taskfold submit <id> --evidence <commit-sha\\|./path\\|url> [--summary t]\` | asks for completion: records evidence and marks delivery pending review (\`claimed\`) for a human to approve |
| \`taskfold verify [id] [--base ref] [--all]\` | reads cards and git history: are resolved / in-review cards' commits on the main branch? |
| \`taskfold delete <id>\` | deletes a card permanently (and its images) |
| \`taskfold attach <id> <file...> [--append-notes]\` | stores image(s) in the card's folder and prints the Markdown to reference them |
| \`taskfold boards\` | reads boards and card counts |
| \`taskfold ask <id> <question...> [--from name] [--wait]\` | records a question on a card for a human to answer |
| \`taskfold wait <id> [--question q] [--timeout s]\` | waits (polling, no lock) until the card's questions are answered |
| \`taskfold answer <id> [answer...] [--question q] [--text-file f]\` | answers a question (humans normally answer on the board) |
| \`taskfold questions [list \\| withdraw]\` | lists unanswered questions, or withdraws one you no longer need |
| \`taskfold milestone [list \\| create \\| move-card \\| complete \\| archive \\| restore]\` | reads or changes a board's milestones (\`.taskfold/milestones/\`) |
| \`taskfold source [list \\| add \\| update \\| remove] <card>\` | reads or changes a card's source references |
| \`taskfold docs [list \\| register \\| update \\| hide \\| restore \\| delete]\` | reads or changes the project's document library (\`.taskfold/documents/\`) |
| \`taskfold instructions\` | prints this text |
| \`taskfold mcp [serve]\` | runs the Taskfold MCP stdio server (\`open_board\` + \`taskfold_*\` tools) |
| \`taskfold mcp [install \\| uninstall \\| status] [--client <id\\|all>] [--scope <project\\|user>]\` | writes or inspects MCP client config across Claude, Codex, VS Code, Antigravity, and DSH |
| \`taskfold skill [install \\| uninstall \\| status] [--target <id\\|all>] [--scope <project\\|user>]\` | installs or inspects the host-neutral \`taskfold-board\` skill |
| \`taskfold guidelines [file...] [--target <id\\|all>]\` | writes the short Taskfold block into \`AGENTS.md\`, \`CLAUDE.md\`, or \`.github/copilot-instructions.md\` |
| \`taskfold hooks [install \\| uninstall \\| status] [--target <claude\\|codex\\|all>]\` | hooks in \`.claude/settings.local.json\` / \`.codex/hooks.json\`: block direct edits of \`.taskfold/\` files, print \`brief\` at session start, remind once to record progress |

Run \`taskfold <command> --help\` for every flag and more examples.

- Unified \`mattpocock\` statuses (${MATTPOCOCK_STATUS_IDS.join(", ")}). New cards default to
  \`ready-for-agent\`. Legacy aliases (\`triage\`, \`backlog\`, \`todo\`, \`running\`, \`review\`, \`done\`,
  \`cancelled\`) and retired marks (\`ready\`, \`blocked\`, \`scheduled\`) are accepted as input / read aliases.
- Blocked, queued-for-dispatch and scheduled are **marks on a card, not statuses**. \`phase\` in the JSON
  (and the \`(blocked)\` / \`(ready)\` / \`(scheduled)\` note in text output) shows them. Pass \`--status ready\` /
  \`blocked\` to queue/list marks.
- Priorities: ${TASKFOLD_PRIORITIES.join(", ")}.
- Images: \`taskfold attach <id> shot.png\` copies the file to \`.taskfold/attachments/<card uuid>/\`
  and prints \`![shot](../attachments/<card uuid>/<name>.png)\`; paste that line into the notes
  (or pass \`--append-notes\`). The first image upgrades the project to format_version 3 (older
  Taskfold clients then become read-only for it). Only png, jpg, gif, webp, avif and bmp.
- Requirements nest: \`--kind requirement\` creates a requirement card, and \`--requirement <id>\`
  on create / update puts a card under one (\`--requirement ""\` detaches it back to unassigned).
  The tree stops at 8 levels from the top requirement, and a move that would create a loop is
  refused. Requirement cards aggregate work: start execution from a leaf task instead.
- Milestones: \`taskfold milestone create <board> "<title>"\`, then \`--milestone <id>\` on create / update (or
  \`milestone move-card\`) puts a card in one; \`--milestone unassigned\` takes it out. Get ids from
  \`milestone list --json\`; a unique prefix works. Cards can only join an active milestone, and
  \`milestone complete\` needs every card in it done or cancelled.
- Source references link a card to what it came from:
  \`taskfold source add <card> --label "Design doc" --target ./path/to/doc.md\` (a project-relative path
  starting with \`./\`, or a URL; one line). \`show --json\` lists them as \`sourceReferences\`.
- The document library (\`docs\`) is a registry. It records where documents are and never creates or edits
  the files themselves. Register a file of the repository with \`--type path --target ./path\`; \`markdown\`
  and \`json\` documents hold inline \`--content\` instead. Keys starting with \`file.\` or \`ai.\` are reserved
  for automatically discovered documents.
- \`--notes-file -\` / \`--append-notes-file -\` read the text from stdin.
- Questions: when you need a human decision, \`taskfold ask <id> "<question>" --from <your name>\`, then
  \`taskfold wait <id>\` (default timeout 100s; TIMEOUT exits 9 — rerun later or work on something else).
  A card with an unanswered question cannot be claimed. The first question upgrades the project to
  format_version 5. \`show --json\` lists them as \`questions\`.

1. **Field flags are incremental.** \`update\` changes only the fields you pass and applies
   them to the latest version of the card. No revision is needed; concurrent edits to other
   fields are kept. Change status with \`--status\` -- except done-type and review statuses,
   which are REJECTED: use \`submit\` (rule 5).
2. **\`notes\` is the card body.** Prefer \`--append-notes\` to add progress, findings or
   results: it adds a new paragraph at the end.
3. **Replacing the whole body needs the revision you read.** \`--notes\` / \`--notes-file\`
   require \`--expect-revision N\`, where N is \`card.revision\` from your latest
   \`taskfold show <id> --json\`. Without it the command fails with REVISION_REQUIRED. If the
   card changed in the meantime it fails with CONFLICT: show it again, redo your edit on the
   new body, and retry with the new revision.
4. On LOCKED, wait about a second and rerun the same command. Nothing was written.
5. **Finishing a card needs evidence.** Run \`taskfold submit <id> --evidence <commit-sha|./path|https://url>
   --summary "<what changed>"\` (repeat \`--evidence\`; \`HEAD\` works). The card stays in \`claimed\` with
   delivery marked pending review until a human approves it on the board (\`resolved\`). Commits are
   checked with git, paths must exist in the repository. Put the card in the commit subject
   (\`card-12: ...\`) so \`taskfold verify\` can tie commits to cards.

## JSON output kinds

| kind | printed by | payload |
| --- | --- | --- |
| \`card\` | show, create, update, milestone move-card | \`card\`: id, shortId, displayId, title, status, phase, priority, labels, agentId, boardId, milestoneId, archived, revision, createdAt, updatedAt, notes, comments (id, shortId, body, createdAt, updatedAt), sourceReferences (id, shortId, label, target, note, position, createdAt, updatedAt), questions (the \`question\` fields below) |
| \`card-list\` | list | \`boardId\` (null = all boards), \`cards\`: the same fields as \`card\` without notes |
| \`card-deleted\` | delete | \`id\` |
| \`submission\` | submit | \`target\` (\`review\`), \`evidence\`: kind (commit / path / url), value; \`card\` (the \`card\` fields) |
| \`card-images\` | attach | \`cardId\`, \`images\`: file, name, ref, markdown, mimeType, byteSize; \`card\` (the updated card with \`--append-notes\`, otherwise null) |
| \`brief\` | brief | \`agentId\`, \`total\`, \`sections\`: waiting, inProgress, blocked, mine, next -- each \`total\` and \`cards\` (the \`card-list\` fields plus \`detail\`) |
| \`delivery-check\` | verify | \`repoRoot\`, \`base\` (ref, sha; null without a main branch), \`reason\` (null / not-a-repository / no-base), \`results\`: cardId, displayId, title, phase, state (merged / unmerged / missing / none / unknown), staleEvidence, commits (sha, subject, sources, exists, inBase) |
| \`board-list\` | boards | \`defaultBoardId\` (null if ambiguous), \`boards\`: id, total, active, archived, byStatus |
| \`milestone-list\` | milestone list | \`boardId\`, \`milestones\`: id, shortId, boardId, title, description, color, position, state (active / completed / archived), createdAt, updatedAt, completedAt, archivedAt |
| \`milestone\` | milestone create, complete, archive, restore | \`milestone\`: the same fields |
| \`source-list\` | source list | \`cardId\`, \`sources\`: id, shortId, label, target, note, position, createdAt, updatedAt |
| \`source\` | source add, update | \`cardId\`, \`source\`: the same fields |
| \`source-deleted\` | source remove | \`cardId\`, \`id\` |
| \`question\` | ask, answer, questions withdraw | \`question\`: id, shortId, cardId, displayId, text, status (open / answered / withdrawn), askedAt, askedBy, answer, answeredAt, answeredBy, withdrawnAt |
| \`question-list\` | questions list | \`questions\`: the same fields |
| \`question-wait\` | wait, ask --wait | \`card\` (summary fields), \`questions\`: the questions waited for, \`waitedMs\` |
| \`document-list\` | docs list | \`boardId\`, \`documents\`: id, shortId, boardId, key, section, source, type, title, summary, target, content, position, hidden, system, createdAt, updatedAt |
| \`document\` | docs register, update, hide, restore | \`document\`: the same fields |
| \`document-deleted\` | docs delete | \`id\` |
| \`init\` | init | \`dataDir\`, \`created\`, \`formatVersion\` |
| \`guidelines\` | guidelines | \`version\`, \`files\`: path, action (created / inserted / updated / unchanged) |
| \`instructions\` | instructions | \`version\`, \`text\` |
| \`mcp\` | mcp install, uninstall, status | \`scope\`, \`dryRun\`, \`results\`: client, scope, path, action, configured, note |
| \`skill\` | skill install, uninstall, status | \`scope\`, \`targets\`, \`files\`: path, targets, action |
| \`hooks\` | hooks install, uninstall, status | \`path\`, \`action\` (created / updated / removed / unchanged / status), \`hooks\`: pre-tool-use, session-start, stop (the installed command or null), \`gitIgnored\` (\`--target all\` wraps \`target: "all"\`, \`targets: [...]\`) |
| \`error\` | any failure, on stderr | \`error\`: code, message, details |

## Error codes

| code | exit | meaning / what to do |
| --- | --- | --- |
${errorCodeRows()}

## Example session

\`\`\`sh
taskfold list --json
taskfold create "Write the release notes" --labels docs --json      # note card.id
taskfold update 1a2b3c4d --status claimed --json
taskfold update 1a2b3c4d --append-notes "Drafted the summary section." --json
taskfold show 1a2b3c4d --json                                         # note card.revision, e.g. 4
taskfold update 1a2b3c4d --notes-file notes.md --expect-revision 4 --json
git commit -am "card-12: release notes"
taskfold submit 1a2b3c4d --evidence HEAD --summary "Release notes drafted and reviewed." --json
\`\`\`
`;
}
