// AI 指引与 Claude Code / Codex hook 命令：instructions、hooks（install/uninstall/status）、hook（隐藏回调）、guidelines。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { InvalidArgumentError, type Command } from "commander";
import { buildTaskfoldBrief } from "@taskfold/core/board-brief.js";
import { renderBriefLines } from "../brief.js";
import { readCardDisplayIds } from "../cards.js";
import { TaskfoldCliError, TaskfoldCliExit } from "../errors.js";
import {
  DEFAULT_GUIDELINE_FILES,
  GUIDELINE_TARGETS,
  renderInstructions,
  resolveGuidelineTargetFiles,
  writeGuidelines,
  type GuidelineTarget,
} from "../guidelines.js";
import {
  checkTaskfoldWrite,
  extractPreToolUsePaths,
  HOOK_TARGETS,
  installedTaskfoldHooks,
  mergeTaskfoldHooks,
  readSessionRecord,
  removeTaskfoldHooks,
  startSession,
  stopReminder,
  TASKFOLD_HOOK_EVENTS,
  taskfoldHookCommands,
  taskfoldOnPath,
  type HookTarget,
} from "../hooks.js";
import type { CliOutput } from "../output.js";
import { findTaskfoldDataDir, gitTopLevel, openTaskfoldProject, resolveTaskfoldWorkspaceDirs } from "../project.js";
import { TASKFOLD_CLI_VERSION } from "../version.js";
import { helpText, readAll, type JsonFlag, type RunCliOptions } from "./shared.js";

