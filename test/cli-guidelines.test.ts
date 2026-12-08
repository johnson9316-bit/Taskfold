// TASK-5：AI 指引——AGENTS.md / CLAUDE.md 的版本化标记块与 `taskfold instructions`（需求/18 §4），
// 以及 TTY 才着色的输出规则。进程内调用，全部落在临时目录。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "@taskfold/cli/cli.js";
import { TASKFOLD_CLI_EXIT_CODES, TaskfoldCliError } from "@taskfold/cli/errors.js";
import {
  GUIDELINE_TARGETS,
  renderGuidelinesBlock,
  renderInstructions,
  resolveGuidelineTargetFiles,
  upsertGuidelinesBlock,
  writeGuidelines,
} from "@taskfold/cli/guidelines.js";
import { TASKFOLD_CLI_VERSION } from "@taskfold/cli/version.js";
import { cleanupTempDirs, makeTempDir, makeTempGitRepo } from "./helpers/cli-harness.js";

const cliPackageJson = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "packages",
  "cli",
  "package.json",
);

afterEach(() => {
  cleanupTempDirs();
});

function capture(isTTY: boolean) {
  let text = "";
  return {
    stream: { isTTY, write: (chunk: string) => (text += chunk) },
    text: () => text,
  };
}

describe("标记块与 instructions 的版本跟 CLI 对齐", () => {
  it("CLI 版本常量与 package.json 一致，标记块、instructions、--version 都用它", async () => {
    const pkg = JSON.parse(fs.readFileSync(cliPackageJson, "utf8")) as { version: string };
    expect(TASKFOLD_CLI_VERSION).toBe(pkg.version);
    expect(renderGuidelinesBlock().split("\n")[0]).toBe(`<!-- TASKFOLD GUIDELINES START v${pkg.version} -->`);
    expect(renderInstructions().split("\n")[0]).toBe(`# Taskfold CLI instructions (v${pkg.version})`);
    const stdout = capture(false);
    const code = await runCli({
      argv: ["--version"],
      cwd: makeTempDir("taskfold-cli-version-"),
      env: {},
      stdout: stdout.stream,
      stderr: capture(false).stream,
    });
    expect(code).toBe(0);
    expect(stdout.text().trim()).toBe(pkg.version);
  });

  it("标记块很短，写明写操作走 CLI、人工手改的边界、按需跑 taskfold instructions，并提示优先使用 MCP 工具", () => {
    const block = renderGuidelinesBlock();
    expect(block.split("\n").length).toBeLessThanOrEqual(15);
    expect(block).toContain("AI agents must use it; humans may hand-edit the Markdown");
    expect(block).toContain("`TASKFOLD` marker blocks intact");
    expect(block).toContain("taskfold instructions");
    expect(block).toContain("taskfold_*");
    expect(block).toContain("open_board");
    expect(block.endsWith("<!-- TASKFOLD GUIDELINES END -->")).toBe(true);
  });

  it("instructions 涵盖 mcp、skill、guidelines --target 与 hooks --target", () => {
    const instructions = renderInstructions();
    expect(instructions).toContain("taskfold mcp");
    expect(instructions).toContain("mcp install");
    expect(instructions).toContain("taskfold skill");
    expect(instructions).toContain("taskfold guidelines");
    expect(instructions).toContain("--target");
    expect(instructions).toContain("taskfold hooks");
  });
});

