import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTaskfoldMcpServer } from "../packages/antigravity/src/mcp_server.js";
import { createAntigravityProjectRegistry } from "../packages/antigravity/src/project_registry.js";
import { createAntigravityRpcRouter } from "../packages/antigravity/src/rpc_router.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function findRegisteredTool(server: unknown, name: string) {
  const tools = (server as { _registeredTools?: Record<string, { handler: Function }> })
    ._registeredTools;
  const tool = tools?.[name];
  if (!tool) {
    throw new Error(`Tool not registered: ${name}`);
  }
  return tool;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Antigravity .scratch integration (registry, MCP, pointer prompts, RPC)", () => {
  it("opens a .scratch-only workspace without creating <repo>/.taskfold/, lists frontierOnly, and opens native scratch issue files", async () => {
    const pluginDataDir = makeTempDir("tf-ag-plugin-");
    const repo = makeTempDir("tf-ag-repo-");
    fs.mkdirSync(path.join(repo, ".scratch", "auth", "issues"), { recursive: true });
    fs.writeFileSync(path.join(repo, "GLOSSARY.md"), "# Glossary\n");
    fs.writeFileSync(path.join(repo, ".scratch", "auth", "spec.md"), "# Auth Spec\n\nToken design.\n");
    const issue1Path = path.join(repo, ".scratch", "auth", "issues", "01-tokens.md");
    fs.writeFileSync(
      issue1Path,
      "# 01: Issue tokens\n\nStatus: ready-for-agent\n\nIssue JWT tokens.\n",
    );
    fs.writeFileSync(
      path.join(repo, ".scratch", "auth", "issues", "02-refresh.md"),
      "# 02: Refresh tokens\n\nStatus: ready-for-agent\nBlocked by: #01\n",
    );

    const htmlPath = path.join(pluginDataDir, "app.html");
    fs.writeFileSync(htmlPath, "<!doctype html><html><body>ok</body></html>");

    const registry = createAntigravityProjectRegistry({ dataDir: pluginDataDir });
    const router = createAntigravityRpcRouter(registry);
    const { server } = createTaskfoldMcpServer({
      dataDir: pluginDataDir,
      appHtmlPath: htmlPath,
      registry,
      rpcRouter: router,
    });

    const openBoardTool = findRegisteredTool(server, "open_board");
    const openedRes = await openBoardTool.handler({ workspacePath: repo }, {});
    expect(openedRes.isError).not.toBe(true);
    expect(openedRes.structuredContent.focusedProjectKey).toBeTruthy();
    const projectKey = openedRes.structuredContent.focusedProjectKey as string;

    const listTool = findRegisteredTool(server, "taskfold_list");
    const frontierRes = await listTool.handler({ projectKey, frontierOnly: true }, {});
    expect(frontierRes.isError).not.toBe(true);
    expect(frontierRes.structuredContent.cards.map((c: any) => c.displayId)).toEqual(["auth#01"]);

    // openFile resolves .scratch issue file path directly
    const authCard1Id = frontierRes.structuredContent.cards[0].id as string;
    const openFileRes = await router.call("taskfold.cards.openFile", { id: authCard1Id });
    expect(openFileRes.ok).toBe(true);
    expect((openFileRes as any).result.path).toBe(fs.realpathSync(issue1Path));

    // Read-only preparation generates concise pointer prompt & feature prompt WITHOUT creating .taskfold/
    const prepCard = await router.call("taskfold.antigravity.dispatch.prepare", { cardId: authCard1Id });
    expect(prepCard.ok).toBe(true);
    const cardPrompt = (prepCard as any).result.prompt as string;
    expect(cardPrompt).toContain("/implement");
    expect(cardPrompt).toContain(".scratch/auth/issues/01-tokens.md");
    expect(cardPrompt).toContain(".scratch/auth/spec.md");
    expect(cardPrompt).not.toContain("taskfold_claim(");

    const prepFeature = await router.call("taskfold.antigravity.dispatch.prepare", {
      projectKey,
      featureSlug: "auth",
      skill: "/implement-spec",
      mode: "feature",
    });
    expect(prepFeature.ok).toBe(true);
    expect((prepFeature as any).result.prompt).toContain("/implement-spec");
    expect((prepFeature as any).result.prompt).toContain(".scratch/auth/spec.md");

    const prepFrontier = await router.call("taskfold.antigravity.dispatch.prepare", {
      projectKey,
      mode: "frontier",
    });
    expect(prepFrontier.ok).toBe(true);
    expect((prepFrontier as any).result.cardId).toBe(authCard1Id);

    // Still zero .taskfold/ created on disk!
    expect(fs.existsSync(path.join(repo, ".taskfold"))).toBe(false);

    // Resolving by <feature>#<NN> works in taskfold_move -> resolved
    const moveTool = findRegisteredTool(server, "taskfold_move");
    const moved = await moveTool.handler({ cardId: "auth#01", projectKey, status: "done" }, {});
    expect(moved.isError).not.toBe(true);
    expect(fs.readFileSync(issue1Path, "utf8")).toContain("Status: resolved");
  });
});
