// card-86：Claude Code hook 的纯函数部分（packages/cli/src/hooks.ts）。
//
// - 合并 / 摘除 settings.local.json 里的 hook 配置：只动自己的 handler，别人的配置原样保留；
// - checkTaskfoldWrite：PreToolUse 拦哪些 `.taskfold/` 下的路径、放行哪些；
// - startSession / stopReminder：会话起点记录与「改了代码却没写卡」的提醒，真实 git 仓库 + 真实 CLI 写卡。
//
// 子进程层面的 `taskfold hooks ...` / `taskfold hook ...` 在 test/cli-hooks.test.ts。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCli } from "@taskfold/cli/cli.js";
import { TASKFOLD_CLI_EXIT_CODES } from "@taskfold/cli/errors.js";
import {
  checkTaskfoldWrite,
  extractPreToolUsePaths,
  HOOK_TARGETS,
  installedTaskfoldHooks,
  isTaskfoldHookCommand,
  mergeTaskfoldHooks,
  readSessionRecord,
  removeTaskfoldHooks,
  startSession,
  stopReminder,
  taskfoldHookCommands,
  taskfoldOnPath,
  workTreeSnapshot,
} from "@taskfold/cli/hooks.js";
import { buildCliBundle, cleanupTempDirs, makeTempDir, makeTempGitRepo, runCliProcess } from "./helpers/cli-harness.js";

let bundle: string;

// 让 git 不读本机的全局 / 系统配置（全局 ignore 会让 `git status` 的结果因机器而异）。
const GIT_ISOLATION: Record<string, string> = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const savedEnv: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const key of ["XDG_CONFIG_HOME", ...Object.keys(GIT_ISOLATION)]) {
    savedEnv[key] = process.env[key];
  }
  Object.assign(process.env, GIT_ISOLATION, { XDG_CONFIG_HOME: makeTempDir("taskfold-hooks-xdg-") });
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

const NODE = "/usr/bin/node";
const SCRIPT = "/opt/taskfold/taskfold.js";
const commandsA = taskfoldHookCommands({ node: NODE, script: SCRIPT });
const commandsB = taskfoldHookCommands({ node: "/usr/local/bin/node", script: "/home/me/tf/dist/taskfold.js" });

const OTHER_PRE_TOOL_USE_GROUP = { matcher: "Bash", hooks: [{ type: "command", command: "echo other-pre" }] };

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function countOccurrences(settings: unknown, needle: string): number {
  return JSON.stringify(settings).split(needle).length - 1;
}

// ---------------------------------------------------------------------------
// 命令生成与识别
// ---------------------------------------------------------------------------

