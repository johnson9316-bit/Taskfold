// card-86：`taskfold hooks install | uninstall | status` 与隐藏命令 `taskfold hook <事件>`（Claude Code hook）。
//
// 全部用真实子进程跑构建出来的 bundle（test/helpers/cli-harness.ts），在临时 git 仓库里操作：
//   - hooks 组：写 / 卸 / 查主 checkout 的 `.claude/settings.local.json`，别人的设置原样保留，坏文件不被碰；
//   - hook 命令：stdin 喂 Claude Code 的事件 JSON，核对退出码与 stdout / stderr 协议
//     （PreToolUse 拦截 = 退出 2 + stderr；SessionStart = stdout 一段摘要；Stop = stdout 一行 decision JSON）；
//   - settings 里写下的命令能被 `sh -c` 原样执行（含带空格 / 单引号的路径）。
// 纯函数部分（merge / remove / checkTaskfoldWrite / stopReminder）在 test/hooks.test.ts。
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runCli } from "@taskfold/cli/cli.js";
import { TASKFOLD_CLI_EXIT_CODES } from "@taskfold/cli/errors.js";
import { taskfoldOnPath } from "@taskfold/cli/hooks.js";
import {
  buildCliBundle,
  cardFilePath,
  cleanupTempDirs,
  makeTempDir,
  makeTempGitRepo,
  runCliProcess,
  runJson,
  type CliRun,
} from "./helpers/cli-harness.js";

// 好几个用例要连着起十几个子进程。
vi.setConfig({ testTimeout: 60_000 });

let bundle: string;

// 让 git 不读本机的全局 / 系统配置：用户的全局 ignore（常见的 `.claude/settings.local.json`）会改变
// `gitIgnored` 与 `git status` 的结果，测试要在任何机器上给出同样的答案。
const GIT_ISOLATION: Record<string, string> = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const savedEnv: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const key of ["XDG_CONFIG_HOME", ...Object.keys(GIT_ISOLATION)]) {
    savedEnv[key] = process.env[key];
  }
  Object.assign(process.env, GIT_ISOLATION, { XDG_CONFIG_HOME: makeTempDir("taskfold-cli-hooks-xdg-") });
  bundle = buildCliBundle();
}, 60_000);

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  cleanupTempDirs();
});

type Json = Record<string, any>;

const EVENTS = ["pre-tool-use", "session-start", "stop"] as const;

function git(cwd: string, ...args: string[]): string {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_COMMON_DIR;
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    env,
  });
}

/** 有一个提交的临时仓库；默认已 `taskfold init`。 */
async function makeRepo(options: { init?: boolean } = {}): Promise<string> {
  const repo = makeTempGitRepo();
  git(repo, "commit", "--allow-empty", "-m", "init");
  if (options.init !== false) {
    await runJson(bundle, ["init"], { cwd: repo });
  }
  return repo;
}

/** 已 init、有 card-1、`.taskfold` 已提交，并加了一个 worktree。 */
async function makeRepoWithWorktree(): Promise<{ repo: string; worktree: string }> {
  const repo = await makeRepo();
  await runJson(bundle, ["create", "First card"], { cwd: repo });
  git(repo, "add", "-A", ".taskfold");
  git(repo, "commit", "-m", "track taskfold");
  const worktree = path.join(makeTempDir("taskfold-cli-hooks-wt-"), "wt");
  git(repo, "worktree", "add", "-q", worktree);
  return { repo, worktree };
}

const settingsPathOf = (repo: string) => path.join(repo, ".claude", "settings.local.json");

function readSettings(repo: string): Json {
  return JSON.parse(fs.readFileSync(settingsPathOf(repo), "utf8")) as Json;
}

function parseError(stderr: string): Json {
  expect(stderr.trimEnd().split("\n"), stderr).toHaveLength(1);
  const payload = JSON.parse(stderr) as Json;
  expect(payload.kind).toBe("error");
  return payload.error;
}

async function hooksJson(repo: string, ...args: string[]): Promise<Json> {
  return await runJson(bundle, ["hooks", ...args], { cwd: repo });
}

async function runHook(
  event: (typeof EVENTS)[number],
  input: unknown,
  options: { cwd: string; args?: string[]; env?: NodeJS.ProcessEnv; raw?: string },
): Promise<CliRun> {
  return await runCliProcess(bundle, ["hook", event, ...(options.args ?? [])], {
    cwd: options.cwd,
    input: options.raw ?? JSON.stringify(input),
    env: options.env,
  });
}

function preToolUse(repo: string, tool: string, toolInput: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return { session_id: "s1", cwd: repo, hook_event_name: "PreToolUse", tool_name: tool, tool_input: toolInput, ...extra };
}

const sessionStartEvent = (repo: string, sessionId = "s1", source = "startup") => ({
  session_id: sessionId,
  cwd: repo,
  hook_event_name: "SessionStart",
  source,
});

const stopEvent = (repo: string, sessionId = "s1", extra: Record<string, unknown> = {}) => ({
  session_id: sessionId,
  cwd: repo,
  hook_event_name: "Stop",
  stop_hook_active: false,
  ...extra,
});

async function runShell(command: string, options: { cwd: string; input?: string; env?: NodeJS.ProcessEnv }): Promise<CliRun> {
  return await new Promise((resolve, reject) => {
    const child = spawn("sh", ["-c", command], { cwd: options.cwd, env: options.env ?? process.env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? -1, stdout, stderr }));
    child.stdin.end(options.input ?? "");
  });
}

function expectSilentSuccess(result: CliRun): void {
  expect(result.code, result.stderr).toBe(0);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
}

// ---------------------------------------------------------------------------
// hooks install / uninstall / status
// ---------------------------------------------------------------------------

