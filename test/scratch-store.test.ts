import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTaskfoldFileStores } from "../packages/core/src/file-store.js";
import { TASKFOLD_FORMAT_VERSION, readFormatVersion } from "../packages/core/src/file-store-format.js";
import { discoverTaskfoldProjectDocuments } from "../packages/core/src/project-document-discovery.js";
import { scratchMilestoneId } from "../packages/core/src/scratch-paths.js";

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

describe("scratch-store and lazy .taskfold/ dual-source adapter", () => {
  it("reads .scratch/ natively with lazyInit without creating .taskfold/, then lazily creates sidecars on write while keeping format_version 5", async () => {
    const repo = makeTempDir("tf-scratch-lazy-");
    const issuesDir = path.join(repo, ".scratch", "auth", "issues");
    fs.mkdirSync(issuesDir, { recursive: true });
    fs.writeFileSync(path.join(repo, ".scratch", "auth", "spec.md"), "# Auth Spec\n\nGoals.\n");
    const firstIssuePath = path.join(issuesDir, "01-db-migration.md");
    const secondIssuePath = path.join(issuesDir, "02-login-route.md");
    fs.writeFileSync(
      firstIssuePath,
      "# 01: DB Migration\n\n**Status:** ready-for-agent\n\nCreate user table.\n",
    );
    fs.writeFileSync(
      secondIssuePath,
      "# 02: Login Route\n\n**Status:** ready-for-agent\n**Blocked by:** #01\n\nPOST /login\n",
    );

    const dataDir = path.join(repo, ".taskfold");
    const stores = createTaskfoldFileStores({
      dataDir,
      workspacePath: repo,
      lazyInit: true,
    });

    const entries = await stores.cards.entries();
    expect(entries).toHaveLength(2);
    const card1 = entries.find((e) => e.value.card.displayId === "auth#01")!.value.card;
    const card2 = entries.find((e) => e.value.card.displayId === "auth#02")!.value.card;
    expect(card2.metadata?.links).toEqual([
      expect.objectContaining({ type: "blocked_by", targetCardId: card1.id }),
    ]);

    const milestones = await stores.milestones.entries();
    expect(milestones).toHaveLength(1);
    expect(milestones[0]!.value.milestone.id).toBe(scratchMilestoneId("auth"));
    expect(milestones[0]!.value.milestone.title).toBe("Auth Spec");

    // Read-only browsing must NOT create .taskfold/
    expect(fs.existsSync(dataDir)).toBe(false);

    // Sidecar write (move card to review override + priority + claim + archive check) lazily creates .taskfold/ at format_version 5
    const swapped = await stores.cards.compareAndSwap(card1.id, card1.revision, {
      version: 1,
      card: {
        ...card1,
        status: "claimed",
        delivery: { implementationState: "code_complete", verificationState: "human_required", updatedAt: 1000 },
        priority: "high",
        updatedAt: Date.now(),
        metadata: {
          ...card1.metadata,
          questions: [{ id: "q1", text: "Keep cookie name?", status: "open", askedAt: 1000 }],
        },
      },
    });
    expect(swapped).toBe(true);
    expect(fs.existsSync(dataDir)).toBe(true);
    expect(readFormatVersion(path.join(dataDir, "config.yml"))).toBe(TASKFOLD_FORMAT_VERSION);

    const afterWrite = await stores.cards.lookup(card1.id);
    expect(afterWrite?.card.status).toBe("claimed");
    expect(afterWrite?.card.delivery?.implementationState).toBe("code_complete");
    expect(afterWrite?.card.priority).toBe("high");
    expect(afterWrite?.card.metadata?.questions).toHaveLength(1);
    // .scratch file stays clean: no TASKFOLD sentinel blocks!
    const rawOnDisk = fs.readFileSync(firstIssuePath, "utf8");
    expect(rawOnDisk).not.toMatch(/TASKFOLD/);

    // Archiving .scratch card stays in sidecar and never deletes physical .scratch file
    const archived = await stores.cards.compareAndSwap(card1.id, afterWrite!.card.revision, {
      version: 1,
      card: {
        ...afterWrite!.card,
        metadata: { ...afterWrite!.card.metadata, archivedAt: 2000 },
      },
    });
    expect(archived).toBe(true);
    expect(fs.existsSync(firstIssuePath)).toBe(true);
    expect((await stores.cards.lookup(card1.id))?.card.metadata?.archivedAt).toBe(2000);
  });

  it("detects external .scratch edits to advance revision and reconciles sidecar across external rename", async () => {
    const repo = makeTempDir("tf-scratch-ext-");
    const issuesDir = path.join(repo, ".scratch", "pay", "issues");
    fs.mkdirSync(issuesDir, { recursive: true });
    const origPath = path.join(issuesDir, "01-checkout.md");
    fs.writeFileSync(origPath, "# 01: Checkout\n\nStatus: ready-for-agent\n\nInitial body.\n");

    const stores = createTaskfoldFileStores({
      dataDir: path.join(repo, ".taskfold"),
      workspacePath: repo,
      lazyInit: true,
    });
    const before = (await stores.cards.entries())[0]!.value.card;
    const saved = await stores.cards.compareAndSwap(before.id, before.revision, {
      version: 1,
      card: { ...before, priority: "urgent", position: 4200 },
    });
    expect(saved).toBe(true);
    const v1 = stores.dataVersion();

    // External agent edits body directly
    fs.writeFileSync(
      origPath,
      "# 01: Checkout\n\nStatus: claimed\n\nUpdated body by external agent.\n",
    );
    const v2 = stores.dataVersion();
    expect(v2).not.toBe(v1);

    const afterExternalEdit = (await stores.cards.lookup(before.id))!.card;
    expect(afterExternalEdit.status).toBe("claimed");
    expect(afterExternalEdit.revision).toBeGreaterThan(before.revision + 1);
    expect(afterExternalEdit.priority).toBe("urgent");

    // Stale writer holding pre-external revision must lose CAS
    const staleWrite = await stores.cards.compareAndSwap(before.id, before.revision + 1, {
      version: 1,
      card: { ...before, status: "done" },
    });
    expect(staleWrite).toBe(false);

    // External rename preserving same content preserves sidecar priority & position!
    const renamedPath = path.join(issuesDir, "01-stripe-checkout.md");
    fs.renameSync(origPath, renamedPath);
    const afterRename = (await stores.cards.entries())[0]!.value.card;
    expect(afterRename.priority).toBe("urgent");
    expect(afterRename.position).toBe(4200);
  });

  it("isolates sidecar metadata across worktree-scoped vs main-checkout .scratch roots", async () => {
    const mainRoot = makeTempDir("tf-wt-main-");
    const wtRoot = makeTempDir("tf-wt-branch-");
    fs.mkdirSync(path.join(mainRoot, ".scratch", "feat", "issues"), { recursive: true });
    fs.mkdirSync(path.join(wtRoot, ".scratch", "feat", "issues"), { recursive: true });
    fs.writeFileSync(
      path.join(mainRoot, ".scratch", "feat", "issues", "01-task.md"),
      "# 01: Main copy\n\nStatus: ready-for-agent\n",
    );
    fs.writeFileSync(
      path.join(wtRoot, ".scratch", "feat", "issues", "01-task.md"),
      "# 01: Branch copy\n\nStatus: ready-for-agent\n",
    );

    const dataDir = path.join(mainRoot, ".taskfold");
    const mainStore = createTaskfoldFileStores({ dataDir, workspacePath: mainRoot, lazyInit: true });
    const wtStore = createTaskfoldFileStores({ dataDir, workspacePath: wtRoot, lazyInit: true });

    const mainCard = (await mainStore.cards.entries())[0]!.value.card;
    const wtCard = (await wtStore.cards.entries())[0]!.value.card;
    expect(mainCard.title).toBe("Main copy");
    expect(wtCard.title).toBe("Branch copy");
    expect(mainCard.id).not.toBe(wtCard.id);

    await wtStore.cards.compareAndSwap(wtCard.id, wtCard.revision, {
      version: 1,
      card: { ...wtCard, priority: "high" },
    });

    expect((await wtStore.cards.lookup(wtCard.id))?.card.priority).toBe("high");
    expect((await mainStore.cards.lookup(mainCard.id))?.card.priority).toBe("normal");
  });

  it("discovers mattpocock docs (GLOSSARY, docs/adr, docs/agents, .out-of-scope, .scratch spec/map)", async () => {
    const repo = makeTempDir("tf-docs-");
    fs.mkdirSync(path.join(repo, "docs", "adr"), { recursive: true });
    fs.mkdirSync(path.join(repo, "docs", "agents"), { recursive: true });
    fs.mkdirSync(path.join(repo, ".out-of-scope"), { recursive: true });
    fs.mkdirSync(path.join(repo, ".scratch", "auth"), { recursive: true });
    fs.writeFileSync(path.join(repo, "GLOSSARY.md"), "# Glossary\n");
    fs.writeFileSync(path.join(repo, "GLOSSARY-MAP.md"), "# Glossary Map\n");
    fs.writeFileSync(path.join(repo, "docs", "adr", "0001-local-md.md"), "# ADR 1\n");
    fs.writeFileSync(path.join(repo, "docs", "agents", "issue-tracker.md"), "# Tracker\n");
    fs.writeFileSync(path.join(repo, ".out-of-scope", "billing-v2.md"), "# Out of Scope\n");
    fs.writeFileSync(path.join(repo, ".scratch", "auth", "spec.md"), "# Spec\n");
    fs.writeFileSync(path.join(repo, ".scratch", "auth", "map.md"), "# Map\n");

    const docs = await discoverTaskfoldProjectDocuments(repo);
    const rels = docs.map((d) => d.relativePath);
    expect(rels).toContain("GLOSSARY.md");
    expect(rels).toContain("GLOSSARY-MAP.md");
    expect(rels).toContain("docs/adr/0001-local-md.md");
    expect(rels).toContain("docs/agents/issue-tracker.md");
    expect(rels).toContain(".out-of-scope/billing-v2.md");
    expect(rels).toContain(".scratch/auth/spec.md");
    expect(rels).toContain(".scratch/auth/map.md");
  });
});
