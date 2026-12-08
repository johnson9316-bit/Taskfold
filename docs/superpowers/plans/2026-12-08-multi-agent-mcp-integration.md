# Multi-Agent Unified MCP, Skills & Hooks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Executed via `/swarm` with disjoint file ownership across parallel workers (`mcp-cli`, `skills-pack`, `hooks-guidelines`, and `verifier`). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unify Taskfold's CLI and full MCP App server (`app.html` + 8 model tools) under a single `taskfold` entrypoint and provide first-class MCP, Skill, Guidelines, and Hooks integration across **Claude Code, Codex, VS Code, Antigravity, and DeepSeek Harness (`dsh`)** — focused strictly on the `mattpocock/skills` + Kanban experience (no multi-agent execution runner).

**Architecture:** Reuse `@taskfold/antigravity`'s existing `@modelcontextprotocol/ext-apps` stdio MCP server (`createTaskfoldMcpServer`), exposing it via `taskfold mcp` (`serve` / `install` / `uninstall` / `status`) with neutral `~/.taskfold/mcp` storage, `app.html` resolution, and automatic startup registration of `cwd`. Add a canonical host-neutral `skills/taskfold-board/SKILL.md` plus `taskfold skill install|uninstall|status` for project/user skill roots across the 5 target hosts, and extend `taskfold guidelines` and `taskfold hooks` to cover Codex (`.codex/hooks.json` + `apply_patch` interception) and VS Code (`.github/copilot-instructions.md`) while keeping 100% backward compatibility with all existing CLI JSON schemas and tests.

**Tech Stack:** TypeScript (ESM, `NodeNext`), Node.js `>=24.16.0`, `commander`, `@modelcontextprotocol/server`, `@modelcontextprotocol/ext-apps`, `esbuild`, `vitest`, `oxlint`.

**Spec:** `docs/superpowers/specs/2026-12-07-mattpocock-skills-backend-design.md` + user decisions (2026-12-08: unified single CLI+MCP entrypoint; targets = `claude`, `codex`, `vscode`, `antigravity`, `dsh`; full `app.html` MCP App with `~/.taskfold/mcp` and `cwd` auto-registration).

## Global Constraints

1. **Node Runtime:** Always prepend `export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"` before running `node`, `npm`, or `npx` commands on this machine (system default Node is v22; repo requires `>=24.16.0`).
2. **Dirty Working Tree & No Commits:** The repository currently has active uncommitted modifications from the `mattpocock/skills` 7-status refactor. **NEVER** run `git commit`, `git checkout`, `git reset`, `git stash`, or `git clean`, and **NEVER** touch files outside your assigned task ownership.
3. **Never Hand-Edit `.taskfold/` or Real User Home Configs:** Never create, modify, or delete files inside the repository's `.taskfold/` directory (`cards/`, `milestones/`, `config.yml`, `documents/*.json`, `.runtime/`, `.locks/`). All tests must run inside temporary `fs.mkdtempSync` directories and resolve user home via `env.HOME || env.USERPROFILE || os.homedir()` so `/home/john/.claude`, `~/.codex`, `~/.dsh`, `~/.gemini`, and `~/.taskfold` are never touched during tests.
4. **No New Third-Party Dependencies:** Do not add npm dependencies or modify `package-lock.json`. `@modelcontextprotocol/*`, `zod`, `commander`, and `esbuild` are already hoisted in root `node_modules`.
5. **Import Extensions:** `packages/cli` and `packages/antigravity` use `.js` relative import extensions (`NodeNext`).
6. **Target Clients (Exact 5):** `claude` (Claude Code), `codex` (OpenAI Codex), `vscode` (VS Code), `antigravity` (Google Antigravity), `dsh` (DeepSeek Harness). Do not add unrequested client targets.

## Review Focus