describe("taskfold hooks install", () => {
  it("写出三个事件：命令是 node 与 bundle 的绝对路径 + hook <事件>；JSON 形状固定", async () => {
    const repo = await makeRepo();
    const result = await runCliProcess(bundle, ["hooks", "install", "--json"], { cwd: repo });
    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
    const report = JSON.parse(result.stdout) as Json;
    expect(Object.keys(report).toSorted()).toStrictEqual(["action", "gitIgnored", "hooks", "kind", "path", "schemaVersion"]);
    expect(report).toMatchObject({ schemaVersion: 1, kind: "hooks", action: "created", path: settingsPathOf(repo), gitIgnored: false });
    expect(Object.keys(report.hooks).toSorted()).toStrictEqual([...EVENTS].toSorted());
    for (const event of EVENTS) {
      const command = report.hooks[event] as string;
      expect(command, event).toContain(process.execPath);
      expect(command, event).toContain(bundle);
      expect(path.isAbsolute(bundle)).toBe(true);
      expect(command.endsWith(` hook ${event}`), command).toBe(true);
    }

    // 落盘的 settings：Claude Code 的事件名 / matcher / timeout 都对，命令与报告一致。
    const settings = readSettings(repo);
    expect(settings.hooks.PreToolUse).toStrictEqual([
      {
        matcher: "Edit|Write|MultiEdit|NotebookEdit",
        hooks: [{ type: "command", command: report.hooks["pre-tool-use"], timeout: 10 }],
      },
    ]);
    expect(settings.hooks.SessionStart).toStrictEqual([
      {
        matcher: "startup|resume|clear|compact",
        hooks: [{ type: "command", command: report.hooks["session-start"], timeout: 15 }],
      },
    ]);
    expect(settings.hooks.Stop).toStrictEqual([{ hooks: [{ type: "command", command: report.hooks.stop, timeout: 15 }] }]);
    const text = fs.readFileSync(settingsPathOf(repo), "utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(text).toBe(`${JSON.stringify(settings, null, 2)}\n`);
    // 原子写入的临时文件不留下。
    expect(fs.readdirSync(path.dirname(settingsPathOf(repo)))).toStrictEqual(["settings.local.json"]);
  });

  it("人读输出：第一行是动作与路径，逐个事件列出；没被忽略时提醒加进 .gitignore，忽略了就不提醒", async () => {
    const repo = await makeRepo();
    const first = await runCliProcess(bundle, ["hooks", "install"], { cwd: repo });
    expect(first.code, first.stderr).toBe(0);
    const lines = first.stdout.trimEnd().split("\n");
    expect(lines[0]).toBe(`created   ${settingsPathOf(repo)}`);
    expect(lines.slice(1, 4)).toStrictEqual(EVENTS.map((event) => `  ${event.padEnd(14)} installed`));
    expect(lines[4]).toContain("add .claude/settings.local.json to .gitignore");
    expect(lines).toHaveLength(5);

    const ignoredRepo = await makeRepo();
    fs.writeFileSync(path.join(ignoredRepo, ".gitignore"), ".claude/settings.local.json\n");
    const second = await runCliProcess(bundle, ["hooks", "install"], { cwd: ignoredRepo });
    expect(second.code, second.stderr).toBe(0);
    expect(second.stdout).not.toContain("gitignore");
    expect(second.stdout.trimEnd().split("\n")).toHaveLength(4);
  });

  it("gitIgnored 反映 git check-ignore 的结果", async () => {
    const repo = await makeRepo();
    fs.writeFileSync(path.join(repo, ".gitignore"), ".claude/settings.local.json\n");
    const report = await hooksJson(repo, "install");
    expect(report.gitIgnored).toBe(true);
    expect((await hooksJson(repo, "status")).gitIgnored).toBe(true);
  });

  it("重复 install：action 为 unchanged，文件一字节不动（连 mtime 也不变）", async () => {
    const repo = await makeRepo();
    await hooksJson(repo, "install");
    const file = settingsPathOf(repo);
    const before = fs.readFileSync(file);
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(file, past, past);
    const again = await hooksJson(repo, "install");
    expect(again.action).toBe("unchanged");
    expect(fs.readFileSync(file).equals(before)).toBe(true);
    expect(fs.statSync(file).mtimeMs).toBe(past.getTime());
  });

  it("--agent claude：只有 session-start 命令带 --agent，原地更新、不重复追加；去掉 --agent 再装回原样", async () => {
    const repo = await makeRepo();
    const plain = await hooksJson(repo, "install");
    const withAgent = await hooksJson(repo, "install", "--agent", "claude");
    expect(withAgent.action).toBe("updated");
    expect(withAgent.hooks["session-start"]).toBe(`${plain.hooks["session-start"]} --agent claude`);
    expect(withAgent.hooks["pre-tool-use"]).toBe(plain.hooks["pre-tool-use"]);
    expect(withAgent.hooks.stop).toBe(plain.hooks.stop);
    const settings = readSettings(repo);
    expect(settings.hooks.SessionStart).toHaveLength(1);
    expect(settings.hooks.PreToolUse).toHaveLength(1);
    expect(settings.hooks.Stop).toHaveLength(1);

    expect((await hooksJson(repo, "install", "--agent", "claude")).action).toBe("unchanged");
    const back = await hooksJson(repo, "install");
    expect(back.action).toBe("updated");
    expect(back.hooks["session-start"]).toBe(plain.hooks["session-start"]);
  });

  it("保留 settings.local.json 里已有的权限、环境变量与别人的 hook；uninstall 之后回到原样", async () => {
    const repo = await makeRepo();
    const original = {
      permissions: { allow: ["Bash(ls:*)"], deny: ["Read(.env)"] },
      env: { FOO: "bar" },
      hooks: {
        PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo other-pre" }] }],
        PostToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "echo other-post" }] }],
      },
    };
    fs.mkdirSync(path.dirname(settingsPathOf(repo)), { recursive: true });
    fs.writeFileSync(settingsPathOf(repo), `${JSON.stringify(original, null, 2)}\n`);

    const installed = await hooksJson(repo, "install");
    expect(installed.action).toBe("updated");
    const merged = readSettings(repo);
    expect(merged.permissions).toStrictEqual(original.permissions);
    expect(merged.env).toStrictEqual(original.env);
    expect(merged.hooks.PostToolUse).toStrictEqual(original.hooks.PostToolUse);
    expect(merged.hooks.PreToolUse).toHaveLength(2);
    expect(merged.hooks.PreToolUse[0]).toStrictEqual(original.hooks.PreToolUse[0]);

    const removed = await hooksJson(repo, "uninstall");
    expect(removed.action).toBe("removed");
    expect(removed.hooks).toStrictEqual({ "pre-tool-use": null, "session-start": null, stop: null });
    expect(fs.readFileSync(settingsPathOf(repo), "utf8")).toBe(`${JSON.stringify(original, null, 2)}\n`);

    const again = await hooksJson(repo, "uninstall");
    expect(again.action).toBe("unchanged");
    expect(fs.readFileSync(settingsPathOf(repo), "utf8")).toBe(`${JSON.stringify(original, null, 2)}\n`);
  });

  it("uninstall 只装过自己的 hook 时：留下 `{}`，hooks 键没了；再 uninstall 是 unchanged", async () => {
    const repo = await makeRepo();
    await hooksJson(repo, "install");
    expect((await hooksJson(repo, "uninstall")).action).toBe("removed");
    expect(readSettings(repo)).toStrictEqual({});
    expect((await hooksJson(repo, "uninstall")).action).toBe("unchanged");
    expect(readSettings(repo)).toStrictEqual({});
  });

  it("status 报告装了哪些（命令全文），没装过时全是 null 且不创建文件；uninstall 对不存在的文件也不创建", async () => {
    const repo = await makeRepo();
    const empty = await hooksJson(repo, "status");
    expect(empty).toMatchObject({
      kind: "hooks",
      action: "status",
      path: settingsPathOf(repo),
      hooks: { "pre-tool-use": null, "session-start": null, stop: null },
      gitIgnored: false,
    });
    expect((await hooksJson(repo, "uninstall")).action).toBe("unchanged");
    expect(fs.existsSync(path.join(repo, ".claude"))).toBe(false);

    const installed = await hooksJson(repo, "install");
    const status = await hooksJson(repo, "status");
    expect(status.action).toBe("status");
    expect(status.hooks).toStrictEqual(installed.hooks);
    const text = await runCliProcess(bundle, ["hooks", "status"], { cwd: repo });
    expect(text.code).toBe(0);
    expect(text.stdout.split("\n")[0]).toBe(`status    ${settingsPathOf(repo)}`);
    expect(text.stdout).toContain(`  ${"pre-tool-use".padEnd(14)} installed`);
  });

  it("只装了一部分（手动删过某一条）：status 只报还在的，install 补齐", async () => {
    const repo = await makeRepo();
    await hooksJson(repo, "install");
    const settings = readSettings(repo);
    delete settings.hooks.Stop;
    fs.writeFileSync(settingsPathOf(repo), JSON.stringify(settings));
    const partial = await hooksJson(repo, "status");
    expect(partial.hooks.stop).toBeNull();
    expect(partial.hooks["pre-tool-use"]).not.toBeNull();
    const fixed = await hooksJson(repo, "install");
    expect(fixed.action).toBe("updated");
    expect(fixed.hooks.stop).not.toBeNull();
  });

  it("从子目录跑也写到仓库根的 .claude/settings.local.json", async () => {
    const repo = await makeRepo();
    fs.mkdirSync(path.join(repo, "packages", "app"), { recursive: true });
    const report = await hooksJson(path.join(repo, "packages", "app"), "install");
    expect(report.path).toBe(settingsPathOf(repo));
    expect(fs.existsSync(path.join(repo, "packages", "app", ".claude"))).toBe(false);
  });

  it("从 worktree 里跑：写的是主 checkout 的 settings.local.json，worktree 里不生成 .claude", async () => {
    const { repo, worktree } = await makeRepoWithWorktree();
    const report = await hooksJson(worktree, "install");
    expect(report.path).toBe(settingsPathOf(repo));
    expect(report.action).toBe("created");
    expect(fs.existsSync(path.join(worktree, ".claude"))).toBe(false);
    expect((await hooksJson(worktree, "status")).hooks).toStrictEqual(report.hooks);
    expect((await hooksJson(repo, "status")).hooks).toStrictEqual(report.hooks);
    expect((await hooksJson(worktree, "uninstall")).action).toBe("removed");
  });
});

