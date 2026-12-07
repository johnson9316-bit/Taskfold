// 项目状态集与迁移命令：statuses（list、add、edit、move、remove）、migrate。
import { InvalidArgumentError, type Command } from "commander";
import {
  TASKFOLD_STATUS_CATEGORIES,
  TASKFOLD_STATUS_ROLES,
  type TaskfoldStatusCategory,
  type TaskfoldStatusDefinition,
  type TaskfoldStatusRole,
} from "@taskfold/core/contract/index.js";
import { TASKFOLD_STATUS_ID_PATTERN } from "@taskfold/core/status-registry.js";
import type { TaskfoldProjectStore } from "@taskfold/core/store-projects.js";
import { TaskfoldCliError } from "../errors.js";
import type { CliOutput } from "../output.js";
import { exclusive, helpText, withProject, type JsonFlag, type RunCliOptions } from "./shared.js";

export function registerStatusCommands(program: Command, run: RunCliOptions, out: CliOutput): void {
  const statusesCommand = program
    .command("statuses")
    .description(
      "show or change the project's statuses. Categories are fixed (unstarted, started, completed, cancelled); " +
        "the statuses inside them are the project's own and live in .taskfold/config.yml",
    );

  const printStatuses = (out2: CliOutput, statuses: readonly TaskfoldStatusDefinition[]) => {
    for (const status of statuses) {
      const flags = [status.role ? `role=${status.role}` : "", status.default ? "default" : ""].filter(Boolean);
      out2.line(
        `${status.id.padEnd(14)} ${status.category.padEnd(10)} ${(status.name ?? "").padEnd(12)} ${flags.join(" ")}`.trimEnd(),
      );
    }
  };
  const parseCategory = (value: string): TaskfoldStatusCategory => {
    if (!(TASKFOLD_STATUS_CATEGORIES as readonly string[]).includes(value)) {
      throw new InvalidArgumentError(`category must be one of: ${TASKFOLD_STATUS_CATEGORIES.join(", ")}.`);
    }
    return value as TaskfoldStatusCategory;
  };
  const parseRole = (value: string): TaskfoldStatusRole | "none" => {
    if (value !== "none" && !(TASKFOLD_STATUS_ROLES as readonly string[]).includes(value)) {
      throw new InvalidArgumentError(`role must be one of: ${TASKFOLD_STATUS_ROLES.join(", ")}, none.`);
    }
    return value as TaskfoldStatusRole | "none";
  };
  const findStatus = (list: readonly TaskfoldStatusDefinition[], statusId: string): number => {
    const index = list.findIndex((status) => status.id === statusId);
    if (index === -1) {
      throw new TaskfoldCliError("NOT_FOUND", `status not found: ${statusId}`, { status: statusId });
    }
    return index;
  };
  /** 角色与默认状态在项目里只能各有一个：给新状态设置时从原来的那个上摘掉。 */
  const takeExclusive = (
    list: TaskfoldStatusDefinition[],
    target: TaskfoldStatusDefinition,
    flags: { role?: TaskfoldStatusRole; makeDefault?: boolean },
  ) => {
    for (const status of list) {
      if (status.id === target.id) continue;
      if (flags.role && status.role === flags.role) delete status.role;
      if (flags.makeDefault && status.default) delete status.default;
    }
  };
  const saveAndPrint = async (
    store: TaskfoldProjectStore,
    next: TaskfoldStatusDefinition[],
    options: JsonFlag,
  ) => {
    const saved = await store.saveStatuses(undefined, next);
    if (options.json) {
      out.json("status-list", { configured: true, statuses: saved });
      return;
    }
    printStatuses(out, saved);
  };

  statusesCommand
    .command("list", { isDefault: true })
    .description("list the project's statuses in board order")
    .option("--json", "print one JSON object (kind: status-list)")
    .action(async (options: JsonFlag) => {
      await withProject(run, async (store, _displayIds, _dataDir, _registry) => {
        const configured = await store.hasStatusConfig(undefined);
        const statuses = await store.listStatuses(undefined);
        if (options.json) {
          out.json("status-list", { configured, statuses });
          return;
        }
        printStatuses(out, statuses);
        if (!configured) {
          out.line("Defaults: run `taskfold migrate` to write this project's own statuses.");
        }
      });
    });

  statusesCommand
    .command("add")
    .argument("<id>", "status id (lowercase letters, digits, - or _)")
    .requiredOption("--category <category>", `category: ${TASKFOLD_STATUS_CATEGORIES.join(", ")}`, parseCategory)
    .option("--name <name>", "display name (default: a built-in name for the standard ids)")
    .option("--color <color>", "board column accent, e.g. #2563eb")
    .option("--role <role>", `engine role: ${TASKFOLD_STATUS_ROLES.join(", ")} (moves it from the status that has it)`, parseRole)
    .option("--default", "make this the status new cards start in (unstarted only)")
    .option("--before <id>", "insert before this status (default: after the last status of the same category)")
    .option("--json", "print one JSON object (kind: status-list)")
    .addHelpText("after", helpText({ writes: ".taskfold/config.yml (statuses; first write upgrades format_version to 4)", examples: ["taskfold statuses add testing --category started --name Testing --before review"] }))
    .action(async (statusId: string, options: JsonFlag & {
      category: TaskfoldStatusCategory;
      name?: string;
      color?: string;
      role?: TaskfoldStatusRole | "none";
      default?: boolean;
      before?: string;
    }) => {
      if (!TASKFOLD_STATUS_ID_PATTERN.test(statusId)) {
        throw new TaskfoldCliError("INVALID_ARGUMENT", `status id must match ${TASKFOLD_STATUS_ID_PATTERN}.`);
      }
      await withProject(run, async (store, _displayIds, _dataDir, _registry) => {
        const list = (await store.listStatuses(undefined)).map((status) => ({ ...status }));
        if (list.some((status) => status.id === statusId)) {
          throw new TaskfoldCliError("REJECTED", `status already exists: ${statusId}`, { status: statusId });
        }
        const created: TaskfoldStatusDefinition = {
          id: statusId,
          category: options.category,
          ...(options.name ? { name: options.name } : {}),
          ...(options.color ? { color: options.color } : {}),
          ...(options.role && options.role !== "none" ? { role: options.role } : {}),
          ...(options.default ? { default: true } : {}),
        };
        takeExclusive(list, created, { role: created.role, makeDefault: options.default === true });
        const lastOfCategory = list.findLastIndex((status) => status.category === options.category);
        const at = options.before !== undefined ? findStatus(list, options.before) : lastOfCategory + 1;
        list.splice(at, 0, created);
        await saveAndPrint(store, list, options);
      });
    });

  statusesCommand
    .command("edit")
    .argument("<id>", "status id")
    .option("--name <name>", 'display name ("" clears it)')
    .option("--category <category>", `category: ${TASKFOLD_STATUS_CATEGORIES.join(", ")}`, parseCategory)
    .option("--color <color>", 'column accent ("" clears it)')
    .option("--role <role>", `engine role: ${TASKFOLD_STATUS_ROLES.join(", ")}, or none to clear`, parseRole)
    .option("--default", "make this the status new cards start in (unstarted only)")
    .option("--json", "print one JSON object (kind: status-list)")
    .action(async (statusId: string, options: JsonFlag & {
      name?: string;
      category?: TaskfoldStatusCategory;
      color?: string;
      role?: TaskfoldStatusRole | "none";
      default?: boolean;
    }) => {
      await withProject(run, async (store, _displayIds, _dataDir, _registry) => {
        const list = (await store.listStatuses(undefined)).map((status) => ({ ...status }));
        const status = list[findStatus(list, statusId)]!;
        if (options.name !== undefined) {
          if (options.name === "") delete status.name;
          else status.name = options.name;
        }
        if (options.color !== undefined) {
          if (options.color === "") delete status.color;
          else status.color = options.color;
        }
        if (options.category !== undefined) status.category = options.category;
        if (options.role !== undefined) {
          if (options.role === "none") delete status.role;
          else status.role = options.role;
        }
        if (options.default) status.default = true;
        if (status.category !== "unstarted") delete status.default;
        takeExclusive(list, status, {
          ...(status.role ? { role: status.role } : {}),
          makeDefault: options.default === true,
        });
        await saveAndPrint(store, list, options);
      });
    });

  statusesCommand
    .command("move")
    .argument("<id>", "status id")
    .option("--before <id>", "put it before this status")
    .option("--after <id>", "put it after this status")
    .option("--json", "print one JSON object (kind: status-list)")
    .action(async (statusId: string, options: JsonFlag & { before?: string; after?: string }) => {
      exclusive(options, "before", "after", "--before", "--after");
      if (options.before === undefined && options.after === undefined) {
        throw new TaskfoldCliError("INVALID_ARGUMENT", "pass --before <id> or --after <id>.");
      }
      await withProject(run, async (store, _displayIds, _dataDir, _registry) => {
        const list = (await store.listStatuses(undefined)).map((status) => ({ ...status }));
        const [moving] = list.splice(findStatus(list, statusId), 1);
        const anchor = findStatus(list, (options.before ?? options.after)!);
        list.splice(options.before !== undefined ? anchor : anchor + 1, 0, moving!);
        await saveAndPrint(store, list, options);
      });
    });

  statusesCommand
    .command("remove")
    .argument("<id>", "status id")
    .option("--move-cards-to <id>", "move the cards that use it to this status first (required when any do)")
    .option("--json", "print one JSON object (kind: status-list)")
    .action(async (statusId: string, options: JsonFlag & { moveCardsTo?: string }) => {
      await withProject(run, async (store, _displayIds, _dataDir, registry) => {
        findStatus(registry.list, statusId);
        const { statuses, moved } = await store.deleteStatus(
          undefined,
          statusId,
          options.moveCardsTo !== undefined ? { moveCardsTo: options.moveCardsTo } : {},
        );
        if (options.json) {
          out.json("status-list", { configured: true, statuses, moved });
          return;
        }
        printStatuses(out, statuses);
        if (moved > 0) {
          out.line(`Moved ${moved} card(s) to ${options.moveCardsTo}.`);
        }
      });
    });

  program
    .command("migrate")
    .description(
      "migrate this repository's .taskfold/ to the status model (fixed categories + per-project statuses): " +
        "writes the project's `statuses` into config.yml and rewrites legacy ready / scheduled / blocked cards. " +
        "Safe to rerun; backs up first",
    )
    .option("--dry-run", "only print what would change; write nothing")
    .option("--json", "print one JSON object (kind: migration)")
    .addHelpText(
      "after",
      helpText({
        reads: "all cards under .taskfold/cards/ and the statuses in .taskfold/config.yml",
        writes:
          "<repo>/.taskfold/config.yml (statuses, format_version 4) and the cards that still carry a legacy\n" +
          "          status. A copy of cards/, milestones/ and config.yml goes to .taskfold/.runtime/backup-<time>/\n" +
          "          first. Older Taskfold versions open a migrated project read-only.",
        examples: ["taskfold migrate --dry-run", "taskfold migrate", "taskfold migrate --json"],
      }),
    )
    .action(async (options: JsonFlag & { dryRun?: boolean }) => {
      await withProject(run, async (store) => {
        const report = await store.migrateStatusModel(undefined, { dryRun: options.dryRun === true });
        if (options.json) {
          out.json("migration", report as unknown as Record<string, unknown>);
          return;
        }
        const counts = Object.entries(report.usage)
          .map(([status, count]) => `${status} ${count}`)
          .join(", ");
        out.line(`${report.total} cards: ${counts || "none"}`);
        out.line(`Statuses: ${report.statuses.map((status) => `${status.id} (${status.category})`).join(", ")}`);
        if (report.rewrites.length === 0 && !report.dryRun && !report.changed) {
          out.line("Already migrated; nothing to change.");
          return;
        }
        for (const rewrite of report.rewrites) {
          out.line(`  ${report.dryRun ? "would rewrite" : "rewrote"} ${rewrite.cardId}: ${rewrite.from} -> ${rewrite.to}`);
        }
        if (report.dryRun) {
          out.line("Dry run: nothing was written.");
          return;
        }
        if (report.backupDir) {
          out.line(`Backup: ${report.backupDir}`);
        }
        if (report.conflicts.length > 0) {
          out.line(`${report.conflicts.length} cards changed during the migration; run \`taskfold migrate\` again.`);
        }
      });
    });
}