1. **TOML Non-Destructive Merge (`.codex/config.toml`):** Upserting or removing `[mcp_servers.taskfold]` must preserve comments, top-level keys, and neighboring `[mcp_servers.other]` or `[mcp_servers.other.env]` sections without mangling formatting; invalid non-UTF8 or directory paths fail cleanly with `TaskfoldCliError("REJECTED", ...)`.
2. **MCP Stdio Framing Purity (`taskfold mcp`):** `taskfold mcp` / `taskfold mcp serve` must never write diagnostic text to `stdout` (which carries JSON-RPC stdio frames); startup errors or warnings go strictly to `stderr`, and launching `taskfold mcp` in an uninitialized directory (no `.taskfold/` and no `.scratch/`) must still start cleanly without creating `.taskfold/`.
3. **Backward Compatibility of `renderGuidelinesBlock()` & `taskfold hooks`:** `renderGuidelinesBlock()` must remain `<= 15` lines and retain `"AI agents must use it; humans may hand-edit the Markdown"`, `` "`TASKFOLD` marker blocks intact" ``, `"taskfold instructions"`, and `"<!-- TASKFOLD GUIDELINES END -->"`; `taskfold hooks install|uninstall|status --json` without `--target` (or `--target claude`) must return the exact single-file JSON payload `{ schemaVersion, kind: "hooks", path, action, hooks, gitIgnored }`.
4. **Codex `apply_patch` Interception Without False Positives:** `taskfold hook pre-tool-use` must extract file targets from Codex `apply_patch` payloads (`*** Add File:`, `*** Update File:`, `*** Delete File:`, `*** Move to:`) and block writes to `.taskfold/` managed files (exit code `2`), while continuing to allow `.scratch/**` and `.taskfold/documents/<subdir>/*.md` document bodies.
5. **Home Directory Isolation in CLI & Tests:** Every `--scope user` path calculation must read `run.env.HOME || run.env.USERPROFILE || os.homedir()` at call time (never cached at module top-level) so `HOME` overrides in tests completely isolate global installs.

---

### Task 1: Universal `taskfold mcp` Server & 5-Client MCP Installer (`mcp-cli`)

**Files:**
- Modify: `packages/antigravity/src/mcp_server.ts`
- Modify: `packages/antigravity/README.md`
- Modify: `packages/cli/scripts/build.mjs`
- Modify: `package.json`
- Create: `packages/cli/src/mcp-config.ts`
- Create: `packages/cli/src/commands/mcp.ts`
- Modify: `packages/cli/src/cli.ts`
- Test: `test/cli-mcp.test.ts`

**Interfaces:**
- Produces in `packages/antigravity/src/mcp_server.ts`:
  - `CreateTaskfoldMcpServerOptions`: adds optional `initialWorkspacePath?: string` (or export `registerInitialWorkspaceIfPresent(registry: AntigravityProjectRegistry, workspacePath?: string): Promise<void>`). Calls `await registry.registerWorkspaceIfInitialized(resolved)` best-effort if the directory exists; never initializes `.taskfold/` or throws when uninitialized.
  - `resolveTaskfoldAppHtmlPath(explicitPath?: string): string`: checks `app.html`, `dist/app.html`, `../dist/app.html`, `../antigravity/dist/app.html`, `../../antigravity/dist/app.html`, `../../../packages/antigravity/dist/app.html` relative to `import.meta.url` before falling back to `candidates[0]!` (preserving exact existing throw semantics in `readTaskfoldAppHtml` when missing).
- Produces in `packages/cli/src/mcp-config.ts`:
  - `export const MCP_CLIENT_IDS = ["claude", "codex", "vscode", "antigravity", "dsh"] as const;`
  - `export type McpClientId = (typeof MCP_CLIENT_IDS)[number];`
  - `export type McpConfigScope = "project" | "user";`
  - `export type McpEntryCommand = { node: string; script: string; dataDir?: string; appHtmlPath?: string };`
  - `export type McpClientReport = { client: McpClientId; scope: McpConfigScope; path: string; action: "created" | "updated" | "removed" | "unchanged" | "status" | "skipped"; configured: boolean; note?: string };`
  - Pure file/string transforms + filesystem helpers for each target:
    - `claude`: project `<repo>/.mcp.json` (`mcpServers.taskfold = { command, args }`), user `<home>/.claude.json` (`mcpServers.taskfold = { command, args }`).
    - `vscode`: project `<repo>/.vscode/mcp.json` (`servers.taskfold = { type: "stdio", command, args }`), user `<xdgConfigOrHome>/Code/User/mcp.json` (`servers.taskfold = { type: "stdio", command, args }`).
    - `codex`: project `<repo>/.codex/config.toml`, user `<home>/.codex/config.toml` (`[mcp_servers.taskfold]` with `command = "..."` and `args = [...]`).
    - `dsh`: project `<repo>/.dsh/taskfold-mcp.patch.yml`, user `<home>/.dsh/taskfold-mcp.patch.yml` (Cordis patch YAML inserting `id: taskfold-mcp`, `name: '@deepseek-ai/dsh-mcp-client'`, `config: { serverName: 'taskfold', transport: 'stdio', command, args, failOnStartupError: false }`, with `note` showing `dsh <profile> --patch <path>`).
    - `antigravity`: project scope returns `action: "skipped"` with `note` pointing to `--scope user` / `npm run install:antigravity`; user scope targets `<home>/.gemini/config/plugins/taskfold/mcp_config.json` (`mcpServers.board = { command, args }`).
    - Default `args` for `McpEntryCommand`: `[entry.script, "mcp", ...(entry.dataDir ? ["--data-dir", entry.dataDir] : []), ...(entry.appHtmlPath ? ["--app-html", entry.appHtmlPath] : [])]`.