export function registerHooksCommands(program: Command, run: RunCliOptions, out: CliOutput): void {
  program
    .command("instructions")
    .description("print the detailed usage guide for AI agents (Markdown)")
    .option("--json", "print one JSON object (kind: instructions)")
    .addHelpText("after", helpText({ examples: ["taskfold instructions", "taskfold instructions --json"] }))
    .action((options: JsonFlag) => {
      const text = renderInstructions();
      if (options.json) {
        out.json("instructions", { version: TASKFOLD_CLI_VERSION, text });
        return;
      }
      run.stdout.write(text);
    });

  // Claude Code / Codex hook（card-86）：`hooks` 装 / 卸 / 查，`hook <事件>` 是宿主回调的入口。

  type HookTargetOption = HookTarget | "all";
  type GuidelineTargetOption = GuidelineTarget | "all";

  const HOOK_TARGET_OPTIONS = [...HOOK_TARGETS, "all"] as const;
  const GUIDELINE_TARGET_OPTIONS = [...GUIDELINE_TARGETS, "all"] as const;

  const parseHookTarget = (value: string): HookTargetOption => {
    if (!(HOOK_TARGET_OPTIONS as readonly string[]).includes(value)) {
      throw new InvalidArgumentError(`target must be one of: ${HOOK_TARGET_OPTIONS.join(", ")}.`);
    }
    return value as HookTargetOption;
  };

  const parseGuidelineTarget = (value: string): GuidelineTargetOption => {
    if (!(GUIDELINE_TARGET_OPTIONS as readonly string[]).includes(value)) {
      throw new InvalidArgumentError(`target must be one of: ${GUIDELINE_TARGET_OPTIONS.join(", ")}.`);
    }
    return value as GuidelineTargetOption;
  };

  const resolveHookTargets = (target: HookTargetOption): HookTarget[] =>
    target === "all" ? [...HOOK_TARGETS] : [target];

  const hookSettingsPath = (target: HookTarget): string => {
    const dataDir = findTaskfoldDataDir(run.cwd);
    if (!dataDir) {
      throw new TaskfoldCliError("NOT_INITIALIZED", "no .taskfold/ in this repository; run `taskfold init` first.");
    }
    const repoRoot = path.dirname(dataDir);
    return target === "claude"
      ? path.join(repoRoot, ".claude", "settings.local.json")
      : path.join(repoRoot, ".codex", "hooks.json");
  };

  const readHookSettings = (file: string): Record<string, unknown> => {
    if (!fs.existsSync(file)) {
      return {};
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // 落到下面的报错
    }
    throw new TaskfoldCliError("REJECTED", `${file} is not a JSON object; fix it by hand first (nothing was changed).`, { path: file });
  };

  const writeHookSettings = (file: string, settings: Record<string, unknown>): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`);
    fs.renameSync(temp, file);
  };

  const hooksReport = (file: string, action: string) => {
    const installed = installedTaskfoldHooks(readHookSettings(file));
    const gitCwd = fs.existsSync(path.dirname(file)) ? path.dirname(file) : path.dirname(path.dirname(file));
    const ignored = spawnSync("git", ["check-ignore", "-q", file], { cwd: gitCwd, stdio: "ignore" }).status === 0;
    return {
      path: file,
      action,
      hooks: Object.fromEntries(TASKFOLD_HOOK_EVENTS.map((event) => [event, installed[event] ?? null])),
      gitIgnored: ignored,
    };
  };

  const printHooksReports = (
    targets: readonly HookTarget[],
    reports: Array<ReturnType<typeof hooksReport>>,
    targetOption: HookTargetOption,
    options: JsonFlag,
  ) => {
    if (options.json) {
      if (targetOption === "all") {
        out.json("hooks", { target: "all", targets: reports });
      } else {
        out.json("hooks", reports[0]!);
      }
      return;
    }
    for (let index = 0; index < targets.length; index += 1) {
      const target = targets[index]!;
      const report = reports[index]!;
      out.line(
        report.action === "removed"
          ? `removed   Taskfold hooks from ${report.path}`
          : `${report.action.padEnd(9)} ${report.path}`,
      );
      for (const event of TASKFOLD_HOOK_EVENTS) {
        out.line(`  ${event.padEnd(14)} ${report.hooks[event] ? "installed" : "-"}`);
      }
      if (!report.gitIgnored && Object.values(report.hooks).some(Boolean)) {
        const relPath = target === "claude" ? ".claude/settings.local.json" : ".codex/hooks.json";
        out.line(`Note: this file holds machine-specific paths; add ${relPath} to .gitignore.`);
      }
    }
  };

  const hooksCommand = program
    .command("hooks")
    .description(
      "install Claude Code / Codex hooks that keep agents on the CLI: block direct edits of .taskfold/ files, " +
        "print `taskfold brief` at session start, remind once to record progress",
    );

  hooksCommand
    .command("install")
    .description("add (or refresh) the Taskfold hooks in .claude/settings.local.json and/or .codex/hooks.json")
    .option("--agent <id>", "agent id passed to the session-start brief (adds 'Assigned to you')")
    .option("--target <target>", "hook target: claude, codex, or all", parseHookTarget, "claude")
    .option("--json", "print one JSON object (kind: hooks)")
    .addHelpText(
      "after",
      helpText({
        reads: "<repo>/.claude/settings.local.json and/or <repo>/.codex/hooks.json",
        writes:
          "selected hook file(s): merges three hook entries (PreToolUse, SessionStart, Stop) that run\n" +
          "          this CLI by absolute path; other settings and hooks are kept. Rerunning updates them in place.",
        examples: [
          "taskfold hooks install",
          "taskfold hooks install --target codex --json",
          "taskfold hooks install --target all --agent claude --json",
        ],
      }),
    )
    .action((options: JsonFlag & { agent?: string; target: HookTargetOption }) => {
      if (!run.entryScript) {
        throw new TaskfoldCliError("REJECTED", "hooks install must run from the taskfold executable (no script path known).");
      }
      const targets = resolveHookTargets(options.target);
      const commands = taskfoldHookCommands({ node: process.execPath, script: fs.realpathSync(run.entryScript) }, { agent: options.agent });
      const prepared = targets.map((target) => {
        const file = hookSettingsPath(target);
        const settings = readHookSettings(file);
        const merged = mergeTaskfoldHooks(settings, commands, target);
        const existed = fs.existsSync(file);
        return { file, merged, existed };
      });
      const reports = prepared.map(({ file, merged, existed }) => {
        if (merged.changed) {
          writeHookSettings(file, merged.settings);
        }
        return hooksReport(file, merged.changed ? (existed ? "updated" : "created") : "unchanged");
      });
      printHooksReports(targets, reports, options.target, options);
    });

  hooksCommand
    .command("uninstall")
    .description("remove the Taskfold hooks from .claude/settings.local.json and/or .codex/hooks.json (other hooks are kept)")
    .option("--target <target>", "hook target: claude, codex, or all", parseHookTarget, "claude")
    .option("--json", "print one JSON object (kind: hooks)")
    .addHelpText(
      "after",
      helpText({
        reads: "<repo>/.claude/settings.local.json and/or <repo>/.codex/hooks.json",
        writes: "selected hook file(s), only if they have Taskfold hooks",
        examples: [
          "taskfold hooks uninstall",
          "taskfold hooks uninstall --target codex --json",
          "taskfold hooks uninstall --target all --json",
        ],
      }),
    )
    .action((options: JsonFlag & { target: HookTargetOption }) => {
      const targets = resolveHookTargets(options.target);
      const prepared = targets.map((target) => {
        const file = hookSettingsPath(target);
        const removed = removeTaskfoldHooks(readHookSettings(file));
        return { file, removed };
      });
      const reports = prepared.map(({ file, removed }) => {
        if (removed.changed) {
          writeHookSettings(file, removed.settings);
        }
        return hooksReport(file, removed.changed ? "removed" : "unchanged");
      });
      printHooksReports(targets, reports, options.target, options);
    });

  hooksCommand
    .command("status")
    .description("show which Taskfold hooks are installed in .claude/settings.local.json and/or .codex/hooks.json")
    .option("--target <target>", "hook target: claude, codex, or all", parseHookTarget, "claude")
    .option("--json", "print one JSON object (kind: hooks)")
    .addHelpText(
      "after",
      helpText({
        reads: "<repo>/.claude/settings.local.json and/or <repo>/.codex/hooks.json",
        examples: [
          "taskfold hooks status",
          "taskfold hooks status --target codex --json",
          "taskfold hooks status --target all --json",
        ],
      }),
    )
    .action((options: JsonFlag & { target: HookTargetOption }) => {
      const targets = resolveHookTargets(options.target);
      const reports = targets.map((target) => hooksReport(hookSettingsPath(target), "status"));
      printHooksReports(targets, reports, options.target, options);
    });

  // Claude Code 回调入口：stdin 是事件 JSON。自己出错一律放行（退出 1，非阻塞），参数也宽松接收，
  // 免得 commander 的参数错误（退出 2）被 Claude Code 当成「拦下」。
  const hookCommand = program
    .command("hook", { hidden: true })
    .description("Claude Code hook entry point (installed by `taskfold hooks install`)");

  const runHook = async (body: (input: Record<string, unknown>, cwd: string) => Promise<void>) => {
    let input: Record<string, unknown>;
    try {
      const parsed = JSON.parse(await readAll(run.stdin)) as unknown;
      input = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return;
    }
    const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : run.cwd;
    try {
      await body(input, cwd);
    } catch (error) {
      if (error instanceof TaskfoldCliExit) {
        throw error;
      }
      run.stderr.write(`taskfold hook: ${(error as Error).message}\n`);
      throw new TaskfoldCliExit(1);
    }
  };

  // hook 文案里的命令写 `taskfold`；它不在 PATH 上时（例如直接用仓库里构建的 bundle）补一句真实的调用方式。
  const cliInvocation = () => (taskfoldOnPath(run.env) || !run.entryScript ? "taskfold" : `node ${run.entryScript}`);
  const cliNote = () => {
    const cli = cliInvocation();
    return cli === "taskfold" ? "" : ` (\`taskfold\` is not on PATH here: run it as \`${cli}\`.)`;
  };

  const hookSubcommand = (name: string, description: string) =>
    hookCommand
      .command(name)
      .description(description)
      .allowUnknownOption()
      .allowExcessArguments()
      .addHelpText("after", helpText({ reads: "the hook event JSON on stdin", examples: [`taskfold hook ${name} < event.json`] }));

  hookSubcommand("pre-tool-use", "block apply_patch / Edit / Write / MultiEdit / NotebookEdit on Taskfold-managed files (exit 2)").action(async () => {
    await runHook(async (input, cwd) => {
      for (const target of extractPreToolUsePaths(input)) {
        const verdict = checkTaskfoldWrite(target, cwd);
        if (verdict.block) {
          run.stderr.write(`${verdict.reason}${cliNote()}\n`);
          throw new TaskfoldCliExit(2);
        }
      }
    });
  });

  hookSubcommand("session-start", "record the session start and print `taskfold brief`")
    .option("--agent <id>", "agent id for the brief")
    .action(async (options: { agent?: string }) => {
      await runHook(async (input, cwd) => {
        const resolved = resolveTaskfoldWorkspaceDirs(cwd);
        if (!resolved) {
          return;
        }
        // 同一会话 resume / compact / clear 会再次触发：保留最初的起点与「已提醒」标记。
        // 仅存在 `.scratch/` 而未建 `.taskfold/` 时保持只读、不建 `.taskfold/`。
        const sessionId = typeof input.session_id === "string" ? input.session_id : "unknown";
        if (resolved.hasDataDir && !readSessionRecord(resolved.dataDir, sessionId)) {
          startSession(resolved.dataDir, sessionId, cwd);
        }
        const cli = cliInvocation();
        const { store } = openTaskfoldProject(cwd);
        const registry = await store.statusRegistryFor(undefined);
        const brief = buildTaskfoldBrief(await store.list(), registry, { agentId: options.agent });
        if (resolved.hasDataDir) {
          out.line(
            `This repository tracks its tasks with Taskfold (.taskfold/). Read and write cards only through the CLI ` +
              `(\`${cli}\`; \`${cli} instructions\` has the full guide). Direct edits of the files Taskfold manages ` +
              "(cards, milestones, config.yml, the document registry) are blocked; document bodies under " +
              ".taskfold/documents/ stay editable.",
          );
        } else {
          out.line(
            `This repository tracks features with mattpocock/skills (.scratch/) and Taskfold (\`${cli} frontier\`, \`${cli} brief\`). ` +
              "Edit .scratch/ Markdown directly; .taskfold/ is initialized lazily only when claiming, asking questions, or storing board sidecars.",
          );
        }
        for (const line of renderBriefLines(brief, readCardDisplayIds(resolved.dataDir))) {
          out.line(line);
        }
      });
    });

  hookSubcommand("stop", "remind once per session to record progress on a card").action(async () => {
    await runHook(async (input, cwd) => {
      const dataDir = findTaskfoldDataDir(cwd);
      if (!dataDir) {
        return;
      }
      const reason = stopReminder(dataDir, typeof input.session_id === "string" ? input.session_id : "unknown", cwd, {
        stopHookActive: input.stop_hook_active === true,
      });
      if (reason) {
        run.stdout.write(`${JSON.stringify({ decision: "block", reason: `${reason}${cliNote()}` })}\n`);
      }
    });
  });

  program
    .command("guidelines")
    .argument("[files...]", `files to update (default: ${DEFAULT_GUIDELINE_FILES.join(" and ")} at the repository root)`)
    .description(
      "insert or update the short, versioned Taskfold block in AGENTS.md / CLAUDE.md / .github/copilot-instructions.md; " +
        "rerunning replaces the block in place instead of appending another one",
    )
    .option("--target <target>", "target client: claude, codex, vscode, antigravity, dsh, or all", parseGuidelineTarget)
    .option("--json", "print one JSON object (kind: guidelines)")
    .addHelpText(
      "after",
      helpText({
        reads: "the target files",
        writes:
          "each target file: the text between <!-- TASKFOLD GUIDELINES START vX --> and\n" +
          "          <!-- TASKFOLD GUIDELINES END -->, appended if absent; a missing file is created.\n" +
          "          Nothing else in the file changes. Does not need .taskfold/.",
        examples: [
          "taskfold guidelines",
          "taskfold guidelines --target vscode --json",
          "taskfold guidelines --target all --json",
          "taskfold guidelines docs/AGENTS.md",
        ],
      }),
    )
    .action((files: string[], options: JsonFlag & { target?: GuidelineTargetOption }) => {
      if (files.length > 0 && options.target !== undefined) {
        throw new TaskfoldCliError("INVALID_ARGUMENT", "positional [files...] and --target cannot be used together.");
      }
      const repoRoot = gitTopLevel(run.cwd) ?? path.resolve(run.cwd);
      const targets = files.length
        ? files.map((file) => path.resolve(run.cwd, file))
        : options.target !== undefined
          ? resolveGuidelineTargetFiles(repoRoot, options.target)
          : DEFAULT_GUIDELINE_FILES.map((file) => path.join(repoRoot, file));
      const results = writeGuidelines(targets);
      if (options.json) {
        out.json("guidelines", { version: TASKFOLD_CLI_VERSION, files: results });
        return;
      }
      for (const result of results) {
        out.line(`${result.action.padEnd(9)} ${result.path}`);
      }
      out.line(
        "Using Claude Code or Codex? `taskfold hooks install --target claude|codex|all` makes agents stick to the CLI (see `taskfold hooks --help`).",
      );
    });
}
