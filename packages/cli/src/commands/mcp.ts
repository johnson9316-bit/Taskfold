// 统一 MCP server（stdio + MCP App）与 5 客户端配置管理命令：`taskfold mcp [serve|install|uninstall|status]`。
import fs from "node:fs";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import {
  createTaskfoldMcpServer,
  registerInitialWorkspaceIfPresent,
} from "@taskfold/antigravity/mcp_server.js";
import { InvalidArgumentError, type Command } from "commander";
import { TaskfoldCliError } from "../errors.js";
import {
  installMcpClients,
  MCP_CLIENT_IDS,
  resolveHomeDir,
  statusMcpClients,
  uninstallMcpClients,
  type McpClientId,
  type McpClientReport,
  type McpConfigScope,
} from "../mcp-config.js";
import type { CliOutput } from "../output.js";
import { helpText, type JsonFlag, type RunCliOptions } from "./shared.js";

const VALID_CLIENT_LIST = [...MCP_CLIENT_IDS, "all"].join(", ");

function parseMcpClient(value: string): McpClientId | "all" {
  const normalized = value.trim().toLowerCase();
  if (normalized === "all" || (MCP_CLIENT_IDS as readonly string[]).includes(normalized)) {
    return normalized as McpClientId | "all";
  }
  throw new InvalidArgumentError(`client must be one of: ${VALID_CLIENT_LIST}.`);
}

function parseMcpScope(value: string): McpConfigScope {
  const normalized = value.trim().toLowerCase();
  if (normalized === "project" || normalized === "user") {
    return normalized;
  }
  throw new InvalidArgumentError("scope must be one of: project, user.");
}

function printMcpReports(
  out: CliOutput,
  scope: McpConfigScope,
  results: McpClientReport[],
  options: JsonFlag & { dryRun?: boolean; includeDryRun?: boolean },
): void {
  if (options.json) {
    out.json("mcp", {
      scope,
      ...(options.includeDryRun ? { dryRun: options.dryRun === true } : {}),
      results,
    });
    return;
  }
  if (options.dryRun) {
    out.line("Dry run (no files written):");
  }
  for (const report of results) {
    const label =
      report.action === "status"
        ? report.configured
          ? "configured"
          : "not configured"
        : report.action;
    out.line(`${label.padEnd(15)} ${report.client.padEnd(12)} ${report.path}`);
    if (report.note) {
      out.line(`  note: ${report.note}`);
    }
  }
}