- Produces in `packages/cli/src/commands/mcp.ts`:
  - `export function registerMcpCommands(program: Command, run: RunCliOptions, out: CliOutput): void`
  - Commands:
    - `taskfold mcp` (when invoked with no subcommand, runs `serve`) and `taskfold mcp serve [--data-dir <dir>] [--app-html <file>] [--cwd <dir>]`: defaults `dataDir` to `options.dataDir || run.env.TASKFOLD_DATA_DIR || path.join(homeDir, ".taskfold", "mcp")`, calls `await registerInitialWorkspaceIfPresent(registry, targetCwd)`, connects `StdioServerTransport`.
    - `taskfold mcp install [--client <id|all>] [--scope <project|user>] [--data-dir <dir>] [--dry-run] [--json]` (default `--client all`, `--scope project`; `all` in `project` scope applies `["claude", "codex", "vscode", "dsh"]`, and in `user` scope applies all 5). JSON kind: `"mcp"`, payload `{ scope, dryRun, results: McpClientReport[] }`.
    - `taskfold mcp uninstall [--client <id|all>] [--scope <project|user>] [--dry-run] [--json]`
    - `taskfold mcp status [--client <id|all>] [--scope <project|user>] [--json]`

- [ ] **Step 1: Write failing tests in `test/cli-mcp.test.ts`**
  Cover: (a) non-destructive upsert/remove/idempotency for `.mcp.json` (Claude), `.vscode/mcp.json` (VS Code), `.codex/config.toml` (Codex, preserving comments and neighboring `[mcp_servers.other]` tables), `.dsh/taskfold-mcp.patch.yml` (DSH Cordis patch YAML), and `~/.gemini/config/plugins/taskfold/mcp_config.json` (Antigravity `--scope user`); (b) `HOME` env isolation so `--scope user` writes only inside `tempHome`; (c) `--dry-run` reports actions without touching disk; (d) `registerInitialWorkspaceIfPresent` auto-registers an initialized `.taskfold/` or `.scratch/` repo and silently skips an empty dir without creating `.taskfold/`; (e) spawning the built CLI bundle with `mcp serve` over stdio responds to `client.listTools()` with the 8 model tools + 2 app tools and reads `ui://taskfold/board.html` when `app.html` is present.

- [ ] **Step 2: Run `npx vitest run test/cli-mcp.test.ts` to confirm failure**

- [ ] **Step 3: Implement `packages/antigravity/src/mcp_server.ts`, `packages/cli/src/mcp-config.ts`, `packages/cli/src/commands/mcp.ts`, `packages/cli/src/cli.ts`, `packages/cli/scripts/build.mjs`, `package.json`, and `packages/antigravity/README.md`**
  - In `packages/cli/scripts/build.mjs`: keep `--outfile` fast (no extra copy); when `values.outfile` is omitted, copy `../antigravity/dist/app.html` to `dist/app.html` if `../antigravity/dist/app.html` exists.
  - In root `package.json`: update `"build"` to `"npm run build -w @johnson9316-bit/taskfold && npm run build:antigravity && npm run build:cli"`.

