// Task 1: 统一 `taskfold mcp` server（含 stdio + MCP App）与 5 客户端 MCP 安装器测试。
// 所有 CLI 与文件系统测试均在临时目录（mkdtemp）+ 隔离 HOME 下运行，绝不触碰真实用户目录或仓库 `.taskfold/`。
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createAntigravityProjectRegistry,
  registerInitialWorkspaceIfPresent,
  resolveTaskfoldAppHtmlPath,
  TASKFOLD_APP_RESOURCE_URI,
} from "../packages/antigravity/src/mcp_server.js";
import {
  buildMcpEntryArgs,
  hasCodexMcpToml,
  hasDshMcpPatchYaml,
  hasJsonMcpConfig,
  MCP_CLIENT_IDS,
  removeCodexMcpToml,
  removeDshMcpPatchYaml,
  upsertCodexMcpToml,
  upsertDshMcpPatchYaml,
  type McpClientReport,
  type McpEntryCommand,
} from "../packages/cli/src/mcp-config.js";
import { TASKFOLD_CLI_EXIT_CODES, TaskfoldCliError } from "@taskfold/cli/errors.js";
import { initTaskfoldProject } from "@taskfold/cli/project.js";
import {
  buildCliBundle,
  cleanupTempDirs,
  makeTempDir,
  makeTempGitRepo,
  runCliProcess,
} from "./helpers/cli-harness.js";

vi.setConfig({ testTimeout: 60_000 });

let bundle: string;

beforeAll(() => {
  bundle = buildCliBundle();
}, 60_000);

afterAll(() => {
  cleanupTempDirs();
});

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

function isolatedEnv(homeDir: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: homeDir, USERPROFILE: homeDir, ...extra };
  delete env.XDG_CONFIG_HOME;
  delete env.TASKFOLD_DATA_DIR;
  delete env.TASKFOLD_APP_HTML;
  return env;
}