describe("taskfoldHookCommands / isTaskfoldHookCommand", () => {
  it("命令是 <node> <脚本> hook <事件>，路径都是绝对路径，只有 session-start 带 --agent", () => {
    expect(commandsA).toStrictEqual({
      "pre-tool-use": `${NODE} ${SCRIPT} hook pre-tool-use`,
      "session-start": `${NODE} ${SCRIPT} hook session-start`,
      stop: `${NODE} ${SCRIPT} hook stop`,
    });
    const withAgent = taskfoldHookCommands({ node: NODE, script: SCRIPT }, { agent: "claude" });
    expect(withAgent["session-start"]).toBe(`${NODE} ${SCRIPT} hook session-start --agent claude`);
    expect(withAgent["pre-tool-use"]).toBe(commandsA["pre-tool-use"]);
    expect(withAgent.stop).toBe(commandsA.stop);
  });

  it("路径含空格、单引号、$、双引号、反引号时按 POSIX 单引号转义，交给 sh 解析回原样", () => {
    const node = "/home/a b/it's/node";
    const script = '/opt/my dir/$HOME/`x`/"q"/taskfold.js';
    const agent = "dev bot";
    const commands = taskfoldHookCommands({ node, script }, { agent });
    expect(commands.stop).toBe(`'/home/a b/it'\\''s/node' '/opt/my dir/$HOME/\`x\`/"q"/taskfold.js' hook stop`);
    for (const [event, command] of Object.entries(commands)) {
      // `for a in <命令>` 只做分词，不会执行任何东西；打印出来的就是 shell 眼里的各个参数。
      const words = execFileSync("sh", ["-c", `for a in ${command}; do printf '%s\\n' "$a"; done`], { encoding: "utf8" })
        .trimEnd()
        .split("\n");
      const expected = [node, script, "hook", event];
      if (event === "session-start") {
        expected.push("--agent", agent);
      }
      expect(words, event).toStrictEqual(expected);
      expect(isTaskfoldHookCommand(command), event).toBe(event);
    }
  });

  it("认得自己的命令（含带引号的脚本路径与 --agent），不认别人的命令和非字符串", () => {
    expect(isTaskfoldHookCommand(commandsA["pre-tool-use"])).toBe("pre-tool-use");
    expect(isTaskfoldHookCommand(commandsA["session-start"])).toBe("session-start");
    expect(isTaskfoldHookCommand(commandsA.stop)).toBe("stop");
    expect(isTaskfoldHookCommand(`${NODE} ${SCRIPT} hook session-start --agent claude`)).toBe("session-start");
    expect(isTaskfoldHookCommand("taskfold hook stop")).toBe("stop");
    expect(isTaskfoldHookCommand("echo hello")).toBeUndefined();
    expect(isTaskfoldHookCommand(`${NODE} ${SCRIPT} hook unknown-event`)).toBeUndefined();
    expect(isTaskfoldHookCommand(`${NODE} ${SCRIPT} hooks install`)).toBeUndefined();
    expect(isTaskfoldHookCommand(`${NODE} /opt/lint/other.js hook stop`)).toBeUndefined();
    expect(isTaskfoldHookCommand(undefined)).toBeUndefined();
    expect(isTaskfoldHookCommand(42)).toBeUndefined();
    expect(isTaskfoldHookCommand(null)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// mergeTaskfoldHooks
// ---------------------------------------------------------------------------

describe("mergeTaskfoldHooks", () => {
  it("空设置：写出三个事件，matcher 与 timeout 正确，Stop 没有 matcher 键", () => {
    const { settings, changed } = mergeTaskfoldHooks({}, commandsA);
    expect(changed).toBe(true);
    expect(settings).toStrictEqual({
      hooks: {
        PreToolUse: [
          {
            matcher: "Edit|Write|MultiEdit|NotebookEdit",
            hooks: [{ type: "command", command: commandsA["pre-tool-use"], timeout: 10 }],
          },
        ],
        SessionStart: [
          {
            matcher: "startup|resume|clear|compact",
            hooks: [{ type: "command", command: commandsA["session-start"], timeout: 15 }],
          },
        ],
        Stop: [{ hooks: [{ type: "command", command: commandsA.stop, timeout: 15 }] }],
      },
    });
  });

  it("保留已有的 hooks 与其他顶层键，只追加自己的分组；入参不被修改", () => {
    const original: Json = {
      permissions: { allow: ["Bash(ls:*)"] },
      env: { FOO: "1" },
      hooks: {
        PreToolUse: [OTHER_PRE_TOOL_USE_GROUP],
        PostToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "echo other-post" }] }],
        Notification: [{ hooks: [{ type: "command", command: "echo ping" }] }],
      },
    };
    const snapshot = clone(original);
    const { settings, changed } = mergeTaskfoldHooks(original, commandsA);
    expect(original).toStrictEqual(snapshot);
    expect(changed).toBe(true);
    const merged = settings as Json;
    expect(merged.permissions).toStrictEqual(snapshot.permissions);
    expect(merged.env).toStrictEqual(snapshot.env);
    expect(merged.hooks.PostToolUse).toStrictEqual(snapshot.hooks.PostToolUse);
    expect(merged.hooks.Notification).toStrictEqual(snapshot.hooks.Notification);
    expect(merged.hooks.PreToolUse).toHaveLength(2);
    expect(merged.hooks.PreToolUse[0]).toStrictEqual(OTHER_PRE_TOOL_USE_GROUP);
    expect(merged.hooks.PreToolUse[1].hooks[0].command).toBe(commandsA["pre-tool-use"]);
    expect(merged.hooks.SessionStart).toHaveLength(1);
    expect(merged.hooks.Stop).toHaveLength(1);
  });

  it("重复 merge：结果不变，changed 为假", () => {
    const first = mergeTaskfoldHooks({ permissions: { allow: [] }, hooks: { PreToolUse: [OTHER_PRE_TOOL_USE_GROUP] } }, commandsA);
    const second = mergeTaskfoldHooks(first.settings, commandsA);
    expect(second.changed).toBe(false);
    expect(second.settings).toStrictEqual(first.settings);
    const third = mergeTaskfoldHooks(second.settings, commandsA);
    expect(third.changed).toBe(false);
  });

  it("命令路径变了：原地替换，不重复追加，别人的分组不受影响", () => {
    const first = mergeTaskfoldHooks({ hooks: { PreToolUse: [OTHER_PRE_TOOL_USE_GROUP] } }, commandsA);
    const second = mergeTaskfoldHooks(first.settings, commandsB);
    expect(second.changed).toBe(true);
    expect(installedTaskfoldHooks(second.settings)).toStrictEqual(commandsB);
    // 旧路径一点都没剩下，每个事件只有一份我们的 handler。
    expect(countOccurrences(second.settings, SCRIPT)).toBe(0);
    for (const event of ["pre-tool-use", "session-start", "stop"]) {
      expect(countOccurrences(second.settings, `hook ${event}"`), event).toBe(1);
    }
    const hooks = (second.settings as Json).hooks;
    expect(hooks.PreToolUse).toHaveLength(2);
    expect(hooks.PreToolUse).toContainEqual(OTHER_PRE_TOOL_USE_GROUP);
    expect(hooks.SessionStart).toHaveLength(1);
    expect(hooks.Stop).toHaveLength(1);
    // 换回去也一样干净。
    const back = mergeTaskfoldHooks(second.settings, commandsA);
    expect(back.changed).toBe(true);
    expect(installedTaskfoldHooks(back.settings)).toStrictEqual(commandsA);
    expect(countOccurrences(back.settings, "hook stop")).toBe(1);
  });

  it("--agent 变化也算更新：session-start 命令被替换，不重复", () => {
    const first = mergeTaskfoldHooks({}, commandsA);
    const withAgent = taskfoldHookCommands({ node: NODE, script: SCRIPT }, { agent: "claude" });
    const second = mergeTaskfoldHooks(first.settings, withAgent);
    expect(second.changed).toBe(true);
    expect(installedTaskfoldHooks(second.settings)["session-start"]).toBe(withAgent["session-start"]);
    expect((second.settings as Json).hooks.SessionStart).toHaveLength(1);
  });

  it("自己与别人的 handler 混在同一个分组里：摘掉自己、保留别人和分组上的其他键，再追加新分组", () => {
    const mixed = {
      hooks: {
        Stop: [
          {
            note: "keep me",
            hooks: [
              { type: "command", command: "echo mine-first" },
              { type: "command", command: commandsA.stop },
            ],
          },
        ],
      },
    };
    const { settings, changed } = mergeTaskfoldHooks(mixed, commandsB);
    expect(changed).toBe(true);
    const stop = (settings as Json).hooks.Stop as Json[];
    expect(stop).toHaveLength(2);
    expect(stop[0]).toStrictEqual({ note: "keep me", hooks: [{ type: "command", command: "echo mine-first" }] });
    expect(stop[1].hooks[0].command).toBe(commandsB.stop);
  });

  it("hooks 里有不认识的结构（非数组的事件、非对象的分组）时原样保留，不报错", () => {
    const odd = { hooks: { Custom: "not-an-array", Stop: [null, "str", { matcher: "x" }] } };
    const { settings } = mergeTaskfoldHooks(odd, commandsA);
    const hooks = (settings as Json).hooks;
    expect(hooks.Custom).toBe("not-an-array");
    expect(hooks.Stop.slice(0, 3)).toStrictEqual([null, "str", { matcher: "x" }]);
    expect(hooks.Stop).toHaveLength(4);
  });
});

// ---------------------------------------------------------------------------
// removeTaskfoldHooks / installedTaskfoldHooks
// ---------------------------------------------------------------------------

describe("removeTaskfoldHooks", () => {
  it("没装过：changed 为假，原样返回同一个对象", () => {
    const settings = { hooks: { PreToolUse: [OTHER_PRE_TOOL_USE_GROUP] }, permissions: {} };
    const result = removeTaskfoldHooks(settings);
    expect(result.changed).toBe(false);
    expect(result.settings).toBe(settings);
    const empty = {};
    expect(removeTaskfoldHooks(empty)).toStrictEqual({ settings: empty, changed: false });
    expect(removeTaskfoldHooks({ hooks: "nope" }).changed).toBe(false);
    expect(removeTaskfoldHooks({ hooks: [] }).changed).toBe(false);
  });

  it("只删自己的：别人的分组还在，空分组 / 空事件被清掉", () => {
    const original = {
      permissions: { allow: ["Bash(ls:*)"] },
      hooks: {
        PreToolUse: [OTHER_PRE_TOOL_USE_GROUP],
        Notification: [{ hooks: [{ type: "command", command: "echo ping" }] }],
      },
    };
    const merged = mergeTaskfoldHooks(original, commandsA).settings;
    const removed = removeTaskfoldHooks(merged);
    expect(removed.changed).toBe(true);
    // 装了再卸，回到原样（SessionStart / Stop 事件整个消失，PreToolUse 只剩别人的）。
    expect(removed.settings).toStrictEqual(original);
    expect(installedTaskfoldHooks(removed.settings)).toStrictEqual({});
  });

  it("设置里只有我们的 hook：卸完 hooks 键也没了，其他键不动", () => {
    const merged = mergeTaskfoldHooks({ permissions: { deny: ["Read(.env)"] } }, commandsA).settings;
    const removed = removeTaskfoldHooks(merged);
    expect(removed.changed).toBe(true);
    expect(removed.settings).toStrictEqual({ permissions: { deny: ["Read(.env)"] } });
    expect("hooks" in removed.settings).toBe(false);
  });

  it("混合分组只摘自己的 handler，其余保留；别人原本就空的分组、非数组事件不受影响", () => {
    const settings = {
      hooks: {
        Stop: [
          { hooks: [{ type: "command", command: commandsA.stop }, { type: "command", command: "echo mine" }] },
          { matcher: "empty-on-purpose", hooks: [] },
        ],
        Custom: "not-an-array",
      },
    };
    const removed = removeTaskfoldHooks(settings);
    expect(removed.changed).toBe(true);
    expect(removed.settings).toStrictEqual({
      hooks: {
        Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }, { matcher: "empty-on-purpose", hooks: [] }],
        Custom: "not-an-array",
      },
    });
  });

  it("入参不被修改", () => {
    const merged = mergeTaskfoldHooks({ hooks: { PreToolUse: [OTHER_PRE_TOOL_USE_GROUP] } }, commandsA).settings;
    const snapshot = clone(merged);
    removeTaskfoldHooks(merged);
    expect(merged).toStrictEqual(snapshot);
  });
});