- [ ] **Step 4: Run targeted tests & lint**
  Run: `npx vitest run test/cli-mcp.test.ts test/antigravity-mcp.test.ts test/antigravity-build.test.ts && ./node_modules/.bin/oxlint packages/antigravity/src/mcp_server.ts packages/cli/src/mcp-config.ts packages/cli/src/commands/mcp.ts packages/cli/src/cli.ts test/cli-mcp.test.ts`
  Expected: PASS with 0 warnings and 0 errors.

---

### Task 2: Host-Neutral `taskfold-board` Skill & 5-Agent `taskfold skill` Installer (`skills-pack`)

**Files:**
- Create: `skills/taskfold-board/SKILL.md`
- Modify: `packages/antigravity/plugin-template/skills/taskfold-board/SKILL.md`
- Modify: `packages/cli/src/commands/skills.ts`
- Modify: `CLAUDE.md`
- Test: `test/cli-skills.test.ts`

**Interfaces:**
- Consumes: `writeGuidelines` from `packages/cli/src/guidelines.ts` (keep existing `setup-skills` command and `setupMattpocockSkillsRepo` export 100% intact).
- Produces in `packages/cli/src/commands/skills.ts`:
  - `export const SKILL_TARGETS = ["claude", "codex", "vscode", "antigravity", "dsh"] as const;`
  - `export type SkillTarget = (typeof SKILL_TARGETS)[number];`
  - `export type SkillScope = "project" | "user";`
  - `export function renderTaskfoldBoardSkill(): string`: canonical host-neutral `SKILL.md` text (identical to `skills/taskfold-board/SKILL.md`, embedded as a string constant or loaded with fallback so the standalone bundled `dist/taskfold.js` works anywhere without external files!).
  - Target path mapping (deduplicated by resolved path when installing `all`):
    - `project` scope:
      - `claude` -> `<repo>/.claude/skills/taskfold-board/SKILL.md`
      - `codex`, `vscode`, `antigravity` -> `<repo>/.agents/skills/taskfold-board/SKILL.md`
      - `dsh` -> `<repo>/.dsh/skills/taskfold-board/SKILL.md` (and `.agents/skills/` when `all`)
    - `user` scope (resolving home from `env.HOME || env.USERPROFILE || os.homedir()`):
      - `claude` -> `<home>/.claude/skills/taskfold-board/SKILL.md`
      - `codex`, `vscode` -> `<home>/.agents/skills/taskfold-board/SKILL.md`
      - `antigravity` -> `<home>/.gemini/config/skills/taskfold-board/SKILL.md`
      - `dsh` -> `<home>/.dsh/skills/taskfold-board/SKILL.md`
  - CLI subcommands under `program.command("skill")`:
    - `taskfold skill install [--target <id|all>] [--scope <project|user>] [--json]` (default `--target all`, `--scope project`; actions: `"created" | "updated" | "unchanged"`). JSON kind: `"skill"`, payload `{ scope, targets, files: Array<{ path, targets, action }> }`.
    - `taskfold skill uninstall [--target <id|all>] [--scope <project|user>] [--json]` (removes `SKILL.md` and prunes empty `taskfold-board` folder if empty; actions: `"removed" | "unchanged"`).
    - `taskfold skill status [--target <id|all>] [--scope <project|user>] [--json]` (reports `installed: boolean` per deduplicated path).

- [ ] **Step 1: Write failing tests in `test/cli-skills.test.ts`**
  Cover: (a) `taskfold setup-skills --json` still creates/preserves `docs/agents/{issue-tracker,triage-labels,domain}.md` and updates `AGENTS.md` + `CLAUDE.md`; (b) `taskfold skill install --json` in project scope deduplicates `.agents/skills/taskfold-board/SKILL.md` across `codex`/`vscode`/`antigravity` while also writing `.claude/skills/...` and `.dsh/skills/...`, and rerunning yields `"unchanged"`; (c) `taskfold skill install --scope user --target all --json` with overridden `env.HOME` writes all 4 distinct global paths inside `tempHome` only; (d) `taskfold skill status` and `taskfold skill uninstall` work cleanly without deleting sibling skills; (e) `skills/taskfold-board/SKILL.md` on disk matches `renderTaskfoldBoardSkill()` verbatim and documents MCP-first (`open_board` + 7 `taskfold_*` tools), CLI fallback (`taskfold frontier`, `brief`, `verify`, `wait`, `init`), `.scratch/` zero-intrusion rules, and `.taskfold/` no-hand-edit boundary.

