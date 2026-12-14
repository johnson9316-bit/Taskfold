// `mattpocock/skills` 仓库接入与 `docs/agents/*` 非破坏性引导（`setup-skills`），
// 以及跨宿主 `taskfold-board` Skill 安装/卸载/状态查询命令（`skill`）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { InvalidArgumentError, type Command } from "commander";
import { TaskfoldCliError } from "../errors.js";
import { writeGuidelines } from "../guidelines.js";
import type { CliOutput } from "../output.js";
import { gitTopLevel } from "../project.js";
import { helpText, type JsonFlag, type RunCliOptions } from "./shared.js";

export type SetupSkillsFileAction = "created" | "preserved";

export type SetupSkillsReport = {
  repoRoot: string;
  agentDocs: Array<{ path: string; action: SetupSkillsFileAction }>;
  guidelines: Array<{ path: string; action: string }>;
};

export const SKILL_TARGETS = ["claude", "codex", "vscode", "antigravity", "dsh"] as const;
export type SkillTarget = (typeof SKILL_TARGETS)[number];
export type SkillScope = "project" | "user";
export type SkillInstallAction = "created" | "updated" | "unchanged";
export type SkillUninstallAction = "removed" | "unchanged";

export type SkillTargetPathEntry = {
  path: string;
  targets: SkillTarget[];
};

export type SkillInstallReport = {
  scope: SkillScope;
  targets: SkillTarget[];
  files: Array<SkillTargetPathEntry & { action: SkillInstallAction }>;
};

export type SkillUninstallReport = {
  scope: SkillScope;
  targets: SkillTarget[];
  files: Array<SkillTargetPathEntry & { action: SkillUninstallAction }>;
};

export type SkillStatusReport = {
  scope: SkillScope;
  targets: SkillTarget[];
  files: Array<SkillTargetPathEntry & { installed: boolean; upToDate: boolean }>;
};

const SKILL_DIR_NAME = "taskfold-board";
const SKILL_FILE_NAME = "SKILL.md";