describe("upsertGuidelinesBlock / writeGuidelines：重复执行就地更新，不重复追加", () => {
  it("新文件 → created；再跑 → unchanged；已有正文 → 追加在末尾且原文不动", () => {
    expect(upsertGuidelinesBlock(undefined)).toEqual({ content: `${renderGuidelinesBlock()}\n`, action: "created" });
    const once = upsertGuidelinesBlock("# Project\n\nRules.\n");
    expect(once.action).toBe("inserted");
    expect(once.content).toBe(`# Project\n\nRules.\n\n${renderGuidelinesBlock()}\n`);
    expect(upsertGuidelinesBlock(once.content)).toEqual({ content: once.content, action: "unchanged" });
  });

  it("旧版本的块被就地换成新版本，前后内容原样保留，只留一份", () => {
    const old = "# A\n\n<!-- TASKFOLD GUIDELINES START v0.0.1 -->\nold text\n<!-- TASKFOLD GUIDELINES END -->\n\n## After\n";
    const { content, action } = upsertGuidelinesBlock(old);
    expect(action).toBe("updated");
    expect(content).toBe(`# A\n\n${renderGuidelinesBlock()}\n\n## After\n`);
    expect(content.match(/TASKFOLD GUIDELINES START/g)).toHaveLength(1);

    const duplicated = `${old}\n<!-- TASKFOLD GUIDELINES START v0.0.2 -->\nx\n<!-- TASKFOLD GUIDELINES END -->\n`;
    expect(upsertGuidelinesBlock(duplicated).content.match(/TASKFOLD GUIDELINES START/g)).toHaveLength(1);
  });

  it("START/END 不成对时拒绝改动", () => {
    expect(() => upsertGuidelinesBlock("<!-- TASKFOLD GUIDELINES START v1 -->\nno end\n")).toThrow(TaskfoldCliError);
    expect(() => upsertGuidelinesBlock("text\n<!-- TASKFOLD GUIDELINES END -->\n")).toThrow(/unbalanced/);
  });

  it("CLAUDE.md 是指向 AGENTS.md 的符号链接：只写一次，链接保留", () => {
    const dir = makeTempDir("taskfold-cli-guidelines-");
    const agents = path.join(dir, "AGENTS.md");
    const claude = path.join(dir, "CLAUDE.md");
    fs.writeFileSync(agents, "# Agents\n");
    fs.symlinkSync("AGENTS.md", claude);
    const results = writeGuidelines([agents, claude]);
    expect(results).toEqual([{ path: agents, action: "inserted" }]);
    expect(fs.lstatSync(claude).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(agents, "utf8").match(/TASKFOLD GUIDELINES START/g)).toHaveLength(1);
    expect(writeGuidelines([agents, claude])).toEqual([{ path: agents, action: "unchanged" }]);
  });

  it("`taskfold guidelines` 默认写仓库根的 AGENTS.md 与 CLAUDE.md，重跑不追加", async () => {
    const repo = makeTempGitRepo();
    const sub = path.join(repo, "src");
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(repo, "AGENTS.md"), "# Existing\n");
    const run = async () =>
      await runCli({ argv: ["guidelines"], cwd: sub, env: {}, stdout: capture(false).stream, stderr: capture(false).stream });
    expect(await run()).toBe(0);
    expect(await run()).toBe(0);
    for (const file of ["AGENTS.md", "CLAUDE.md"]) {
      const text = fs.readFileSync(path.join(repo, file), "utf8");
      expect(text.match(/TASKFOLD GUIDELINES START/g), file).toHaveLength(1);
    }
    expect(fs.readFileSync(path.join(repo, "AGENTS.md"), "utf8").startsWith("# Existing\n")).toBe(true);
  });

  it("resolveGuidelineTargetFiles 与 writeGuidelines 支持嵌套路径与 5 个客户端目标", async () => {
    const repo = makeTempGitRepo();
    expect(GUIDELINE_TARGETS).toStrictEqual(["claude", "codex", "vscode", "antigravity", "dsh"]);
    expect(resolveGuidelineTargetFiles(repo, "claude")).toStrictEqual([path.join(repo, "CLAUDE.md")]);
    expect(resolveGuidelineTargetFiles(repo, "codex")).toStrictEqual([path.join(repo, "AGENTS.md")]);
    expect(resolveGuidelineTargetFiles(repo, "antigravity")).toStrictEqual([path.join(repo, "AGENTS.md")]);
    expect(resolveGuidelineTargetFiles(repo, "dsh")).toStrictEqual([path.join(repo, "AGENTS.md")]);
    expect(resolveGuidelineTargetFiles(repo, "vscode")).toStrictEqual([
      path.join(repo, ".github", "copilot-instructions.md"),
    ]);
    expect(resolveGuidelineTargetFiles(repo, "all")).toStrictEqual([
      path.join(repo, "AGENTS.md"),
      path.join(repo, "CLAUDE.md"),
      path.join(repo, ".github", "copilot-instructions.md"),
    ]);

    const nested = path.join(repo, "nested", "dir", "AGENTS.md");
    expect(writeGuidelines([nested])).toStrictEqual([{ path: nested, action: "created" }]);
    expect(fs.readFileSync(nested, "utf8")).toContain("TASKFOLD GUIDELINES START");
  });

  it("`taskfold guidelines --target` 写对应目标文件；与位置参数混用或未知 target 报 INVALID_ARGUMENT", async () => {
    const repo = makeTempGitRepo();
    const sub = path.join(repo, "packages", "app");
    fs.mkdirSync(sub, { recursive: true });

    const runJsonInSub = async (argv: string[]) => {
      const stdout = capture(false);
      const stderr = capture(false);
      const code = await runCli({ argv, cwd: sub, env: {}, stdout: stdout.stream, stderr: stderr.stream });
      return { code, stdout: stdout.text(), stderr: stderr.text() };
    };

    const vscodeRes = await runJsonInSub(["guidelines", "--target", "vscode", "--json"]);
    expect(vscodeRes.code, vscodeRes.stderr).toBe(0);
    const vscodePayload = JSON.parse(vscodeRes.stdout) as { files: Array<{ path: string; action: string }> };
    expect(vscodePayload.files).toStrictEqual([
      { path: path.join(repo, ".github", "copilot-instructions.md"), action: "created" },
    ]);
    expect(fs.readFileSync(path.join(repo, ".github", "copilot-instructions.md"), "utf8")).toContain(
      "TASKFOLD GUIDELINES START",
    );

    const allRes = await runJsonInSub(["guidelines", "--target", "all", "--json"]);
    expect(allRes.code, allRes.stderr).toBe(0);
    const allPayload = JSON.parse(allRes.stdout) as { files: Array<{ path: string; action: string }> };
    expect(allPayload.files).toStrictEqual([
      { path: path.join(repo, "AGENTS.md"), action: "created" },
      { path: path.join(repo, "CLAUDE.md"), action: "created" },
      { path: path.join(repo, ".github", "copilot-instructions.md"), action: "unchanged" },
    ]);

    const conflictRes = await runJsonInSub(["guidelines", "README.md", "--target", "vscode", "--json"]);
    expect(conflictRes.code).toBe(TASKFOLD_CLI_EXIT_CODES.INVALID_ARGUMENT);
    expect(JSON.parse(conflictRes.stderr).error.code).toBe("INVALID_ARGUMENT");

    const invalidRes = await runJsonInSub(["guidelines", "--target", "unknown-client", "--json"]);
    expect(invalidRes.code).toBe(TASKFOLD_CLI_EXIT_CODES.INVALID_ARGUMENT);
    expect(JSON.parse(invalidRes.stderr).error.code).toBe("INVALID_ARGUMENT");
  });
});

describe("颜色只给 TTY", () => {
  it("stdout 是 TTY 时着色；不是 TTY、或设了 NO_COLOR 时纯文本", async () => {
    const repo = makeTempGitRepo();
    const quiet = { stdout: capture(false).stream, stderr: capture(false).stream };
    expect(await runCli({ argv: ["init"], cwd: repo, env: {}, ...quiet })).toBe(0);
    expect(await runCli({ argv: ["create", "Colored"], cwd: repo, env: {}, ...quiet })).toBe(0);
    const list = async (isTTY: boolean, env: NodeJS.ProcessEnv) => {
      const stdout = capture(isTTY);
      expect(await runCli({ argv: ["list"], cwd: repo, env, stdout: stdout.stream, stderr: capture(false).stream })).toBe(0);
      return stdout.text();
    };
    expect(await list(true, {})).toContain("\u001b[");
    expect(await list(false, {})).not.toContain("\u001b[");
    expect(await list(true, { NO_COLOR: "1" })).not.toContain("\u001b[");
  });
});