- [ ] **Step 2: Run `npx vitest run test/cli-skills.test.ts` to confirm failure**

- [ ] **Step 3: Implement `skills/taskfold-board/SKILL.md`, `packages/antigravity/plugin-template/skills/taskfold-board/SKILL.md`, `packages/cli/src/commands/skills.ts`, and update `CLAUDE.md` command overview**

- [ ] **Step 4: Run targeted tests & lint**
  Run: `npx vitest run test/cli-skills.test.ts test/cli-scratch.test.ts && ./node_modules/.bin/oxlint packages/cli/src/commands/skills.ts test/cli-skills.test.ts`
  Expected: PASS with 0 warnings and 0 errors.

---

### Task 3: Multi-Agent Hooks (Claude Code + Codex) & Targeted Guidelines (`hooks-guidelines`)

**Files:**
- Modify: `packages/cli/src/guidelines.ts`
- Modify: `packages/cli/src/hooks.ts`
- Modify: `packages/cli/src/commands/hooks.ts`
- Modify: `packages/cli/README.md`
- Modify: `test/cli-guidelines.test.ts`
- Modify: `test/hooks.test.ts`

**Interfaces:**
- Produces in `packages/cli/src/guidelines.ts`:
  - Keep `DEFAULT_GUIDELINE_FILES = ["AGENTS.md", "CLAUDE.md"] as const` and `writeGuidelines(files: readonly string[]): GuidelinesFileResult[]` signature 100% intact (create missing parent directories such as `.github/` before `fs.writeFileSync`).
  - `export const GUIDELINE_TARGETS = ["claude", "codex", "vscode", "antigravity", "dsh"] as const;`
  - `export type GuidelineTarget = (typeof GUIDELINE_TARGETS)[number];`
  - `export function resolveGuidelineTargetFiles(repoRoot: string, target: GuidelineTarget | "all"): string[]`: maps `claude -> CLAUDE.md`, `codex | antigravity | dsh -> AGENTS.md`, `vscode -> .github/copilot-instructions.md`, `all -> [AGENTS.md, CLAUDE.md, .github/copilot-instructions.md]` (deduplicated).
  - `renderGuidelinesBlock()`: stays `<= 15` lines, retains all 4 existing contract substrings (`"AI agents must use it; humans may hand-edit the Markdown"`, `` "`TASKFOLD` marker blocks intact" ``, `"taskfold instructions"`, `"<!-- TASKFOLD GUIDELINES END -->"`), and states to prefer Taskfold MCP tools (`taskfold_*`, `open_board`) when connected or use the `taskfold` CLI otherwise.
  - `renderInstructions()`: adds concise sections for MCP tools (`taskfold mcp`, `taskfold mcp install`), `taskfold skill install`, and `taskfold hooks install --target claude|codex|all`.
- Produces in `packages/cli/src/hooks.ts` & `packages/cli/src/commands/hooks.ts`:
  - `export const HOOK_TARGETS = ["claude", "codex"] as const;`
  - `export type HookTarget = (typeof HOOK_TARGETS)[number];`
  - `CODEX_EVENTS` in `hooks.ts`: `PreToolUse` (`matcher: "apply_patch|Edit|Write|MultiEdit|NotebookEdit"`, `timeout: 10`), `SessionStart` (`timeout: 15`), `Stop` (`timeout: 15`). `mergeTaskfoldHooks(settings, commands, target?: HookTarget)` defaults `target` to `"claude"`.
  - `export function extractPreToolUsePaths(input: Record<string, unknown>): string[]`: extracts `tool_input.file_path`, `tool_input.notebook_path`, and any `*** Add File: <p>`, `*** Update File: <p>`, `*** Delete File: <p>`, `*** Move to: <p>` lines from string fields `tool_input.patch`, `tool_input.input`, or `input.patch` (stripping optional `a/`/`b/` or whitespace cleanly). `taskfold hook pre-tool-use` checks every extracted path with `checkTaskfoldWrite(p, cwd)` and exits `2` on the first blocked path.
  - `taskfold hooks install|uninstall|status` adds `--target <claude|codex|all>` (default `"claude"`):
    - Single target (`claude` -> `<repo>/.claude/settings.local.json`, `codex` -> `<repo>/.codex/hooks.json`): preserves exact existing JSON output `{ path, action, hooks, gitIgnored }` (adding optional `target` only if non-breaking, or keeping exact keys for `claude` and adding `target` on `all`). To guarantee 100% compatibility with `test/cli-hooks.test.ts`, keep single-target output keys `{ path, action, hooks, gitIgnored }` unchanged, and when `--target all` is passed output `{ target: "all", targets: [claudeReport, codexReport] }`.
  - `taskfold guidelines [files...]` adds `--target <claude|codex|vscode|antigravity|dsh|all>` (mutually exclusive with positional `[files...]` — throws `TaskfoldCliError("INVALID_ARGUMENT", ...)` if both passed).