/** 与仓库根 `skills/taskfold-board/SKILL.md` 完全一致，内嵌打包进单文件 CLI bundle。 */
const TASKFOLD_BOARD_SKILL_MD = [
  "---",
  "name: taskfold-board",
  "description: >-",
  "  Manage repository Taskfold kanban boards, `.taskfold/` task cards, `.scratch/` feature workspaces,",
  "  milestones, and project documents. Activate when the user asks to open the board UI or view,",
  "  search, create, update, claim, move, block, verify, or complete Taskfold cards or feature tickets.",
  "---",
  "",
  "# Taskfold Board & Task Management",
  "",
  "Taskfold stores native board data under `.taskfold/` at the repository's **main checkout** root (Markdown + frontmatter + `TASKFOLD` metadata blocks), and natively supports `mattpocock/skills` `.scratch/<feature>/` workspaces. Even inside a git worktree, both Taskfold MCP tools and the `taskfold` CLI automatically route `.taskfold/` reads and writes to the main checkout (never edit stale `.taskfold/` copies inside a worktree).",
  "",
  "## 1. Prefer the 8 Taskfold MCP Tools",
  "",
  "When the Taskfold MCP server (`taskfold` or `board`) is connected — in **Antigravity, VS Code, Claude Code, Codex, or DeepSeek Harness (DSH / `dsh`)** — prefer the 8 model-visible MCP tools (`open_board` + 7 `taskfold_*` tools).",
  "",
  "### Opening or Navigating the Board UI (`open_board`)",
  "",
  "Call `open_board` when the user asks to open, browse, or interact with the visual board (kanban columns, in-UI list layout, G6 dependency/workflow graph, milestones, document library, or trash), or to focus a specific project, screen, or card:",
  "",
  "```json",
  "{",
  '  "workspacePath": "/path/to/repo",',
  '  "screen": "board",',
  '  "cardId": "card-90"',
  "}",
  "```",
  "",
  "- **All parameters are optional**: `{}` opens the overview or restores the last active project.",
  '- **Valid `screen` values**: `"overview"` | `"board"` | `"graph"` | `"workflow"` | `"pstack"` | `"settings"` | `"documents"` | `"trash"` (there is no `"list"` screen; list vs. kanban layout is toggled inside the UI).',
  "- **Safety boundary**: if `workspacePath` has neither `.taskfold/` nor `.scratch/`, `open_board` never silently creates `.taskfold/` — it opens the overview so the user can initialize explicitly or confirm `taskfold init`.",
  "",
  "### Card Read/Write Tools (`taskfold_*`)",
  "",
  "All tools accepting `cardId` resolve full UUIDs, `card-N` display numbers (e.g. `card-90`), `<feature>#<NN>` references (e.g. `auth#01`), and unique short ID prefixes. Target a repository with `workspacePath` or `projectKey`.",
  "",
  "| Tool | Purpose | Key Parameters |",
  "| :--- | :--- | :--- |",
  "| `open_board` | Open/focus board UI or navigate to a screen/card | `workspacePath?`, `projectKey?`, `cardId?`, `screen?` |",
  "| `taskfold_list` | List/filter cards (lightweight summaries without full notes) | `workspacePath?`, `projectKey?`, `status?`, `phase?`, `milestoneId?`, `frontierOnly?`, `includeArchived?`, `limit?` |",
  "| `taskfold_read` | Read full card notes, questions, comments, source refs, delivery state, `revision`, and `workerContext` (`claim.token` redacted) | `cardId`, `workspacePath?`, `projectKey?` |",
  '| `taskfold_create` | Create a task or requirement card (`kind: "requirement"`) | `title`, `workspacePath?`, `projectKey?`, `notes?`, `status?`, `priority?`, `agentId?`, `labels?`, `milestoneId?`, `requirementId?`, `kind?` |',
  "| `taskfold_update` | Incrementally update title, notes, priority, assignee, labels, or delivery facts | `cardId`, `workspacePath?`, `projectKey?`, `title?`, `notes?`, `priority?`, `agentId?`, `labels?`, `delivery?` |",
  "| `taskfold_move` | Transition status, milestone/position, or workflow flags (`block` / `unblock` / `promote`) | `cardId`, `workspacePath?`, `projectKey?`, `status?`, `milestoneId?`, `position?`, `action?`, `blockReason?` |",
  "| `taskfold_claim` | Claim a startable card and obtain `token` (blocked if card has unanswered `questions`) | `cardId`, `workspacePath?`, `projectKey?`, `ownerId?`, `ttlSeconds?` |",
  "| `taskfold_complete` | Record verification `proof` and advance card completion/review | `cardId`, `workspacePath?`, `projectKey?`, `token?`, `summary?`, `proof?: { status, label?, command?, url?, note? }` |",
  "",
  "- **Unified 7 statuses**: `needs-triage`, `needs-info`, `ready-for-agent` (default), `ready-for-human`, `claimed`, `resolved`, `wontfix`.",
  '- **Blocked work**: never stop silently when blocked; record it via `taskfold_move({ cardId, action: "block", blockReason: "..." })`.',
  "- **Honest verification**: `taskfold_complete` only records real verification proof; never fabricate results for checks that did not run.",
  "",
  "## 2. When to Use the `taskfold` CLI (`--json`)",
  "",
  "Fall back to the `taskfold` CLI (pass `--json` for structured output; inside this repo without a global install, run `node packages/cli/dist/taskfold.js ...`, or `taskfold instructions` for full usage) for:",
  "",
  "- **Initialization**: `taskfold init` (`open_board` never creates `.taskfold/` automatically).",
  "- **Environment setup**:",
  "  - `taskfold mcp install [--client claude|codex|vscode|antigravity|dsh|all] [--scope project|user] [--json]`",
  "  - `taskfold skill install [--target claude|codex|vscode|antigravity|dsh|all] [--scope project|user] [--json]`",
  "  - `taskfold hooks install [--target claude|codex|all] [--agent <id>] [--json]`",
  "  - `taskfold setup-skills [--json]`",
  "  - `taskfold guidelines [--target claude|codex|vscode|antigravity|dsh|all] [--json]`",
  '- **Session brief & strict CAS body replacement**: `taskfold brief --json`, `taskfold list --json`, `taskfold show <id> --json`, `taskfold update <id> --notes-file <path> --expect-revision <N> --json`, `taskfold submit <id> --evidence <commit|./path|url> [--summary "..."] --json`.',
  '- **Blocking Q&A**: `taskfold ask <id> "<question>" [--from <agent>] [--wait]`, `taskfold wait <id> [--question <id>] [--timeout <s>]`, `taskfold answer <id> "<answer>"`, `taskfold questions [list | withdraw]`.',
  "- **Git delivery check**: `taskfold verify [id] [--base <ref>] [--all] --json`.",
  "- **Milestones, docs, sources & attachments**: `taskfold milestone [list | create | move-card | complete | archive | restore]`, `taskfold docs [list | register | update | hide | restore | delete]`, `taskfold source [list | add | update | remove] <card>`, `taskfold attach <id> <file...> [--append-notes]`.",
  "- **Non-MCP shell environments**: perform all `.taskfold/` reads and writes through `taskfold` CLI so cross-process locks and `revision` checks stay intact.",
  "",
  "## 3. Zero-Intrusion `mattpocock/skills` `.scratch/<feature>/` Rules",
  "",
  "- **Edit `.scratch/` Markdown directly**: create and update `.scratch/<feature>/spec.md`, `map.md`, and `issues/<NN>-<slug>.md` in native Markdown format (`Status:`, `Blocked by:`, `- [ ]`, `## Comments`).",
  "- **Keep `.scratch/` clean**: never insert `<!-- SECTION:TASKFOLD:BEGIN -->` or any `TASKFOLD` sentinel blocks into `.scratch/` files, and never mirror `.scratch/` tickets into `.taskfold/cards/`. `.scratch/` tickets may move directly to `Status: resolved` or `wontfix` without `taskfold submit`.",
  "- **Optional control-plane helpers**:",
  "  - `taskfold frontier [--feature <slug>] --json` (read-only; works without `.taskfold/`) to list unblocked, unclaimed startable tickets in order.",
  "  - `taskfold claim <feature>#<NN> --owner <agent> [--ttl <s>] --json` and `taskfold release <feature>#<NN> [--token <t>] [--status <s>] --json` to hold/release TTL locks under `.taskfold/.runtime/` (lazily creates `.taskfold/` only when needed).",
  '  - `taskfold comment <feature>#<NN> "<text>" [--author <name>] --json` to append under `## Comments`.',
  "",
  "## 4. Never Hand-Edit `.taskfold/` Internal Files",
  "",
  "- **NEVER** create, edit, or delete Taskfold-managed internal files with file editing tools or shell redirection:",
  "  - `.taskfold/cards/*.md`",
  "  - `.taskfold/milestones/*.md`",
  "  - `.taskfold/config.yml`",
  "  - `.taskfold/documents/*.json`",
  "  - `.taskfold/scratch-meta/**`",
  "  - `.taskfold/.runtime/**`",
  "  - `.taskfold/.locks/**`",
  "- Direct writes bypass cross-process file locks, monotonic `revision` CAS checks, and `TASKFOLD` sentinel blocks, risking corruption or lost concurrent writes. Never write host session IDs (`conversationId`) or credentials into Git-tracked card Markdown files.",
  "- Only plain Markdown documents registered in the project document library (e.g. `.taskfold/documents/需求/*.md` or user design docs) and `.scratch/**` Markdown files may be edited directly (never edit `.taskfold/documents/*.json` registry files).",
  "",
].join("\n");

