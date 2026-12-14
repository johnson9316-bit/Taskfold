import fs from "node:fs";
import path from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { initTaskfoldProject } from "@taskfold/cli/project.js";
import type { TaskfoldWorkflowEnvReport } from "@taskfold/core/workflow-env.js";
import { createTaskfoldMcpServer } from "../packages/antigravity/src/mcp_server.js";
import { createAntigravityProjectRegistry } from "../packages/antigravity/src/project_registry.js";
import { createAntigravityRpcRouter } from "../packages/antigravity/src/rpc_router.js";
import type { AntigravityDispatchPrepareResult, AppRpcResponse } from "../packages/antigravity/src/types.js";
import { cleanupTempDirs, makeTempDir, makeTempGitRepo } from "./helpers/cli-harness.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

afterAll(() => {
  cleanupTempDirs();
});

async function expectOk<T = Record<string, unknown>>(
  called: Promise<AppRpcResponse>,
): Promise<T> {
  const res = await called;
  expect(res.ok, res.ok ? "" : JSON.stringify(res)).toBe(true);
  if (!res.ok) {
    throw new Error(`Expected ok response, got ${JSON.stringify(res)}`);
  }
  return res.result as T;
}

function installSkills(skillsRoot: string, names: readonly string[]): void {
  for (const name of names) {
    const dir = path.join(skillsRoot, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\n---\n`);
  }
}

describe("Antigravity workflow inspect, skill dispatch & open_board workflow screen", () => {
  it("supports taskfold.antigravity.workflow.inspect for bare, .scratch-only, registered, and standalone scopes without creating .taskfold", async () => {
    const pluginDataDir = makeTempDir("tf-ag-wf-data-");
    const skillsDir = makeTempDir("tf-ag-wf-skills-");
    installSkills(skillsDir, ["setup-matt-pocock-skills", "wayfinder", "implement"]);

    const registry = createAntigravityProjectRegistry({ dataDir: pluginDataDir });
    const router = createAntigravityRpcRouter(registry);
    expect(router.methods).toContain("taskfold.antigravity.workflow.inspect");

    // 1. 裸仓库（无 .taskfold/、无 .scratch/）仅传 workspacePath
    const bareRepo = makeTempGitRepo();
    const bareInspect = await expectOk<{ report: TaskfoldWorkflowEnvReport }>(
      router.call("taskfold.antigravity.workflow.inspect", {
        workspacePath: bareRepo,
        globalSkillsDir: skillsDir,
      }),
    );
    expect(bareInspect.report.mcpConnected).toBe(true);
    expect(bareInspect.report.workspacePath).toBe(bareRepo);
    expect(bareInspect.report.projectKey).toBeUndefined();
    expect(bareInspect.report.globalSkills.installedCount).toBe(3);
    expect(bareInspect.report.repo.hasTaskfoldDir).toBe(false);
    expect(bareInspect.report.repo.hasScratchDir).toBe(false);
    expect(fs.existsSync(path.join(bareRepo, ".taskfold"))).toBe(false);
    expect(fs.existsSync(path.join(pluginDataDir, "registry.json"))).toBe(false);

    // 2. 未登记的 .scratch-only 工作区
    const scratchRepo = makeTempDir("tf-ag-wf-scratch-");
    fs.mkdirSync(path.join(scratchRepo, "docs", "agents"), { recursive: true });
    fs.writeFileSync(
      path.join(scratchRepo, "docs", "agents", "issue-tracker.md"),
      "# Issue tracker: Local Markdown\nStored under `.scratch/`.\n",
    );
    fs.writeFileSync(path.join(scratchRepo, "GLOSSARY.md"), "# Glossary\n");
    fs.mkdirSync(path.join(scratchRepo, ".scratch", "search", "issues"), { recursive: true });
    fs.writeFileSync(path.join(scratchRepo, ".scratch", "search", "spec.md"), "# Search Spec\n");
    fs.writeFileSync(
      path.join(scratchRepo, ".scratch", "search", "issues", "01-index.md"),
      "# 01: Build index\n\nStatus: ready-for-agent\n",
    );
    fs.writeFileSync(
      path.join(scratchRepo, ".scratch", "search", "issues", "02-query.md"),
      "# 02: Query API\n\nStatus: ready-for-agent\nBlocked by: #01\n",
    );

    const scratchInspect = await expectOk<{ report: TaskfoldWorkflowEnvReport }>(
      router.call("taskfold.antigravity.workflow.inspect", {
        workspacePath: scratchRepo,
        globalSkillsDir: skillsDir,
      }),
    );
    expect(scratchInspect.report.repo.hasDocsAgentsTracker).toBe(true);
    expect(scratchInspect.report.repo.trackerKind).toBe("local");
    expect(scratchInspect.report.repo.hasGlossary).toBe(true);
    expect(scratchInspect.report.repo.hasScratchDir).toBe(true);
    expect(scratchInspect.report.repo.hasTaskfoldDir).toBe(false);
    expect(scratchInspect.report.scratch).toMatchObject({
      featureCount: 1,
      totalIssues: 2,
      frontierCount: 1,
      blockedCount: 1,
      completedCount: 0,
    });
    expect(fs.existsSync(path.join(scratchRepo, ".taskfold"))).toBe(false);

    // 3. 已初始化且登记的项目（通过 projectKey 或 workspacePath 匹配）
    const repo = makeTempDir("tf-ag-wf-init-");
    initTaskfoldProject(repo);
    fs.mkdirSync(path.join(repo, ".scratch", "billing", "issues"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, ".scratch", "billing", "issues", "01-stripe.md"),
      "# 01: Stripe\n\nStatus: ready-for-agent\n",
    );
    await expectOk(
      router.call("taskfold.projects.create", {
        id: "wf-init",
        name: "Workflow Init",
        projectMode: "existing",
        workspacePath: repo,
      }),
    );
    const byKeyInspect = await expectOk<{ report: TaskfoldWorkflowEnvReport }>(
      router.call("taskfold.antigravity.workflow.inspect", {
        projectKey: "wf-init",
        globalSkillsDir: skillsDir,
      }),
    );
    expect(byKeyInspect.report.projectKey).toBe("wf-init");
    expect(byKeyInspect.report.workspacePath).toBe(repo);
    expect(byKeyInspect.report.repo.hasTaskfoldDir).toBe(true);
    expect(byKeyInspect.report.scratch.frontierCount).toBe(1);

    const byWsInspect = await expectOk<{ report: TaskfoldWorkflowEnvReport }>(
      router.call("taskfold.antigravity.workflow.inspect", {
        workspacePath: repo,
        globalSkillsDir: skillsDir,
      }),
    );
    expect(byWsInspect.report.projectKey).toBe("wf-init");

    // 4. standalone 项目 + 无参数仅检查全局技能
    await expectOk(
      router.call("taskfold.projects.create", {
        id: "solo-wf",
        name: "Solo Workflow",
        projectMode: "new",
      }),
    );
    const soloInspect = await expectOk<{ report: TaskfoldWorkflowEnvReport }>(
      router.call("taskfold.antigravity.workflow.inspect", {
        projectKey: "solo-wf",
        globalSkillsDir: skillsDir,
      }),
    );
    expect(soloInspect.report.projectKey).toBe("solo-wf");
    expect(soloInspect.report.workspacePath).toBeUndefined();
    expect(soloInspect.report.repo.hasTaskfoldDir).toBe(false);

    const globalOnly = await expectOk<{ report: TaskfoldWorkflowEnvReport }>(
      router.call("taskfold.antigravity.workflow.inspect", {
        globalSkillsDir: skillsDir,
      }),
    );
    expect(globalOnly.report.workspacePath).toBeUndefined();
    expect(globalOnly.report.globalSkills.installedCount).toBe(3);
  });

  it("extends taskfold.antigravity.dispatch.prepare for mode === 'skill' across uninitialized workspaces, registered projects, and global skills", async () => {
    const pluginDataDir = makeTempDir("tf-ag-skill-data-");
    const registry = createAntigravityProjectRegistry({ dataDir: pluginDataDir });
    const router = createAntigravityRpcRouter(registry);

    // 1. 未初始化工作区（含 docs/agents 与 GLOSSARY）
    const bareRepo = makeTempGitRepo();
    fs.mkdirSync(path.join(bareRepo, "docs", "agents"), { recursive: true });
    fs.writeFileSync(path.join(bareRepo, "docs", "agents", "domain.md"), "# Domain\n");
    fs.writeFileSync(path.join(bareRepo, "GLOSSARY.md"), "# Glossary\n");

    const barePrep = await expectOk<AntigravityDispatchPrepareResult>(
      router.call("taskfold.antigravity.dispatch.prepare", {
        mode: "skill",
        skill: "setup-matt-pocock-skills",
        workspacePath: bareRepo,
        prompt: "Configure tracker and domain docs for this repo.",
      }),
    );
    expect(barePrep.mode).toBe("skill");
    expect(barePrep.skill).toBe("/setup-matt-pocock-skills");
    expect(barePrep.projectKey).toBe("");
    expect(barePrep.workspacePath).toBe(bareRepo);
    expect(barePrep.prompt).toContain("/setup-matt-pocock-skills");
    expect(barePrep.prompt).toContain("Configure tracker and domain docs for this repo.");
    expect(barePrep.prompt).toContain("docs/agents/domain.md");
    expect(barePrep.prompt).toContain("GLOSSARY.md");
    expect(barePrep.contextSummary).toContain("# Skill /setup-matt-pocock-skills");
    expect(barePrep.prompt).not.toMatch(/openclaw/i);
    expect(fs.existsSync(path.join(bareRepo, ".taskfold"))).toBe(false);

    // 2. 已登记项目 + 已带 / 前缀自定义 prompt（不重复双写 /skill）
    const repo = makeTempDir("tf-ag-skill-init-");
    initTaskfoldProject(repo);
    await expectOk(
      router.call("taskfold.projects.create", {
        id: "skill-proj",
        name: "Skill Project",
        projectMode: "existing",
        workspacePath: repo,
      }),
    );
    const projPrep = await expectOk<AntigravityDispatchPrepareResult>(
      router.call("taskfold.antigravity.dispatch.prepare", {
        mode: "skill",
        skill: "/wayfinder",
        boardId: "skill-proj",
        prompt: "/wayfinder Explore authentication options",
      }),
    );
    expect(projPrep.mode).toBe("skill");
    expect(projPrep.projectKey).toBe("skill-proj");
    expect(projPrep.workspacePath).toBe(repo);
    expect(projPrep.title).toBe("skill-proj (/wayfinder)");
    expect(projPrep.prompt.startsWith("/wayfinder Explore authentication options")).toBe(true);
    expect(projPrep.prompt.match(/\/wayfinder/g)).toHaveLength(1);

    // 3. 全局无项目无工作区调用
    const globalPrep = await expectOk<AntigravityDispatchPrepareResult>(
      router.call("taskfold.antigravity.dispatch.prepare", {
        mode: "skill",
        skill: "/ask-matt",
      }),
    );
    expect(globalPrep.mode).toBe("skill");
    expect(globalPrep.skill).toBe("/ask-matt");
    expect(globalPrep.projectKey).toBe("");
    expect(globalPrep.workspacePath).toBeUndefined();

    // 4. 缺 skill 时拒绝
    const missingSkill = await router.call("taskfold.antigravity.dispatch.prepare", {
      mode: "skill",
    });
    expect(missingSkill.ok).toBe(false);
  });

  it("open_board supports screen: 'workflow' and surfaces workspacePath on OpenBoardPayload without silent init", async () => {
    const dataDir = makeTempDir("tf-ag-mcp-wf-data-");
    const { server } = createTaskfoldMcpServer({ dataDir });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "wf-test-client", version: "1.0.0" });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    cleanups.push(async () => {
      await client.close();
      await server.close();
    });

    const bareRepo = makeTempGitRepo();
    const bareOverview = await client.callTool({
      name: "open_board",
      arguments: { workspacePath: bareRepo },
    });
    expect(bareOverview.isError).toBe(false);
    expect(bareOverview.structuredContent).toMatchObject({
      ok: true,
      initialScreen: "overview",
      workspacePath: bareRepo,
    });
    expect(fs.existsSync(path.join(bareRepo, ".taskfold"))).toBe(false);

    const bareWorkflow = await client.callTool({
      name: "open_board",
      arguments: { workspacePath: bareRepo, screen: "workflow" },
    });
    expect(bareWorkflow.isError).toBe(false);
    expect(bareWorkflow.structuredContent).toMatchObject({
      ok: true,
      initialScreen: "workflow",
      workspacePath: bareRepo,
    });
    expect(fs.existsSync(path.join(bareRepo, ".taskfold"))).toBe(false);

    const barePstack = await client.callTool({
      name: "open_board",
      arguments: { workspacePath: bareRepo, screen: "pstack" },
    });
    expect(barePstack.isError).toBe(false);
    expect(barePstack.structuredContent).toMatchObject({
      ok: true,
      initialScreen: "pstack",
      workspacePath: bareRepo,
    });
    expect(fs.existsSync(path.join(bareRepo, ".taskfold"))).toBe(false);

    const initRepo = makeTempDir("tf-ag-mcp-wf-init-");
    initTaskfoldProject(initRepo);
    const initWorkflow = await client.callTool({
      name: "open_board",
      arguments: { workspacePath: initRepo, screen: "workflow" },
    });
    expect(initWorkflow.isError).toBe(false);
    expect(initWorkflow.structuredContent).toMatchObject({
      ok: true,
      initialScreen: "workflow",
      workspacePath: initRepo,
    });
    expect((initWorkflow.structuredContent as { focusedProjectKey?: string }).focusedProjectKey).toBeTruthy();
  });
});
