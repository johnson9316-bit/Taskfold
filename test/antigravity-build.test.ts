import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, describe, expect, it } from "vitest";
import { initTaskfoldProject } from "@taskfold/cli/project.js";
import { cleanupTempDirs, makeTempDir } from "./helpers/cli-harness.js";

afterAll(() => {
  cleanupTempDirs();
});

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const antigravityPkgDir = path.join(repoRoot, "packages", "antigravity");
const distDir = path.join(antigravityPkgDir, "dist");
const pluginDistDir = path.join(distDir, "plugin");
const installScriptPath = path.join(antigravityPkgDir, "scripts", "install-plugin.mjs");
const MAX_APP_HTML_BYTES = 10 * 1024 * 1024;

function walkRelativePaths(rootDir: string): string[] {
  const results: string[] = [];
  function visit(currentDir: string, relBase: string) {
    for (const entry of fs.readdirSync(currentDir)) {
      const fullPath = path.join(currentDir, entry);
      const relPath = relBase ? path.join(relBase, entry) : entry;
      const lstat = fs.lstatSync(fullPath);
      expect(lstat.isSymbolicLink(), `Symlink forbidden in plugin tree: ${relPath}`).toBe(false);
      if (lstat.isDirectory()) {
        visit(fullPath, relPath);
      } else if (lstat.isFile()) {
        results.push(relPath.split(path.sep).join("/"));
      }
    }
  }
  visit(rootDir, "");
  return results.toSorted();
}