const DEFAULT_AGENT_DOCS: ReadonlyArray<{ relativePath: string; content: string }> = [
  {
    relativePath: path.join("docs", "agents", "issue-tracker.md"),
    content: [
      "# Issue Tracker Integration (Taskfold × mattpocock/skills)",
      "",
      "This repository uses `.scratch/<feature>/` Markdown files alongside Taskfold as a local kanban and control plane.",
      "",
      "- **Native `.scratch/` writes**: Keep creating and updating `.scratch/<feature>/spec.md`, `map.md`, and `issues/<NN>-<slug>.md` directly in native Markdown format (`Status:`, `Blocked by:`, `- [ ]`, `## Comments`).",
      "- **Finding startable work**: Optionally run `taskfold frontier --json` (or `--feature <slug>`) to list unblocked, unclaimed agent-ready tickets ordered by issue number.",
      "- **Claiming & releasing**: Run `taskfold claim <feature>#<NN> --owner <agent> --json` before starting work to hold a TTL lock under `.taskfold/`, and `taskfold release` to clear it.",
      "- **Direct completion vs `.taskfold/` cards**: `.scratch/` tickets may transition directly to `Status: resolved` / `done`; native `.taskfold/cards/` cards still finish through `taskfold submit <id> --evidence <commit|./path|url>`.",
      "- **Never hand-edit `.taskfold/cards/` or `.taskfold/scratch-meta/`** — always use `taskfold` CLI or UI tools for `.taskfold/` managed files.",
      "",
    ].join("\n"),
  },
  {
    relativePath: path.join("docs", "agents", "triage-labels.md"),
    content: [
      "# Triage Labels Mapping",
      "",
      "Taskfold reads this table to map `mattpocock/skills` triage roles to Kanban columns and frontier eligibility:",
      "",
      "| Label in mattpocock/skills | Label in our tracker |",
      "|---|---|",
      "| `needs-triage` | `needs-triage` |",
      "| `needs-info` | `needs-info` |",
      "| `ready-for-agent` | `ready-for-agent` |",
      "| `ready-for-human` | `ready-for-human` |",
      "| `claimed` | `claimed` |",
      "| `resolved` | `resolved` |",
      "| `wontfix` | `wontfix` |",
      "",
    ].join("\n"),
  },
  {
    relativePath: path.join("docs", "agents", "domain.md"),
    content: [
      "# Domain Model & Architecture References",
      "",
      "Before designing or modifying domain logic, check:",
      "",
      "- `GLOSSARY.md` (ubiquitous domain terms and bounded contexts)",
      "- `docs/adr/` (architecture decision records)",
      "- `.out-of-scope/` (explicit non-goals and deferred ideas)",
      "- `.scratch/<feature>/spec.md` and `map.md` (active feature specs and wayfinder maps)",
      "",
    ].join("\n"),
  },
];

