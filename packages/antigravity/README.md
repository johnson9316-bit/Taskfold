# @taskfold/antigravity

Antigravity plugin package for Taskfold: a stdio MCP server embedding `@taskfold/core` and a single-file MCP App kanban board built from `@taskfold/ui`.

Requires Node.js `>=24.16.0`.

## Scripts

Run from the repository root:

```bash
npm install
npm run typecheck:antigravity
npm run build:antigravity
npm run install:antigravity
```

## Shared CLI MCP Server (`taskfold mcp`)

`@taskfold/cli` embeds `createTaskfoldMcpServer` directly so Claude Code, Codex, VS Code, Antigravity, and DeepSeek Harness (`dsh`) can all share the same stdio MCP server and `app.html` MCP App UI:

```bash
npm run build
node packages/cli/dist/taskfold.js mcp install --client all --scope project
node packages/cli/dist/taskfold.js mcp serve
```