describe("taskfold hooks：不是 JSON 对象的 settings.local.json", () => {
  const BAD_CONTENTS: Array<[string, string]> = [
    ["数组", "[1]"],
    ["语法错误", '{"hooks": '],
    ["字符串", '"just text"'],
    ["null", "null"],
    ["数字", "42\n"],
    ["空文件", ""],
  ];

  for (const [label, content] of BAD_CONTENTS) {
    it(`${label}：install / uninstall / status 都 REJECTED（退出 8），文件字节不变`, async () => {
      const repo = await makeRepo();
      const file = settingsPathOf(repo);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
      for (const sub of ["install", "uninstall", "status"]) {
        const result = await runCliProcess(bundle, ["hooks", sub, "--json"], { cwd: repo });
        expect(result.code, `${sub}: ${result.stderr}`).toBe(TASKFOLD_CLI_EXIT_CODES.REJECTED);
        expect(result.stdout, sub).toBe("");
        const error = parseError(result.stderr);
        expect(error.code).toBe("REJECTED");
        expect(error.message).toContain("is not a JSON object");
        expect(error.message).toContain("nothing was changed");
        expect(error.details).toStrictEqual({ path: file });
        expect(fs.readFileSync(file, "utf8"), sub).toBe(content);
      }
      expect(fs.readdirSync(path.dirname(file))).toStrictEqual(["settings.local.json"]);
    });
  }
});

