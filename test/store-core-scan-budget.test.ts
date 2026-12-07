import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { TaskfoldCliError } from "@taskfold/cli/errors.js";
import { initTaskfoldProject } from "@taskfold/cli/project.js";
import { createTaskfoldFileStores } from "@taskfold/core/file-store.js";
import type {
  PersistedTaskfoldAttachment,
  PersistedTaskfoldBoard,
  PersistedTaskfoldCard,
  PersistedTaskfoldMilestone,
  PersistedTaskfoldNotificationSubscription,
  PersistedTaskfoldProjectDocument,
  TaskfoldKeyedStore,
} from "@taskfold/core/persistence-types.js";
import {
  cardParentIds,
  cardRequirementChildIds,
  cardRequirementId,
} from "@taskfold/core/store-card-helpers.js";
import { TaskfoldCoreStore } from "@taskfold/core/store-core.js";
import { TaskfoldProjectStore } from "@taskfold/core/store-projects.js";
import {
  AntigravityNotFoundError,
  createAntigravityProjectRegistry,
} from "../packages/antigravity/src/project_registry.ts";
import {
  TaskfoldProjectNotFoundError,
  TaskfoldProjectRegistry,
} from "../packages/vscode/src/projects.ts";
import { cleanupTempDirs, makeTempDir } from "./helpers/cli-harness.js";
import { keyedStore } from "./helpers/memory-keyed-store.js";

afterAll(() => {
  cleanupTempDirs();
});

function createTrackedCardStore() {
  const inner = keyedStore<PersistedTaskfoldCard>();
  let entriesCalls = 0;
  const cards: TaskfoldKeyedStore<PersistedTaskfoldCard> = {
    register: async (key, value) => await inner.register(key, value),
    lookup: async (key) => await inner.lookup(key),
    delete: async (key) => await inner.delete(key),
    entries: async () => {
      entriesCalls += 1;
      return await inner.entries();
    },
    compareAndSwap: async (key, expectedRevision, value, onReject) =>
      await inner.compareAndSwap(key, expectedRevision, value, onReject),
    ...(inner.registerIfAbsent
      ? {
          registerIfAbsent: async (key, value) =>
            await inner.registerIfAbsent!(key, value),
        }
      : {}),
  };
  return {
    cards,
    getEntriesCalls: () => entriesCalls,
    resetEntriesCalls: () => {
      entriesCalls = 0;
    },
  };
}

function createCoreStoreWithTrackedCards() {
  const tracked = createTrackedCardStore();
  const store = new TaskfoldCoreStore(tracked.cards);
  return { store, ...tracked };
}

function createProjectStoreWithTrackedCards() {
  const tracked = createTrackedCardStore();
  const store = new TaskfoldProjectStore(tracked.cards, {
    boards: keyedStore<PersistedTaskfoldBoard>(),
    milestones: keyedStore<PersistedTaskfoldMilestone>(),
    documents: keyedStore<PersistedTaskfoldProjectDocument>(),
    subscriptions: keyedStore<PersistedTaskfoldNotificationSubscription>(),
    attachments: keyedStore<PersistedTaskfoldAttachment>(),
  });
  return { store, ...tracked };
}

function git(cwd: string, ...args: string[]): string {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"]) {
    delete env[key];
  }
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    {
      cwd,
      encoding: "utf8",
      stdio: "pipe",
      env,
    },
  ).trim();
}

function createInitializedRepo(folderName: string): string {
  const parent = makeTempDir("taskfold-scan-budget-");
  const repo = path.join(parent, folderName);
  fs.mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  initTaskfoldProject(repo);
  return fs.realpathSync(repo);
}