- [ ] **Step 1: Add failing unit tests in `test/cli-guidelines.test.ts` and `test/hooks.test.ts`**
  Cover: (a) `renderGuidelinesBlock()` mentions MCP tools (`taskfold_*`) while still passing all `<= 15` line and substring checks; (b) `taskfold guidelines --target vscode --json` creates `<repo>/.github/copilot-instructions.md` and `--target all` writes `AGENTS.md`, `CLAUDE.md`, and `.github/copilot-instructions.md`; (c) passing both positional files and `--target` fails with `INVALID_ARGUMENT`; (d) `mergeTaskfoldHooks` for `"codex"` uses Codex matchers (`apply_patch|Edit|...`), and `taskfold hooks install --target codex --json` writes `<repo>/.codex/hooks.json` while `taskfold hooks install --target all --json` writes both `.claude/settings.local.json` and `.codex/hooks.json`; (e) `extractPreToolUsePaths` extracts paths from Codex `apply_patch` payloads and blocks `.taskfold/cards/card-1.md` / `.taskfold/config.yml` / `.taskfold/scratch-meta/x.json` while allowing `.scratch/feat/issues/01-a.md` and `.taskfold/documents/specs/doc.md`.

- [ ] **Step 2: Run `npx vitest run test/cli-guidelines.test.ts test/hooks.test.ts` to confirm failure**

- [ ] **Step 3: Implement `packages/cli/src/guidelines.ts`, `packages/cli/src/hooks.ts`, `packages/cli/src/commands/hooks.ts`, and `packages/cli/README.md`**

- [ ] **Step 4: Run targeted tests & lint**
  Run: `npx vitest run test/cli-guidelines.test.ts test/hooks.test.ts test/cli-hooks.test.ts && ./node_modules/.bin/oxlint packages/cli/src/guidelines.ts packages/cli/src/hooks.ts packages/cli/src/commands/hooks.ts test/cli-guidelines.test.ts test/hooks.test.ts`
  Expected: PASS with 0 warnings and 0 errors.

---

### Task 4: Full-Repo Cross-Package Verification (`verifier`)

**Files:**
- Read-only verification across all touched files (no direct edits; report any defect on the swarm board by `@mention`ing the owning worker `mcp-cli`, `skills-pack`, or `hooks-guidelines`).

- [ ] **Step 1: Verify lint, typecheck, public names, and builds**
  Run:
  ```bash
  export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
  npm run lint
  npm run typecheck
  npm run check:public-names
  npm run build:antigravity
  npm run build
  ```
  Expected: All 5 commands exit `0`, and `packages/cli/dist/app.html` exists alongside `packages/cli/dist/taskfold.js`.

- [ ] **Step 2: Run the complete test suite**
  Run:
  ```bash
  export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
  npm test
  ```
  Expected: All test suites pass (only expected optional skips for `backlog` CLI / Playwright / bench).

- [ ] **Step 3: End-to-end smoke check in an isolated temp git repo (`HOME` isolated)**
  Run the built `packages/cli/dist/taskfold.js` inside a temporary directory (`mkdtemp`) with `HOME=<tmpHome>` to verify `init`, `mcp install --client all --json`, `mcp install --scope user --client all --json`, `skill install --target all --json`, `hooks install --target all --json`, `guidelines --target all --json`, and `mcp serve` stdio tool listing + `ui://taskfold/board.html` resource read, then delete the temporary directory and confirm `/home/john` global configs were untouched and `git status` shows no unintended `.taskfold/` mutations.