/** 返回规范的、与宿主无关的 `taskfold-board/SKILL.md` 全文。 */
export function renderTaskfoldBoardSkill(): string {
  return TASKFOLD_BOARD_SKILL_MD;
}

function resolveHomeDir(env: NodeJS.ProcessEnv): string {
  const configured = env.HOME?.trim() || env.USERPROFILE?.trim();
  return path.resolve(configured || os.homedir());
}

function skillRootForTarget(target: SkillTarget, scope: SkillScope, baseDir: string): string {
  if (scope === "project") {
    switch (target) {
      case "claude":
        return path.join(baseDir, ".claude", "skills");
      case "codex":
      case "vscode":
      case "antigravity":
        return path.join(baseDir, ".agents", "skills");
      case "dsh":
        return path.join(baseDir, ".dsh", "skills");
    }
  }
  switch (target) {
    case "claude":
      return path.join(baseDir, ".claude", "skills");
    case "codex":
    case "vscode":
      return path.join(baseDir, ".agents", "skills");
    case "antigravity":
      return path.join(baseDir, ".gemini", "config", "skills");
    case "dsh":
      return path.join(baseDir, ".dsh", "skills");
  }
}

/** 按宿主与作用域解析并去重 `taskfold-board/SKILL.md` 目标路径（每次调用实时读取 `env`）。 */
export function resolveSkillTargetPaths(options: {
  target: SkillTarget | "all";
  scope: SkillScope;
  cwd: string;
  env: NodeJS.ProcessEnv;
}): { scope: SkillScope; targets: SkillTarget[]; files: SkillTargetPathEntry[] } {
  const targets: SkillTarget[] = options.target === "all" ? [...SKILL_TARGETS] : [options.target];
  const baseDir =
    options.scope === "project"
      ? (gitTopLevel(options.cwd) ?? path.resolve(options.cwd))
      : resolveHomeDir(options.env);
  const byPath = new Map<string, SkillTarget[]>();
  for (const target of targets) {
    const filePath = path.join(skillRootForTarget(target, options.scope, baseDir), SKILL_DIR_NAME, SKILL_FILE_NAME);
    const group = byPath.get(filePath);
    if (group) {
      group.push(target);
    } else {
      byPath.set(filePath, [target]);
    }
  }
  return {
    scope: options.scope,
    targets,
    files: [...byPath.entries()].map(([filePath, fileTargets]) => ({ path: filePath, targets: fileTargets })),
  };
}