describe("taskfold hooks：前置条件", () => {
  it("没 init 的仓库：install / uninstall / status 都是 NOT_INITIALIZED（退出 3），不生成 .claude", async () => {
    const repo = await makeRepo({ init: false });
    for (const sub of ["install", "uninstall", "status"]) {
      const result = await runCliProcess(bundle, ["hooks", sub, "--json"], { cwd: repo });
      expect(result.code, sub).toBe(TASKFOLD_CLI_EXIT_CODES.NOT_INITIALIZED);
      expect(result.stdout, sub).toBe("");
      const error = parseError(result.stderr);
      expect(error.code).toBe("NOT_INITIALIZED");
      expect(error.message).toContain("taskfold init");
    }
    expect(fs.existsSync(path.join(repo, ".claude"))).toBe(false);
  });

  it("进程内 runCli 不传 entryScript：hooks install 是 REJECTED，什么都不写；传了就能装", async () => {
    const repo = await makeRepo();
    const run = async (entryScript?: string) => {
      let stdout = "";
      let stderr = "";
      const code = await runCli({
        argv: ["hooks", "install", "--json"],
        cwd: repo,
        env: process.env,
        stdout: { write: (chunk: string) => (stdout += chunk) },
        stderr: { write: (chunk: string) => (stderr += chunk) },
        ...(entryScript ? { entryScript } : {}),
      });
      return { code, stdout, stderr };
    };
    const rejected = await run();
    expect(rejected.code).toBe(TASKFOLD_CLI_EXIT_CODES.REJECTED);
    expect(rejected.stdout).toBe("");
    const error = parseError(rejected.stderr);
    expect(error.code).toBe("REJECTED");
    expect(error.message).toContain("hooks install must run from the taskfold executable");
    expect(fs.existsSync(path.join(repo, ".claude"))).toBe(false);

    const accepted = await run(bundle);
    expect(accepted.code, accepted.stderr).toBe(0);
    const report = JSON.parse(accepted.stdout) as Json;
    expect(report.action).toBe("created");
    expect(report.hooks.stop).toContain(bundle);
  });

  it("hooks 组以外的命令仍然严格：未知选项是 INVALID_ARGUMENT（退出 2）", async () => {
    const repo = await makeRepo();
    const result = await runCliProcess(bundle, ["hooks", "install", "--bogus"], { cwd: repo });
    expect(result.code).toBe(TASKFOLD_CLI_EXIT_CODES.INVALID_ARGUMENT);
    expect(parseError(result.stderr).code).toBe("INVALID_ARGUMENT");
    expect(fs.existsSync(path.join(repo, ".claude"))).toBe(false);
  });
});

