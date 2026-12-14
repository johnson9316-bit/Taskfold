---
name: taskfold-board
description: >-
  Manage repository Taskfold kanban boards, `.taskfold/` task cards, `.scratch/` feature workspaces,
  milestones, and project documents. Activate when the user asks to open the board UI or view,
  search, create, update, claim, move, block, verify, or complete Taskfold cards or feature tickets.
---

# Taskfold Board & Task Management

Taskfold stores native board data under `.taskfold/` at the repository's **main checkout** root (Markdown + frontmatter + `TASKFOLD` metadata blocks), and natively supports `mattpocock/skills` `.scratch/<feature>/` workspaces. Even inside a git worktree, both Taskfold MCP tools and the `taskfold` CLI automatically route `.taskfold/` reads and writes to the main checkout (never edit stale `.taskfold/` copies inside a worktree).

## 1. Prefer the 8 Taskfold MCP Tools

When the Taskfold MCP server (`taskfold` or `board`) is connected — in **Antigravity, VS Code, Claude Code, Codex, or DeepSeek Harness (DSH / `dsh`)** — prefer the 8 model-visible MCP tools (`open_board` + 7 `taskfold_*` tools).

### Opening or Navigating the Board UI (`open_board`)

Call `open_board` when the user asks to open, browse, or interact with the visual board (kanban columns, in-UI list layout, G6 dependency/workflow graph, milestones, document library, or trash), or to focus a specific project, screen, or card:

```json
{
  "workspacePath": "/path/to/repo",
  "screen": "board",
  "cardId": "card-90"
}
```

- **All parameters are optional**: `{}` opens the overview or restores the last active project.
- **Valid `screen` values**: `"overview"` | `"board"` | `"graph"` | `"workflow"` | `"pstack"` | `"settings"` | `"documents"` | `"trash"` (there is no `"list"` screen; list vs. kanban layout is toggled inside the UI).
- **Safety boundary**: if `workspacePath` has neither `.taskfold/` nor `.scratch/`, `open_board` never silently creates `.taskfold/` — it opens the overview so the user can initialize explicitly or confirm `taskfold init`.

### Card Read/Write Tools (`taskfold_*`)

All tools accepting `cardId` resolve full UUIDs, `card-N` display numbers (e.g. `card-90`), `<feature>#<NN>` references (e.g. `auth#01`), and unique short ID prefixes. Target a repository with `workspacePath` or `projectKey`.

| Tool | Purpose | Key Parameters |
| :--- | :--- | :--- |
| `open_board` | Open/focus board UI or navigate to a screen/card | `workspacePath?`, `projectKey?`, `cardId?`, `screen?` |
| `taskfold_list` | List/filter cards (lightweight summaries without full notes) | `workspacePath?`, `projectKey?`, `status?`, `phase?`, `milestoneId?`, `frontierOnly?`, `includeArchived?`, `limit?` |
| `taskfold_read` | Read full card notes, questions, comments, source refs, delivery state, `revision`, and `workerContext` (`claim.token` redacted) | `cardId`, `workspacePath?`, `projectKey?` |
| `taskfold_create` | Create a task or requirement card (`kind: "requirement"`) | `title`, `workspacePath?`, `projectKey?`, `notes?`, `status?`, `priority?`, `agentId?`, `labels?`, `milestoneId?`, `requirementId?`, `kind?` |
| `taskfold_update` | Incrementally update title, notes, priority, assignee, labels, or delivery facts | `cardId`, `workspacePath?`, `projectKey?`, `title?`, `notes?`, `priority?`, `agentId?`, `labels?`, `delivery?` |
| `taskfold_move` | Transition status, milestone/position, or workflow flags (`block` / `unblock` / `promote`) | `cardId`, `workspacePath?`, `projectKey?`, `status?`, `milestoneId?`, `position?`, `action?`, `blockReason?` |
| `taskfold_claim` | Claim a startable card and obtain `token` (blocked if card has unanswered `questions`) | `cardId`, `workspacePath?`, `projectKey?`, `ownerId?`, `ttlSeconds?` |
| `taskfold_complete` | Record verification `proof` and advance card completion/review | `cardId`, `workspacePath?`, `projectKey?`, `token?`, `summary?`, `proof?: { status, label?, command?, url?, note? }` |

