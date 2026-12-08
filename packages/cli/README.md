# @taskfold/cli

`taskfold` is a standalone command-line interface for the Taskfold cards stored in a
repository's `.taskfold/` directory. It embeds `@taskfold/core` in-process: no OpenClaw,
no Gateway, and nothing under `~/.openclaw` is needed or touched. It covers card
create/read/update/delete and status changes; it does not run or dispatch work.

It is the write path for AI agents (Claude Code, Codex, ...): agents call the CLI through
the shell, and the CLI takes the same cross-process locks and revision checks as every
other Taskfold host.

The OpenClaw plugin and VS Code extension use the same `.taskfold/` files.

## Build and run

```bash
npm install                    # from the repository root
npm run build:cli              # or: npm run build -w @taskfold/cli
node packages/cli/dist/taskfold.js --help
```

The build writes one self-contained ESM file, `packages/cli/dist/taskfold.js` (core,
commander and proper-lockfile are bundled in), with a `#!/usr/bin/env node` shebang. It
can be copied anywhere and run with Node.js 22 or newer; the workspace itself is developed
on Node.js `>=24.16.0`. To call it as `taskfold`, put a small wrapper on your `PATH`:

```sh
#!/bin/sh
exec node /path/to/Taskfold/packages/cli/dist/taskfold.js "$@"
```

## Getting started in a repository

```bash
taskfold init          # creates .taskfold/ at the root of the main checkout
taskfold guidelines    # adds the short Taskfold block to AGENTS.md and CLAUDE.md
taskfold create "My first card"
taskfold list
```

`init` writes only inside `.taskfold/`: `config.yml` (with `format_version`), a
`.gitignore` for `.locks/` and `.runtime/`, and the data directories. Commit `config.yml`
and `.gitignore`; the rest is created on demand.

## Commands

| Command | Reads / writes |
| --- | --- |
| `taskfold init` | writes `.taskfold/` (safe to rerun) |
| `taskfold list [--status s1,s2] [--label l] [--board id] [--include-archived]` | reads cards |
| `taskfold show <id>` | reads one card, including its notes |
| `taskfold brief [--agent id] [--board id]` | reads cards: a 25-line summary (waiting for answers, in progress, blocked, assigned to you, next up) |
| `taskfold create <title...> [--notes t \| --notes-file f] [--status s] [--priority p] [--labels a,b] [--agent id] [--board id] [--milestone id]` | writes a new card |
| `taskfold update <id> [--title t] [--status s] [--priority p] [--add-label l] [--remove-label l] [--agent id] [--milestone id] [--append-notes t \| --append-notes-file f]` | writes the fields you pass |
| `taskfold update <id> --notes t --expect-revision N` (or `--notes-file f`) | replaces the whole body |
| `taskfold submit <id> --evidence <commit-sha\|./path\|https://url> [--summary t]` | asks for completion: records evidence and marks delivery pending review (`claimed`) for human approval |
| `taskfold verify [id] [--base ref] [--all]` | reads cards and git history: are resolved / in-review cards' commits on the main branch? |
| `taskfold ask <id> <question...> [--from name] [--wait]` | records a question on a card for a human to answer |
| `taskfold wait <id> [--question q] [--timeout s]` | waits (polling, no lock) until the card's questions are answered |
| `taskfold answer <id> [answer...] [--question q] [--text-file f]` | answers a question |
| `taskfold questions [list \| withdraw]` | lists unanswered questions, or withdraws one |
| `taskfold delete <id>` | deletes a card (and its images) |
| `taskfold attach <id> <file...> [--append-notes]` | copies image files into `.taskfold/attachments/<card uuid>/`; prints the Markdown to reference them |
| `taskfold boards` | reads boards and counts |
| `taskfold milestone [list \| create \| move-card \| complete \| archive \| restore]` | reads or writes a board's milestones (`.taskfold/milestones/`) |
| `taskfold source [list \| add \| update \| remove] <card>` | reads or writes a card's source references |
| `taskfold docs [list \| register \| update \| hide \| restore \| delete]` | reads or writes the project's document library (`.taskfold/documents/`) |
| `taskfold instructions` | prints the detailed guide for AI agents |
| `taskfold mcp [serve] [--data-dir <dir>] [--app-html <file>] [--cwd <dir>]` | runs the Taskfold MCP stdio server (`open_board` + `taskfold_*` tools) |
| `taskfold mcp [install \| uninstall \| status] [--client <id\|all>] [--scope <project\|user>] [--data-dir <dir>] [--dry-run]` | configures MCP client integration for `claude`, `codex`, `vscode`, `antigravity`, and `dsh` |
| `taskfold skill [install \| uninstall \| status] [--target <id\|all>] [--scope <project\|user>]` | installs or inspects the host-neutral `taskfold-board` skill |
| `taskfold guidelines [file...] [--target <id\|all>]` | writes the Taskfold block into `AGENTS.md`, `CLAUDE.md`, or `.github/copilot-instructions.md` |
| `taskfold hooks [install \| uninstall \| status] [--target <claude\|codex\|all>]` | Claude Code / Codex hooks in `.claude/settings.local.json` / `.codex/hooks.json` (see below) |

