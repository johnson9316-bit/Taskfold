import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../packages/cli/src/cli.js";
import { checkTaskfoldWrite, startSession, stopReminder } from "../packages/cli/src/hooks.js";

const tempDirs: string[] = [];

function makeTempGitRepo(prefix = "tf-cli-scratch-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" });
  return dir;
}

async function execCli(
  argv: string[],
  cwd: string,
  stdinText = "",
): Promise<{ code: number; stdout: string; stderr: string }> {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const stdin = new PassThrough();
  stdin.end(stdinText);
  const code = await runCli({
    argv,
    cwd,
    env: { ...process.env },
    stdin,
    stdout: {
      isTTY: false,
      write: (chunk: string) => {
        stdoutChunks.push(chunk);
        return true;
      },
    } as unknown as NodeJS.WritableStream,
    stderr: {
      isTTY: false,
      write: (chunk: string) => {
        stderrChunks.push(chunk);
        return true;
      },
    } as unknown as NodeJS.WritableStream,
  });
  return { code, stdout: stdoutChunks.join(""), stderr: stderrChunks.join("") };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("CLI .scratch/ integration, lazy init, new commands, and hooks", () => {
  it("runs frontier, brief, list, show on a .scratch-only repo without creating .taskfold/", async () => {
    const repo = makeTempGitRepo();
    const issues = path.join(repo, ".scratch", "auth", "issues");
    fs.mkdirSync(issues, { recursive: true });
    fs.writeFileSync(
      path.join(issues, "01-schema.md"),
      "# 01: Auth schema\n\nStatus: ready-for-agent\n\nCreate schema.\n",
    );
    fs.writeFileSync(
      path.join(issues, "02-login.md"),
      "# 02: Login endpoint\n\nStatus: ready-for-agent\nBlocked by: #01\n\nImplement /login.\n",
    );
    fs.writeFileSync(
      path.join(issues, "03-human.md"),
      "# 03: Provision OAuth client\n\nStatus: ready-for-human\n",
    );

    const frontierRes = await execCli(["frontier", "--json"], repo);
    expect(frontierRes.code, frontierRes.stderr).toBe(0);
    const frontierJson = JSON.parse(frontierRes.stdout);
    expect(frontierJson.kind).toBe("frontier");
    expect(frontierJson.cards.map((c: any) => c.displayId)).toEqual(["auth#01"]);

    const briefRes = await execCli(["brief", "--json"], repo);
    expect(briefRes.code, briefRes.stderr).toBe(0);
    const briefJson = JSON.parse(briefRes.stdout);
    expect(briefJson.total).toBe(3);

    const showRes = await execCli(["show", "auth#02", "--json"], repo);
    expect(showRes.code, showRes.stderr).toBe(0);
    expect(JSON.parse(showRes.stdout).card.displayId).toBe("auth#02");

    // Pure read-only CLI calls must NOT materialize .taskfold/
    expect(fs.existsSync(path.join(repo, ".taskfold"))).toBe(false);
  });

  it("supports direct completion & comments on .scratch cards while keeping card-89 gate on native .taskfold cards", async () => {
    const repo = makeTempGitRepo();
    const issues = path.join(repo, ".scratch", "pay", "issues");
    fs.mkdirSync(issues, { recursive: true });
    const issueFile = path.join(issues, "01-webhook.md");
    fs.writeFileSync(issueFile, "# 01: Webhook handler\n\nStatus: ready-for-agent\n");

    // Claim lazily creates .taskfold/ and locks claim token
    const claimRes = await execCli(["claim", "pay#01", "--owner", "claude", "--json"], repo);
    expect(claimRes.code, claimRes.stderr).toBe(0);
    const claimPayload = JSON.parse(claimRes.stdout);
    expect(claimPayload.kind).toBe("claim");
    expect(claimPayload.card.status).toBe("claimed");
    expect(typeof claimPayload.token).toBe("string");
    expect(fs.existsSync(path.join(repo, ".taskfold"))).toBe(true);

    // Comment appends under ## Comments natively in .scratch
    const commentRes = await execCli(
      ["comment", "pay#01", "Signature checked", "--author", "claude", "--json"],
      repo,
    );
    expect(commentRes.code, commentRes.stderr).toBe(0);
    expect(fs.readFileSync(issueFile, "utf8")).toContain("## Comments");
    expect(fs.readFileSync(issueFile, "utf8")).toContain("Signature checked");

    // Release back to ready-for-agent
    const relRes = await execCli(
      ["release", "pay#01", "--token", claimPayload.token, "--status", "todo", "--json"],
      repo,
    );
    expect(relRes.code, relRes.stderr).toBe(0);
    expect(JSON.parse(relRes.stdout).card.status).toBe("ready-for-agent");

    // .scratch card can be marked done directly without taskfold submit
    const doneRes = await execCli(["update", "pay#01", "--status", "done", "--json"], repo);
    expect(doneRes.code, doneRes.stderr).toBe(0);
    expect(fs.readFileSync(issueFile, "utf8")).toContain("Status: resolved");
    expect(fs.readFileSync(issueFile, "utf8")).not.toMatch(/TASKFOLD/);

    // Native card still enforces card-89 submit gate!
    const createdNative = await execCli(["create", "Native card", "--json"], repo);
    expect(createdNative.code, createdNative.stderr).toBe(0);
    const nativeId = JSON.parse(createdNative.stdout).card.displayId;
    const rejected = await execCli(["update", nativeId, "--status", "done", "--json"], repo);
    expect(rejected.code).not.toBe(0);
    expect(JSON.parse(rejected.stderr).error.code).toBe("REJECTED");
  });

  it("setup-skills idempotently creates missing docs/agents/* and never overwrites user-customized files", async () => {
    const repo = makeTempGitRepo();
    fs.mkdirSync(path.join(repo, "docs", "agents"), { recursive: true });
    const customTracker = path.join(repo, "docs", "agents", "issue-tracker.md");
    fs.writeFileSync(customTracker, "# Custom tracker guide\nUser content preserved.\n");

    const res = await execCli(["setup-skills", "--json"], repo);
    expect(res.code, res.stderr).toBe(0);
    const payload = JSON.parse(res.stdout);
    expect(payload.kind).toBe("setup-skills");
    expect(fs.readFileSync(customTracker, "utf8")).toBe(
      "# Custom tracker guide\nUser content preserved.\n",
    );
    expect(fs.existsSync(path.join(repo, "docs", "agents", "triage-labels.md"))).toBe(true);
    expect(fs.existsSync(path.join(repo, "docs", "agents", "domain.md"))).toBe(true);
    expect(fs.readFileSync(path.join(repo, "AGENTS.md"), "utf8")).toContain(
      "TASKFOLD GUIDELINES START",
    );

    const again = await execCli(["setup-skills", "--json"], repo);
    expect(again.code).toBe(0);
  });

  it("hooks allow .scratch/** & docs/agents/** writes, block .taskfold/scratch-meta/**, and count .scratch edits as progress on Stop", async () => {
    const repo = makeTempGitRepo();
    fs.mkdirSync(path.join(repo, ".scratch", "auth", "issues"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".scratch", "auth", "issues", "01-a.md"), "# 01: A\n\nStatus: ready-for-agent\n");
    await execCli(["init"], repo);
    const dataDir = path.join(repo, ".taskfold");

    expect(checkTaskfoldWrite(path.join(repo, ".scratch", "auth", "issues", "01-a.md"), repo)).toEqual({
      block: false,
    });
    expect(checkTaskfoldWrite(path.join(repo, "docs", "agents", "issue-tracker.md"), repo)).toEqual({
      block: false,
    });
    expect(checkTaskfoldWrite(path.join(repo, "GLOSSARY.md"), repo)).toEqual({ block: false });
    expect(checkTaskfoldWrite(path.join(repo, ".taskfold", "scratch-meta", "abc.json"), repo).block).toBe(
      true,
    );

    // Session start + code change + .scratch update -> stop reminder must NOT fire
    startSession(dataDir, "s-scratch", repo, 1000);
    fs.writeFileSync(path.join(repo, "app.ts"), "export const x = 1;\n");
    fs.writeFileSync(path.join(repo, ".scratch", "auth", "issues", "01-a.md"), "# 01: A\n\nStatus: claimed\n");
    expect(stopReminder(dataDir, "s-scratch", repo, { now: 2000 })).toBeUndefined();

    // Hook session-start also works cleanly when only .scratch/ exists (without .taskfold/)
    const scratchOnly = makeTempGitRepo("tf-hook-scratch-only-");
    fs.mkdirSync(path.join(scratchOnly, ".scratch", "ui", "issues"), { recursive: true });
    fs.writeFileSync(path.join(scratchOnly, ".scratch", "ui", "issues", "01-nav.md"), "# 01: Nav\n\nStatus: ready-for-agent\n");
    const hookRes = await execCli(["hook", "session-start"], scratchOnly, JSON.stringify({ cwd: scratchOnly, session_id: "s0" }));
    expect(hookRes.code, hookRes.stderr).toBe(0);
    expect(hookRes.stdout).toContain("ui#01");
    expect(fs.existsSync(path.join(scratchOnly, ".taskfold"))).toBe(false);
  });
});
