// `mattpocock/skills` 仓库接入与 `docs/agents/*` 非破坏性引导生成命令：`setup-skills`。
import fs from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { writeGuidelines } from "../guidelines.js";
import type { CliOutput } from "../output.js";
import { gitTopLevel } from "../project.js";
import { helpText, type JsonFlag, type RunCliOptions } from "./shared.js";

export type SetupSkillsFileAction = "created" | "preserved";

export type SetupSkillsReport = {
  repoRoot: string;
  agentDocs: Array<{ path: string; action: SetupSkillsFileAction }>;
  guidelines: Array<{ path: string; action: string }>;
};

const DEFAULT_AGENT_DOCS: ReadonlyArray<{ relativePath: string; content: string }> = [
  {
    relativePath: path.join("docs", "agents", "issue-tracker.md"),
    content: [
      "# Issue Tracker Integration (Taskfold × mattpocock/skills)",
      "",
      "This repository uses `.scratch/<feature>/` Markdown files alongside Taskfold as a local kanban and control plane.",
      "",
      "- **Native `.scratch/` writes**: Keep creating and updating `.scratch/<feature>/spec.md`, `map.md`, and `issues/<NN>-<slug>.md` directly in native Markdown format (`Status:`, `Blocked by:`, `- [ ]`, `## Comments`).",
      "- **Finding startable work**: Optionally run `taskfold frontier --json` (or `--feature <slug>`) to list unblocked, unclaimed agent-ready tickets ordered by issue number.",
      "- **Claiming & releasing**: Run `taskfold claim <feature>#<NN> --owner <agent> --json` before starting work to hold a TTL lock under `.taskfold/`, and `taskfold release` to clear it.",
      "- **Direct completion vs `.taskfold/` cards**: `.scratch/` tickets may transition directly to `Status: resolved` / `done`; native `.taskfold/cards/` cards still finish through `taskfold submit <id> --evidence <commit|./path|url>`.",
      "- **Never hand-edit `.taskfold/cards/` or `.taskfold/scratch-meta/`** — always use `taskfold` CLI or UI tools for `.taskfold/` managed files.",
      "",
    ].join("\n"),
  },
  {
    relativePath: path.join("docs", "agents", "triage-labels.md"),
    content: [
      "# Triage Labels Mapping",
      "",
      "Taskfold reads this table to map `mattpocock/skills` triage roles to Kanban columns and frontier eligibility:",
      "",
      "| Label in mattpocock/skills | Label in our tracker |",
      "|---|---|",
      "| `needs-triage` | `needs-triage` |",
      "| `needs-info` | `needs-info` |",
      "| `ready-for-agent` | `ready-for-agent` |",
      "| `ready-for-human` | `ready-for-human` |",
      "| `claimed` | `claimed` |",
      "| `resolved` | `resolved` |",
      "| `wontfix` | `wontfix` |",
      "",
    ].join("\n"),
  },
  {
    relativePath: path.join("docs", "agents", "domain.md"),
    content: [
      "# Domain Model & Architecture References",
      "",
      "Before designing or modifying domain logic, check:",
      "",
      "- `GLOSSARY.md` (ubiquitous domain terms and bounded contexts)",
      "- `docs/adr/` (architecture decision records)",
      "- `.out-of-scope/` (explicit non-goals and deferred ideas)",
      "- `.scratch/<feature>/spec.md` and `map.md` (active feature specs and wayfinder maps)",
      "",
    ].join("\n"),
  },
];

export function setupMattpocockSkillsRepo(cwd: string): SetupSkillsReport {
  const repoRoot = gitTopLevel(cwd) ?? path.resolve(cwd);
  const agentDocs: Array<{ path: string; action: SetupSkillsFileAction }> = [];

  for (const doc of DEFAULT_AGENT_DOCS) {
    const absolute = path.join(repoRoot, doc.relativePath);
    if (fs.existsSync(absolute)) {
      agentDocs.push({ path: absolute, action: "preserved" });
      continue;
    }
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, doc.content, "utf8");
    agentDocs.push({ path: absolute, action: "created" });
  }

  const guidelines = writeGuidelines([
    path.join(repoRoot, "AGENTS.md"),
    path.join(repoRoot, "CLAUDE.md"),
  ]);

  return { repoRoot, agentDocs, guidelines };
}

export function registerSkillsCommands(program: Command, run: RunCliOptions, out: CliOutput): void {
  program
    .command("setup-skills")
    .description(
      "non-destructively create missing docs/agents/{issue-tracker,triage-labels,domain}.md and update Taskfold guidelines",
    )
    .option("--json", "print one JSON object (kind: setup-skills)")
    .addHelpText(
      "after",
      helpText({
        reads: "docs/agents/*, AGENTS.md, CLAUDE.md",
        writes: "creates missing docs/agents/*.md files (preserving customized ones) and updates Taskfold block in AGENTS.md / CLAUDE.md",
        examples: ["taskfold setup-skills", "taskfold setup-skills --json"],
      }),
    )
    .action((options: JsonFlag) => {
      const report = setupMattpocockSkillsRepo(run.cwd);
      if (options.json) {
        out.json("setup-skills", report);
        return;
      }
      for (const doc of report.agentDocs) {
        out.line(`${doc.action.padEnd(10)} ${doc.path}`);
      }
      for (const guide of report.guidelines) {
        out.line(`${guide.action.padEnd(10)} ${guide.path}`);
      }
    });
}
