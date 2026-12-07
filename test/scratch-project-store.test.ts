import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveTaskfoldCardByIdOrPrefix } from "../packages/core/src/card-lookup.js";
import { createTaskfoldFileStores } from "../packages/core/src/file-store.js";
import { scratchMilestoneId } from "../packages/core/src/scratch-paths.js";
import { TaskfoldDispatchStore } from "../packages/core/src/store-dispatch.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("ProjectStore & DispatchStore .scratch integration", () => {
  it("opens a .scratch-only repo read-only via getProject & listProjectDocuments without creating .taskfold/", async () => {
    const repo = makeTempDir("tf-proj-ro-");
    fs.mkdirSync(path.join(repo, ".scratch", "auth", "issues"), { recursive: true });
    fs.writeFileSync(path.join(repo, "GLOSSARY.md"), "# Domain Glossary\n");
    fs.writeFileSync(path.join(repo, ".scratch", "auth", "spec.md"), "# Auth Spec\n");
    fs.writeFileSync(
      path.join(repo, ".scratch", "auth", "issues", "01-seed.md"),
      "# 01: Seed auth\n\nStatus: ready-for-agent\n",
    );

    const dataDir = path.join(repo, ".taskfold");
    const stores = createTaskfoldFileStores({ dataDir, workspacePath: repo, lazyInit: true });
    const store = new TaskfoldDispatchStore(stores.cards, stores);

    const view = await store.getProject("default");
    expect(view.cards).toHaveLength(1);
    expect(view.milestones.map((m) => m.id)).toContain(scratchMilestoneId("auth"));

    const docs = await store.listProjectDocuments("default");
    expect(docs.documents.some((d) => d.target?.endsWith("GLOSSARY.md"))).toBe(true);
    expect(docs.documents.some((d) => d.target?.endsWith(path.join("auth", "spec.md")))).toBe(true);

    const fetched = await store.getProjectDocument(docs.documents[0]!.id);
    expect(fetched.id).toBe(docs.documents[0]!.id);

    expect(fs.existsSync(dataDir)).toBe(false);
  });

  it("rejects virtual milestone mutations and allows moveCardMilestone via sidecar without moving .scratch files", async () => {
    const repo = makeTempDir("tf-proj-ms-");
    const issuePath = path.join(repo, ".scratch", "auth", "issues", "01-seed.md");
    fs.mkdirSync(path.dirname(issuePath), { recursive: true });
    fs.writeFileSync(issuePath, "# 01: Seed\n\nStatus: ready-for-agent\n");

    const dataDir = path.join(repo, ".taskfold");
    const stores = createTaskfoldFileStores({ dataDir, workspacePath: repo, lazyInit: true });
    const store = new TaskfoldDispatchStore(stores.cards, stores);

    const virtualId = scratchMilestoneId("auth");
    await expect(store.updateMilestone(virtualId, { title: "Renamed" })).rejects.toThrow(/read-only/i);
    await expect(store.archiveMilestone(virtualId)).rejects.toThrow(/read-only/i);
    await expect(store.completeMilestone(virtualId)).rejects.toThrow(/read-only/i);

    const customMilestone = await store.createMilestone({ boardId: "default", title: "Release Cut" });
    const card = (await store.list())[0]!;
    const moved = await store.moveMilestone(card.id, { milestoneId: customMilestone.id });
    expect(moved.milestoneId).toBe(customMilestone.id);
    expect(fs.existsSync(issuePath)).toBe(true);

    // Creating a new native card lands in .taskfold/cards/, never in .scratch/
    const created = await store.create({ boardId: "default", title: "Native follow-up" });
    expect(created.scratch).toBeUndefined();
    expect(fs.readdirSync(path.join(dataDir, "cards")).length).toBe(1);
    expect(fs.readdirSync(path.dirname(issuePath))).toEqual(["01-seed.md"]);
  });

  it("allows manual status override on blocked_by .scratch cards, claims todo scratch tickets, and resolves feature#NN lookup", async () => {
    const repo = makeTempDir("tf-proj-claim-");
    fs.mkdirSync(path.join(repo, ".scratch", "auth", "issues"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, ".scratch", "auth", "issues", "01-base.md"),
      "# 01: Base\n\nStatus: ready-for-agent\n",
    );
    fs.writeFileSync(
      path.join(repo, ".scratch", "auth", "issues", "02-child.md"),
      "# 02: Child\n\nStatus: ready-for-agent\nBlocked by: #01\n",
    );

    const stores = createTaskfoldFileStores({
      dataDir: path.join(repo, ".taskfold"),
      workspacePath: repo,
      lazyInit: true,
    });
    const store = new TaskfoldDispatchStore(stores.cards, stores);
    const cards = await store.list();

    expect(resolveTaskfoldCardByIdOrPrefix(cards, "AUTH#2").card?.displayId).toBe("auth#02");
    expect(resolveTaskfoldCardByIdOrPrefix(cards, "auth#01").card?.displayId).toBe("auth#01");

    const child = resolveTaskfoldCardByIdOrPrefix(cards, "auth#02").card!;
    const overridden = await store.update(child.id, { status: "running" });
    expect(overridden.status).toBe("running");

    const baseCard = resolveTaskfoldCardByIdOrPrefix(cards, "auth#01").card!;
    const claimed = await store.claim(baseCard.id, {
      ownerId: "agent-alpha",
      ttlSeconds: 300,
    });
    expect(claimed.card.status).toBe("running");
    expect(claimed.card.metadata?.claim?.ownerId).toBe("agent-alpha");
  });
});