describe("packages/antigravity build artifacts and plugin installer", () => {
  it("dist/app.html exists, is < 10 MiB, has zero external script/stylesheet links, and has intact inline script", () => {
    const appHtmlPath = path.join(distDir, "app.html");
    expect(fs.existsSync(appHtmlPath)).toBe(true);

    const stat = fs.statSync(appHtmlPath);
    expect(stat.size).toBeGreaterThan(1024);
    expect(stat.size).toBeLessThan(MAX_APP_HTML_BYTES);

    const html = fs.readFileSync(appHtmlPath, "utf8");
    const scriptOpenCount = (html.match(/<script>/gi) ?? []).length;
    const scriptCloseCount = (html.match(/<\/script>/gi) ?? []).length;
    expect(scriptOpenCount).toBe(1);
    expect(scriptCloseCount).toBe(1);

    const firstScriptStart = html.indexOf("<script>");
    const lastScriptEnd = html.lastIndexOf("</script>");
    expect(firstScriptStart).toBeGreaterThan(0);
    expect(lastScriptEnd).toBeGreaterThan(firstScriptStart);

    const inlineJs = html.slice(firstScriptStart + "<script>".length, lastScriptEnd);
    // 确保内联 JS 未因 </script 或 <!-- 提前截断，可完整通过 V8 语法解析
    expect(inlineJs).not.toMatch(/<\/script/i);
    expect(inlineJs).not.toContain("<!--");
    expect(() => new vm.Script(inlineJs)).not.toThrow();

    const styleOpenCount = (html.match(/<style>/gi) ?? []).length;
    const styleCloseCount = (html.match(/<\/style>/gi) ?? []).length;
    expect(styleOpenCount).toBeLessThanOrEqual(1);
    expect(styleCloseCount).toBe(styleOpenCount);

    const shellOnly = html
      .replace(/<script>[\s\S]*?<\/script>/gi, "")
      .replace(/<style>[\s\S]*?<\/style>/gi, "");
    expect(shellOnly).not.toMatch(/<script\b[^>]*\bsrc\b/i);
    expect(shellOnly).not.toMatch(/<link\b[^>]*\brel\s*=\s*["']?stylesheet/i);
  });

  it("dist/mcp-server.mjs includes createRequire banner, passes syntax/CLI checks, and runs over stdio", async () => {
    const serverPath = path.join(distDir, "mcp-server.mjs");
    expect(fs.existsSync(serverPath)).toBe(true);

    const source = fs.readFileSync(serverPath, "utf8");
    expect(source).toContain("createRequire");
    expect(source).toContain("import.meta.url");

    execFileSync(process.execPath, ["--check", serverPath], { stdio: "pipe" });
    const helpRes = spawnSync(process.execPath, [serverPath, "--help"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(helpRes.status).toBe(0);
    expect(`${helpRes.stdout}${helpRes.stderr}`).toContain("Usage: taskfold-mcp-server");
  });

  it("dist/plugin/ has complete directory structure and valid manifest, mcp_config, SVG logo, AGENTS.md, and SKILL.md", () => {
    const files = walkRelativePaths(pluginDistDir);
    expect(files).toEqual(
      [
        "assets/logo.svg",
        "bin/run-taskfold-mcp.sh",
        "dist/app.html",
        "dist/mcp-server.mjs",
        "mcp_config.json",
        "plugin.json",
        "rules/AGENTS.md",
        "skills/taskfold-board/SKILL.md",
      ].toSorted(),
    );

    const pluginJson = JSON.parse(
      fs.readFileSync(path.join(pluginDistDir, "plugin.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(Object.keys(pluginJson).toSorted()).toEqual(
      ["description", "displayName", "logo", "name", "suggestedPrompts", "version"].toSorted(),
    );
    expect(pluginJson.name).toBe("taskfold");
    expect(pluginJson.displayName).toBe("Taskfold");
    expect(pluginJson.logo).toBe("assets/logo.svg");
    expect(Array.isArray(pluginJson.suggestedPrompts)).toBe(true);
    expect(pluginJson.suggestedPrompts).toHaveLength(3);

    const mcpConfig = JSON.parse(
      fs.readFileSync(path.join(pluginDistDir, "mcp_config.json"), "utf8"),
    ) as {
      mcpServers?: Record<string, { command: string; args: string[] }>;
    };
    expect(Object.keys(mcpConfig.mcpServers ?? {})).toEqual(["board"]);
    expect(mcpConfig.mcpServers?.board).toEqual({
      command: "bash",
      args: ["${PLUGIN_ROOT}/bin/run-taskfold-mcp.sh", "--data-dir", "${PLUGIN_DATA}"],
    });

    const logoSvg = fs.readFileSync(path.join(pluginDistDir, "assets", "logo.svg"), "utf8");
    expect(logoSvg).toContain("<svg");
    expect(logoSvg).toMatch(/viewBox="0 0 (\d+) \1"/);
    expect(logoSvg).toContain('x="13"');

    const agentsMd = fs.readFileSync(path.join(pluginDistDir, "rules", "AGENTS.md"), "utf8");
    expect(agentsMd.trimStart().startsWith("---")).toBe(false);
    expect(agentsMd).toContain(".taskfold/");

    const skillMd = fs.readFileSync(
      path.join(pluginDistDir, "skills", "taskfold-board", "SKILL.md"),
      "utf8",
    );
    expect(skillMd.startsWith("---\n")).toBe(true);
    expect(skillMd).toMatch(/^name:\s*taskfold-board$/m);
    expect(skillMd).toMatch(/^description:/m);
    expect(skillMd).toContain("open_board");
  });

  it("install-plugin.mjs installs real files (zero symlinks) with 0o755 executable wrapper and serves MCP over stdio", async () => {
    const installRoot = makeTempDir("taskfold-install-target-");
    const targetDir = path.join(installRoot, "taskfold");

    // 1. --dry-run 不落盘任何文件
    const dryRunOut = execFileSync(
      process.execPath,
      [installScriptPath, "--target", targetDir, "--dry-run", "--no-refresh"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    expect(dryRunOut).toContain("Dry run");
    expect(fs.existsSync(targetDir)).toBe(false);

    // 2. 实跑安装到临时目录
    execFileSync(process.execPath, [installScriptPath, "--target", targetDir, "--no-refresh"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });

    const installedFiles = walkRelativePaths(targetDir);
    expect(installedFiles).toEqual(
      [
        "assets/logo.svg",
        "bin/run-taskfold-mcp.sh",
        "dist/app.html",
        "dist/mcp-server.mjs",
        "mcp_config.json",
        "plugin.json",
        "rules/AGENTS.md",
        "skills/taskfold-board/SKILL.md",
      ].toSorted(),
    );

    const wrapperPath = path.join(targetDir, "bin", "run-taskfold-mcp.sh");
    const wrapperStat = fs.lstatSync(wrapperPath);
    expect(wrapperStat.isSymbolicLink()).toBe(false);
    expect(wrapperStat.mode & 0o777).toBe(0o755);

    const wrapperText = fs.readFileSync(wrapperPath, "utf8");
    expect(wrapperText).not.toContain("__TASKFOLD_NODE_BIN__");
    expect(wrapperText).toContain('BASH_SOURCE[0]');
    execFileSync("bash", ["-n", wrapperPath], { stdio: "pipe" });

    // 3. 端到端启动已安装插件的 run-taskfold-mcp.sh（验证 node >=24.16 探测 + createRequire + proper-lockfile + 资源读取）
    const pluginDataDir = makeTempDir("taskfold-installed-data-");
    const sampleRepo = makeTempDir("taskfold-installed-repo-");
    initTaskfoldProject(sampleRepo);

    const transport = new StdioClientTransport({
      command: "bash",
      args: [wrapperPath, "--data-dir", pluginDataDir],
      stderr: "pipe",
    });
    const client = new Client({ name: "build-verify-client", version: "1.0.0" });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(tools.some((tool) => tool.name === "open_board")).toBe(true);

      const resource = await client.readResource({ uri: "ui://taskfold/board.html" });
      expect(resource.contents[0]).toMatchObject({
        mimeType: "text/html;profile=mcp-app",
      });

      const created = await client.callTool({
        name: "taskfold_create",
        arguments: { workspacePath: sampleRepo, title: "Smoke test card" },
      });
      expect(created.isError).toBe(false);
    } finally {
      await client.close();
    }
  });
});