describe("mcp-config pure TOML & DSH YAML transforms", () => {
  const entry: McpEntryCommand = {
    node: "/opt/node/v24.21.0/bin/node",
    script: "/opt/taskfold/dist/taskfold.js",
  };

  it("buildMcpEntryArgs includes optional --data-dir and --app-html only when provided", () => {
    expect(buildMcpEntryArgs(entry)).toEqual(["/opt/taskfold/dist/taskfold.js", "mcp"]);
    expect(
      buildMcpEntryArgs({
        ...entry,
        dataDir: "/tmp/tf-data",
        appHtmlPath: "/tmp/app.html",
      }),
    ).toEqual([
      "/opt/taskfold/dist/taskfold.js",
      "mcp",
      "--data-dir",
      "/tmp/tf-data",
      "--app-html",
      "/tmp/app.html",
    ]);
  });

  it("Codex TOML upsert/remove preserves comments, top-level keys, and neighboring [mcp_servers.other] sections", () => {
    const original = [
      "# User Codex settings",
      'model = "gpt-5"',
      "",
      "# Existing MCP",
      "[mcp_servers.other]",
      'command = "npx"',
      'args = ["-y", "other-mcp"]',
      "",
      "[mcp_servers.other.env]",
      'TOKEN = "keep-me"',
      "",
    ].join("\n");

    const inserted = upsertCodexMcpToml(original, entry);
    expect(inserted.changed).toBe(true);
    expect(inserted.content).toContain("# User Codex settings");
    expect(inserted.content).toContain('model = "gpt-5"');
    expect(inserted.content).toContain("[mcp_servers.other]");
    expect(inserted.content).toContain("[mcp_servers.other.env]");
    expect(inserted.content).toContain('TOKEN = "keep-me"');
    expect(inserted.content).toContain("[mcp_servers.taskfold]");
    expect(inserted.content).toContain('command = "/opt/node/v24.21.0/bin/node"');
    expect(inserted.content).toContain('args = ["/opt/taskfold/dist/taskfold.js", "mcp"]');

    // Idempotent re-run
    const idempotent = upsertCodexMcpToml(inserted.content, entry);
    expect(idempotent.changed).toBe(false);
    expect(idempotent.content).toBe(inserted.content);

    // Update in place when dataDir is added, without disturbing surrounding sections
    const updated = upsertCodexMcpToml(inserted.content, { ...entry, dataDir: "/var/taskfold" });
    expect(updated.changed).toBe(true);
    expect(updated.content).toContain('args = ["/opt/taskfold/dist/taskfold.js", "mcp", "--data-dir", "/var/taskfold"]');
    expect(updated.content.match(/\[mcp_servers\.taskfold\]/g)).toHaveLength(1);
    expect(updated.content).toContain("[mcp_servers.other.env]");

    // Remove leaves comments and neighboring tables intact
    const removed = removeCodexMcpToml(updated.content);
    expect(removed.changed).toBe(true);
    expect(removed.content).not.toContain("[mcp_servers.taskfold]");
    expect(removed.content).toContain("# User Codex settings");
    expect(removed.content).toContain('model = "gpt-5"');
    expect(removed.content).toContain("[mcp_servers.other]");
    expect(removed.content).toContain("[mcp_servers.other.env]");
    expect(removed.content).toContain('TOKEN = "keep-me"');

    // Second remove is no-op
    expect(removeCodexMcpToml(removed.content).changed).toBe(false);
  });

  it("Codex TOML handles middle [mcp_servers.taskfold] with trailing section comment and multiline arrays", () => {
    const existing = [
      'approval_policy = "on-request"',
      "",
      "[mcp_servers.taskfold]",
      'command = "/old/node"',
      "args = [",
      '  "[not-a-header]",',
      '  "mcp"',
      "]",
      "",
      "# Do not eat this comment for other",
      "[mcp_servers.other]",
      'command = "other"',
      "",
    ].join("\n");

    const updated = upsertCodexMcpToml(existing, entry);
    expect(updated.changed).toBe(true);
    expect(updated.content).toContain("# Do not eat this comment for other");
    expect(updated.content).toContain("[mcp_servers.other]");
    expect(updated.content).toContain('command = "/opt/node/v24.21.0/bin/node"');

    const removed = removeCodexMcpToml(updated.content);
    expect(removed.changed).toBe(true);
    expect(removed.content).not.toContain("[mcp_servers.taskfold]");
    expect(removed.content).toContain("# Do not eat this comment for other");
    expect(removed.content).toContain("[mcp_servers.other]");
  });

  it("DSH Cordis patch YAML upsert/remove/idempotency preserves sibling patches", () => {
    const existing = [
      "# Custom DSH overlay",
      "- id: other-plugin",
      "  disabled: false",
      "",
    ].join("\n");

    const inserted = upsertDshMcpPatchYaml(existing, entry);
    expect(inserted.changed).toBe(true);
    expect(inserted.content).toContain("# Custom DSH overlay");
    expect(inserted.content).toContain("- id: other-plugin");
    expect(inserted.content).toContain("id: taskfold-mcp");
    expect(inserted.content).toContain("name: '@deepseek-ai/dsh-mcp-client'");
    expect(inserted.content).toContain("serverName: taskfold");
    expect(inserted.content).toContain("transport: stdio");
    expect(inserted.content).toContain("failOnStartupError: false");

    const idempotent = upsertDshMcpPatchYaml(inserted.content, entry);
    expect(idempotent.changed).toBe(false);

    const updated = upsertDshMcpPatchYaml(inserted.content, { ...entry, dataDir: "/tmp/dsh-data" });
    expect(updated.changed).toBe(true);
    expect(updated.content).toContain("--data-dir");
    expect(updated.content).toContain("/tmp/dsh-data");

    const removed = removeDshMcpPatchYaml(updated.content);
    expect(removed.changed).toBe(true);
    expect(removed.content).not.toContain("taskfold-mcp");
    expect(removed.content).toContain("- id: other-plugin");
    expect(hasDshMcpPatchYaml(updated.content)).toBe(true);
    expect(hasDshMcpPatchYaml(removed.content)).toBe(false);

    expect(removeDshMcpPatchYaml(removed.content).changed).toBe(false);
  });

  it("handles quoted Codex table keys, subtable cleanup, and pure status checks", () => {
    const quoted = '[mcp_servers."taskfold"]\ncommand = "old"\n[mcp_servers.taskfold.env]\nFOO = "1"\n[mcp_servers.other]\ncommand = "ok"\n';
    expect(hasCodexMcpToml(quoted)).toBe(true);
    const updated = upsertCodexMcpToml(quoted, entry);
    expect(updated.changed).toBe(true);
    expect(updated.content).toContain('command = "/opt/node/v24.21.0/bin/node"');
    expect(updated.content).toContain("[mcp_servers.taskfold.env]");
    const removed = removeCodexMcpToml(updated.content);
    expect(hasCodexMcpToml(removed.content)).toBe(false);
    expect(removed.content).not.toContain("taskfold");
    expect(removed.content).toContain("[mcp_servers.other]");

    expect(hasJsonMcpConfig('{"mcpServers":{"taskfold":{"command":"node","args":[]}}}', "claude")).toBe(true);
    expect(hasJsonMcpConfig('{"mcpServers":{}}', "claude")).toBe(false);
  });
});