Every command's `--help` lists its flags, what it reads and writes, and examples.

- **Ids**: `show`, `update`, and `delete` accept a UUID, unique UUID prefix, or the
  `card-N` display number shown by `list` and `--json` (`displayId`).
- **Project discovery**: the CLI looks for `.taskfold/` from the current directory up to
  the repository root. Inside a git worktree it maps the current directory to the main
  checkout first (`git rev-parse --git-common-dir`), so reads and writes always hit the
  main checkout's `.taskfold/`; the worktree's copy is never read or written.
- **Boards**: every card belongs to a board. `list` shows all boards unless `--board` is
  given. `create` without `--board` uses the only board that already has cards, or
  `default` in an empty repository; if cards sit on several boards it fails with
  `AMBIGUOUS` and asks for `--board`.

## Milestones, source references and documents

These three groups work without OpenClaw or an editor extension, so an agent can set up
milestones, link cards to their sources and register documents anywhere the CLI runs.
They validate exactly like the boards do (the same core store).

- **Milestones**: `milestone create <board> <title...>` adds an active milestone;
  `milestone list [--board id]` shows them. `create --milestone <id>`,
  `update <id> --milestone <id>` and `milestone move-card <card> --milestone <id>` put a card
  in one (`unassigned` takes it out); only active milestones accept cards. `complete` needs
  every card in the milestone to be done or cancelled; `archive` and `restore` change its state.
  Milestone ids come from `list`; a unique prefix works.
- **Source references**: `source add <card> --label <text> --target <path|url> [--note <text>]`
  links a card to what it came from. The target is one line: a project-relative path starting
  with `./` or a URL. Paths are stored and printed as `./...`, so cards stay portable between
  machines. `show --json` lists a card's `sourceReferences`; `source update` and `source remove`
  take the id (or unique prefix) from `source list`.
- **Documents**: `docs register <board> --key k --section s --type t --title ...` adds an entry to
  the library (`.taskfold/documents/<key>.json`). The library only records where documents are;
  it never creates or edits the files or URLs it points to. Use `--type path --target ./file.md`
  for a file in the repository, `link` for a URL; `markdown` and `json` documents carry their
  text in `--content` / `--content-file` instead. Keys starting with `file.` or `ai.` are
  reserved for automatically discovered documents. `hide` / `restore` toggle visibility;
  `docs list <board> --hidden` includes the hidden ones.

Commands that take only an id (`milestone complete | archive | restore`, `docs update | hide |
restore | delete`) look it up on the boards that have cards, plus `default`. A board with no cards
yet can be addressed through its board argument or `--board` (`create`, `list`, `register`), but give
it a card before using those id-only commands on its milestones or documents.

## Statuses

Taskfold uses the unified 7-status `mattpocock/skills` model directly:

`needs-triage`, `needs-info`, `ready-for-agent` (default), `ready-for-human`, `claimed`, `resolved`, `wontfix`.

- Legacy aliases (`triage`, `backlog`, `todo`, `running`, `review`, `done`, `cancelled`) are still accepted as read/filter aliases and normalized on write.
- **Blocked, queued for dispatch and scheduled are marks on a card, not statuses.** They show up
  as `phase` in `--json` and as `(blocked)` / `(ready)` / `(scheduled)` in text output.
  `--status ready|blocked|scheduled` still works as input and as a `list` filter.

## Questions, completion and delivery

These keep the split between agents (who use this CLI) and humans (who use the board) explicit.

- **Questions**: `taskfold ask <card> "<question>"` records a structured question on the card
  (`metadata.questions`, in the card file); a human answers it on the board, and
  `taskfold wait <card>` polls the file until it is answered (default timeout 100 s, then
  `TIMEOUT`, exit 9; it never takes a lock). A card with an unanswered question cannot be claimed
  or dispatched. The first question upgrades the project to `format_version: 5`.
- **Completion needs evidence**: `update` / `create` refuse done-type (`resolved` / `done`) and `review` statuses
  (`REJECTED`, with the exact `taskfold submit` command in `details.fix`). `taskfold submit <card>
  --evidence <commit|./path|url>` checks the evidence (commits with git, paths must exist in the
  repository), records it as proof, keeps the card in `claimed` and marks delivery pending review
  until a human approves it on the board. Humans completing cards on the board are not affected.