export function registerMcpCommands(program: Command, run: RunCliOptions, out: CliOutput): void {
  const mcpCommand = program
    .command("mcp")
    .description(
      "run the Taskfold stdio MCP server (with the interactive MCP App board) or configure it for AI clients",
    );

  mcpCommand
    .command("serve", { isDefault: true })
    .description("start the Taskfold stdio MCP server (default when running `taskfold mcp`)")
    .option(
      "--data-dir <dir>",
      "MCP registry and standalone storage directory (defaults to TASKFOLD_DATA_DIR or ~/.taskfold/mcp)",
    )
    .option("--app-html <file>", "path to the MCP App single-file HTML (app.html)")
    .option("--cwd <dir>", "initial workspace directory to auto-register if initialized")
    .addHelpText(
      "after",
      helpText({
        reads: "existing .taskfold/ or .scratch/ in --cwd (never initializes .taskfold/)",
        writes: "JSON-RPC stdio frames on stdout; registry state under --data-dir",
        examples: [
          "taskfold mcp",
          "taskfold mcp serve --data-dir ~/.taskfold/mcp",
          "taskfold mcp serve --cwd /path/to/repo --app-html ./packages/antigravity/dist/app.html",
        ],
      }),
    )
    .action(async (options: { dataDir?: string; appHtml?: string; cwd?: string }) => {
      const homeDir = resolveHomeDir(run.env);
      const dataDir = path.resolve(
        run.cwd,
        options.dataDir?.trim() ||
          run.env.TASKFOLD_DATA_DIR?.trim() ||
          path.join(homeDir, ".taskfold", "mcp"),
      );
      const rawAppHtml = options.appHtml?.trim() || run.env.TASKFOLD_APP_HTML?.trim();
      const appHtmlPath = rawAppHtml ? path.resolve(run.cwd, rawAppHtml) : undefined;
      const targetCwd = options.cwd?.trim() ? path.resolve(run.cwd, options.cwd.trim()) : path.resolve(run.cwd);

      const { server, registry } = createTaskfoldMcpServer({
        dataDir,
        ...(appHtmlPath ? { appHtmlPath } : {}),
      });
      await registerInitialWorkspaceIfPresent(registry, targetCwd);

      const stdinStream = run.stdin instanceof Readable ? run.stdin : process.stdin;
      const stdoutStream = run.stdout instanceof Writable ? run.stdout : process.stdout;
      const transport = new StdioServerTransport(stdinStream, stdoutStream);

      await server.connect(transport);
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) {
            return;
          }
          settled = true;
          process.off("SIGINT", onSignal);
          process.off("SIGTERM", onSignal);
          resolve();
        };
        const onSignal = () => {
          void server.close().catch(() => undefined).finally(done);
        };
        const previousOnClose = transport.onclose;
        transport.onclose = () => {
          previousOnClose?.();
          done();
        };
        process.on("SIGINT", onSignal);
        process.on("SIGTERM", onSignal);
      });
    });

  mcpCommand
    .command("install")
    .description(`register Taskfold MCP server for ${MCP_CLIENT_IDS.join(", ")}, or all`)
    .option("--client <id|all>", `target client (${VALID_CLIENT_LIST})`, parseMcpClient, "all")
    .option("--scope <project|user>", "configuration scope (project or user)", parseMcpScope, "project")
    .option("--data-dir <dir>", "pass a fixed --data-dir to the configured MCP server command")
    .option("--dry-run", "report planned changes without writing files")
    .option("--json", "print one JSON object (kind: mcp)")
    .addHelpText(
      "after",
      helpText({
        reads: "existing client MCP config files in project or user scope",
        writes:
          "non-destructively merges the Taskfold MCP entry into .mcp.json, .vscode/mcp.json, .codex/config.toml, " +
          ".dsh/taskfold-mcp.patch.yml, or user-scope configs",
        examples: [
          "taskfold mcp install",
          "taskfold mcp install --client codex --scope user --json",
          "taskfold mcp install --client all --dry-run --json",
        ],
      }),
    )
    .action(
      (
        options: JsonFlag & {
          client: McpClientId | "all";
          scope: McpConfigScope;
          dataDir?: string;
          dryRun?: boolean;
        },
      ) => {
        if (!run.entryScript) {
          throw new TaskfoldCliError(
            "REJECTED",
            "mcp install must run from the taskfold executable (no script path known).",
          );
        }
        const script = fs.existsSync(run.entryScript)
          ? fs.realpathSync(run.entryScript)
          : path.resolve(run.entryScript);
        const dataDir = options.dataDir?.trim() ? path.resolve(run.cwd, options.dataDir.trim()) : undefined;
        const results = installMcpClients({
          client: options.client,
          scope: options.scope,
          cwd: run.cwd,
          env: run.env,
          entry: {
            node: process.execPath,
            script,
            ...(dataDir ? { dataDir } : {}),
          },
          dryRun: options.dryRun,
        });
        printMcpReports(out, options.scope, results, {
          json: options.json,
          dryRun: options.dryRun,
          includeDryRun: true,
        });
      },
    );

  mcpCommand
    .command("uninstall")
    .description("remove Taskfold MCP configuration for a client (preserving other entries)")
    .option("--client <id|all>", `target client (${VALID_CLIENT_LIST})`, parseMcpClient, "all")
    .option("--scope <project|user>", "configuration scope (project or user)", parseMcpScope, "project")
    .option("--dry-run", "report planned removals without writing files")
    .option("--json", "print one JSON object (kind: mcp)")
    .addHelpText(
      "after",
      helpText({
        reads: "existing client MCP config files in project or user scope",
        writes: "removes only the Taskfold MCP entry while preserving other servers and comments",
        examples: [
          "taskfold mcp uninstall",
          "taskfold mcp uninstall --client all --scope user --json",
        ],
      }),
    )
    .action(
      (
        options: JsonFlag & {
          client: McpClientId | "all";
          scope: McpConfigScope;
          dryRun?: boolean;
        },
      ) => {
        const results = uninstallMcpClients({
          client: options.client,
          scope: options.scope,
          cwd: run.cwd,
          env: run.env,
          dryRun: options.dryRun,
        });
        printMcpReports(out, options.scope, results, {
          json: options.json,
          dryRun: options.dryRun,
          includeDryRun: true,
        });
      },
    );

  mcpCommand
    .command("status")
    .description("check whether Taskfold MCP configuration is installed for each target client")
    .option("--client <id|all>", `target client (${VALID_CLIENT_LIST})`, parseMcpClient, "all")
    .option("--scope <project|user>", "configuration scope (project or user)", parseMcpScope, "project")
    .option("--json", "print one JSON object (kind: mcp)")
    .addHelpText(
      "after",
      helpText({
        reads: "client MCP config files in project or user scope",
        examples: [
          "taskfold mcp status",
          "taskfold mcp status --scope user --json",
        ],
      }),
    )
    .action(
      (
        options: JsonFlag & {
          client: McpClientId | "all";
          scope: McpConfigScope;
        },
      ) => {
        const results = statusMcpClients({
          client: options.client,
          scope: options.scope,
          cwd: run.cwd,
          env: run.env,
        });
        printMcpReports(out, options.scope, results, {
          json: options.json,
          includeDryRun: false,
        });
      },
    );
}