describe("taskfold mcp install / uninstall / status across all 5 clients", () => {
  it("installs, preserves sibling entries, checks status, and uninstalls idempotently in project scope", async () => {
    const repo = makeTempGitRepo();
    const homeDir = makeTempDir("taskfold-mcp-home-");
    const env = isolatedEnv(homeDir);

    // Pre-populate non-taskfold entries in each config to verify non-destructive merging
    fs.writeFileSync(
      path.join(repo, ".mcp.json"),
      `${JSON.stringify({ mcpServers: { existing: { command: "echo", args: ["ok"] } } }, null, 2)}\n`,
    );
    fs.mkdirSync(path.join(repo, ".vscode"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, ".vscode", "mcp.json"),
      `${JSON.stringify({ inputs: [], servers: { existing: { type: "stdio", command: "echo" } } }, null, 2)}\n`,
    );
    fs.mkdirSync(path.join(repo, ".codex"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, ".codex", "config.toml"),
      '# Keep comment\n[mcp_servers.existing]\ncommand = "echo"\n',
    );

    // --dry-run reports changes without writing
    const dryRes = await runCliProcess(bundle, ["mcp", "install", "--dry-run", "--json"], { cwd: repo, env });
    expect(dryRes.code, dryRes.stderr).toBe(0);
    const dryJson = JSON.parse(dryRes.stdout) as {
      kind: string;
      scope: string;
      dryRun: boolean;
      results: McpClientReport[];
    };
    expect(dryJson.kind).toBe("mcp");
    expect(dryJson.scope).toBe("project");
    expect(dryJson.dryRun).toBe(true);
    expect(dryJson.results.map((r) => r.client)).toEqual(["claude", "codex", "vscode", "dsh"]);
    expect(dryJson.results.every((r) => r.action === "updated" || r.action === "created")).toBe(true);
    expect(fs.existsSync(path.join(repo, ".dsh", "taskfold-mcp.patch.yml"))).toBe(false);
    expect(fs.readFileSync(path.join(repo, ".mcp.json"), "utf8")).not.toContain("taskfold");

    // Real project-scope install
    const installRes = await runCliProcess(bundle, ["mcp", "install", "--json"], { cwd: repo, env });
    expect(installRes.code, installRes.stderr).toBe(0);
    const installJson = JSON.parse(installRes.stdout) as {
      kind: string;
      scope: string;
      dryRun: boolean;
      results: McpClientReport[];
    };
    expect(installJson.kind).toBe("mcp");
    expect(installJson.dryRun).toBe(false);
    expect(installJson.results.map((r) => r.client)).toEqual(["claude", "codex", "vscode", "dsh"]);
    expect(installJson.results.find((r) => r.client === "dsh")?.note).toContain("dsh <profile> --patch");

    // Verify files on disk preserve existing entries
    const mcpJson = JSON.parse(fs.readFileSync(path.join(repo, ".mcp.json"), "utf8")) as Record<string, any>;
    expect(mcpJson.mcpServers.existing).toEqual({ command: "echo", args: ["ok"] });
    expect(mcpJson.mcpServers.taskfold).toEqual({
      command: process.execPath,
      args: [fs.realpathSync(bundle), "mcp"],
    });

    const vscodeJson = JSON.parse(fs.readFileSync(path.join(repo, ".vscode", "mcp.json"), "utf8")) as Record<string, any>;
    expect(vscodeJson.inputs).toEqual([]);
    expect(vscodeJson.servers.existing).toEqual({ type: "stdio", command: "echo" });
    expect(vscodeJson.servers.taskfold).toEqual({
      type: "stdio",
      command: process.execPath,
      args: [fs.realpathSync(bundle), "mcp"],
    });

    const codexToml = fs.readFileSync(path.join(repo, ".codex", "config.toml"), "utf8");
    expect(codexToml).toContain("# Keep comment");
    expect(codexToml).toContain("[mcp_servers.existing]");
    expect(codexToml).toContain("[mcp_servers.taskfold]");

    const dshYaml = fs.readFileSync(path.join(repo, ".dsh", "taskfold-mcp.patch.yml"), "utf8");
    expect(dshYaml).toContain("id: taskfold-mcp");
    expect(dshYaml).toContain("name: '@deepseek-ai/dsh-mcp-client'");

    // Idempotent second install
    const secondInstall = await runCliProcess(bundle, ["mcp", "install", "--json"], { cwd: repo, env });
    expect(secondInstall.code, secondInstall.stderr).toBe(0);
    const secondJson = JSON.parse(secondInstall.stdout) as { results: McpClientReport[] };
    expect(secondJson.results.every((r) => r.action === "unchanged" && r.configured)).toBe(true);

    // Status
    const statusRes = await runCliProcess(bundle, ["mcp", "status", "--json"], { cwd: repo, env });
    expect(statusRes.code, statusRes.stderr).toBe(0);
    const statusJson = JSON.parse(statusRes.stdout) as { results: McpClientReport[] };
    expect(statusJson.results.every((r) => r.action === "status" && r.configured)).toBe(true);

    // Explicit antigravity in project scope returns skipped with helpful note
    const agProject = await runCliProcess(
      bundle,
      ["mcp", "install", "--client", "antigravity", "--scope", "project", "--json"],
      { cwd: repo, env },
    );
    expect(agProject.code, agProject.stderr).toBe(0);
    const agJson = JSON.parse(agProject.stdout) as { results: McpClientReport[] };
    expect(agJson.results).toHaveLength(1);
    expect(agJson.results[0]).toMatchObject({
      client: "antigravity",
      scope: "project",
      action: "skipped",
      configured: false,
    });
    expect(agJson.results[0]?.note).toContain("--scope user");

    // Uninstall in project scope removes taskfold while preserving sibling entries
    const uninstallRes = await runCliProcess(bundle, ["mcp", "uninstall", "--json"], { cwd: repo, env });
    expect(uninstallRes.code, uninstallRes.stderr).toBe(0);
    const uninstallJson = JSON.parse(uninstallRes.stdout) as { results: McpClientReport[] };
    expect(uninstallJson.results.every((r) => r.action === "removed" && !r.configured)).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(repo, ".mcp.json"), "utf8")).mcpServers).toEqual({
      existing: { command: "echo", args: ["ok"] },
    });
    expect(JSON.parse(fs.readFileSync(path.join(repo, ".vscode", "mcp.json"), "utf8")).servers).toEqual({
      existing: { type: "stdio", command: "echo" },
    });
    expect(fs.readFileSync(path.join(repo, ".codex", "config.toml"), "utf8")).toContain("[mcp_servers.existing]");
    expect(fs.readFileSync(path.join(repo, ".dsh", "taskfold-mcp.patch.yml"), "utf8")).not.toContain("taskfold-mcp");
  });

  it("isolates --scope user installs strictly inside HOME (never touching real home configs)", async () => {
    const repo = makeTempGitRepo();
    const homeDir = makeTempDir("taskfold-mcp-user-home-");
    const customDataDir = path.join(homeDir, "custom-mcp-data");
    const env = isolatedEnv(homeDir);

    const res = await runCliProcess(
      bundle,
      ["mcp", "install", "--scope", "user", "--client", "all", "--data-dir", customDataDir, "--json"],
      { cwd: repo, env },
    );
    expect(res.code, res.stderr).toBe(0);
    const payload = JSON.parse(res.stdout) as { scope: string; results: McpClientReport[] };
    expect(payload.scope).toBe("user");
    expect(payload.results.map((r) => r.client)).toEqual([...MCP_CLIENT_IDS]);

    for (const report of payload.results) {
      expect(report.configured).toBe(true);
      expect(report.action).toBe("created");
      expect(report.path.startsWith(homeDir + path.sep)).toBe(true);
      expect(fs.existsSync(report.path)).toBe(true);
    }

    // Verify exact user-scope paths and schemas
    const claudeUser = JSON.parse(fs.readFileSync(path.join(homeDir, ".claude.json"), "utf8")) as Record<string, any>;
    expect(claudeUser.mcpServers.taskfold.args).toEqual([
      fs.realpathSync(bundle),
      "mcp",
      "--data-dir",
      customDataDir,
    ]);

    const agUser = JSON.parse(
      fs.readFileSync(path.join(homeDir, ".gemini", "config", "plugins", "taskfold", "mcp_config.json"), "utf8"),
    ) as Record<string, any>;
    expect(agUser.mcpServers.board).toEqual({
      command: process.execPath,
      args: [fs.realpathSync(bundle), "mcp", "--data-dir", customDataDir],
    });

    const vscodeUserPath = path.join(homeDir, ".config", "Code", "User", "mcp.json");
    expect(fs.existsSync(vscodeUserPath)).toBe(true);
    expect(fs.existsSync(path.join(homeDir, ".codex", "config.toml"))).toBe(true);
    expect(fs.existsSync(path.join(homeDir, ".dsh", "taskfold-mcp.patch.yml"))).toBe(true);

    // Uninstall user scope cleanly removes all 5
    const uninstallRes = await runCliProcess(
      bundle,
      ["mcp", "uninstall", "--scope", "user", "--client", "all", "--json"],
      { cwd: repo, env },
    );
    expect(uninstallRes.code, uninstallRes.stderr).toBe(0);
    const uninstallJson = JSON.parse(uninstallRes.stdout) as { results: McpClientReport[] };
    expect(uninstallJson.results.every((r) => r.action === "removed" && !r.configured)).toBe(true);
  });

  it("rejects non-UTF8 or directory config targets cleanly with REJECTED without corrupting anything", async () => {
    const repo = makeTempGitRepo();
    const homeDir = makeTempDir("taskfold-mcp-reject-");
    const env = isolatedEnv(homeDir);

    fs.mkdirSync(path.join(repo, ".codex"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".codex", "config.toml"), Buffer.from([0xff, 0xfe, 0x00, 0x80]));

    const badToml = await runCliProcess(bundle, ["mcp", "install", "--client", "codex", "--json"], { cwd: repo, env });
    expect(badToml.code).toBe(TASKFOLD_CLI_EXIT_CODES.REJECTED);
    const errPayload = JSON.parse(badToml.stderr) as { error: { code: string } };
    expect(errPayload.error.code).toBe("REJECTED");

    // Directory instead of .mcp.json
    fs.mkdirSync(path.join(repo, ".mcp.json"));
    const dirMcp = await runCliProcess(bundle, ["mcp", "install", "--client", "claude", "--json"], { cwd: repo, env });
    expect(dirMcp.code).toBe(TASKFOLD_CLI_EXIT_CODES.REJECTED);

    // Invalid --client or --scope returns INVALID_ARGUMENT (exit 2)
    const badClient = await runCliProcess(bundle, ["mcp", "install", "--client", "unknown"], { cwd: repo, env });
    expect(badClient.code).toBe(TASKFOLD_CLI_EXIT_CODES.INVALID_ARGUMENT);
    const badScope = await runCliProcess(bundle, ["mcp", "status", "--scope", "global"], { cwd: repo, env });
    expect(badScope.code).toBe(TASKFOLD_CLI_EXIT_CODES.INVALID_ARGUMENT);
  });
});