describe("installedTaskfoldHooks", () => {
  it("按命令认出装了哪些事件，不管在哪个事件名下；别人的与坏结构一律忽略", () => {
    expect(installedTaskfoldHooks({})).toStrictEqual({});
    expect(installedTaskfoldHooks({ hooks: "x" })).toStrictEqual({});
    expect(
      installedTaskfoldHooks({
        hooks: {
          PreToolUse: [OTHER_PRE_TOOL_USE_GROUP, null, { hooks: "bad" }, { hooks: [null, 3, { command: 5 }] }],
          Weird: "str",
        },
      }),
    ).toStrictEqual({});
    const merged = mergeTaskfoldHooks({ hooks: { PreToolUse: [OTHER_PRE_TOOL_USE_GROUP] } }, commandsA).settings;
    expect(installedTaskfoldHooks(merged)).toStrictEqual(commandsA);
    // 只装了一部分时只报那一部分。
    expect(
      installedTaskfoldHooks({ hooks: { Stop: [{ hooks: [{ type: "command", command: commandsA.stop }] }] } }),
    ).toStrictEqual({ stop: commandsA.stop });
  });
});

// ---------------------------------------------------------------------------
// checkTaskfoldWrite
// ---------------------------------------------------------------------------

/** 一个带 config.yml 的 `.taskfold/`（不经过 CLI，只放判断需要的文件）。 */
function makeProject(): { root: string; dataDir: string } {
  const root = makeTempDir("taskfold-hooks-write-");
  const dataDir = path.join(root, ".taskfold");
  for (const dir of ["cards", "archive", "milestones", path.join("documents", "需求"), ".runtime", ".locks", path.join("attachments", "abc")]) {
    fs.mkdirSync(path.join(dataDir, dir), { recursive: true });
  }
  fs.writeFileSync(path.join(dataDir, "config.yml"), "format_version: 4\n");
  fs.writeFileSync(path.join(dataDir, "cards", "card-7 - Seven.md"), "body\n");
  fs.writeFileSync(path.join(dataDir, "archive", "card-3 - Old.md"), "body\n");
  fs.mkdirSync(path.join(root, "src"));
  return { root, dataDir };
}

function blockedReason(filePath: string, cwd: string): string {
  const verdict = checkTaskfoldWrite(filePath, cwd);
  expect(verdict, filePath).toMatchObject({ block: true });
  return (verdict as { reason: string }).reason;
}

