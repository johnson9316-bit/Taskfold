import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "@taskfold/cli/cli.js";
import {
  renderTaskfoldBoardSkill,
  SKILL_TARGETS,
  setupMattpocockSkillsRepo,
} from "@taskfold/cli/commands/skills.js";
import { TASKFOLD_CLI_EXIT_CODES } from "@taskfold/cli/errors.js";
import { cleanupTempDirs, makeTempDir, makeTempGitRepo } from "./helpers/cli-harness.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const canonicalSkillPath = path.join(repoRoot, "skills", "taskfold-board", "SKILL.md");
const antigravityTemplateSkillPath = path.join(
  repoRoot,
  "packages",
  "antigravity",
  "plugin-template",
  "skills",
  "taskfold-board",
  "SKILL.md",
);

afterEach(() => {
  cleanupTempDirs();
});

async function execCli(
  argv: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const stdin = new PassThrough();
  stdin.end("");
  const code = await runCli({
    argv,
    cwd,
    env,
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

describe("canonical taskfold-board SKILL.md", () => {
  it("matches renderTaskfoldBoardSkill() verbatim and aligns antigravity plugin template", () => {
    const rendered = renderTaskfoldBoardSkill();
    expect(fs.existsSync(canonicalSkillPath)).toBe(true);
    expect(fs.readFileSync(canonicalSkillPath, "utf8")).toBe(rendered);
    expect(fs.readFileSync(antigravityTemplateSkillPath, "utf8")).toBe(rendered);
  });

  it("documents MCP-first tools, 5 hosts, CLI fallback, .scratch/ rules, and .taskfold/ boundary", () => {
    const skill = renderTaskfoldBoardSkill();

    expect(skill.startsWith("---\n")).toBe(true);
    expect(skill).toMatch(/^name:\s*taskfold-board$/m);
    expect(skill).toMatch(/^description:/m);

    // 8 MCP tools + 5 target hosts
    for (const tool of [
      "open_board",
      "taskfold_list",
      "taskfold_read",
      "taskfold_create",
      "taskfold_update",
      "taskfold_move",
      "taskfold_claim",
      "taskfold_complete",
    ]) {
      expect(skill).toContain(tool);
    }
    for (const host of ["Antigravity", "VS Code", "Claude", "Codex", "DSH"]) {
      expect(skill).toContain(host);
    }

    // CLI fallback commands
    for (const cmd of [
      "taskfold init",
      "taskfold mcp install",
      "taskfold skill install",
      "taskfold hooks install",
      "taskfold setup-skills",
      "taskfold guidelines",
      "taskfold frontier",
      "taskfold brief",
      "taskfold verify",
      "taskfold ask",
      "taskfold wait",
      "taskfold answer",
      "taskfold milestone",
      "taskfold docs",
      "taskfold source",
      "taskfold attach",
    ]) {
      expect(skill).toContain(cmd);
    }

    // Zero-intrusion .scratch/ rules + strict .taskfold/ no-hand-edit boundary
    expect(skill).toContain(".scratch/");
    expect(skill).toContain("taskfold claim");
    expect(skill).toContain("taskfold release");
    expect(skill).toContain("taskfold comment");
    for (const protectedPath of [
      ".taskfold/cards/*.md",
      ".taskfold/milestones/*.md",
      ".taskfold/config.yml",
      ".taskfold/documents/*.json",
      ".taskfold/scratch-meta/**",
      ".taskfold/.runtime/**",
      ".taskfold/.locks/**",
    ]) {
      expect(skill).toContain(protectedPath);
    }
  });
});

describe("taskfold setup-skills compatibility", () => {
  it("setup-skills --json creates/preserves docs/agents/* and updates AGENTS.md + CLAUDE.md", async () => {
    const repo = makeTempGitRepo();
    fs.mkdirSync(path.join(repo, "docs", "agents"), { recursive: true });
    const domainDoc = path.join(repo, "docs", "agents", "domain.md");
    fs.writeFileSync(domainDoc, "# Custom Domain\nPreserved.\n");

    const res = await execCli(["setup-skills", "--json"], repo);
    expect(res.code, res.stderr).toBe(0);
    const payload = JSON.parse(res.stdout) as {
      schemaVersion: number;
      kind: string;
      repoRoot: string;
      agentDocs: Array<{ path: string; action: string }>;
      guidelines: Array<{ path: string; action: string }>;
    };
    expect(payload.schemaVersion).toBe(1);
    expect(payload.kind).toBe("setup-skills");
    expect(payload.repoRoot).toBe(repo);
    expect(fs.readFileSync(domainDoc, "utf8")).toBe("# Custom Domain\nPreserved.\n");
    expect(fs.existsSync(path.join(repo, "docs", "agents", "issue-tracker.md"))).toBe(true);
    expect(fs.existsSync(path.join(repo, "docs", "agents", "triage-labels.md"))).toBe(true);
    expect(fs.readFileSync(path.join(repo, "AGENTS.md"), "utf8")).toContain("TASKFOLD GUIDELINES START");
    expect(fs.readFileSync(path.join(repo, "CLAUDE.md"), "utf8")).toContain("TASKFOLD GUIDELINES START");

    const direct = setupMattpocockSkillsRepo(repo);
    expect(direct.agentDocs.every((entry) => entry.action === "preserved")).toBe(true);
    expect(direct.guidelines.every((entry) => entry.action === "unchanged")).toBe(true);
  });
});

describe("taskfold skill install | uninstall | status", () => {
  it("project scope install deduplicates .agents/skills across codex/vscode/antigravity and is idempotent", async () => {
    const repo = makeTempGitRepo();
    const subDir = path.join(repo, "packages", "app");
    fs.mkdirSync(subDir, { recursive: true });

    const first = await execCli(["skill", "install", "--json"], subDir);
    expect(first.code, first.stderr).toBe(0);
    const firstJson = JSON.parse(first.stdout) as {
      schemaVersion: number;
      kind: string;
      scope: string;
      targets: string[];
      files: Array<{ path: string; targets: string[]; action: string }>;
    };

    const claudePath = path.join(repo, ".claude", "skills", "taskfold-board", "SKILL.md");
    const agentsPath = path.join(repo, ".agents", "skills", "taskfold-board", "SKILL.md");
    const dshPath = path.join(repo, ".dsh", "skills", "taskfold-board", "SKILL.md");

    expect(firstJson).toEqual({
      schemaVersion: 1,
      kind: "skill",
      scope: "project",
      targets: [...SKILL_TARGETS],
      files: [
        { path: claudePath, targets: ["claude"], action: "created" },
        { path: agentsPath, targets: ["codex", "vscode", "antigravity"], action: "created" },
        { path: dshPath, targets: ["dsh"], action: "created" },
      ],
    });

    for (const file of [claudePath, agentsPath, dshPath]) {
      expect(fs.readFileSync(file, "utf8")).toBe(renderTaskfoldBoardSkill());
    }
    // Does not initialize .taskfold/ or write under subDir
    expect(fs.existsSync(path.join(repo, ".taskfold"))).toBe(false);
    expect(fs.existsSync(path.join(subDir, ".agents"))).toBe(false);

    // Rerunning produces unchanged and preserves mtime
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(agentsPath, past, past);
    const second = await execCli(["skill", "install", "--json"], repo);
    expect(second.code, second.stderr).toBe(0);
    const secondJson = JSON.parse(second.stdout) as typeof firstJson;
    expect(secondJson.files.map((entry) => entry.action)).toEqual(["unchanged", "unchanged", "unchanged"]);
    expect(fs.statSync(agentsPath).mtimeMs).toBe(past.getTime());

    // Modified file gets updated while untouched files stay unchanged
    fs.writeFileSync(agentsPath, "# stale content\n", "utf8");
    const third = await execCli(["skill", "install", "--json"], repo);
    expect(third.code, third.stderr).toBe(0);
    const thirdJson = JSON.parse(third.stdout) as typeof firstJson;
    expect(thirdJson.files).toEqual([
      { path: claudePath, targets: ["claude"], action: "unchanged" },
      { path: agentsPath, targets: ["codex", "vscode", "antigravity"], action: "updated" },
      { path: dshPath, targets: ["dsh"], action: "unchanged" },
    ]);
    expect(fs.readFileSync(agentsPath, "utf8")).toBe(renderTaskfoldBoardSkill());
  });

  it("supports individual --target selection in project scope", async () => {
    const repo = makeTempGitRepo();
    const dshOnly = await execCli(["skill", "install", "--target", "dsh", "--json"], repo);
    expect(dshOnly.code, dshOnly.stderr).toBe(0);
    expect(JSON.parse(dshOnly.stdout)).toEqual({
      schemaVersion: 1,
      kind: "skill",
      scope: "project",
      targets: ["dsh"],
      files: [
        {
          path: path.join(repo, ".dsh", "skills", "taskfold-board", "SKILL.md"),
          targets: ["dsh"],
          action: "created",
        },
      ],
    });
    expect(fs.existsSync(path.join(repo, ".agents"))).toBe(false);
    expect(fs.existsSync(path.join(repo, ".claude"))).toBe(false);
  });

  it("user scope install isolates inside env.HOME (and USERPROFILE fallback) across all 4 global paths", async () => {
    const repo = makeTempGitRepo();
    const tempHome = makeTempDir("taskfold-skill-home-");

    const res = await execCli(
      ["skill", "install", "--scope", "user", "--target", "all", "--json"],
      repo,
      { ...process.env, HOME: tempHome, USERPROFILE: tempHome },
    );
    expect(res.code, res.stderr).toBe(0);
    const payload = JSON.parse(res.stdout) as {
      schemaVersion: number;
      kind: string;
      scope: string;
      targets: string[];
      files: Array<{ path: string; targets: string[]; action: string }>;
    };

    const claudeGlobal = path.join(tempHome, ".claude", "skills", "taskfold-board", "SKILL.md");
    const agentsGlobal = path.join(tempHome, ".agents", "skills", "taskfold-board", "SKILL.md");
    const antigravityGlobal = path.join(tempHome, ".gemini", "config", "skills", "taskfold-board", "SKILL.md");
    const dshGlobal = path.join(tempHome, ".dsh", "skills", "taskfold-board", "SKILL.md");

    expect(payload).toEqual({
      schemaVersion: 1,
      kind: "skill",
      scope: "user",
      targets: [...SKILL_TARGETS],
      files: [
        { path: claudeGlobal, targets: ["claude"], action: "created" },
        { path: agentsGlobal, targets: ["codex", "vscode"], action: "created" },
        { path: antigravityGlobal, targets: ["antigravity"], action: "created" },
        { path: dshGlobal, targets: ["dsh"], action: "created" },
      ],
    });

    for (const file of [claudeGlobal, agentsGlobal, antigravityGlobal, dshGlobal]) {
      expect(file.startsWith(tempHome)).toBe(true);
      expect(fs.readFileSync(file, "utf8")).toBe(renderTaskfoldBoardSkill());
    }
    expect(fs.existsSync(path.join(repo, ".claude"))).toBe(false);
    expect(fs.existsSync(path.join(repo, ".agents"))).toBe(false);

    // Also verifies USERPROFILE fallback when HOME is empty/unset
    const altHome = makeTempDir("taskfold-skill-userprofile-");
    const userProfileRes = await execCli(
      ["skill", "install", "--scope", "user", "--target", "claude", "--json"],
      repo,
      { HOME: "", USERPROFILE: altHome },
    );
    expect(userProfileRes.code, userProfileRes.stderr).toBe(0);
    expect(fs.existsSync(path.join(altHome, ".claude", "skills", "taskfold-board", "SKILL.md"))).toBe(true);
  });

  it("status reports installed/upToDate and uninstall removes SKILL.md without deleting sibling skills", async () => {
    const repo = makeTempGitRepo();
    const siblingSkill = path.join(repo, ".agents", "skills", "delegate", "SKILL.md");
    fs.mkdirSync(path.dirname(siblingSkill), { recursive: true });
    fs.writeFileSync(siblingSkill, "# delegate\n", "utf8");

    const beforeStatus = await execCli(["skill", "status", "--json"], repo);
    expect(beforeStatus.code, beforeStatus.stderr).toBe(0);
    const beforeJson = JSON.parse(beforeStatus.stdout) as {
      files: Array<{ path: string; targets: string[]; installed: boolean; upToDate: boolean }>;
    };
    expect(beforeJson.files.every((entry) => !entry.installed && !entry.upToDate)).toBe(true);
    expect(fs.existsSync(path.join(repo, ".claude"))).toBe(false);

    await execCli(["skill", "install", "--json"], repo);

    const installedStatus = await execCli(["skill", "status", "--json"], repo);
    expect(installedStatus.code, installedStatus.stderr).toBe(0);
    const installedJson = JSON.parse(installedStatus.stdout) as typeof beforeJson;
    expect(installedJson.files.every((entry) => entry.installed && entry.upToDate)).toBe(true);

    // Outdated detection
    const claudeSkill = path.join(repo, ".claude", "skills", "taskfold-board", "SKILL.md");
    fs.writeFileSync(claudeSkill, "# outdated\n", "utf8");
    const outdatedStatus = await execCli(["skill", "status", "--target", "claude", "--json"], repo);
    expect(JSON.parse(outdatedStatus.stdout).files).toEqual([
      { path: claudeSkill, targets: ["claude"], installed: true, upToDate: false },
    ]);

    // Extra user file in taskfold-board/ prevents pruning that folder, while empty ones prune cleanly
    const dshExtra = path.join(repo, ".dsh", "skills", "taskfold-board", "notes.txt");
    fs.writeFileSync(dshExtra, "keep me\n", "utf8");

    const uninstallRes = await execCli(["skill", "uninstall", "--json"], repo);
    expect(uninstallRes.code, uninstallRes.stderr).toBe(0);
    expect(JSON.parse(uninstallRes.stdout).files.map((entry: { action: string }) => entry.action)).toEqual([
      "removed",
      "removed",
      "removed",
    ]);

    expect(fs.existsSync(claudeSkill)).toBe(false);
    expect(fs.existsSync(path.join(repo, ".claude", "skills", "taskfold-board"))).toBe(false);
    expect(fs.existsSync(path.join(repo, ".agents", "skills", "taskfold-board"))).toBe(false);
    expect(fs.readFileSync(siblingSkill, "utf8")).toBe("# delegate\n");
    expect(fs.existsSync(path.join(repo, ".dsh", "skills", "taskfold-board", "SKILL.md"))).toBe(false);
    expect(fs.readFileSync(dshExtra, "utf8")).toBe("keep me\n");

    const againUninstall = await execCli(["skill", "uninstall", "--json"], repo);
    expect(againUninstall.code, againUninstall.stderr).toBe(0);
    expect(JSON.parse(againUninstall.stdout).files.map((entry: { action: string }) => entry.action)).toEqual([
      "unchanged",
      "unchanged",
      "unchanged",
    ]);
  });

  it("prints readable text output and rejects invalid --target or --scope", async () => {
    const repo = makeTempGitRepo();
    const installText = await execCli(["skill", "install", "--target", "claude"], repo);
    expect(installText.code, installText.stderr).toBe(0);
    expect(installText.stdout).toContain("created");
    expect(installText.stdout).toContain("(claude)");

    const statusText = await execCli(["skill", "status", "--target", "claude"], repo);
    expect(statusText.code, statusText.stderr).toBe(0);
    expect(statusText.stdout).toContain("installed");

    const uninstallText = await execCli(["skill", "uninstall", "--target", "claude"], repo);
    expect(uninstallText.code, uninstallText.stderr).toBe(0);
    expect(uninstallText.stdout).toContain("removed");

    const badTarget = await execCli(["skill", "install", "--target", "bogus", "--json"], repo);
    expect(badTarget.code).toBe(TASKFOLD_CLI_EXIT_CODES.INVALID_ARGUMENT);
    expect(JSON.parse(badTarget.stderr).error.code).toBe("INVALID_ARGUMENT");

    const badScope = await execCli(["skill", "status", "--scope", "global", "--json"], repo);
    expect(badScope.code).toBe(TASKFOLD_CLI_EXIT_CODES.INVALID_ARGUMENT);
    expect(JSON.parse(badScope.stderr).error.code).toBe("INVALID_ARGUMENT");
  });
});