describe("TaskfoldCoreStore scan budget", () => {
  it("create with parent and requirementId scans cards at most once", async () => {
    const { store, getEntriesCalls, resetEntriesCalls } = createCoreStoreWithTrackedCards();
    const parent = await store.create({ title: "Parent" });
    const req = await store.create({ title: "Requirement", kind: "requirement" });

    resetEntriesCalls();
    const child = await store.create({
      title: "Child",
      parents: [parent.id],
      requirementId: req.id,
    });

    expect(getEntriesCalls()).toBeLessThanOrEqual(1);
    expect(cardParentIds(child)).toEqual([parent.id]);
    expect(cardRequirementId(child)).toBe(req.id);

    const updatedParent = await store.get(parent.id);
    const updatedReq = await store.get(req.id);
    expect(updatedParent?.metadata?.links).toContainEqual(
      expect.objectContaining({ type: "child", targetCardId: child.id }),
    );
    expect(updatedReq ? cardRequirementChildIds(updatedReq) : []).toContain(child.id);
  });

  it("create with multiple parents and requirementId scans cards at most once", async () => {
    const { store, getEntriesCalls, resetEntriesCalls } = createCoreStoreWithTrackedCards();
    const parent1 = await store.create({ title: "Parent 1" });
    const parent2 = await store.create({ title: "Parent 2" });
    const req = await store.create({ title: "Requirement", kind: "requirement" });

    resetEntriesCalls();
    const child = await store.create({
      title: "Child",
      parents: [parent1.id, parent2.id],
      requirementId: req.id,
    });

    expect(getEntriesCalls()).toBeLessThanOrEqual(1);
    expect(cardParentIds(child)).toEqual([parent1.id, parent2.id]);
    expect(cardRequirementId(child)).toBe(req.id);

    const updatedParent1 = await store.get(parent1.id);
    const updatedParent2 = await store.get(parent2.id);
    const updatedReq = await store.get(req.id);
    expect(updatedParent1?.metadata?.links).toContainEqual(
      expect.objectContaining({ type: "child", targetCardId: child.id }),
    );
    expect(updatedParent2?.metadata?.links).toContainEqual(
      expect.objectContaining({ type: "child", targetCardId: child.id }),
    );
    expect(updatedReq ? cardRequirementChildIds(updatedReq) : []).toContain(child.id);
  });

  it("TaskfoldProjectStore.create with multiple parents and requirementId scans cards at most once", async () => {
    const { store, getEntriesCalls, resetEntriesCalls } = createProjectStoreWithTrackedCards();
    const parent1 = await store.create({ title: "Parent 1" });
    const parent2 = await store.create({ title: "Parent 2" });
    const req = await store.create({ title: "Requirement", kind: "requirement" });

    resetEntriesCalls();
    const child = await store.create({
      title: "Child",
      parents: [parent1.id, parent2.id],
      requirementId: req.id,
    });

    expect(getEntriesCalls()).toBeLessThanOrEqual(1);
    expect(cardParentIds(child)).toEqual([parent1.id, parent2.id]);
    expect(cardRequirementId(child)).toBe(req.id);
  });

  it("standalone linkCards on a completed child scans cards at most once", async () => {
    const { store, getEntriesCalls, resetEntriesCalls } = createCoreStoreWithTrackedCards();
    const parent1 = await store.create({ title: "Parent 1", status: "done" });
    const parent2 = await store.create({ title: "Parent 2", status: "done" });
    const child = await store.create({
      title: "Completed Child",
      parents: [parent1.id],
      status: "done",
    });

    resetEntriesCalls();
    const linked = await store.linkCards(parent2.id, child.id);

    expect(getEntriesCalls()).toBeLessThanOrEqual(1);
    expect(cardParentIds(linked)).toEqual([parent1.id, parent2.id]);
  });
});