describe("checkTaskfoldWrite", () => {
  it("cards 下已存在的卡片文件：拦，并给出 update / submit 的 CLI 命令", () => {
    const { root, dataDir } = makeProject();
    const reason = blockedReason(path.join(dataDir, "cards", "card-7 - Seven.md"), root);
    expect(reason).toContain("Taskfold: don't edit .taskfold/cards/card-7 - Seven.md directly");
    expect(reason).toContain("`taskfold update card-7 --append-notes");
    expect(reason).toContain("`taskfold update card-7 --title/--status/...`");
    expect(reason).toContain("`taskfold submit card-7 --evidence");
    expect(reason).not.toContain("taskfold create");
    expect(reason.includes("\n")).toBe(false);
  });

  it("卡片文件名里的 CARD-N 不区分大小写，提示里统一小写", () => {
    const { root, dataDir } = makeProject();
    fs.writeFileSync(path.join(dataDir, "cards", "CARD-12 - Upper.md"), "x");
    expect(blockedReason(path.join(dataDir, "cards", "CARD-12 - Upper.md"), root)).toContain("`taskfold update card-12 ");
  });

  it("archive 下已存在的卡片文件同样拦，提示 update", () => {
    const { root, dataDir } = makeProject();
    expect(blockedReason(path.join(dataDir, "archive", "card-3 - Old.md"), root)).toContain("`taskfold update card-3 ");
  });

  it("cards 下的新文件（Write 想凭空建卡）：拦，提示 taskfold create", () => {
    const { root, dataDir } = makeProject();
    for (const name of ["card-99 - Brand new.md", "notes.md", "sub/dir/x.md"]) {
      const reason = blockedReason(path.join(dataDir, "cards", name), root);
      expect(reason, name).toContain("`taskfold create \"<title>\"`");
      expect(reason, name).not.toContain("taskfold update");
    }
  });

  it("milestones / config.yml / documents 下的 json 登记 / .runtime / .locks / attachments：拦，各给对应命令", () => {
    const { root, dataDir } = makeProject();
    expect(blockedReason(path.join(dataDir, "milestones", "m-1 - Ship.md"), root)).toContain("`taskfold milestone ...`");
    expect(blockedReason(path.join(dataDir, "config.yml"), root)).toContain("managed by Taskfold");
    expect(blockedReason(path.join(dataDir, "documents", "file.abc.json"), root)).toContain("`taskfold docs ...`");
    expect(blockedReason(path.join(dataDir, ".runtime", "changes.log"), root)).toContain("managed by Taskfold");
    expect(blockedReason(path.join(dataDir, ".runtime", "hooks", "s1.json"), root)).toContain("managed by Taskfold");
    expect(blockedReason(path.join(dataDir, ".locks", "global.lock"), root)).toContain("managed by Taskfold");
    expect(blockedReason(path.join(dataDir, "attachments", "abc", "a.png"), root)).toContain("`taskfold attach <card> <file>`");
  });

  it("放行：documents 下的文档正文、.taskfold/.gitignore、其他杂项文件", () => {
    const { root, dataDir } = makeProject();
    for (const rel of [
      path.join("documents", "需求", "01-新需求.md"),
      path.join("documents", "README.md"),
      path.join("documents", "需求", "diagram.json"),
      ".gitignore",
      "notes.txt",
      "config.yml.bak",
    ]) {
      expect(checkTaskfoldWrite(path.join(dataDir, rel), root), rel).toStrictEqual({ block: false });
    }
    // 目录本身（没有 `.taskfold` 之后的部分）不拦。
    expect(checkTaskfoldWrite(dataDir, root)).toStrictEqual({ block: false });
  });

  it("该 .taskfold 目录没有 config.yml（不是 Taskfold 数据目录）：放行", () => {
    const root = makeTempDir("taskfold-hooks-noconfig-");
    fs.mkdirSync(path.join(root, ".taskfold", "cards"), { recursive: true });
    fs.writeFileSync(path.join(root, ".taskfold", "cards", "card-1 - x.md"), "x");
    expect(checkTaskfoldWrite(path.join(root, ".taskfold", "cards", "card-1 - x.md"), root)).toStrictEqual({ block: false });
    expect(checkTaskfoldWrite(path.join(root, ".taskfold", "config.yml"), root)).toStrictEqual({ block: false });
  });

  it("路径里没有 `.taskfold` 段：放行，包括 `.taskfold-backup` 这类只是名字相近的目录", () => {
    const { root } = makeProject();
    fs.mkdirSync(path.join(root, ".taskfold-backup", "cards"), { recursive: true });
    fs.writeFileSync(path.join(root, ".taskfold-backup", "config.yml"), "x");
    expect(checkTaskfoldWrite(path.join(root, "src", "a.ts"), root)).toStrictEqual({ block: false });
    expect(checkTaskfoldWrite("src/a.ts", root)).toStrictEqual({ block: false });
    expect(checkTaskfoldWrite(path.join(root, ".taskfold-backup", "cards", "card-1 - x.md"), root)).toStrictEqual({ block: false });
    expect(checkTaskfoldWrite(path.join(root, "my.taskfold", "cards", "x.md"), root)).toStrictEqual({ block: false });
    expect(checkTaskfoldWrite("/nonexistent/place/x.ts", root)).toStrictEqual({ block: false });
  });

  it("相对路径按 cwd 解析，`..` 先归一化再判断", () => {
    const { root } = makeProject();
    expect(blockedReason(".taskfold/cards/card-7 - Seven.md", root)).toContain("`taskfold update card-7 ");
    expect(blockedReason("../.taskfold/config.yml", path.join(root, "src"))).toContain("managed by Taskfold");
    // 绕一圈再回来的绝对路径同样被认出。
    expect(blockedReason(path.join(root, "src", "..", ".taskfold", "milestones", "m.md"), root)).toContain("`taskfold milestone ...`");
    // 解析后落在 `.taskfold` 之外：放行。
    expect(checkTaskfoldWrite(".taskfold/../src/a.ts", root)).toStrictEqual({ block: false });
  });

  // 已知缺口：快速放行判断的是传入的原始字符串。cwd 本身就在 `.taskfold/` 里、又用相对路径
  // （`cards/x.md`）时，字符串里没有 `.taskfold`，解析后却落在数据目录里，直接被放行。
  // Claude Code 的 Edit / Write 给的 file_path 都是绝对路径，实际几乎碰不到；修好（先 resolve 再判断）后去掉 `.fails`。
  it("cwd 在 .taskfold 里、相对路径不含 `.taskfold` 字样：应该照样被拦", () => {
    const { dataDir } = makeProject();
    expect(checkTaskfoldWrite("cards/card-7 - Seven.md", dataDir)).toMatchObject({ block: true });
    expect(checkTaskfoldWrite("config.yml", dataDir)).toMatchObject({ block: true });
  });

  it("嵌套的 .taskfold：以路径里最后一个 `.taskfold` 段为准", () => {
    const { root, dataDir } = makeProject();
    const nested = path.join(dataDir, "documents", "需求", ".taskfold");
    fs.mkdirSync(path.join(nested, "cards"), { recursive: true });
    // 最后一个 `.taskfold` 没有 config.yml：放行（它不是数据目录）。
    expect(checkTaskfoldWrite(path.join(nested, "cards", "card-1 - x.md"), root)).toStrictEqual({ block: false });
    fs.writeFileSync(path.join(nested, "config.yml"), "format_version: 4\n");
    expect(blockedReason(path.join(nested, "cards", "card-1 - x.md"), root)).toContain("don't edit .taskfold/cards/card-1 - x.md");
  });
});

// ---------------------------------------------------------------------------
// 需要真实 git 仓库的部分：workTreeSnapshot / startSession / stopReminder
// ---------------------------------------------------------------------------

function cleanGitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_COMMON_DIR;
  return env;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    env: cleanGitEnv(),
  });
}

/**
 * 用真实子进程跑 CLI bundle，非零退出码直接让测试失败。必须是子进程：进程内调用 runCli 返回后，
 * changes.log 的追加还在异步进行，会让「起点之后 changes.log 有没有增长」的判断变得不确定。
 */
async function cli(cwd: string, ...argv: string[]): Promise<string> {
  const result = await runCliProcess(bundle, argv, { cwd });
  if (result.code !== 0) {
    throw new Error(`taskfold ${argv.join(" ")} exited ${result.code}: ${result.stderr}`);
  }
  return result.stdout;
}

/** 有一个提交、已 `taskfold init`、有一张 card-1 的仓库。 */
async function makeSessionRepo(): Promise<{ repo: string; dataDir: string }> {
  const repo = makeTempGitRepo();
  git(repo, "commit", "--allow-empty", "-m", "init");
  await cli(repo, "init");
  await cli(repo, "create", "First card");
  return { repo, dataDir: path.join(repo, ".taskfold") };
}

function changesLogSize(dataDir: string): number {
  return fs.statSync(path.join(dataDir, ".runtime", "changes.log")).size;
}

