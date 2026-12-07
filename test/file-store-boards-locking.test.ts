import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PersistedTaskfoldBoard } from "@taskfold/core/persistence-types.js";
import { createTaskfoldFileBoardStore } from "@taskfold/core/file-store-boards.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makeProjectsJsonPath(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "taskfold-boards-lock-"));
  roots.push(root);
  return path.join(root, "plugin-state", "plugins", "taskfold", "projects.json");
}

function makeBoard(id: string, name = `Board ${id}`): PersistedTaskfoldBoard {
  const now = Date.now();
  return {
    version: 1,
    board: {
      id,
      name,
      createdAt: now,
      updatedAt: now,
    },
  };
}

async function spawnBoardLockHolder(options: {
  projectsJsonPath: string;
  boardId: string;
  holdMs: number;
}): Promise<{ waitForExit: () => Promise<{ code: number | null; stderr: string }> }> {
  const script = `
import fs from "node:fs";
import path from "node:path";
import lockfile from "proper-lockfile";

const [projectsJsonPath, boardId, holdMsRaw] = process.argv.slice(1);
const holdMs = Number(holdMsRaw);
const lockTarget = path.dirname(projectsJsonPath);
const lockfilePath = projectsJsonPath + ".lock";
fs.mkdirSync(lockTarget, { recursive: true });

const release = await lockfile.lock(lockTarget, {
  lockfilePath,
  realpath: false,
  stale: 10000,
  update: 5000,
});
try {
  process.stdout.write("LOCKED\\n");
  await new Promise((resolve) => setTimeout(resolve, holdMs));
  const current = fs.existsSync(projectsJsonPath)
    ? JSON.parse(fs.readFileSync(projectsJsonPath, "utf8"))
    : {};
  const now = Date.now();
  current[boardId] = {
    version: 1,
    board: { id: boardId, name: "Child " + boardId, createdAt: now, updatedAt: now },
  };
  const tmpPath = projectsJsonPath + ".child.tmp";
  fs.writeFileSync(tmpPath, JSON.stringify(current, null, 2));
  fs.renameSync(tmpPath, projectsJsonPath);
} finally {
  await release();
}
`;
  const child = spawn(
    process.execPath,
    ["--input-type=module", "-e", script, options.projectsJsonPath, options.boardId, String(options.holdMs)],
    {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });

  await new Promise<void>((resolve, reject) => {
    let stdout = "";
    const onData = (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      if (stdout.includes("LOCKED\n")) {
        cleanup();
        resolve();
      }
    };
    const onExit = (code: number | null) => {
      cleanup();
      reject(new Error(`lock-holder child exited early with code ${code}: ${stderr}`));
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      child.stdout.off("data", onData);
      child.off("exit", onExit);
      child.off("error", onError);
    };
    child.stdout.on("data", onData);
    child.once("exit", onExit);
    child.once("error", onError);
  });

  return {
    waitForExit: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) {
          resolve({ code: child.exitCode, stderr });
          return;
        }
        child.once("exit", (code) => resolve({ code, stderr }));
      }),
  };
}

describe("createTaskfoldFileBoardStore file locking", () => {
  it("handles missing-file initial write in a nonexistent parent directory without leaving .lock", async () => {
    const projectsJsonPath = makeProjectsJsonPath();
    expect(fs.existsSync(path.dirname(projectsJsonPath))).toBe(false);

    const store = createTaskfoldFileBoardStore({ projectsJsonPath });
    await store.register("alpha", makeBoard("alpha"));

    expect(fs.existsSync(projectsJsonPath)).toBe(true);
    expect(await store.lookup("alpha")).toMatchObject({
      version: 1,
      board: { id: "alpha", name: "Board alpha" },
    });
    expect(await store.delete("missing")).toBe(false);
    expect(fs.existsSync(`${projectsJsonPath}.lock`)).toBe(false);
    expect(fs.readdirSync(path.dirname(projectsJsonPath)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("preserves all 20 boards under concurrent register() across 20 independent store instances", async () => {
    const projectsJsonPath = makeProjectsJsonPath();
    const ids = Array.from({ length: 20 }, (_, i) => `board-${i}`);

    await Promise.all(
      ids.map((id) => {
        const store = createTaskfoldFileBoardStore({ projectsJsonPath });
        return store.register(id, makeBoard(id));
      }),
    );

    const verifier = createTaskfoldFileBoardStore({ projectsJsonPath });
    const entries = await verifier.entries();
    expect(entries.map((entry) => entry.key).toSorted()).toEqual([...ids].toSorted());
    expect(fs.existsSync(`${projectsJsonPath}.lock`)).toBe(false);
  });

  it("preserves consistency under mixed concurrent register() and delete() across independent instances", async () => {
    const projectsJsonPath = makeProjectsJsonPath();
    const seedStore = createTaskfoldFileBoardStore({ projectsJsonPath });
    const keepIds = Array.from({ length: 5 }, (_, i) => `keep-${i}`);
    const deleteIds = Array.from({ length: 5 }, (_, i) => `del-${i}`);
    const addIds = Array.from({ length: 5 }, (_, i) => `add-${i}`);

    for (const id of [...keepIds, ...deleteIds]) {
      await seedStore.register(id, makeBoard(id));
    }

    const deleteResults = await Promise.all([
      ...deleteIds.map((id) => createTaskfoldFileBoardStore({ projectsJsonPath }).delete(id)),
      ...addIds.map(async (id) => {
        await createTaskfoldFileBoardStore({ projectsJsonPath }).register(id, makeBoard(id));
        return null;
      }),
      createTaskfoldFileBoardStore({ projectsJsonPath }).delete("never-existed"),
    ]);

    expect(deleteResults.slice(0, deleteIds.length)).toEqual(deleteIds.map(() => true));
    expect(deleteResults.at(-1)).toBe(false);

    const parsed = JSON.parse(fs.readFileSync(projectsJsonPath, "utf8")) as Record<string, unknown>;
    expect(Object.keys(parsed).toSorted()).toEqual([...keepIds, ...addIds].toSorted());
    expect(fs.existsSync(`${projectsJsonPath}.lock`)).toBe(false);
  });

  it("waits for a child process holding projects.json.lock and preserves both writes", async () => {
    const projectsJsonPath = makeProjectsJsonPath();
    const store = createTaskfoldFileBoardStore({ projectsJsonPath });
    const holder = await spawnBoardLockHolder({
      projectsJsonPath,
      boardId: "child-board",
      holdMs: 200,
    });

    const startedAt = Date.now();
    await store.register("parent-board", makeBoard("parent-board"));
    const elapsedMs = Date.now() - startedAt;

    const exit = await holder.waitForExit();
    expect(exit).toEqual({ code: 0, stderr: "" });
    expect(elapsedMs).toBeGreaterThanOrEqual(150);

    const entries = await store.entries();
    expect(entries.map((entry) => entry.key).toSorted()).toEqual(["child-board", "parent-board"]);
    expect(fs.existsSync(`${projectsJsonPath}.lock`)).toBe(false);
  });
});