function tryLstat(target: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

function writeSkillFile(filePath: string, content: string): SkillInstallAction {
  const stat = tryLstat(filePath);
  let existed = false;
  if (stat) {
    if (stat.isDirectory()) {
      throw new TaskfoldCliError("REJECTED", `${filePath} exists and is a directory.`, { path: filePath });
    }
    if (fs.existsSync(filePath)) {
      existed = true;
      if (fs.readFileSync(filePath, "utf8") === content) {
        return "unchanged";
      }
    }
  }
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, `.${SKILL_FILE_NAME}.${process.pid}.tmp`);
  try {
    fs.writeFileSync(temp, content, "utf8");
    fs.renameSync(temp, filePath);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
  return existed ? "updated" : "created";
}

function removeSkillFile(filePath: string): SkillUninstallAction {
  const stat = tryLstat(filePath);
  if (!stat) {
    return "unchanged";
  }
  if (stat.isDirectory()) {
    throw new TaskfoldCliError("REJECTED", `${filePath} exists and is a directory.`, { path: filePath });
  }
  fs.unlinkSync(filePath);
  const skillDir = path.dirname(filePath);
  if (fs.readdirSync(skillDir).length === 0) {
    fs.rmdirSync(skillDir);
  }
  return "removed";
}

function inspectSkillFile(filePath: string, expectedContent: string): { installed: boolean; upToDate: boolean } {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { installed: false, upToDate: false };
    }
    throw error;
  }
  if (!stat.isFile()) {
    return { installed: false, upToDate: false };
  }
  return { installed: true, upToDate: fs.readFileSync(filePath, "utf8") === expectedContent };
}

/** 安装或刷新 `taskfold-board/SKILL.md` 到指定宿主目录。 */
export function installTaskfoldSkill(options: {
  target: SkillTarget | "all";
  scope: SkillScope;
  cwd: string;
  env: NodeJS.ProcessEnv;
}): SkillInstallReport {
  const resolved = resolveSkillTargetPaths(options);
  const content = renderTaskfoldBoardSkill();
  return {
    scope: resolved.scope,
    targets: resolved.targets,
    files: resolved.files.map((entry) => ({
      ...entry,
      action: writeSkillFile(entry.path, content),
    })),
  };
}

/** 卸载 `taskfold-board/SKILL.md` 并在空目录时清理 `taskfold-board/`，不动同级其他 Skill。 */
export function uninstallTaskfoldSkill(options: {
  target: SkillTarget | "all";
  scope: SkillScope;
  cwd: string;
  env: NodeJS.ProcessEnv;
}): SkillUninstallReport {
  const resolved = resolveSkillTargetPaths(options);
  return {
    scope: resolved.scope,
    targets: resolved.targets,
    files: resolved.files.map((entry) => ({
      ...entry,
      action: removeSkillFile(entry.path),
    })),
  };
}

/** 查询去重后的各目标路径上 `taskfold-board/SKILL.md` 安装与版本对齐状态。 */
export function statusTaskfoldSkill(options: {
  target: SkillTarget | "all";
  scope: SkillScope;
  cwd: string;
  env: NodeJS.ProcessEnv;
}): SkillStatusReport {
  const resolved = resolveSkillTargetPaths(options);
  const expected = renderTaskfoldBoardSkill();
  return {
    scope: resolved.scope,
    targets: resolved.targets,
    files: resolved.files.map((entry) => ({
      ...entry,
      ...inspectSkillFile(entry.path, expected),
    })),
  };
}

function parseSkillTarget(value: string): SkillTarget | "all" {
  const normalized = value.trim().toLowerCase();
  if (normalized === "all" || (SKILL_TARGETS as readonly string[]).includes(normalized)) {
    return normalized as SkillTarget | "all";
  }
  throw new InvalidArgumentError(`target must be one of: ${SKILL_TARGETS.join(", ")}, all.`);
}

function parseSkillScope(value: string): SkillScope {
  const normalized = value.trim().toLowerCase();
  if (normalized === "project" || normalized === "user") {
    return normalized;
  }
  throw new InvalidArgumentError("scope must be one of: project, user.");
}

export function setupMattpocockSkillsRepo(cwd: string): SetupSkillsReport {
  const repoRoot = gitTopLevel(cwd) ?? path.resolve(cwd);
  const agentDocs: Array<{ path: string; action: SetupSkillsFileAction }> = [];

  for (const doc of DEFAULT_AGENT_DOCS) {
    const absolute = path.join(repoRoot, doc.relativePath);
    if (fs.existsSync(absolute)) {
      agentDocs.push({ path: absolute, action: "preserved" });
      continue;
    }
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, doc.content, "utf8");
    agentDocs.push({ path: absolute, action: "created" });
  }

  const guidelines = writeGuidelines([
    path.join(repoRoot, "AGENTS.md"),
    path.join(repoRoot, "CLAUDE.md"),
  ]);

  return { repoRoot, agentDocs, guidelines };
}