describe("workTreeSnapshot", () => {
  it("不在 git 仓库里：head 为 null，没有改动", () => {
    const dir = makeTempDir("taskfold-hooks-nogit-");
    expect(workTreeSnapshot(dir)).toMatchObject({ head: null, changedFiles: 0 });
  });

  it("还没有提交的仓库：head 为 null；新文件算改动，指纹随改动变化", () => {
    const repo = makeTempGitRepo();
    const clean = workTreeSnapshot(repo);
    expect(clean).toMatchObject({ head: null, changedFiles: 0 });
    fs.writeFileSync(path.join(repo, "a.ts"), "1");
    const dirty = workTreeSnapshot(repo);
    expect(dirty.changedFiles).toBe(1);
    expect(dirty.fingerprint).not.toBe(clean.fingerprint);
  });

  it(".taskfold/ 下的改动（含未跟踪、已跟踪后又改）不计入，其他目录里的改动都计入", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    const base = workTreeSnapshot(repo);
    expect(base.head).toBe(git(repo, "rev-parse", "HEAD").trim());
    expect(base.changedFiles).toBe(0);
    fs.writeFileSync(path.join(dataDir, "documents", "needs.md"), "doc");
    expect(workTreeSnapshot(repo)).toMatchObject({ changedFiles: 0, fingerprint: base.fingerprint });
    git(repo, "add", "-A", ".taskfold");
    git(repo, "commit", "-m", "track taskfold");
    fs.appendFileSync(path.join(dataDir, "documents", "needs.md"), "more");
    const afterCommit = workTreeSnapshot(repo);
    expect(afterCommit.changedFiles).toBe(0);
    fs.mkdirSync(path.join(repo, "src", "deep"), { recursive: true });
    fs.writeFileSync(path.join(repo, "src", "deep", "a.ts"), "1");
    fs.writeFileSync(path.join(repo, "b.ts"), "2");
    const dirty = workTreeSnapshot(repo);
    expect(dirty.changedFiles).toBe(2);
    expect(dirty.fingerprint).not.toBe(afterCommit.fingerprint);
  });

  // 已知问题（hooks.ts workTreeSnapshot 的过滤）：`git status --porcelain=v1 -z` 里重命名是两项——
  // `R  新路径` 与不带状态前缀的 `旧路径`。过滤只认得带前缀的那项，所以 `git mv` 一个 `.taskfold/`
  // 里的文件（比如改需求文档的名字）时，旧路径那项漏网，被算成一处 `.taskfold/` 之外的改动，
  // Stop hook 会据此误报「改了 1 个文件却没写卡」。
  it("git mv 重命名 .taskfold/ 里的文件：不算改动（旧路径那一项也要被过滤掉）", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    fs.mkdirSync(path.join(dataDir, "documents", "需求"), { recursive: true });
    fs.writeFileSync(path.join(dataDir, "documents", "需求", "01-old-name.md"), "a requirement document with enough text to be detected as a rename\n");
    git(repo, "add", "-A", ".taskfold");
    git(repo, "commit", "-m", "add doc");
    const base = workTreeSnapshot(repo);
    git(repo, "mv", ".taskfold/documents/需求/01-old-name.md", ".taskfold/documents/需求/01-new-name.md");
    expect(git(repo, "status", "--porcelain=v1").trim()).toMatch(/^R /);
    const after = workTreeSnapshot(repo);
    expect(after.changedFiles).toBe(0);
    expect(after.fingerprint).toBe(base.fingerprint);
  });

  it("HEAD 变了 head 也变；同样的改动指纹稳定", async () => {
    const { repo } = await makeSessionRepo();
    fs.writeFileSync(path.join(repo, "a.ts"), "1");
    const first = workTreeSnapshot(repo);
    expect(workTreeSnapshot(repo)).toStrictEqual(first);
    git(repo, "add", "a.ts");
    git(repo, "commit", "-m", "add a");
    const second = workTreeSnapshot(repo);
    expect(second.head).not.toBe(first.head);
    expect(second.changedFiles).toBe(0);
  });
});

describe("startSession", () => {
  it("写下会话记录：起点时间、HEAD、指纹、changes.log 大小", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    fs.writeFileSync(path.join(repo, "dirty.ts"), "x");
    const record = startSession(dataDir, "sess-1", repo, 1_700_000_000_000);
    expect(record).toMatchObject({
      version: 1,
      startedAt: 1_700_000_000_000,
      head: git(repo, "rev-parse", "HEAD").trim(),
      changesLogSize: changesLogSize(dataDir),
    });
    expect(record.fingerprint).toBe(workTreeSnapshot(repo).fingerprint);
    expect(record.remindedAt).toBeUndefined();
    expect(readSessionRecord(dataDir, "sess-1")).toStrictEqual(record);
    expect(readSessionRecord(dataDir, "other-session")).toBeUndefined();
    expect(fs.existsSync(path.join(dataDir, ".runtime", "hooks", "sess-1.json"))).toBe(true);
  });

  it("没有 changes.log、没有 .runtime 目录时也能记，大小记为 0", () => {
    const dir = makeTempDir("taskfold-hooks-bare-");
    const dataDir = path.join(dir, ".taskfold");
    fs.mkdirSync(dataDir);
    const record = startSession(dataDir, "s", dir);
    expect(record.changesLogSize).toBe(0);
    expect(record.head).toBeNull();
    expect(fs.existsSync(path.join(dataDir, ".runtime", "hooks", "s.json"))).toBe(true);
  });

  it("会话 id 里的路径分隔符被洗掉，记录始终落在 hooks 目录内", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    startSession(dataDir, "../../evil/../x", repo);
    startSession(dataDir, "///", repo);
    const hooksDir = path.join(dataDir, ".runtime", "hooks");
    expect(fs.readdirSync(hooksDir).toSorted()).toStrictEqual(["evilx.json", "unknown.json"]);
    expect(fs.existsSync(path.join(dataDir, "evil"))).toBe(false);
    expect(fs.existsSync(path.join(dataDir, ".runtime", "x.json"))).toBe(false);
  });

  it("清掉 14 天前的旧记录，较新的保留", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    const hooksDir = path.join(dataDir, ".runtime", "hooks");
    fs.mkdirSync(hooksDir, { recursive: true });
    const now = Date.now();
    const day = 24 * 60 * 60 * 1000;
    const plant = (name: string, ageDays: number) => {
      const file = path.join(hooksDir, name);
      fs.writeFileSync(file, "{}");
      const when = new Date(now - ageDays * day);
      fs.utimesSync(file, when, when);
    };
    plant("old-15d.json", 15);
    plant("old-30d.json", 30);
    plant("recent-13d.json", 13);
    plant("recent-1d.json", 1);
    startSession(dataDir, "fresh", repo, now);
    expect(fs.readdirSync(hooksDir).toSorted()).toStrictEqual(["fresh.json", "recent-13d.json", "recent-1d.json"]);
  });
});