- **Delivery check**: `taskfold verify` asks git whether done / in-review cards really shipped:
  their submit-evidence commits, plus commits whose **subject** mentions `card-N`, must be on the
  main branch (`--base`, else `origin/HEAD`, `main`, `master`). It writes nothing and exits 0.
  The board shows the same result as a badge.

## Editing rules

- Field flags are **incremental**: `update` changes only the fields you pass, applied to the
  latest version of the card. Internally it is a compare-and-swap on the revision it just
  read, re-read and retried on a concurrent write, so edits other processes made to other
  fields are kept. No revision is needed.
- `notes` is the card body. `--append-notes` adds a paragraph at the end.
- Replacing the whole body (`--notes` / `--notes-file`) requires `--expect-revision N`,
  the `revision` from your latest `show --json`. Without it: `REVISION_REQUIRED`. If the
  card changed since: `CONFLICT`, and nothing is written.

## Output contract

- **Text** by default. Colors only when stdout is a terminal (and `NO_COLOR` is unset);
  piped or redirected output is plain text without any control characters.
- **`--json`**: one JSON object on stdout, `{"schemaVersion": 1, "kind": "<kind>", ...}`.
  `schemaVersion` versions this output contract only. It is unrelated to `format_version`
  in `.taskfold/config.yml`, which versions the on-disk data and belongs to core.

| kind | command | payload |
| --- | --- | --- |
| `card` | show, create, update, milestone move-card | `card`: id, shortId, displayId, title, status, phase, priority, labels, agentId, boardId, milestoneId, archived, revision, createdAt, updatedAt, notes, comments (id, shortId, body, createdAt, updatedAt), sourceReferences (id, shortId, label, target, note, position, createdAt, updatedAt), questions (`question` fields) |
| `card-list` | list | `boardId` (null = all), `cards` (same fields, without notes) |
| `card-deleted` | delete | `id` |
| `card-images` | attach | `cardId`, `images` (file, name, ref, markdown, mimeType, byteSize), `card` (updated card with `--append-notes`, else `null`) |
| `board-list` | boards | `defaultBoardId` (null if ambiguous), `boards`: id, total, active, archived, byStatus |
| `milestone-list` | milestone list | `boardId`, `milestones`: id, shortId, boardId, title, description, color, position, state (active / completed / archived), createdAt, updatedAt, completedAt, archivedAt |
| `milestone` | milestone create, complete, archive, restore | `milestone`: the same fields |
| `source-list` | source list | `cardId`, `sources`: id, shortId, label, target, note, position, createdAt, updatedAt |
| `source` | source add, update | `cardId`, `source`: the same fields |
| `source-deleted` | source remove | `cardId`, `id` |
| `document-list` | docs list | `boardId`, `documents`: id, shortId, boardId, key, section, source, type, title, summary, target, content, position, hidden, system, createdAt, updatedAt |
| `document` | docs register, update, hide, restore | `document`: the same fields |
| `document-deleted` | docs delete | `id` |
| `init` | init | `dataDir`, `created`, `formatVersion` |
| `guidelines` | guidelines | `version`, `files`: path, action |
| `instructions` | instructions | `version`, `text` |
| `mcp` | mcp install, uninstall, status | `scope`, `dryRun`, `results`: client, scope, path, action, configured, note |
| `skill` | skill install, uninstall, status | `scope`, `targets`, `files`: path, targets, action |
| `brief` | brief | `agentId`, `total`, `sections`: waiting, inProgress, blocked, mine, next (each `total`, `cards`: card-list fields plus `detail`) |
| `submission` | submit | `target` (`review`), `evidence` (kind, value), `card` |
| `delivery-check` | verify | `repoRoot`, `base` (ref, sha), `reason`, `results`: cardId, displayId, title, phase, state, staleEvidence, commits (sha, subject, sources, exists, inBase) |
| `question` | ask, answer, questions withdraw | `question`: id, shortId, cardId, displayId, text, status, askedAt, askedBy, answer, answeredAt, answeredBy, withdrawnAt |
| `question-list` | questions list | `questions`: the same fields |
| `question-wait` | wait, ask --wait | `card` (card-list fields), `questions`, `waitedMs` |
| `hooks` | hooks install, uninstall, status | `path`, `action`, `hooks` (pre-tool-use, session-start, stop: command or null), `gitIgnored` (`--target all` wraps `target: "all"`, `targets: [...]`) |

Absent values are `null`, `[]`, `""` or `false`; keys are never omitted.

