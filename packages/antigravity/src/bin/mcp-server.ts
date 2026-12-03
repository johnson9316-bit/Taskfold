import os from "node:os";
import path from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createTaskfoldMcpServer } from "../mcp_server.js";

type ParsedArgs = {
  dataDir: string;
  appHtmlPath?: string;
};

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  let dataDir: string | undefined;
  let appHtmlPath: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--data-dir") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--data-dir requires a directory path.");
      }
      dataDir = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("--data-dir=")) {
      dataDir = arg.slice("--data-dir=".length);
      continue;
    }
    if (arg === "--app-html") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--app-html requires a file path.");
      }
      appHtmlPath = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("--app-html=")) {
      appHtmlPath = arg.slice("--app-html=".length);
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      process.stderr.write(
        "Usage: taskfold-mcp-server [--data-dir <dir>] [--app-html <file>]\n",
      );
      process.exit(0);
    }
  }

  const resolvedDataDir =
    dataDir?.trim() ||
    process.env.TASKFOLD_DATA_DIR?.trim() ||
    path.join(os.homedir(), ".gemini", "antigravity", "plugin-data", "taskfold");

  return {
    dataDir: path.resolve(resolvedDataDir),
    ...(appHtmlPath?.trim() ? { appHtmlPath: path.resolve(appHtmlPath.trim()) } : {}),
  };
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const { server } = createTaskfoldMcpServer({
    dataDir: args.dataDir,
    ...(args.appHtmlPath ? { appHtmlPath: args.appHtmlPath } : {}),
  });
  const transport = new StdioServerTransport();

  const shutdown = () => {
    void server.close().catch(() => undefined);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await server.connect(transport);
}

main().catch((error) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  process.stderr.write(`taskfold-mcp-server failed: ${message}\n`);
  process.exit(1);
});