describe("stopReminder", () => {
  // 用真实的当前时间：startSession 会按 `now` 清理 mtime 早于两周的记录，假时间落在未来会把刚写的记录也清掉。
  const NOW = Date.now();

  it("没有会话记录：补记起点并返回 undefined；补记之后的改动才会被提醒", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    fs.writeFileSync(path.join(repo, "before.ts"), "x");
    expect(readSessionRecord(dataDir, "late")).toBeUndefined();
    expect(stopReminder(dataDir, "late", repo, { now: NOW })).toBeUndefined();
    const record = readSessionRecord(dataDir, "late");
    expect(record).toMatchObject({ version: 1, startedAt: NOW });
    expect(record?.remindedAt).toBeUndefined();
    // 补记前就有的改动不算本会话的。
    expect(stopReminder(dataDir, "late", repo, { now: NOW + 1 })).toBeUndefined();
    fs.writeFileSync(path.join(repo, "after.ts"), "y");
    expect(stopReminder(dataDir, "late", repo, { now: NOW + 2 })).toContain("changed 2 file(s)");
  });

  it("改了文件、没写过卡：返回提醒并记 remindedAt；同一会话第二次不再提醒", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    startSession(dataDir, "s1", repo, NOW);
    fs.mkdirSync(path.join(repo, "src"));
    fs.writeFileSync(path.join(repo, "src", "a.ts"), "x");
    const reminder = stopReminder(dataDir, "s1", repo, { now: NOW + 5 });
    expect(reminder).toBeDefined();
    expect(reminder).toContain("changed 1 file(s)");
    expect(reminder).toContain("did not update any card");
    expect(reminder).toContain("taskfold update <card> --append-notes");
    expect(reminder).toContain("taskfold submit <card> --evidence");
    expect(reminder).toContain("you will not be reminded again");
    expect(readSessionRecord(dataDir, "s1")?.remindedAt).toBe(NOW + 5);
    // 又改了文件也不再提醒。
    fs.writeFileSync(path.join(repo, "src", "b.ts"), "y");
    expect(stopReminder(dataDir, "s1", repo, { now: NOW + 10 })).toBeUndefined();
    expect(readSessionRecord(dataDir, "s1")?.remindedAt).toBe(NOW + 5);
  });

  it("不同会话互不影响：一个提醒过，另一个照样提醒", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    startSession(dataDir, "a", repo, NOW);
    startSession(dataDir, "b", repo, NOW);
    fs.writeFileSync(path.join(repo, "x.ts"), "x");
    expect(stopReminder(dataDir, "a", repo)).toBeDefined();
    expect(stopReminder(dataDir, "a", repo)).toBeUndefined();
    expect(stopReminder(dataDir, "b", repo)).toBeDefined();
  });

  it("stop_hook_active 为真：不提醒，也不占用「已提醒」名额", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    startSession(dataDir, "s1", repo, NOW);
    fs.writeFileSync(path.join(repo, "a.ts"), "x");
    expect(stopReminder(dataDir, "s1", repo, { stopHookActive: true })).toBeUndefined();
    expect(readSessionRecord(dataDir, "s1")?.remindedAt).toBeUndefined();
    expect(stopReminder(dataDir, "s1", repo, { stopHookActive: false })).toBeDefined();
  });

  it("stop_hook_active 且没有会话记录时也不补记（直接返回）", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    expect(stopReminder(dataDir, "none", repo, { stopHookActive: true })).toBeUndefined();
    expect(readSessionRecord(dataDir, "none")).toBeUndefined();
  });

  it("起点之后写过卡（用 CLI 改一张卡使 changes.log 增长）：不提醒，也不记 remindedAt", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    startSession(dataDir, "s1", repo, NOW);
    const before = changesLogSize(dataDir);
    fs.writeFileSync(path.join(repo, "a.ts"), "x");
    await cli(repo, "update", "card-1", "--append-notes", "did the work");
    expect(changesLogSize(dataDir)).toBeGreaterThan(before);
    expect(stopReminder(dataDir, "s1", repo, { now: NOW + 1 })).toBeUndefined();
    expect(readSessionRecord(dataDir, "s1")?.remindedAt).toBeUndefined();
  });

  it("起点之前写的卡不算：起点后 changes.log 没增长就照样提醒", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    await cli(repo, "update", "card-1", "--append-notes", "earlier note");
    startSession(dataDir, "s1", repo, NOW);
    fs.writeFileSync(path.join(repo, "a.ts"), "x");
    expect(stopReminder(dataDir, "s1", repo)).toContain("changed 1 file(s)");
  });

  it("没改任何文件：不提醒", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    startSession(dataDir, "s1", repo, NOW);
    expect(stopReminder(dataDir, "s1", repo)).toBeUndefined();
    expect(readSessionRecord(dataDir, "s1")?.remindedAt).toBeUndefined();
  });

  it("起点时工作区就有的改动、之后没变：不算本会话的改动", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    fs.writeFileSync(path.join(repo, "preexisting.ts"), "x");
    startSession(dataDir, "s1", repo, NOW);
    expect(stopReminder(dataDir, "s1", repo)).toBeUndefined();
  });

  it("改了又改回去（工作区恢复到起点的样子）：不提醒", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    startSession(dataDir, "s1", repo, NOW);
    const file = path.join(repo, "tmp.ts");
    fs.writeFileSync(file, "x");
    fs.rmSync(file);
    expect(stopReminder(dataDir, "s1", repo)).toBeUndefined();
  });

  it("只有新提交、工作区是干净的：提醒，文字说「made commits」", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    startSession(dataDir, "s1", repo, NOW);
    git(repo, "commit", "--allow-empty", "-m", "work done elsewhere");
    expect(workTreeSnapshot(repo).changedFiles).toBe(0);
    const reminder = stopReminder(dataDir, "s1", repo);
    expect(reminder).toContain("this session made commits but did not update any card");
    expect(reminder).not.toContain("file(s)");
  });

  it("改动落在已有提交里（改了文件再提交）：也提醒", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    startSession(dataDir, "s1", repo, NOW);
    fs.writeFileSync(path.join(repo, "a.ts"), "x");
    git(repo, "add", "a.ts");
    git(repo, "commit", "-m", "add a");
    expect(stopReminder(dataDir, "s1", repo)).toContain("made commits");
  });

  it("只改了 .taskfold 下的文件：不算改动，不提醒", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    startSession(dataDir, "s1", repo, NOW);
    fs.mkdirSync(path.join(dataDir, "documents", "需求"), { recursive: true });
    fs.writeFileSync(path.join(dataDir, "documents", "需求", "x.md"), "doc");
    fs.appendFileSync(path.join(dataDir, "cards", fs.readdirSync(path.join(dataDir, "cards"))[0]!), "\nhand edit\n");
    expect(stopReminder(dataDir, "s1", repo)).toBeUndefined();
  });

  it("会话在子目录里 / 仓库之外：以 cwd 所在的工作区为准；cwd 不在仓库里时不提醒", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    fs.mkdirSync(path.join(repo, "pkg"));
    startSession(dataDir, "s1", path.join(repo, "pkg"), NOW);
    fs.writeFileSync(path.join(repo, "a.ts"), "x");
    expect(stopReminder(dataDir, "s1", path.join(repo, "pkg"))).toContain("changed 1 file(s)");
    const outside = makeTempDir("taskfold-hooks-outside-");
    startSession(dataDir, "s2", outside, NOW);
    fs.writeFileSync(path.join(outside, "x.ts"), "x");
    expect(stopReminder(dataDir, "s2", outside)).toBeUndefined();
  });

  it("worktree 里的会话：数据目录在主 checkout，改动以 worktree 为准", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    git(repo, "add", "-A", ".taskfold");
    git(repo, "commit", "-m", "track taskfold");
    const worktree = path.join(makeTempDir("taskfold-hooks-wt-"), "wt");
    git(repo, "worktree", "add", "-q", worktree);
    startSession(dataDir, "wt1", worktree, NOW);
    expect(stopReminder(dataDir, "wt1", worktree)).toBeUndefined();
    fs.writeFileSync(path.join(worktree, "feature.ts"), "x");
    expect(stopReminder(dataDir, "wt1", worktree)).toContain("changed 1 file(s)");
  });
});