type SkillOptions = JsonFlag & { target: SkillTarget | "all"; scope: SkillScope };

export function registerSkillsCommands(program: Command, run: RunCliOptions, out: CliOutput): void {
  program
    .command("setup-skills")
    .description(
      "non-destructively create missing docs/agents/{issue-tracker,triage-labels,domain}.md and update Taskfold guidelines",
    )
    .option("--json", "print one JSON object (kind: setup-skills)")
    .addHelpText(
      "after",
      helpText({
        reads: "docs/agents/*, AGENTS.md, CLAUDE.md",
        writes: "creates missing docs/agents/*.md files (preserving customized ones) and updates Taskfold block in AGENTS.md / CLAUDE.md",
        examples: ["taskfold setup-skills", "taskfold setup-skills --json"],
      }),
    )
    .action((options: JsonFlag) => {
      const report = setupMattpocockSkillsRepo(run.cwd);
      if (options.json) {
        out.json("setup-skills", report);
        return;
      }
      for (const doc of report.agentDocs) {
        out.line(`${doc.action.padEnd(10)} ${doc.path}`);
      }
      for (const guide of report.guidelines) {
        out.line(`${guide.action.padEnd(10)} ${guide.path}`);
      }
    });

  const skillCommand = program
    .command("skill")
    .description("install, uninstall, or check the canonical taskfold-board SKILL.md across agent hosts");

  const withSkillOptions = (command: Command) =>
    command
      .option(
        "--target <target>",
        `agent host target (${SKILL_TARGETS.join(", ")}, or all)`,
        parseSkillTarget,
        "all",
      )
      .option("--scope <scope>", "install scope (project or user)", parseSkillScope, "project")
      .option("--json", "print one JSON object (kind: skill)");

  withSkillOptions(
    skillCommand
      .command("install")
      .description("install or update the taskfold-board SKILL.md for project or user agent skill directories"),
  )
    .addHelpText(
      "after",
      helpText({
        writes: "taskfold-board/SKILL.md under deduplicated host skill roots (.claude/skills, .agents/skills, .dsh/skills, ~/.gemini/config/skills)",
        examples: [
          "taskfold skill install",
          "taskfold skill install --scope user --target all --json",
          "taskfold skill install --target claude --json",
        ],
      }),
    )
    .action((options: SkillOptions) => {
      const report = installTaskfoldSkill({
        target: options.target,
        scope: options.scope,
        cwd: run.cwd,
        env: run.env,
      });
      if (options.json) {
        out.json("skill", report);
        return;
      }
      for (const file of report.files) {
        out.line(`${file.action.padEnd(10)} ${file.path} (${file.targets.join(", ")})`);
      }
    });

  withSkillOptions(
    skillCommand
      .command("uninstall")
      .description("remove taskfold-board/SKILL.md and prune empty taskfold-board folders (keeps sibling skills)"),
  )
    .addHelpText(
      "after",
      helpText({
        writes: "removes taskfold-board/SKILL.md and empty taskfold-board directories",
        examples: ["taskfold skill uninstall", "taskfold skill uninstall --scope user --json"],
      }),
    )
    .action((options: SkillOptions) => {
      const report = uninstallTaskfoldSkill({
        target: options.target,
        scope: options.scope,
        cwd: run.cwd,
        env: run.env,
      });
      if (options.json) {
        out.json("skill", report);
        return;
      }
      for (const file of report.files) {
        out.line(`${file.action.padEnd(10)} ${file.path} (${file.targets.join(", ")})`);
      }
    });

  withSkillOptions(
    skillCommand
      .command("status")
      .description("check whether taskfold-board/SKILL.md is installed and up to date"),
  )
    .addHelpText(
      "after",
      helpText({
        reads: "host skill directories for the selected target(s) and scope",
        examples: ["taskfold skill status", "taskfold skill status --scope user --json"],
      }),
    )
    .action((options: SkillOptions) => {
      const report = statusTaskfoldSkill({
        target: options.target,
        scope: options.scope,
        cwd: run.cwd,
        env: run.env,
      });
      if (options.json) {
        out.json("skill", report);
        return;
      }
      for (const file of report.files) {
        const label = !file.installed ? "missing" : file.upToDate ? "installed" : "outdated";
        out.line(`${label.padEnd(10)} ${file.path} (${file.targets.join(", ")})`);
      }
    });
}
