import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createTaskfoldFileStores } from "../packages/core/src/file-store.js";
import {
  CANONICAL_MATTPOCOCK_SKILLS,
  inspectGlobalMattpocockSkills,
  inspectTaskfoldWorkflowEnv,
} from "../packages/core/src/workflow-env.js";
import { cleanupTempDirs, makeTempDir } from "./helpers/cli-harness.js";

afterAll(() => {
  cleanupTempDirs();
});

function git(cwd: string, ...args: string[]): string {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"]) {
    delete env[key];
  }
  return execFileSync(
    "git",
    ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args],
    {
      cwd,
      encoding: "utf8",
      stdio: "pipe",
      env,
    },
  ).trim();
}

function installSkills(skillsRoot: string, names: readonly string[]): void {
  for (const name of names) {
    const dir = path.join(skillsRoot, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\n---\n`);
  }
}

describe("workflow-env", () => {
  it("exposes the 27 canonical mattpocock skills and scans <home>/.agents/skills/<name>/SKILL.md", () => {
    expect(CANONICAL_MATTPOCOCK_SKILLS).toHaveLength(27);
    expect(new Set(CANONICAL_MATTPOCOCK_SKILLS).size).toBe(27);

    const fakeHome = makeTempDir("tf-wf-home-");
    const emptyCheck = inspectGlobalMattpocockSkills(fakeHome);
    expect(emptyCheck).toEqual({
      totalExpected: 27,
      installedCount: 0,
      installedSkills: [],
      missingSkills: [...CANONICAL_MATTPOCOCK_SKILLS],
      agentsDirPath: path.join(fakeHome, ".agents", "skills"),
    });

    // 没有 SKILL.md 的目录不应算作已安装
    fs.mkdirSync(path.join(emptyCheck.agentsDirPath, "wayfinder"), { recursive: true });
    installSkills(emptyCheck.agentsDirPath, ["setup-matt-pocock-skills", "grill-with-docs", "tdd"]);

    const partialCheck = inspectGlobalMattpocockSkills(fakeHome);
    expect(partialCheck.installedCount).toBe(3);
    expect(partialCheck.installedSkills).toEqual([
      "grill-with-docs",
      "setup-matt-pocock-skills",
      "tdd",
    ]);
    expect(partialCheck.missingSkills).toHaveLength(24);
    expect(partialCheck.missingSkills).toContain("wayfinder");

    installSkills(emptyCheck.agentsDirPath, CANONICAL_MATTPOCOCK_SKILLS);
    const fullCheck = inspectGlobalMattpocockSkills(fakeHome);
    expect(fullCheck.installedCount).toBe(27);
    expect(fullCheck.missingSkills).toEqual([]);
  });

  it("inspects fresh and missing workspaces purely read-only without creating .taskfold or .scratch", () => {
    const fakeHome = makeTempDir("tf-wf-home-empty-");
    const missingReport = inspectTaskfoldWorkflowEnv({
      homeDir: fakeHome,
      workspacePath: path.join(fakeHome, "does-not-exist"),
      now: 12345,
    });
    expect(missingReport.checkedAt).toBe(12345);
    expect(missingReport.mcpConnected).toBe(false);
    expect(missingReport.repo).toEqual({
      hasDocsAgentsTracker: false,
      hasDocsAgentsTriageLabels: false,
      hasDocsAgentsDomain: false,
      hasGlossary: false,
      hasAdrDir: false,
      hasTaskfoldDir: false,
      hasScratchDir: false,
    });
    expect(missingReport.scratch).toEqual({
      featureCount: 0,
      totalIssues: 0,
      frontierCount: 0,
      blockedCount: 0,
      completedCount: 0,
      features: [],
    });

    const bareRepo = makeTempDir("tf-wf-bare-");
    const bareReport = inspectTaskfoldWorkflowEnv({
      homeDir: fakeHome,
      workspacePath: bareRepo,
      mcpConnected: true,
    });
    expect(bareReport.workspacePath).toBe(bareRepo);
    expect(bareReport.mcpConnected).toBe(true);
    expect(bareReport.repo.hasTaskfoldDir).toBe(false);
    expect(bareReport.repo.hasScratchDir).toBe(false);
    expect(fs.existsSync(path.join(bareRepo, ".taskfold"))).toBe(false);
    expect(fs.existsSync(path.join(bareRepo, ".scratch"))).toBe(false);
  });

  it("infers trackerKind from docs/agents/issue-tracker.md and checks domain artifacts", () => {
    const cases: Array<{ body: string; expected: "local" | "github" | "gitlab" | "custom" }> = [
      { body: "# Issue tracker: Local Markdown\nIssues live under `.scratch/`.\n", expected: "local" },
      { body: "# Issue tracker\nUse local markdown tickets.\n", expected: "local" },
      { body: "# Issue tracker: GitHub\nUse the `gh` CLI.\n", expected: "github" },
      { body: "# Tracker\nRun `gh issue create`.\n", expected: "github" },
      { body: "# Issue tracker: GitLab\nUse `glab` CLI.\n", expected: "gitlab" },
      { body: "# Tracker\nRun `glab issue list`.\n", expected: "gitlab" },
      { body: "# Tracker\nTrack everything in Linear.\n", expected: "custom" },
    ];

    for (const [index, testCase] of cases.entries()) {
      const repo = makeTempDir(`tf-wf-tracker-${index}-`);
      fs.mkdirSync(path.join(repo, "docs", "agents"), { recursive: true });
      fs.writeFileSync(path.join(repo, "docs", "agents", "issue-tracker.md"), testCase.body);
      if (index === 0) {
        fs.writeFileSync(path.join(repo, "docs", "agents", "triage-labels.md"), "# Labels\n");
        fs.writeFileSync(path.join(repo, "docs", "agents", "domain.md"), "# Domain\n");
        fs.writeFileSync(path.join(repo, "GLOSSARY.md"), "# Glossary\n");
        fs.mkdirSync(path.join(repo, "docs", "adr"), { recursive: true });
      } else if (index === 1) {
        fs.writeFileSync(path.join(repo, "CONTEXT.md"), "# Legacy Context\n");
      }

      const report = inspectTaskfoldWorkflowEnv({ workspacePath: repo });
      expect(report.repo.hasDocsAgentsTracker).toBe(true);
      expect(report.repo.trackerKind).toBe(testCase.expected);
      if (index === 0) {
        expect(report.repo.hasDocsAgentsTriageLabels).toBe(true);
        expect(report.repo.hasDocsAgentsDomain).toBe(true);
        expect(report.repo.hasGlossary).toBe(true);
        expect(report.repo.hasAdrDir).toBe(true);
      } else if (index === 1) {
        expect(report.repo.hasGlossary).toBe(true);
        expect(report.repo.hasAdrDir).toBe(false);
      }
      expect(fs.existsSync(path.join(repo, ".taskfold"))).toBe(false);
    }
  });

  it("summarizes .scratch features, frontier, blocked, and completed issues without creating .taskfold", async () => {
    const repo = makeTempDir("tf-wf-scratch-");
    const skillsDir = makeTempDir("tf-wf-custom-skills-");
    installSkills(skillsDir, ["wayfinder", "implement"]);

    fs.mkdirSync(path.join(repo, "docs", "agents"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, "docs", "agents", "triage-labels.md"),
      [
        "| Role | Tracker Label |",
        "| --- | --- |",
        "| ready-for-agent | ai-ready |",
        "| resolved | shipped |",
      ].join("\n"),
    );

    const authDir = path.join(repo, ".scratch", "auth");
    fs.mkdirSync(path.join(authDir, "issues"), { recursive: true });
    fs.writeFileSync(path.join(authDir, "spec.md"), "# Auth Spec\n");
    fs.writeFileSync(path.join(authDir, "map.md"), "# Auth Map\n");
    fs.writeFileSync(
      path.join(authDir, "issues", "01-schema.md"),
      "# 01: Schema\n\nStatus: shipped\n",
    );
    fs.writeFileSync(
      path.join(authDir, "issues", "02-login.md"),
      "# 02: Login\n\nStatus: ai-ready\nBlocked by: #01\n",
    );
    fs.writeFileSync(
      path.join(authDir, "issues", "03-oauth.md"),
      "# 03: OAuth\n\nStatus: ai-ready\nBlocked by: #02\n",
    );
    fs.writeFileSync(
      path.join(authDir, "issues", "04-human.md"),
      "# 04: Secrets\n\nStatus: ready-for-human\n",
    );
    fs.writeFileSync(
      path.join(authDir, "issues", "05-intake.md"),
      "# 05: Intake\n\nStatus: needs-triage\n",
    );

    const wayfindingDir = path.join(repo, ".scratch", "wayfinding");
    fs.mkdirSync(wayfindingDir, { recursive: true });
    fs.writeFileSync(path.join(wayfindingDir, "map.md"), "# Wayfinding Map\n");

    const orphanDir = path.join(repo, ".scratch", "orphan");
    fs.mkdirSync(path.join(orphanDir, "issues"), { recursive: true });
    fs.writeFileSync(
      path.join(orphanDir, "issues", "01-waiting.md"),
      "# 01: Waiting\n\nStatus: ai-ready\nBlocked by: #99\n",
    );

    const report = inspectTaskfoldWorkflowEnv({
      workspacePath: repo,
      globalSkillsDir: skillsDir,
    });

    expect(report.globalSkills.agentsDirPath).toBe(skillsDir);
    expect(report.globalSkills.installedCount).toBe(2);
    expect(report.repo.hasScratchDir).toBe(true);
    expect(report.repo.hasTaskfoldDir).toBe(false);
    expect(report.scratch.featureCount).toBe(3);
    expect(report.scratch.totalIssues).toBe(6);
    expect(report.scratch.frontierCount).toBe(1);
    expect(report.scratch.blockedCount).toBe(2);
    expect(report.scratch.completedCount).toBe(1);
    expect(report.scratch.features).toEqual([
      {
        feature: "auth",
        hasSpec: true,
        hasMap: true,
        issueCount: 5,
        frontierCount: 1,
        blockedCount: 1,
        completedCount: 1,
      },
      {
        feature: "orphan",
        hasSpec: false,
        hasMap: false,
        issueCount: 1,
        frontierCount: 0,
        blockedCount: 1,
        completedCount: 0,
      },
      {
        feature: "wayfinding",
        hasSpec: false,
        hasMap: true,
        issueCount: 0,
        frontierCount: 0,
        blockedCount: 0,
        completedCount: 0,
      },
    ]);

    // 确认未私自创建 .taskfold/
    expect(fs.existsSync(path.join(repo, ".taskfold"))).toBe(false);

    // 当 .taskfold/ 存在旁路覆写时，只读探测同样感知覆写结果
    const stores = createTaskfoldFileStores({
      dataDir: path.join(repo, ".taskfold"),
      workspacePath: repo,
      lazyInit: true,
    });
    const entries = await stores.cards.entries();
    const loginCard = entries.find((e) => e.value.card.displayId === "auth#02")!.value.card;
    const swapped = await stores.cards.compareAndSwap(loginCard.id, loginCard.revision, {
      version: 1,
      card: { ...loginCard, status: "review" },
    });
    expect(swapped).toBe(true);
    stores.close();

    const afterSidecar = inspectTaskfoldWorkflowEnv({ workspacePath: repo });
    expect(afterSidecar.repo.hasTaskfoldDir).toBe(true);
    const authAfter = afterSidecar.scratch.features.find((f) => f.feature === "auth")!;
    expect(authAfter.frontierCount).toBe(0);
    expect(authAfter.blockedCount).toBe(1);
  });

  it("detects main checkout .taskfold and worktree-scoped .scratch in git worktrees", () => {
    const parent = makeTempDir("tf-wf-wt-");
    const mainRepo = path.join(parent, "main");
    fs.mkdirSync(mainRepo, { recursive: true });
    git(mainRepo, "init", "-q", "-b", "main");
    git(mainRepo, "commit", "-q", "--allow-empty", "-m", "init");

    const wtRepo = path.join(parent, "wt");
    git(mainRepo, "worktree", "add", "-q", wtRepo, "-b", "feature/wf");
    const stores = createTaskfoldFileStores({ dataDir: path.join(mainRepo, ".taskfold") });
    stores.close();
    fs.mkdirSync(path.join(wtRepo, ".scratch", "wt-feat", "issues"), { recursive: true });
    fs.writeFileSync(
      path.join(wtRepo, ".scratch", "wt-feat", "issues", "01-wt.md"),
      "# 01: Worktree issue\n\nStatus: ready-for-agent\n",
    );

    const report = inspectTaskfoldWorkflowEnv({ workspacePath: wtRepo });
    expect(report.repo.hasTaskfoldDir).toBe(true);
    expect(report.repo.hasScratchDir).toBe(true);
    expect(report.scratch.featureCount).toBe(1);
    expect(report.scratch.frontierCount).toBe(1);
    expect(fs.existsSync(path.join(wtRepo, ".taskfold"))).toBe(false);
  });
});