describe("cross-project exact lookup scan budget", () => {
  it("AntigravityProjectRegistry.resolveCardByQuery resolves full UUID without full scans and keeps card-N fallback", async () => {
    const repoA = createInitializedRepo("project-alpha");
    const repoB = createInitializedRepo("project-beta");
    const pluginDataDir = makeTempDir("taskfold-ag-scan-");
    const registry = createAntigravityProjectRegistry({ dataDir: pluginDataDir });

    const [projA] = await registry.registerWorkspaceIfInitialized(repoA);
    const [projB] = await registry.registerWorkspaceIfInitialized(repoB);
    expect(projA).toBeDefined();
    expect(projB).toBeDefined();

    const cardA = await projA!.store.create({ title: "Alpha Card 1" });
    const cardB = await projB!.store.create({ title: "Beta Card 1" });

    const entriesSpyA = vi.spyOn(projA!.stores.cards, "entries");
    const entriesSpyB = vi.spyOn(projB!.stores.cards, "entries");
    const listSpyA = vi.spyOn(projA!.store, "list");
    const listSpyB = vi.spyOn(projB!.store, "list");
    const existsSpy = vi.spyOn(fs, "existsSync");

    const resolvedA = await registry.resolveCardByQuery(cardA.id);
    expect(resolvedA.project.key).toBe(projA!.key);
    expect(resolvedA.card.id).toBe(cardA.id);
    expect(entriesSpyA).not.toHaveBeenCalled();
    expect(entriesSpyB).not.toHaveBeenCalled();
    expect(listSpyA).not.toHaveBeenCalled();
    expect(listSpyB).not.toHaveBeenCalled();
    expect(existsSpy).not.toHaveBeenCalledWith(path.join(projA!.dataDir, "archive", "cards"));
    expect(existsSpy).not.toHaveBeenCalledWith(path.join(projB!.dataDir, "archive", "cards"));

    const resolvedB = await registry.resolveCardByQuery(cardB.id);
    expect(resolvedB.project.key).toBe(projB!.key);
    expect(resolvedB.card.id).toBe(cardB.id);
    expect(entriesSpyA).not.toHaveBeenCalled();
    expect(entriesSpyB).not.toHaveBeenCalled();
    expect(listSpyA).not.toHaveBeenCalled();
    expect(listSpyB).not.toHaveBeenCalled();
    expect(existsSpy).not.toHaveBeenCalledWith(path.join(projA!.dataDir, "archive", "cards"));
    expect(existsSpy).not.toHaveBeenCalledWith(path.join(projB!.dataDir, "archive", "cards"));

    const byIdResult = await registry.byCardId(cardB.id);
    expect(byIdResult.project.key).toBe(projB!.key);
    expect(byIdResult.card.id).toBe(cardB.id);
    expect(entriesSpyA).not.toHaveBeenCalled();
    expect(entriesSpyB).not.toHaveBeenCalled();
    await expect(registry.byCardId("missing-card-id")).rejects.toBeInstanceOf(
      AntigravityNotFoundError,
    );

    // Parallel exact lookup check across projects
    const events: string[] = [];
    const origGetA = projA!.store.get.bind(projA!.store);
    const origGetB = projB!.store.get.bind(projB!.store);
    const getSpyA = vi.spyOn(projA!.store, "get").mockImplementation(async (id) => {
      events.push("start:A");
      await Promise.resolve();
      events.push("end:A");
      return await origGetA(id);
    });
    const getSpyB = vi.spyOn(projB!.store, "get").mockImplementation(async (id) => {
      events.push("start:B");
      await Promise.resolve();
      events.push("end:B");
      return await origGetB(id);
    });

    await registry.byCardId(cardB.id);
    expect(events).toEqual(["start:A", "start:B", "end:A", "end:B"]);

    events.length = 0;
    await registry.resolveCardByQuery(cardB.id);
    expect(events).toEqual(["start:A", "start:B", "end:A", "end:B"]);
    getSpyA.mockRestore();
    getSpyB.mockRestore();

    const byDisplayId = await registry.resolveCardByQuery("card-1", {
      projectKey: projA!.key,
    });
    expect(byDisplayId.project.key).toBe(projA!.key);
    expect(byDisplayId.card.id).toBe(cardA.id);

    await expect(registry.resolveCardByQuery("card-1")).rejects.toMatchObject({
      code: "AMBIGUOUS",
    } satisfies Partial<TaskfoldCliError>);
    expect(existsSpy).toHaveBeenCalledWith(path.join(projA!.dataDir, "archive", "cards"));
    existsSpy.mockRestore();
  });

  it("TaskfoldProjectRegistry.byCardId resolves across projects in parallel without full scans", async () => {
    const repoA = createInitializedRepo("vscode-alpha");
    const repoB = createInitializedRepo("vscode-beta");

    const storesA = createTaskfoldFileStores({ dataDir: path.join(repoA, ".taskfold") });
    const storesB = createTaskfoldFileStores({ dataDir: path.join(repoB, ".taskfold") });
    const seedA = new TaskfoldProjectStore(storesA.cards, storesA);
    const seedB = new TaskfoldProjectStore(storesB.cards, storesB);
    await seedA.create({ title: "VS Code Alpha" });
    const cardB = await seedB.create({ title: "VS Code Beta" });

    const registry = new TaskfoldProjectRegistry(() => [
      { name: "alpha", path: repoA },
      { name: "beta", path: repoB },
    ]);
    const projects = await registry.refresh();
    expect(projects).toHaveLength(2);

    const listSpyA = vi.spyOn(projects[0]!.store, "list");
    const listSpyB = vi.spyOn(projects[1]!.store, "list");
    const events: string[] = [];
    const origGetA = projects[0]!.store.get.bind(projects[0]!.store);
    const origGetB = projects[1]!.store.get.bind(projects[1]!.store);
    const getSpyA = vi.spyOn(projects[0]!.store, "get").mockImplementation(async (id) => {
      events.push("start:A");
      await Promise.resolve();
      events.push("end:A");
      return await origGetA(id);
    });
    const getSpyB = vi.spyOn(projects[1]!.store, "get").mockImplementation(async (id) => {
      events.push("start:B");
      await Promise.resolve();
      events.push("end:B");
      return await origGetB(id);
    });

    const found = await registry.byCardId(cardB.id);
    expect(found.project.key).toBe("beta");
    expect(found.card.id).toBe(cardB.id);
    expect(listSpyA).not.toHaveBeenCalled();
    expect(listSpyB).not.toHaveBeenCalled();
    expect(getSpyA).toHaveBeenCalledWith(cardB.id);
    expect(getSpyB).toHaveBeenCalledWith(cardB.id);
    expect(events).toEqual(["start:A", "start:B", "end:A", "end:B"]);

    await expect(registry.byCardId("missing-card-id")).rejects.toBeInstanceOf(
      TaskfoldProjectNotFoundError,
    );
  });
});