describe("registerInitialWorkspaceIfPresent & TaskfoldCliError sanity", () => {
  it("registers initialized .taskfold/ and .scratch/-only repos, and skips bare/missing dirs without creating .taskfold/", async () => {
    const dataDir = makeTempDir("taskfold-init-reg-");
    const registry = createAntigravityProjectRegistry({ dataDir });

    const bareDir = makeTempDir("taskfold-bare-");
    await registerInitialWorkspaceIfPresent(registry, bareDir);
    expect(fs.existsSync(path.join(bareDir, ".taskfold"))).toBe(false);
    expect(await registry.listEntries()).toEqual([]);

    await registerInitialWorkspaceIfPresent(registry, path.join(bareDir, "does-not-exist"));
    expect(await registry.listEntries()).toEqual([]);

    const scratchOnly = makeTempDir("taskfold-scratch-only-");
    fs.mkdirSync(path.join(scratchOnly, ".scratch", "feat", "issues"), { recursive: true });
    fs.writeFileSync(
      path.join(scratchOnly, ".scratch", "feat", "issues", "01-demo.md"),
      "# Issue 1: Demo\n\nStatus: ready-for-agent\n",
    );
    await registerInitialWorkspaceIfPresent(registry, scratchOnly);
    expect(fs.existsSync(path.join(scratchOnly, ".taskfold"))).toBe(false);
    const afterScratch = await registry.listEntries();
    expect(afterScratch).toHaveLength(1);
    expect(afterScratch[0]?.workspacePath).toBe(scratchOnly);

    const initialized = makeTempGitRepo();
    initTaskfoldProject(initialized);
    await registerInitialWorkspaceIfPresent(registry, initialized);
    const entries = await registry.listEntries();
    expect(entries).toHaveLength(2);
    expect(entries.some((e) => e.workspacePath === initialized)).toBe(true);
    expect(TaskfoldCliError).toBeDefined();
  });
});