- **Errors** always print one line of JSON on stderr, with or without `--json`:
  `{"schemaVersion": 1, "kind": "error", "error": {"code": "...", "message": "...", "details": {...}}}`
  (`details` only when there is something to add), and exit with a non-zero code:

| code | exit | meaning |
| --- | --- | --- |
| `INTERNAL` | 1 | unexpected failure, including I/O errors |
| `INVALID_ARGUMENT` | 2 | unknown flag, bad value, conflicting flags, nothing to update |
| `REVISION_REQUIRED` | 2 | body replacement without `--expect-revision` |
| `NOT_INITIALIZED` | 3 | no `.taskfold/` found; run `taskfold init` |
| `NOT_FOUND` | 4 | no card, milestone, source reference or document with that id or prefix |
| `AMBIGUOUS` | 4 | the prefix matches several records, or several boards are in use |
| `CONFLICT` | 5 | the card changed since the revision you used |
| `LOCKED` | 6 | another process held the lock for about 2 seconds; nothing was written, retry |
| `FORMAT_TOO_NEW` | 7 | `.taskfold/` was written by a newer Taskfold; this CLI is read-only there |
| `REJECTED` | 8 | core refused the change (field limits, status rules, completing without `submit`); see `message` and `details.fix` |
| `TIMEOUT` | 9 | `wait` saw no answer before `--timeout`; rerun later |

`LOCKED` and `CONFLICT` are told apart by the failure reason core reports for the
compare-and-swap, not guessed from the outcome.

There is no `--compact` flag: the JSON card view already leaves out the heavy internal
fields (events, execution, claims, metadata), and `list` omits the notes. A second,
smaller shape would save little and double the contract to keep stable.

## Guidance for AI agents

`taskfold mcp` exposes the Taskfold MCP App (`open_board` plus `taskfold_list`, `taskfold_read`,
`taskfold_create`, `taskfold_update`, `taskfold_move`, `taskfold_claim`, `taskfold_complete`) over
stdio. Use `taskfold mcp install --client <claude|codex|vscode|antigravity|dsh|all> --scope <project|user>`
to write or update host MCP configuration, and `taskfold skill install --target <claude|codex|vscode|antigravity|dsh|all> --scope <project|user>`
to install the host-neutral `taskfold-board` skill.

`taskfold guidelines [file...]` (or `--target <claude|codex|vscode|antigravity|dsh|all>`) inserts a
short block into `AGENTS.md`, `CLAUDE.md`, or `.github/copilot-instructions.md` at the repository
root (or the files you name), between `<!-- TASKFOLD GUIDELINES START v<version> -->` and
`<!-- TASKFOLD GUIDELINES END -->`. The block tells agents to prefer Taskfold MCP tools when
connected or the `taskfold` CLI otherwise, never to edit files under `.taskfold/` directly, and
to run `taskfold instructions` for the full usage. Rerunning replaces the block in place (a
symlinked `CLAUDE.md` is followed, not replaced); nothing else in the file changes. The block
version, the `instructions` header and `taskfold --version` are all the CLI version.

`taskfold hooks install [--target <claude|codex|all>]` turns the written rule into an enforced one.
It merges three hooks into `.claude/settings.local.json` (Claude Code) and/or `.codex/hooks.json`
(Codex, including `apply_patch` interception) at the main checkout's root, each running this CLI
by absolute path (machine-specific, so keep those files out of Git):

- **PreToolUse**: an agent's `apply_patch` / Edit / Write / MultiEdit / NotebookEdit on a Taskfold-managed file
  (`cards/`, `milestones/`, `config.yml`, `documents/*.json`, `scratch-meta/`, `.runtime/`, `.locks/`,
  `attachments/`) is blocked with the CLI command to use instead. Document bodies under
  `documents/` and `.scratch/` Markdown stay editable. Writes through the shell (`sed -i`, redirects) are not caught.
- **SessionStart**: prints `taskfold brief` at the start of every session.
- **Stop**: once per session, if the agent changed files outside `.taskfold/` (and `.scratch/`) but wrote no card,
  reminds it to record progress (`update --append-notes`, `submit`).

Rerunning `install` refreshes the commands in place; `uninstall` removes only Taskfold's entries;
`status` shows what is installed. Passing `--target all` operates on both Claude Code and Codex
together (`{ target: "all", targets: [...] }` with `--json`). If the CLI bundle or Node moves, rerun `install`.

## Not supported

WSL drvfs paths (`/mnt/c/...`) and `\\wsl$` paths are not supported: `proper-lockfile`
misreports locks there as compromised. Keep the repository on a native Linux, macOS or
Windows filesystem and run the CLI on the same side as the files.
