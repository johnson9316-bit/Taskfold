// `taskfold` CLI 的命令定义（需求/18 §4）。只暴露卡片的增删改查与状态流转，不暴露执行
// （claim / dispatch / launch 等）。`runCli` 不碰 process 全局（cwd、流、环境都由调用方给），
// 便于进程内测试；bin.ts 负责接上真实进程。
import { Command, CommanderError } from "commander";
import { TASKFOLD_CLI_EXIT_CODES, TaskfoldCliError, TaskfoldCliExit, toCliError } from "./errors.js";
import { CliOutput } from "./output.js";
import { TASKFOLD_CLI_VERSION } from "./version.js";
import type { RunCliOptions } from "./commands/shared.js";
import { registerCardCommands } from "./commands/cards.js";
import { registerWorkflowCommands } from "./commands/workflow.js";
import { registerMilestoneCommands } from "./commands/milestones.js";
import { registerSourceCommands } from "./commands/sources.js";
import { registerDocsCommands } from "./commands/docs.js";
import { registerStatusCommands } from "./commands/statuses.js";
import { registerHooksCommands } from "./commands/hooks.js";
import { registerSkillsCommands } from "./commands/skills.js";

export type { RunCliOptions } from "./commands/shared.js";

const UNSUPPORTED_PATHS_NOTE =
  "Not supported: WSL drvfs paths (/mnt/c/...) and \\\\wsl$ paths -- file locks there are\n" +
  "misreported as compromised. Keep the repository on a native Linux/macOS/Windows filesystem.";

function buildProgram(run: RunCliOptions, out: CliOutput): Command {
  const program = new Command("taskfold");
  program
    .description(
      "Read and write the Taskfold task cards stored in this repository's .taskfold/ directory.\n\n" +
        "Output is human-readable text by default (plain, without colors, when stdout is not a " +
        "terminal) and a single JSON object with --json. Failures exit non-zero and print a JSON " +
        "error object on stderr. AI agents: run `taskfold instructions` for the full guide.",
    )
    .version(TASKFOLD_CLI_VERSION, "-V, --version", "print the CLI version")
    .helpOption("-h, --help", "show help for a command")
    .exitOverride()
    .configureOutput({
      writeOut: (text) => run.stdout.write(text),
      writeErr: (text) => run.stderr.write(text),
      // commander 自己的错误提示不打印：统一由 runCli 以 JSON 写到 stderr。
      outputError: () => {},
    })
    .addHelpText(
      "after",
      [
        "",
        "Exit codes (the stderr JSON carries error.code):",
        ...(Object.keys(TASKFOLD_CLI_EXIT_CODES) as Array<keyof typeof TASKFOLD_CLI_EXIT_CODES>).map(
          (code) => `  ${String(TASKFOLD_CLI_EXIT_CODES[code]).padEnd(2)} ${code}`,
        ),
        "",
        "Getting started:",
        "  $ taskfold init          # once per repository",
        "  $ taskfold guidelines    # add the AI usage block to AGENTS.md and CLAUDE.md",
        '  $ taskfold create "My first card"',
        "",
        UNSUPPORTED_PATHS_NOTE,
      ].join("\n"),
    );

  // 按固定顺序注册各域命令，保持 `--help` 输出与子命令索引稳定。
  registerCardCommands(program, run, out);
  registerWorkflowCommands(program, run, out);
  registerMilestoneCommands(program, run, out);
  registerSourceCommands(program, run, out);
  registerDocsCommands(program, run, out);
  registerStatusCommands(program, run, out);
  registerHooksCommands(program, run, out);
  registerSkillsCommands(program, run, out);

  return program;
}

/** 跑一次 CLI，返回退出码。任何失败都在 stderr 输出一行 JSON 错误对象。 */
export async function runCli(run: RunCliOptions): Promise<number> {
  const out = new CliOutput(run.stdout, run.stderr, run.env);
  const program = buildProgram(run, out);
  try {
    await program.parseAsync(run.argv.length === 0 ? ["--help"] : [...run.argv], { from: "user" });
    return 0;
  } catch (error) {
    if (error instanceof TaskfoldCliExit) {
      return error.exitCode;
    }
    if (error instanceof CommanderError) {
      if (error.exitCode === 0) {
        return 0;
      }
      const usage = new TaskfoldCliError("INVALID_ARGUMENT", error.message.replace(/^error: /, ""));
      out.error(usage);
      return usage.exitCode;
    }
    const cliError = toCliError(error);
    out.error(cliError);
    return cliError.exitCode;
  }
}