// ---------------------------------------------------------------------------
// worktree 里的 .taskfold 副本
// ---------------------------------------------------------------------------

describe("checkTaskfoldWrite 与 worktree", () => {
  it("worktree 里 .taskfold 的副本（已提交的卡片、config.yml、新文件）与主 checkout 一视同仁被拦", async () => {
    const { repo } = await makeSessionRepo();
    git(repo, "add", "-A", ".taskfold");
    git(repo, "commit", "-m", "track taskfold");
    const worktree = path.join(makeTempDir("taskfold-hooks-wt-"), "wt");
    git(repo, "worktree", "add", "-q", worktree);
    const copy = path.join(worktree, ".taskfold");
    const cardFile = path.join(copy, "cards", fs.readdirSync(path.join(copy, "cards"))[0]!);
    expect(fs.existsSync(path.join(copy, "config.yml"))).toBe(true);

    expect(blockedReason(cardFile, worktree)).toContain("`taskfold update card-1 ");
    expect(blockedReason(path.join(copy, "cards", "card-77 - new.md"), worktree)).toContain("taskfold create");
    expect(blockedReason(path.join(copy, "config.yml"), worktree)).toContain("managed by Taskfold");
    expect(blockedReason(path.relative(worktree, cardFile), worktree)).toContain("`taskfold update card-1 ");
    // worktree 里的普通代码、文档正文照常放行。
    expect(checkTaskfoldWrite(path.join(worktree, "src", "a.ts"), worktree)).toStrictEqual({ block: false });
    expect(checkTaskfoldWrite(path.join(copy, "documents", "需求", "a.md"), worktree)).toStrictEqual({ block: false });
  });
});

// ---------------------------------------------------------------------------
// taskfoldOnPath
// ---------------------------------------------------------------------------

