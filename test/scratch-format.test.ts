import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  mapScratchStatusToTaskfold,
  mapTaskfoldStatusToScratch,
  parseScratchFeatureOverview,
  parseScratchIssueMarkdown,
  parseTriageLabelsConfig,
  patchScratchIssueMarkdown,
} from "../packages/core/src/scratch-format.js";
import {
  listScratchFeatures,
  listScratchIssueFiles,
  resolveTaskfoldScratchRoot,
  scratchDeterministicUuid,
  scratchEntityKey,
} from "../packages/core/src/scratch-paths.js";
import { UNCONFIGURED_STATUS_REGISTRY } from "../packages/core/src/status-registry.js";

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

describe("scratch-paths", () => {
  it("prefers worktree .scratch over main checkout and falls back to main checkout when absent", () => {
    const mainRoot = makeTempDir("tf-main-");
    const worktreeWithScratch = makeTempDir("tf-wt-a-");
    const worktreeWithoutScratch = makeTempDir("tf-wt-b-");
    fs.mkdirSync(path.join(mainRoot, ".scratch", "auth", "issues"), { recursive: true });
    fs.mkdirSync(path.join(worktreeWithScratch, ".scratch", "auth", "issues"), { recursive: true });

    const direct = resolveTaskfoldScratchRoot({
      workspacePath: worktreeWithScratch,
      mainCheckoutRoot: mainRoot,
    });
    expect(direct?.worktreeScoped).toBe(true);
    expect(direct?.scratchRoot).toBe(fs.realpathSync(path.join(worktreeWithScratch, ".scratch")));

    const fallback = resolveTaskfoldScratchRoot({
      workspacePath: worktreeWithoutScratch,
      mainCheckoutRoot: mainRoot,
    });
    expect(fallback?.worktreeScoped).toBe(false);
    expect(fallback?.scratchRoot).toBe(fs.realpathSync(path.join(mainRoot, ".scratch")));

    const keyA = scratchEntityKey(direct!.scratchRoot, "auth/issues/01-task.md");
    const keyB = scratchEntityKey(fallback!.scratchRoot, "auth/issues/01-task.md");
    expect(keyA).not.toBe(keyB);
  });

  it("enumerates feature dirs and sorts issue files numerically without descending into hidden dirs", () => {
    const root = makeTempDir("tf-list-");
    const scratch = path.join(root, ".scratch");
    fs.mkdirSync(path.join(scratch, ".hidden"), { recursive: true });
    fs.mkdirSync(path.join(scratch, "zeta", "issues"), { recursive: true });
    fs.mkdirSync(path.join(scratch, "alpha", "issues"), { recursive: true });
    fs.writeFileSync(path.join(scratch, "README.md"), "ignore file");
    fs.writeFileSync(path.join(scratch, "alpha", "issues", "10-last.md"), "# 10: Last\n");
    fs.writeFileSync(path.join(scratch, "alpha", "issues", "02-second.md"), "# 02: Second\n");
    fs.writeFileSync(path.join(scratch, "alpha", "issues", "01-first.md"), "# 01: First\n");

    expect(listScratchFeatures(scratch)).toEqual(["alpha", "zeta"]);
    expect(listScratchIssueFiles(scratch, "alpha")).toEqual([
      "01-first.md",
      "02-second.md",
      "10-last.md",
    ]);
    expect(scratchDeterministicUuid("a")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});

describe("triage-labels config", () => {
  it("reads Markdown table overrides from docs/agents/triage-labels.md and falls back silently otherwise", () => {
    const root = makeTempDir("tf-triage-");
    expect(parseTriageLabelsConfig(root).toTracker["ready-for-agent"]).toBe("ready-for-agent");

    fs.mkdirSync(path.join(root, "docs", "agents"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "docs", "agents", "triage-labels.md"),
      "Freeform notes with no table at all.\n",
    );
    expect(parseTriageLabelsConfig(root).toTracker["needs-info"]).toBe("needs-info");

    fs.writeFileSync(
      path.join(root, "docs", "agents", "triage-labels.md"),
      [
        "# Triage Labels",
        "",
        "| Label in mattpocock/skills | Label in our tracker |",
        "|---|---|",
        "| `ready-for-agent` | `agent-ready` |",
        "| `ready-for-human` | `human-action` |",
        "| `needs-info` | `blocked-question` |",
      ].join("\n"),
    );
    const custom = parseTriageLabelsConfig(root);
    expect(custom.toTracker["ready-for-agent"]).toBe("agent-ready");
    expect(custom.toRole["agent-ready"]).toBe("ready-for-agent");
    expect(custom.toRole["human-action"]).toBe("ready-for-human");
    expect(custom.toRole["blocked-question"]).toBe("needs-info");
  });
});

describe("scratch-format parser and lossless writer", () => {
  it("parses to-tickets bold headers, code blocks, checklists, blocked_by, and Answer", () => {
    const raw = [
      "# 02: Implement session refresh",
      "",
      "**Status:** ready-for-agent",
      "**Blocked by:** #01, auth/04",
      "**Type:** research",
      "",
      "**What to build:**",
      "Refresh expired tokens without logging out.",
      "",
      "```markdown",
      "# Fake Header Inside Code Fence",
      "Status: bogus",
      "Blocked by: #99",
      "```",
      "",
      "**Acceptance criteria:**",
      "- [ ] Refresh token rotates",
      "- [x] Unit test covers clock skew",
      "",
      "## Question",
      "Should refresh be idempotent?",
      "",
      "## Answer",
      "Yes, keep a 30s grace window.",
      "",
      "## Custom Trailing Section",
      "Leave this paragraph untouched verbatim.",
      "",
    ].join("\n");

    const parsed = parseScratchIssueMarkdown(raw, {
      scratchRoot: "/repo/.scratch",
      feature: "auth",
      fileName: "02-implement-session-refresh.md",
      relativePath: "auth/issues/02-implement-session-refresh.md",
      registry: UNCONFIGURED_STATUS_REGISTRY,
    });

    expect(parsed.title).toBe("Implement session refresh");
    expect(parsed.displayId).toBe("auth#02");
    expect(parsed.issueNumber).toBe(2);
    expect(parsed.status).toBe("todo");
    expect(parsed.labels).toContain("ready-for-agent");
    expect(parsed.labels).toContain("wayfinder:research");
    expect(parsed.typeTag).toBe("research");
    expect(parsed.blockedBy).toEqual([
      { raw: "#01", feature: "auth", issueNumber: 1, key: "auth#01" },
      { raw: "auth/04", feature: "auth", issueNumber: 4, key: "auth#04" },
    ]);
    expect(parsed.notes).toContain("# Fake Header Inside Code Fence");
    expect(parsed.notes).toContain("- [ ] Refresh token rotates");
    expect(parsed.notes).toContain("## Answer");
    expect(parsed.notes).toContain("Leave this paragraph untouched verbatim.");

    const patched = patchScratchIssueMarkdown(raw, {
      status: "done",
      blockedBy: [],
      addComments: [{ author: "john", body: "Verified locally", createdAt: Date.UTC(2026, 11, 7, 10, 0) }],
      statusRegistry: UNCONFIGURED_STATUS_REGISTRY,
    });

    expect(patched).not.toMatch(/TASKFOLD/);
    expect(patched).toContain("# 02: Implement session refresh");
    expect(patched).toContain("**Status:** resolved");
    expect(patched).toContain("**Blocked by:** None (can start immediately)");
    expect(patched).toContain("**Type:** research");
    expect(patched).toContain("Status: bogus");
    expect(patched).toContain("## Custom Trailing Section\nLeave this paragraph untouched verbatim.");
    expect(patched).toContain("## Comments");
    expect(patched).toContain("Verified locally");
  });

  it("handles wayfinder tickets with missing Status line and inserts Status cleanly only on writeback", () => {
    const raw = [
      "# 01: Explore storage options",
      "",
      "Status not yet set; plain wayfinder draft.",
      "",
      "Blocked by: None (can start immediately)",
      "",
      "- [ ] Benchmark SQLite vs JSON",
    ].join("\n");

    const parsed = parseScratchIssueMarkdown(raw, {
      scratchRoot: "/repo/.scratch",
      feature: "storage",
      fileName: "01-explore-storage.md",
      relativePath: "storage/issues/01-explore-storage.md",
      registry: UNCONFIGURED_STATUS_REGISTRY,
    });

    expect(parsed.status).toBe("todo");
    expect(parsed.labels).toEqual([]);
    expect(parsed.blockedBy).toEqual([]);

    const patched = patchScratchIssueMarkdown(raw, {
      title: "Benchmark storage engines",
      status: "running",
      statusRegistry: UNCONFIGURED_STATUS_REGISTRY,
    });
    expect(patched).toContain("# 01: Benchmark storage engines");
    expect(patched).toContain("Status: claimed");
    expect(patched).toContain("- [ ] Benchmark SQLite vs JSON");
    expect(patched).not.toMatch(/TASKFOLD/);
  });

  it("maps statuses bidirectionally including needs-triage, needs-info, ready-for-human, resolved, and wontfix", () => {
    expect(
      mapScratchStatusToTaskfold("needs-triage", { registry: UNCONFIGURED_STATUS_REGISTRY }).status,
    ).toBe("triage");
    expect(
      mapScratchStatusToTaskfold("needs-info", { registry: UNCONFIGURED_STATUS_REGISTRY }),
    ).toMatchObject({ status: "triage", labels: ["needs-info"] });
    expect(
      mapScratchStatusToTaskfold("ready-for-human", { registry: UNCONFIGURED_STATUS_REGISTRY }),
    ).toMatchObject({ status: "todo", labels: ["ready-for-human"] });
    expect(
      mapScratchStatusToTaskfold("wontfix", { registry: UNCONFIGURED_STATUS_REGISTRY }).status,
    ).toBe("cancelled");

    expect(
      mapTaskfoldStatusToScratch("done", [], { registry: UNCONFIGURED_STATUS_REGISTRY }),
    ).toBe("resolved");
    expect(
      mapTaskfoldStatusToScratch("cancelled", [], { registry: UNCONFIGURED_STATUS_REGISTRY }),
    ).toBe("wontfix");
    expect(
      mapTaskfoldStatusToScratch("todo", ["ready-for-human"], {
        registry: UNCONFIGURED_STATUS_REGISTRY,
      }),
    ).toBe("ready-for-human");
  });

  it("extracts feature title from spec.md or map.md headings", () => {
    const root = makeTempDir("tf-feature-");
    const featDir = path.join(root, ".scratch", "billing");
    fs.mkdirSync(featDir, { recursive: true });
    fs.writeFileSync(path.join(featDir, "map.md"), "# Billing Wayfinder Map\n\n## Destination\nShip billing\n");
    expect(parseScratchFeatureOverview(featDir, "billing")).toMatchObject({
      title: "Billing Wayfinder Map",
      hasMap: true,
      hasSpec: false,
    });
  });
});