- **Unified 7 statuses**: `needs-triage`, `needs-info`, `ready-for-agent` (default), `ready-for-human`, `claimed`, `resolved`, `wontfix`.
- **Blocked work**: never stop silently when blocked; record it via `taskfold_move({ cardId, action: "block", blockReason: "..." })`.
- **Honest verification**: `taskfold_complete` only records real verification proof; never fabricate results for checks that did not run.

## 2. When to Use the `taskfold` CLI (`--json`)

Fall back to the `taskfold` CLI (pass `--json` for structured output; inside this repo without a global install, run `node packages/cli/dist/taskfold.js ...`, or `taskfold instructions` for full usage) for:

- **Initialization**: `taskfold init` (`open_board` never creates `.taskfold/` automatically).
- **Environment setup**:
  - `taskfold mcp install [--client claude|codex|vscode|antigravity|dsh|all] [--scope project|user] [--json]`
  - `taskfold skill install [--target claude|codex|vscode|antigravity|dsh|all] [--scope project|user] [--json]`
  - `taskfold hooks install [--target claude|codex|all] [--agent <id>] [--json]`
  - `taskfold setup-skills [--json]`
  - `taskfold guidelines [--target claude|codex|vscode|antigravity|dsh|all] [--json]`
- **Session brief & strict CAS body replacement**: `taskfold brief --json`, `taskfold list --json`, `taskfold show <id> --json`, `taskfold update <id> --notes-file <path> --expect-revision <N> --json`, `taskfold submit <id> --evidence <commit|./path|url> [--summary "..."] --json`.
- **Blocking Q&A**: `taskfold ask <id> "<question>" [--from <agent>] [--wait]`, `taskfold wait <id> [--question <id>] [--timeout <s>]`, `taskfold answer <id> "<answer>"`, `taskfold questions [list | withdraw]`.
- **Git delivery check**: `taskfold verify [id] [--base <ref>] [--all] --json`.
- **Milestones, docs, sources & attachments**: `taskfold milestone [list | create | move-card | complete | archive | restore]`, `taskfold docs [list | register | update | hide | restore | delete]`, `taskfold source [list | add | update | remove] <card>`, `taskfold attach <id> <file...> [--append-notes]`.
- **Non-MCP shell environments**: perform all `.taskfold/` reads and writes through `taskfold` CLI so cross-process locks and `revision` checks stay intact.

## 3. Zero-Intrusion `mattpocock/skills` `.scratch/<feature>/` Rules

- **Edit `.scratch/` Markdown directly**: create and update `.scratch/<feature>/spec.md`, `map.md`, and `issues/<NN>-<slug>.md` in native Markdown format (`Status:`, `Blocked by:`, `- [ ]`, `## Comments`).
- **Keep `.scratch/` clean**: never insert `<!-- SECTION:TASKFOLD:BEGIN -->` or any `TASKFOLD` sentinel blocks into `.scratch/` files, and never mirror `.scratch/` tickets into `.taskfold/cards/`. `.scratch/` tickets may move directly to `Status: resolved` or `wontfix` without `taskfold submit`.
- **Optional control-plane helpers**:
  - `taskfold frontier [--feature <slug>] --json` (read-only; works without `.taskfold/`) to list unblocked, unclaimed startable tickets in order.
  - `taskfold claim <feature>#<NN> --owner <agent> [--ttl <s>] --json` and `taskfold release <feature>#<NN> [--token <t>] [--status <s>] --json` to hold/release TTL locks under `.taskfold/.runtime/` (lazily creates `.taskfold/` only when needed).
  - `taskfold comment <feature>#<NN> "<text>" [--author <name>] --json` to append under `## Comments`.

## 4. Never Hand-Edit `.taskfold/` Internal Files

- **NEVER** create, edit, or delete Taskfold-managed internal files with file editing tools or shell redirection:
  - `.taskfold/cards/*.md`
  - `.taskfold/milestones/*.md`
  - `.taskfold/config.yml`
  - `.taskfold/documents/*.json`
  - `.taskfold/scratch-meta/**`
  - `.taskfold/.runtime/**`
  - `.taskfold/.locks/**`
- Direct writes bypass cross-process file locks, monotonic `revision` CAS checks, and `TASKFOLD` sentinel blocks, risking corruption or lost concurrent writes. Never write host session IDs (`conversationId`) or credentials into Git-tracked card Markdown files.
- Only plain Markdown documents registered in the project document library (e.g. `.taskfold/documents/需求/*.md` or user design docs) and `.scratch/**` Markdown files may be edited directly (never edit `.taskfold/documents/*.json` registry files).