describe("settings 里写下的命令", () => {
  it("能被 sh -c 原样执行：pre-tool-use 拦卡片文件（退出 2），放行普通代码", async () => {
    const repo = await makeRepo();
    const { card } = await runJson(bundle, ["create", "Guarded card"], { cwd: repo });
    const report = await hooksJson(repo, "install");
    const cardFile = cardFilePath(repo, card.id);
    const blocked = await runShell(report.hooks["pre-tool-use"], {
      cwd: repo,
      input: JSON.stringify(preToolUse(repo, "Edit", { file_path: cardFile, old_string: "a", new_string: "b" })),
    });
    expect(blocked.code).toBe(2);
    expect(blocked.stdout).toBe("");
    expect(blocked.stderr).toContain(`taskfold update ${card.displayId}`);
    const allowed = await runShell(report.hooks["pre-tool-use"], {
      cwd: repo,
      input: JSON.stringify(preToolUse(repo, "Write", { file_path: path.join(repo, "src", "a.ts"), content: "x" })),
    });
    expectSilentSuccess(allowed);
  });

  it("bundle 路径含空格与单引号、--agent 含空格与单引号时转义正确：三条命令都能被 sh 执行，卸载也认得", async () => {
    const repo = await makeRepo();
    const agent = "dev's bot";
    await runJson(bundle, ["create", "Assigned", "--agent", agent], { cwd: repo });
    const oddDir = path.join(makeTempDir("taskfold-cli-hooks-quote-"), "it's a dir");
    fs.mkdirSync(oddDir);
    const copy = path.join(oddDir, "taskfold.js");
    fs.copyFileSync(bundle, copy);

    const install = await runCliProcess(copy, ["hooks", "install", "--agent", agent, "--json"], { cwd: repo });
    expect(install.code, install.stderr).toBe(0);
    const report = JSON.parse(install.stdout) as Json;
    expect(report.hooks.stop).toContain(`'${oddDir.replace(/'/g, `'\\''`)}/taskfold.js'`);
    expect(report.hooks["session-start"].endsWith(` --agent 'dev'\\''s bot'`)).toBe(true);

    const start = await runShell(report.hooks["session-start"], { cwd: repo, input: JSON.stringify(sessionStartEvent(repo)) });
    expect(start.code, start.stderr).toBe(0);
    expect(start.stdout).toContain(`(agent: ${agent})`);
    expect(start.stdout).toContain("Assigned to you");
    const stop = await runShell(report.hooks.stop, { cwd: repo, input: JSON.stringify(stopEvent(repo)) });
    expectSilentSuccess(stop);
    const pre = await runShell(report.hooks["pre-tool-use"], {
      cwd: repo,
      input: JSON.stringify(preToolUse(repo, "Write", { file_path: path.join(repo, ".taskfold", "config.yml"), content: "x" })),
    });
    expect(pre.code).toBe(2);
    expect(pre.stderr).toContain("taskfold statuses");

    // 带引号的命令也认得出来：status 报告三条都在，从原 bundle 重装原地换掉、不留旧路径，uninstall 摘得干净。
    expect((await hooksJson(repo, "status")).hooks).toStrictEqual(report.hooks);
    const reinstall = await hooksJson(repo, "install", "--agent", agent);
    expect(reinstall.action).toBe("updated");
    expect(JSON.stringify(readSettings(repo))).not.toContain("it's a dir");
    expect(readSettings(repo).hooks.SessionStart).toHaveLength(1);
    const removed = await hooksJson(repo, "uninstall");
    expect(removed.action).toBe("removed");
    expect(readSettings(repo)).toStrictEqual({});
  });
});

// ---------------------------------------------------------------------------
// taskfold hook pre-tool-use
// ---------------------------------------------------------------------------

describe("taskfold hook pre-tool-use", () => {
  it("Edit 卡片文件：退出 2，stdout 为空，stderr 一行原因，含 update / submit 的 CLI 命令", async () => {
    const repo = await makeRepo();
    const { card } = await runJson(bundle, ["create", "Guarded card"], { cwd: repo });
    const cardFile = cardFilePath(repo, card.id);
    const result = await runHook("pre-tool-use", preToolUse(repo, "Edit", { file_path: cardFile, old_string: "a", new_string: "b" }), {
      cwd: repo,
    });
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr.trimEnd().split("\n")).toHaveLength(1);
    expect(result.stderr).toContain(`don't edit .taskfold/cards/${path.basename(cardFile)} directly`);
    expect(result.stderr).toContain(`taskfold update ${card.displayId} --append-notes`);
    expect(result.stderr).toContain(`taskfold submit ${card.displayId} --evidence`);
    // 拦截没有动文件。
    expect(fs.readFileSync(cardFile, "utf8")).toContain(`"uuid": "${card.id}"`);
  });

  it("MultiEdit / Write 同样拦；cards 下的新文件提示 taskfold create；config.yml 提示 taskfold statuses", async () => {
    const repo = await makeRepo();
    const { card } = await runJson(bundle, ["create", "Guarded card"], { cwd: repo });
    const cardFile = cardFilePath(repo, card.id);
    const multi = await runHook("pre-tool-use", preToolUse(repo, "MultiEdit", { file_path: cardFile, edits: [] }), { cwd: repo });
    expect(multi.code).toBe(2);
    expect(multi.stderr).toContain(`taskfold update ${card.displayId}`);

    const created = await runHook(
      "pre-tool-use",
      preToolUse(repo, "Write", { file_path: path.join(repo, ".taskfold", "cards", "card-99 - Sneaky.md"), content: "x" }),
      { cwd: repo },
    );
    expect(created.code).toBe(2);
    expect(created.stdout).toBe("");
    expect(created.stderr).toContain("taskfold create");

    const config = await runHook(
      "pre-tool-use",
      preToolUse(repo, "Write", { file_path: path.join(repo, ".taskfold", "config.yml"), content: "x" }),
      { cwd: repo },
    );
    expect(config.code).toBe(2);
    expect(config.stderr).toContain("taskfold statuses");
  });

  it("放行：普通代码、documents 下的文档正文、.taskfold/.gitignore，退出 0 且 stdout / stderr 都为空", async () => {
    const repo = await makeRepo();
    for (const file of [
      path.join(repo, "src", "a.ts"),
      path.join(repo, ".taskfold", "documents", "需求", "01-新需求.md"),
      path.join(repo, ".taskfold", ".gitignore"),
    ]) {
      const result = await runHook("pre-tool-use", preToolUse(repo, "Write", { file_path: file, content: "x" }), { cwd: repo });
      expectSilentSuccess(result);
    }
  });

  it("NotebookEdit 看 notebook_path：卡片目录下的拦，普通 notebook 放行", async () => {
    const repo = await makeRepo();
    const blocked = await runHook(
      "pre-tool-use",
      preToolUse(repo, "NotebookEdit", { notebook_path: path.join(repo, ".taskfold", "cards", "scratch.ipynb"), new_source: "x" }),
      { cwd: repo },
    );
    expect(blocked.code).toBe(2);
    expect(blocked.stdout).toBe("");
    expect(blocked.stderr).toContain("taskfold create");
    const allowed = await runHook(
      "pre-tool-use",
      preToolUse(repo, "NotebookEdit", { notebook_path: path.join(repo, "analysis.ipynb"), new_source: "x" }),
      { cwd: repo },
    );
    expectSilentSuccess(allowed);
  });

  it("没有路径的工具调用、空路径、路径不是字符串：放行", async () => {
    const repo = await makeRepo();
    const inputs: Array<[string, Record<string, unknown>]> = [
      ["Edit", {}],
      ["Edit", { file_path: "" }],
      ["Edit", { file_path: 42 }],
      ["Edit", { notebook_path: null }],
    ];
    for (const [tool, toolInput] of inputs) {
      expectSilentSuccess(await runHook("pre-tool-use", preToolUse(repo, tool, toolInput), { cwd: repo }));
    }
    expectSilentSuccess(await runHook("pre-tool-use", { session_id: "s1", cwd: repo, tool_name: "Edit" }, { cwd: repo }));
    expectSilentSuccess(await runHook("pre-tool-use", { session_id: "s1", cwd: repo, tool_name: "Edit", tool_input: "text" }, { cwd: repo }));
  });

  it("相对路径按事件里的 cwd 解析；事件没给 cwd 时按进程的当前目录", async () => {
    const repo = await makeRepo();
    const elsewhere = makeTempDir("taskfold-cli-hooks-elsewhere-");
    const relative = ".taskfold/cards/card-5 - Relative.md";
    const viaEventCwd = await runHook("pre-tool-use", preToolUse(repo, "Write", { file_path: relative, content: "x" }), { cwd: elsewhere });
    expect(viaEventCwd.code).toBe(2);
    const viaProcessCwd = await runHook(
      "pre-tool-use",
      { session_id: "s1", tool_name: "Write", tool_input: { file_path: relative, content: "x" } },
      { cwd: repo },
    );
    expect(viaProcessCwd.code).toBe(2);
    // 进程在别处、事件也没给 cwd：相对路径落在别处，放行。
    const lost = await runHook(
      "pre-tool-use",
      { session_id: "s1", tool_name: "Write", tool_input: { file_path: relative, content: "x" } },
      { cwd: elsewhere },
    );
    expectSilentSuccess(lost);
  });

  it("不是 Taskfold 数据目录（没有 config.yml 的 .taskfold）：放行", async () => {
    const repo = await makeRepo({ init: false });
    fs.mkdirSync(path.join(repo, ".taskfold", "cards"), { recursive: true });
    const result = await runHook(
      "pre-tool-use",
      preToolUse(repo, "Write", { file_path: path.join(repo, ".taskfold", "cards", "card-1 - x.md"), content: "x" }),
      { cwd: repo },
    );
    expectSilentSuccess(result);
  });

  it("worktree 里 .taskfold 的副本同样被拦；worktree 里的普通代码放行", async () => {
    const { worktree } = await makeRepoWithWorktree();
    const copy = path.join(worktree, ".taskfold", "cards");
    const cardFile = path.join(copy, fs.readdirSync(copy)[0]!);
    const blocked = await runHook("pre-tool-use", preToolUse(worktree, "Edit", { file_path: cardFile }), { cwd: worktree });
    expect(blocked.code).toBe(2);
    expect(blocked.stdout).toBe("");
    expect(blocked.stderr).toContain("taskfold update card-1");
    expectSilentSuccess(await runHook("pre-tool-use", preToolUse(worktree, "Write", { file_path: path.join(worktree, "a.ts") }), { cwd: worktree }));
  });

  it("stdin 不是 JSON、是空的、或是 JSON 但不是对象：一律放行（退出 0，无输出）", async () => {
    const repo = await makeRepo();
    for (const raw of ["", "not json at all", "{broken", "[]", '"a string"', "42", "null", "true"]) {
      const result = await runHook("pre-tool-use", undefined, { cwd: repo, raw });
      expect(result.code, JSON.stringify(raw)).toBe(0);
      expect(result.stdout, JSON.stringify(raw)).toBe("");
      expect(result.stderr, JSON.stringify(raw)).toBe("");
    }
  });

  it("未知选项与多余参数不会变成退出码 2；真要拦时仍是 2", async () => {
    const repo = await makeRepo();
    const benign = preToolUse(repo, "Write", { file_path: path.join(repo, "src", "a.ts"), content: "x" });
    for (const args of [["--weird"], ["--weird=1", "extra", "--another", "x"], ["-z"]]) {
      const result = await runHook("pre-tool-use", benign, { cwd: repo, args });
      expect(result.code, args.join(" ")).not.toBe(2);
      expectSilentSuccess(result);
    }
    const blocked = await runHook(
      "pre-tool-use",
      preToolUse(repo, "Write", { file_path: path.join(repo, ".taskfold", "cards", "card-3 - x.md"), content: "x" }),
      { cwd: repo, args: ["--weird"] },
    );
    expect(blocked.code).toBe(2);
  });

  it("运行时目录坏了（.runtime/hooks 是个文件）也不影响判断：放行与拦截照常", async () => {
    const repo = await makeRepo();
    fs.mkdirSync(path.join(repo, ".taskfold", ".runtime"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".taskfold", ".runtime", "hooks"), "not a directory");
    expectSilentSuccess(
      await runHook("pre-tool-use", preToolUse(repo, "Write", { file_path: path.join(repo, "a.ts") }), { cwd: repo }),
    );
    const blocked = await runHook(
      "pre-tool-use",
      preToolUse(repo, "Write", { file_path: path.join(repo, ".taskfold", ".runtime", "changes.log") }),
      { cwd: repo },
    );
    expect(blocked.code).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// taskfold hook session-start
// ---------------------------------------------------------------------------

describe("taskfold hook session-start", () => {
  it("输出一行说明 + `Taskfold brief:` 摘要，并在 .runtime/hooks 记下会话起点", async () => {
    const repo = await makeRepo();
    await runJson(bundle, ["create", "Alpha"], { cwd: repo });
    await runJson(bundle, ["create", "Beta", "--status", "running"], { cwd: repo });
    const result = await runHook("session-start", sessionStartEvent(repo, "sess-A"), { cwd: repo });
    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
    const lines = result.stdout.trimEnd().split("\n");
    expect(lines[0]).toMatch(/^This repository tracks its tasks with Taskfold \(\.taskfold\/\)\./);
    expect(lines[0]).toContain("only through the CLI");
    expect(lines[0]).toContain("Direct edits of the files Taskfold manages");
    expect(lines[0]).toContain("document bodies under .taskfold/documents/ stay editable.");
    expect(lines[1]).toMatch(/^Taskfold brief: 2 card\(s\)/);
    expect(lines.length).toBeLessThanOrEqual(27);
    expect(lines.join("\n")).toContain("card-1  Alpha");
    expect(lines.join("\n")).toContain("card-2  Beta");

    const record = JSON.parse(fs.readFileSync(path.join(repo, ".taskfold", ".runtime", "hooks", "sess-A.json"), "utf8")) as Json;
    expect(record).toMatchObject({ version: 1, head: git(repo, "rev-parse", "HEAD").trim() });
    expect(typeof record.startedAt).toBe("number");
    expect(typeof record.changesLogSize).toBe("number");
    expect(typeof record.fingerprint).toBe("string");
    expect(record.remindedAt).toBeUndefined();
  });

  it("没有 session_id 时记成 unknown.json；--agent 传给摘要（出现 `(agent: …)` 与「Assigned to you」）", async () => {
    const repo = await makeRepo();
    await runJson(bundle, ["create", "Mine", "--agent", "claude"], { cwd: repo });
    await runJson(bundle, ["create", "Theirs", "--agent", "someone-else"], { cwd: repo });
    const result = await runHook("session-start", { cwd: repo, hook_event_name: "SessionStart" }, { cwd: repo, args: ["--agent", "claude"] });
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain("(agent: claude)");
    expect(result.stdout).toContain("Assigned to you");
    expect(result.stdout).toContain("Mine");
    expect(result.stdout).not.toContain("Theirs");
    expect(fs.existsSync(path.join(repo, ".taskfold", ".runtime", "hooks", "unknown.json"))).toBe(true);
  });

  it("看板很大时总行数也不超过 27（1 行说明 + 摘要上限 25 行，另留 1 行余量）", async () => {
    const repo = await makeRepo();
    for (let i = 1; i <= 8; i++) {
      await runJson(bundle, ["create", `Running ${i}`, "--status", "running"], { cwd: repo });
    }
    for (let i = 1; i <= 6; i++) {
      await runJson(bundle, ["create", `Blocked ${i}`, "--status", "blocked"], { cwd: repo });
    }
    for (let i = 1; i <= 7; i++) {
      await runJson(bundle, ["create", `Mine ${i}`, "--agent", "claude"], { cwd: repo });
    }
    for (let i = 1; i <= 6; i++) {
      await runJson(bundle, ["create", `Todo ${i}`], { cwd: repo });
    }
    for (const card of ["card-1", "card-2", "card-3", "card-4", "card-5"]) {
      await runCliProcess(bundle, ["ask", card, `Question about ${card}?`], { cwd: repo });
    }
    const result = await runHook("session-start", sessionStartEvent(repo), { cwd: repo, args: ["--agent", "claude"] });
    expect(result.code, result.stderr).toBe(0);
    const lines = result.stdout.trimEnd().split("\n");
    expect(lines.length).toBeGreaterThan(15);
    expect(lines.length).toBeLessThanOrEqual(27);
    expect(lines.some((line) => line.startsWith("Taskfold brief: 27 card(s)"))).toBe(true);
  });

  it("taskfold 在 PATH 上：说明里写 `taskfold`，不带 bundle 路径", async () => {
    const repo = await makeRepo();
    const fakeBin = makeTempDir("taskfold-cli-hooks-bin-");
    fs.writeFileSync(path.join(fakeBin, "taskfold"), "#!/bin/sh\n", { mode: 0o755 });
    const result = await runHook("session-start", sessionStartEvent(repo), {
      cwd: repo,
      env: { ...process.env, PATH: `${fakeBin}${path.delimiter}${process.env.PATH ?? ""}` },
    });
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout.split("\n")[0]).toContain("(`taskfold`; `taskfold instructions` has the full guide)");
    expect(result.stdout).not.toContain(bundle);
  });

  // 这台机器的 /usr/bin、/bin 里若恰好有 taskfold，就造不出「不在 PATH 上」，跳过。
  const BARE_ENV: NodeJS.ProcessEnv = { ...process.env, PATH: ["/usr/bin", "/bin"].join(path.delimiter) };
  it.skipIf(taskfoldOnPath(BARE_ENV))("taskfold 不在 PATH 上：说明里写 `node <bundle 绝对路径>`", async () => {
    const repo = await makeRepo();
    const result = await runHook("session-start", sessionStartEvent(repo), { cwd: repo, env: BARE_ENV });
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout.split("\n")[0]).toContain(`(\`node ${bundle}\`; \`node ${bundle} instructions\` has the full guide)`);
  });

  it("不在 Taskfold 仓库里（只 git init）：无输出、退出 0，不创建 .taskfold", async () => {
    const repo = await makeRepo({ init: false });
    expectSilentSuccess(await runHook("session-start", sessionStartEvent(repo), { cwd: repo }));
    expect(fs.existsSync(path.join(repo, ".taskfold"))).toBe(false);
  });

  it("worktree 里开会话：会话记录与摘要都来自主 checkout 的 .taskfold", async () => {
    const { repo, worktree } = await makeRepoWithWorktree();
    const result = await runHook("session-start", sessionStartEvent(worktree, "wt-1"), { cwd: worktree });
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain("Taskfold brief: 1 card(s)");
    expect(fs.existsSync(path.join(repo, ".taskfold", ".runtime", "hooks", "wt-1.json"))).toBe(true);
    expect(fs.existsSync(path.join(worktree, ".taskfold", ".runtime", "hooks", "wt-1.json"))).toBe(false);
  });

  it("内部出错（.runtime/hooks 是个文件）：退出 1，stderr 一行 `taskfold hook: …`，stdout 为空——不会被当成拦截", async () => {
    const repo = await makeRepo();
    fs.mkdirSync(path.join(repo, ".taskfold", ".runtime"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".taskfold", ".runtime", "hooks"), "not a directory");
    const result = await runHook("session-start", sessionStartEvent(repo), { cwd: repo });
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/^taskfold hook: .+\n$/);
    expect(result.stderr.trimEnd().split("\n")).toHaveLength(1);
  });

  it("未知选项不会变成退出码 2", async () => {
    const repo = await makeRepo();
    const result = await runHook("session-start", sessionStartEvent(repo), { cwd: repo, args: ["--weird", "extra"] });
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain("Taskfold brief:");
  });

  it("stdin 不是 JSON：退出 0 无输出，也不记会话", async () => {
    const repo = await makeRepo();
    const result = await runHook("session-start", undefined, { cwd: repo, raw: "garbage" });
    expectSilentSuccess(result);
    expect(fs.existsSync(path.join(repo, ".taskfold", ".runtime", "hooks"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// taskfold hook stop
// ---------------------------------------------------------------------------

describe("taskfold hook stop", () => {
  async function startedRepo(sessionId = "s1"): Promise<string> {
    const repo = await makeRepo();
    await runJson(bundle, ["create", "First card"], { cwd: repo });
    const start = await runHook("session-start", sessionStartEvent(repo, sessionId), { cwd: repo });
    expect(start.code, start.stderr).toBe(0);
    return repo;
  }

  it("改了文件却没写卡：第一次输出一行 decision block JSON（退出 0），第二次无输出", async () => {
    const repo = await startedRepo();
    fs.writeFileSync(path.join(repo, "a.ts"), "x");
    const first = await runHook("stop", stopEvent(repo), { cwd: repo });
    expect(first.code, first.stderr).toBe(0);
    expect(first.stderr).toBe("");
    expect(first.stdout.endsWith("\n")).toBe(true);
    expect(first.stdout.trimEnd().split("\n")).toHaveLength(1);
    const payload = JSON.parse(first.stdout) as Json;
    expect(Object.keys(payload).toSorted()).toStrictEqual(["decision", "reason"]);
    expect(payload.decision).toBe("block");
    expect(payload.reason).toContain("changed 1 file(s)");
    expect(payload.reason).toContain("taskfold update <card> --append-notes");
    expect(payload.reason).toContain("taskfold submit <card> --evidence");

    expectSilentSuccess(await runHook("stop", stopEvent(repo), { cwd: repo }));
    fs.writeFileSync(path.join(repo, "b.ts"), "y");
    expectSilentSuccess(await runHook("stop", stopEvent(repo), { cwd: repo }));
  });

  it("同一会话 resume / compact 再次触发 SessionStart：保留最初的起点与已提醒标记，不会再提醒一次", async () => {
    const repo = await startedRepo();
    fs.writeFileSync(path.join(repo, "a.ts"), "x");
    expect((JSON.parse((await runHook("stop", stopEvent(repo), { cwd: repo })).stdout) as Json).decision).toBe("block");
    const resumed = await runHook("session-start", sessionStartEvent(repo, "s1", "compact"), { cwd: repo });
    expect(resumed.code, resumed.stderr).toBe(0);
    expect(resumed.stdout).toContain("Taskfold brief:");
    fs.writeFileSync(path.join(repo, "b.ts"), "y");
    expectSilentSuccess(await runHook("stop", stopEvent(repo), { cwd: repo }));
  });

  it("stop_hook_active 为 true：无输出，也不占用提醒名额；之后正常的 Stop 仍会提醒", async () => {
    const repo = await startedRepo();
    fs.writeFileSync(path.join(repo, "a.ts"), "x");
    expectSilentSuccess(await runHook("stop", stopEvent(repo, "s1", { stop_hook_active: true }), { cwd: repo }));
    const later = await runHook("stop", stopEvent(repo), { cwd: repo });
    expect(later.code).toBe(0);
    expect((JSON.parse(later.stdout) as Json).decision).toBe("block");
  });

  it("会话期间用 CLI 写过卡（changes.log 增长）：不提醒", async () => {
    const repo = await startedRepo();
    fs.writeFileSync(path.join(repo, "a.ts"), "x");
    const update = await runCliProcess(bundle, ["update", "card-1", "--append-notes", "implemented a.ts", "--json"], { cwd: repo });
    expect(update.code, update.stderr).toBe(0);
    expectSilentSuccess(await runHook("stop", stopEvent(repo), { cwd: repo }));
  });

  it("没改任何文件：不提醒", async () => {
    const repo = await startedRepo();
    expectSilentSuccess(await runHook("stop", stopEvent(repo), { cwd: repo }));
  });

  it("只改了 .taskfold 下的文件（比如手写文档正文）：不算改动", async () => {
    const repo = await startedRepo();
    fs.mkdirSync(path.join(repo, ".taskfold", "documents", "需求"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".taskfold", "documents", "需求", "01-x.md"), "doc");
    expectSilentSuccess(await runHook("stop", stopEvent(repo), { cwd: repo }));
  });

  it("只有新提交、工作区干净：也提醒，文字说 made commits", async () => {
    const repo = await startedRepo();
    git(repo, "commit", "--allow-empty", "-m", "did something");
    const result = await runHook("stop", stopEvent(repo), { cwd: repo });
    expect(result.code, result.stderr).toBe(0);
    const payload = JSON.parse(result.stdout) as Json;
    expect(payload.decision).toBe("block");
    expect(payload.reason).toContain("this session made commits but did not update any card");
  });

  it("没有 session-start 记录（会话中途才装的 hook）：这一回合补记起点、不提醒；之后的改动才提醒", async () => {
    const repo = await makeRepo();
    await runJson(bundle, ["create", "First card"], { cwd: repo });
    fs.writeFileSync(path.join(repo, "before.ts"), "x");
    expectSilentSuccess(await runHook("stop", stopEvent(repo, "late"), { cwd: repo }));
    expect(fs.existsSync(path.join(repo, ".taskfold", ".runtime", "hooks", "late.json"))).toBe(true);
    expectSilentSuccess(await runHook("stop", stopEvent(repo, "late"), { cwd: repo }));
    fs.writeFileSync(path.join(repo, "after.ts"), "y");
    const result = await runHook("stop", stopEvent(repo, "late"), { cwd: repo });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).reason).toContain("changed 2 file(s)");
  });

  it("不同会话各提醒各的", async () => {
    const repo = await startedRepo("s1");
    await runHook("session-start", sessionStartEvent(repo, "s2"), { cwd: repo });
    fs.writeFileSync(path.join(repo, "a.ts"), "x");
    expect((JSON.parse((await runHook("stop", stopEvent(repo, "s1"), { cwd: repo })).stdout) as Json).decision).toBe("block");
    expectSilentSuccess(await runHook("stop", stopEvent(repo, "s1"), { cwd: repo }));
    expect((JSON.parse((await runHook("stop", stopEvent(repo, "s2"), { cwd: repo })).stdout) as Json).decision).toBe("block");
  });

  it("不在 Taskfold 仓库里：无输出、退出 0", async () => {
    const repo = await makeRepo({ init: false });
    fs.writeFileSync(path.join(repo, "a.ts"), "x");
    expectSilentSuccess(await runHook("stop", stopEvent(repo), { cwd: repo }));
    expect(fs.existsSync(path.join(repo, ".taskfold"))).toBe(false);
  });

  it("stdin 不是 JSON：退出 0 无输出", async () => {
    const repo = await startedRepo();
    fs.writeFileSync(path.join(repo, "a.ts"), "x");
    expectSilentSuccess(await runHook("stop", undefined, { cwd: repo, raw: "nope" }));
    // 坏输入没有消耗提醒名额。
    expect((JSON.parse((await runHook("stop", stopEvent(repo), { cwd: repo })).stdout) as Json).decision).toBe("block");
  });

  it("未知选项不会变成退出码 2", async () => {
    const repo = await startedRepo();
    const result = await runHook("stop", stopEvent(repo), { cwd: repo, args: ["--weird", "extra"] });
    expectSilentSuccess(result);
  });

  it("内部出错（.runtime/hooks 是个文件）：退出 1，stderr 一行 `taskfold hook: …`，stdout 为空", async () => {
    const repo = await makeRepo();
    fs.mkdirSync(path.join(repo, ".taskfold", ".runtime"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".taskfold", ".runtime", "hooks"), "not a directory");
    const result = await runHook("stop", stopEvent(repo), { cwd: repo });
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/^taskfold hook: .+\n$/);
    expect(result.stderr.trimEnd().split("\n")).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// --help：hook 是隐藏命令
// ---------------------------------------------------------------------------

describe("taskfold --help", () => {
  const commandNames = (help: string): string[] => {
    const section = help.split("\nCommands:\n")[1] ?? "";
    return section
      .split("\n")
      .filter((line) => /^ {2}[a-z]/.test(line))
      .map((line) => line.trim().split(/[\s[<]/)[0]!);
  };

  it("列出 hooks，不列出隐藏的 hook；hook 本身仍可调用，--help 能看到三个事件", async () => {
    const repo = await makeRepo();
    const help = await runCliProcess(bundle, ["--help"], { cwd: repo });
    expect(help.code).toBe(0);
    const names = commandNames(help.stdout);
    expect(names).toContain("hooks");
    expect(names).not.toContain("hook");
    expect(help.stdout).not.toMatch(/^ {2}hook\b/m);

    const hooksHelp = await runCliProcess(bundle, ["hooks", "--help"], { cwd: repo });
    expect(hooksHelp.code).toBe(0);
    expect(commandNames(hooksHelp.stdout)).toStrictEqual(expect.arrayContaining(["install", "uninstall", "status"]));

    const hookHelp = await runCliProcess(bundle, ["hook", "--help"], { cwd: repo });
    expect(hookHelp.code).toBe(0);
    expect(commandNames(hookHelp.stdout)).toStrictEqual(expect.arrayContaining([...EVENTS]));
  });
});