describe("built CLI bundle `taskfold mcp` stdio server", () => {
  it("serves 8 model + 2 app tools, reads ui://taskfold/board.html, auto-registers initialized cwd, and skips empty cwd without creating .taskfold/", async () => {
    const homeDir = makeTempDir("taskfold-mcp-stdio-home-");
    const env = isolatedEnv(homeDir);
    const dataDir = makeTempDir("taskfold-mcp-stdio-data-");
    const htmlDir = makeTempDir("taskfold-mcp-stdio-html-");
    const tempAppHtml = path.join(htmlDir, "app.html");
    fs.writeFileSync(tempAppHtml, "<!DOCTYPE html><html><body><taskfold-app>cli-mcp</taskfold-app></body></html>");

    // 1. Bare uninitialized directory: `taskfold mcp` starts cleanly and never creates .taskfold/
    const bareDir = makeTempDir("taskfold-mcp-stdio-bare-");
    const bareTransport = new StdioClientTransport({
      command: process.execPath,
      args: [bundle, "mcp", "--data-dir", dataDir, "--app-html", tempAppHtml, "--cwd", bareDir],
      cwd: bareDir,
      env: env as Record<string, string>,
      stderr: "pipe",
    });
    const bareClient = new Client({ name: "cli-mcp-bare-test", version: "1.0.0" });
    cleanups.push(async () => {
      await bareClient.close().catch(() => {});
    });
    await bareClient.connect(bareTransport);
    const bareOpen = await bareClient.callTool({ name: "open_board", arguments: {} });
    expect(bareOpen.isError).toBe(false);
    expect(bareOpen.structuredContent).toMatchObject({ ok: true, projectsSummary: [] });
    expect(fs.existsSync(path.join(bareDir, ".taskfold"))).toBe(false);
    await bareClient.close();

    // 2. Initialized repo with `mcp serve`: listTools (8 + 2), readResource, open_board auto-registered, create card
    const repo = makeTempGitRepo();
    initTaskfoldProject(repo);
    const dataDir2 = makeTempDir("taskfold-mcp-stdio-data2-");
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bundle, "mcp", "serve", "--data-dir", dataDir2, "--app-html", tempAppHtml],
      cwd: repo,
      env: env as Record<string, string>,
      stderr: "pipe",
    });
    const client = new Client({ name: "cli-mcp-repo-test", version: "1.0.0" });
    cleanups.push(async () => {
      await client.close().catch(() => {});
    });

    await client.connect(transport);

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).toSorted()).toEqual(
      [
        "app_taskfold_changes",
        "app_taskfold_rpc",
        "open_board",
        "taskfold_claim",
        "taskfold_complete",
        "taskfold_create",
        "taskfold_list",
        "taskfold_move",
        "taskfold_read",
        "taskfold_update",
      ].toSorted(),
    );

    const resource = await client.readResource({ uri: TASKFOLD_APP_RESOURCE_URI });
    expect(resource.contents).toHaveLength(1);
    expect(resource.contents[0]).toMatchObject({
      uri: TASKFOLD_APP_RESOURCE_URI,
      mimeType: "text/html;profile=mcp-app",
      text: expect.stringContaining("<taskfold-app>cli-mcp</taskfold-app>"),
    });

    const openRes = await client.callTool({ name: "open_board", arguments: {} });
    expect(openRes.isError).toBe(false);
    expect(openRes.structuredContent).toMatchObject({
      ok: true,
      projectsSummary: [
        expect.objectContaining({
          workspacePath: repo,
        }),
      ],
    });

    const created = await client.callTool({
      name: "taskfold_create",
      arguments: { title: "Created via taskfold mcp serve" },
    });
    expect(created.isError).toBe(false);
    expect((created.structuredContent as { card: { displayId: string } }).card.displayId).toBe("card-1");

    await client.close();

    // 3. Default dataDir (~/.taskfold/mcp under isolated HOME) & sibling app.html beside bundle (no --data-dir / --app-html flags)
    const siblingHtml = path.join(path.dirname(bundle), "app.html");
    fs.writeFileSync(siblingHtml, "<!DOCTYPE html><html><body>sibling-app-html</body></html>");
    const isolatedHome = makeTempDir("taskfold-mcp-default-data-home-");
    const defaultEnv = isolatedEnv(isolatedHome);
    const defaultTransport = new StdioClientTransport({
      command: process.execPath,
      args: [bundle, "mcp"],
      cwd: repo,
      env: defaultEnv as Record<string, string>,
      stderr: "pipe",
    });
    const defaultClient = new Client({ name: "cli-mcp-default-test", version: "1.0.0" });
    cleanups.push(async () => {
      await defaultClient.close().catch(() => {});
    });
    await defaultClient.connect(defaultTransport);
    const siblingResource = await defaultClient.readResource({ uri: TASKFOLD_APP_RESOURCE_URI });
    expect((siblingResource.contents[0] as { text?: string })?.text).toContain("sibling-app-html");
    expect(fs.existsSync(path.join(isolatedHome, ".taskfold", "mcp", "registry.json"))).toBe(true);
    await defaultClient.close();
    expect(resolveTaskfoldAppHtmlPath(siblingHtml)).toBe(siblingHtml);
  });
});