describe("taskfoldOnPath", () => {
  it("PATH 里某个目录有可执行的 taskfold 才算；不可执行、目录同名、没有 PATH 都不算", () => {
    const withExe = makeTempDir("taskfold-path-exe-");
    const noExe = makeTempDir("taskfold-path-noexe-");
    const dirNamed = makeTempDir("taskfold-path-dir-");
    fs.writeFileSync(path.join(withExe, "taskfold"), "#!/bin/sh\n", { mode: 0o755 });
    fs.writeFileSync(path.join(noExe, "taskfold"), "#!/bin/sh\n", { mode: 0o644 });
    fs.mkdirSync(path.join(dirNamed, "other"));
    const join = (...dirs: string[]) => dirs.join(path.delimiter);
    expect(taskfoldOnPath({ PATH: withExe })).toBe(true);
    expect(taskfoldOnPath({ PATH: join(noExe, "", "/nonexistent-dir", withExe) })).toBe(true);
    expect(taskfoldOnPath({ PATH: noExe })).toBe(false);
    expect(taskfoldOnPath({ PATH: join(noExe, dirNamed) })).toBe(false);
    expect(taskfoldOnPath({ PATH: "" })).toBe(false);
    expect(taskfoldOnPath({})).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Codex hooks & apply_patch interception
// ---------------------------------------------------------------------------

describe("Codex hooks (HOOK_TARGETS / mergeTaskfoldHooks / extractPreToolUsePaths)", () => {
  it("HOOK_TARGETS 包含 claude 与 codex；Codex 合并用 apply_patch matcher 且 SessionStart 无 matcher", () => {
    expect(HOOK_TARGETS).toStrictEqual(["claude", "codex"]);
    const { settings, changed } = mergeTaskfoldHooks({ model: "gpt-5" }, commandsA, "codex");
    expect(changed).toBe(true);
    expect(settings).toStrictEqual({
      model: "gpt-5",
      hooks: {
        PreToolUse: [
          {
            matcher: "apply_patch|Edit|Write|MultiEdit|NotebookEdit",
            hooks: [{ type: "command", command: commandsA["pre-tool-use"], timeout: 10 }],
          },
        ],
        SessionStart: [{ hooks: [{ type: "command", command: commandsA["session-start"], timeout: 15 }] }],
        Stop: [{ hooks: [{ type: "command", command: commandsA.stop, timeout: 15 }] }],
      },
    });
    expect(mergeTaskfoldHooks(settings, commandsA, "codex").changed).toBe(false);
    expect(installedTaskfoldHooks(settings)).toStrictEqual(commandsA);
    const removed = removeTaskfoldHooks(settings);
    expect(removed.changed).toBe(true);
    expect(removed.settings).toStrictEqual({ model: "gpt-5" });
  });

  it("extractPreToolUsePaths 提取 file_path、notebook_path 与 apply_patch 各文件头并去重", () => {
    expect(extractPreToolUsePaths({})).toStrictEqual([]);
    expect(extractPreToolUsePaths({ tool_input: "plain text" })).toStrictEqual([]);
    expect(
      extractPreToolUsePaths({
        tool_input: {
          file_path: "/repo/a.ts",
          notebook_path: "/repo/b.ipynb",
          patch: [
            "*** Begin Patch",
            "*** Add File: .scratch/auth/issues/01-a.md",
            "+# 01",
            "*** Update File: a/.taskfold/cards/card-1.md",
            "@@",
            "-old",
            "+new",
            "*** Delete File: b/.taskfold/config.yml",
            "*** Move to: .taskfold/milestones/m-1.md",
            "*** Update File: a/.taskfold/cards/card-1.md",
            "*** End Patch",
          ].join("\n"),
        },
      }),
    ).toStrictEqual([
      "/repo/a.ts",
      "/repo/b.ipynb",
      ".scratch/auth/issues/01-a.md",
      ".taskfold/cards/card-1.md",
      ".taskfold/config.yml",
      ".taskfold/milestones/m-1.md",
    ]);

    expect(
      extractPreToolUsePaths({
        tool_input: {
          input: "*** Begin Patch\n*** Update File: .taskfold/scratch-meta/x.json\n*** End Patch\n",
        },
      }),
    ).toStrictEqual([".taskfold/scratch-meta/x.json"]);

    expect(
      extractPreToolUsePaths({
        tool_input: {
          cmd: "apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: .taskfold/cards/card-2.md\n*** End Patch\nEOF",
        },
      }),
    ).toStrictEqual([".taskfold/cards/card-2.md"]);

    expect(
      extractPreToolUsePaths({
        patch: "*** Begin Patch\n*** Update File: .taskfold/documents/file.reg.json\n*** End Patch",
      }),
    ).toStrictEqual([".taskfold/documents/file.reg.json"]);
  });

  it("taskfold hook pre-tool-use 拦截 Codex apply_patch 写 .taskfold/ 受管文件，放行 .scratch/ 与 documents 正文", async () => {
    const { repo, dataDir } = await makeSessionRepo();
    fs.mkdirSync(path.join(repo, ".scratch", "feat", "issues"), { recursive: true });
    fs.mkdirSync(path.join(dataDir, "documents", "specs"), { recursive: true });

    const runPreToolUse = async (payload: Record<string, unknown>) => {
      const stdin = new PassThrough();
      stdin.end(JSON.stringify(payload));
      let stdout = "";
      let stderr = "";
      const code = await runCli({
        argv: ["hook", "pre-tool-use"],
        cwd: repo,
        env: process.env,
        stdin,
        stdout: { isTTY: false, write: (chunk: string) => (stdout += chunk) },
        stderr: { isTTY: false, write: (chunk: string) => (stderr += chunk) },
      });
      return { code, stdout, stderr };
    };

    const allowedPatch = await runPreToolUse({
      cwd: repo,
      tool_name: "apply_patch",
      tool_input: {
        patch: [
          "*** Begin Patch",
          "*** Add File: .scratch/feat/issues/01-a.md",
          "+# 01",
          "*** Update File: .taskfold/documents/specs/doc.md",
          "+content",
          "*** End Patch",
        ].join("\n"),
      },
    });
    expect(allowedPatch).toStrictEqual({ code: 0, stdout: "", stderr: "" });

    for (const blockedTarget of [
      ".taskfold/cards/card-1.md",
      ".taskfold/config.yml",
      ".taskfold/scratch-meta/x.json",
    ]) {
      const blocked = await runPreToolUse({
        cwd: repo,
        tool_name: "apply_patch",
        tool_input: {
          input: `*** Begin Patch\n*** Add File: .scratch/feat/issues/01-a.md\n*** Update File: ${blockedTarget}\n*** End Patch`,
        },
      });
      expect(blocked.code, blockedTarget).toBe(2);
      expect(blocked.stdout, blockedTarget).toBe("");
      expect(blocked.stderr, blockedTarget).toContain("Taskfold: don't edit");
    }
  });

  it("taskfold hooks install|status|uninstall 支持 --target codex 与 --target all，且保持单目标 JSON 契约", async () => {
    const { repo } = await makeSessionRepo();
    const runWithScript = async (argv: string[]) => {
      let stdout = "";
      let stderr = "";
      const code = await runCli({
        argv,
        cwd: repo,
        env: process.env,
        entryScript: bundle,
        stdout: { isTTY: false, write: (chunk: string) => (stdout += chunk) },
        stderr: { isTTY: false, write: (chunk: string) => (stderr += chunk) },
      });
      return { code, stdout, stderr };
    };

    const codexInstall = await runWithScript(["hooks", "install", "--target", "codex", "--json"]);
    expect(codexInstall.code, codexInstall.stderr).toBe(0);
    const codexReport = JSON.parse(codexInstall.stdout) as Json;
    expect(Object.keys(codexReport).toSorted()).toStrictEqual([
      "action",
      "gitIgnored",
      "hooks",
      "kind",
      "path",
      "schemaVersion",
    ]);
    expect(codexReport).toMatchObject({
      kind: "hooks",
      action: "created",
      path: path.join(repo, ".codex", "hooks.json"),
      gitIgnored: false,
    });
    const codexDisk = JSON.parse(fs.readFileSync(path.join(repo, ".codex", "hooks.json"), "utf8")) as Json;
    expect(codexDisk.hooks.PreToolUse[0].matcher).toBe("apply_patch|Edit|Write|MultiEdit|NotebookEdit");
    expect(fs.existsSync(path.join(repo, ".claude", "settings.local.json"))).toBe(false);

    const codexTextStatus = await runWithScript(["hooks", "status", "--target", "codex"]);
    expect(codexTextStatus.code, codexTextStatus.stderr).toBe(0);
    expect(codexTextStatus.stdout).toContain("add .codex/hooks.json to .gitignore");

    const allInstall = await runWithScript(["hooks", "install", "--target", "all", "--json"]);
    expect(allInstall.code, allInstall.stderr).toBe(0);
    const allReport = JSON.parse(allInstall.stdout) as Json;
    expect(Object.keys(allReport).toSorted()).toStrictEqual(["kind", "schemaVersion", "target", "targets"]);
    expect(allReport.kind).toBe("hooks");
    expect(allReport.target).toBe("all");
    expect(allReport.targets).toHaveLength(2);
    expect(allReport.targets[0]).toMatchObject({
      path: path.join(repo, ".claude", "settings.local.json"),
      action: "created",
    });
    expect(allReport.targets[1]).toMatchObject({
      path: path.join(repo, ".codex", "hooks.json"),
      action: "unchanged",
    });

    const allStatus = await runWithScript(["hooks", "status", "--target", "all", "--json"]);
    expect(allStatus.code, allStatus.stderr).toBe(0);
    expect(JSON.parse(allStatus.stdout).targets).toHaveLength(2);

    const allUninstall = await runWithScript(["hooks", "uninstall", "--target", "all", "--json"]);
    expect(allUninstall.code, allUninstall.stderr).toBe(0);
    const uninstalled = JSON.parse(allUninstall.stdout) as Json;
    expect(uninstalled.targets[0].action).toBe("removed");
    expect(uninstalled.targets[1].action).toBe("removed");

    const badTarget = await runWithScript(["hooks", "install", "--target", "vscode", "--json"]);
    expect(badTarget.code).toBe(TASKFOLD_CLI_EXIT_CODES.INVALID_ARGUMENT);
    expect(JSON.parse(badTarget.stderr).error.code).toBe("INVALID_ARGUMENT");
  });
});
