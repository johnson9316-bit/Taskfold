// `taskfold brief`（card-87）的人读文本：最多 {@link MAX_BRIEF_LINES} 行，agent 开局读它就知道该做什么。
// 也是 SessionStart hook 注入会话的内容。
import {
  TASKFOLD_BRIEF_SECTIONS,
  type TaskfoldBrief,
  type TaskfoldBriefItem,
  type TaskfoldBriefSectionId,
} from "@taskfold/core/board-brief.js";
import type { TaskfoldStatusRegistry } from "@taskfold/core/status-registry.js";
import { SHORT_ID_LENGTH, toCardSummary, type CardDisplayIds, type TaskfoldCliCardSummary } from "./cards.js";

export const MAX_BRIEF_LINES = 25;

const SECTION_TITLES: Record<TaskfoldBriefSectionId, string> = {
  waiting: "Waiting for a human answer",
  inProgress: "In progress",
  blocked: "Blocked",
  mine: "Assigned to you",
  next: "Next up (startable now)",
};

/** 段里的卡在 `--json` 里的形状：卡片摘要字段再加一行补充说明。 */
export type TaskfoldCliBriefCard = TaskfoldCliCardSummary & { detail: string | null };

export type TaskfoldCliBrief = {
  agentId: string | null;
  total: number;
  sections: Record<TaskfoldBriefSectionId, { total: number; cards: TaskfoldCliBriefCard[] }>;
};

export function toBriefView(
  brief: TaskfoldBrief,
  displayIds: CardDisplayIds,
  registry: TaskfoldStatusRegistry,
): TaskfoldCliBrief {
  const section = (id: TaskfoldBriefSectionId) => ({
    total: brief.sections[id].total,
    cards: brief.sections[id].items.map((item) => ({
      ...toCardSummary(item.card, displayIds, registry),
      detail: item.detail ?? null,
    })),
  });
  return {
    agentId: brief.agentId ?? null,
    total: brief.total,
    sections: Object.fromEntries(TASKFOLD_BRIEF_SECTIONS.map((id) => [id, section(id)])) as TaskfoldCliBrief["sections"],
  };
}

function itemLine(item: TaskfoldBriefItem, displayIds: CardDisplayIds): string {
  const ref = displayIds.get(item.card.id) ?? item.card.displayId ?? item.card.id.slice(0, SHORT_ID_LENGTH);
  const priority = item.card.priority === "normal" ? "" : `[${item.card.priority}] `;
  const review = item.phase === "review" ? "  (in review)" : "";
  const detail = item.detail ? `  -- ${item.detail}` : "";
  return `  ${ref}  ${priority}${item.card.title}${review}${detail}`;
}

/** 每段显示几条：总行数超过 `maxLines` 时，从条目最多的段开始逐条收，每段至少留一条。 */
function fitSectionItems(brief: TaskfoldBrief, maxLines: number): Record<TaskfoldBriefSectionId, number> {
  const shown = Object.fromEntries(
    TASKFOLD_BRIEF_SECTIONS.map((id) => [id, brief.sections[id].items.length]),
  ) as Record<TaskfoldBriefSectionId, number>;
  const lineCount = () =>
    1 +
    TASKFOLD_BRIEF_SECTIONS.reduce((sum, id) => {
      const section = brief.sections[id];
      return section.total === 0 ? sum : sum + 1 + shown[id] + (section.total > shown[id] ? 1 : 0);
    }, 0);
  while (lineCount() > maxLines) {
    const widest = TASKFOLD_BRIEF_SECTIONS.filter((id) => shown[id] > 1).toSorted((left, right) => shown[right] - shown[left])[0];
    if (!widest) {
      break;
    }
    shown[widest] -= 1;
  }
  return shown;
}

/**
 * 摘要的文本行，不超过 `maxLines`：先按 {@link fitSectionItems} 收窄各段（每段至少一条，「下一张可开工」
 * 不会被整段挤掉），仍放不下才截尾，最后一行说明怎么看全。
 */
export function renderBriefLines(
  brief: TaskfoldBrief,
  displayIds: CardDisplayIds,
  options: { maxLines?: number } = {},
): string[] {
  const maxLines = options.maxLines ?? MAX_BRIEF_LINES;
  const counts = TASKFOLD_BRIEF_SECTIONS.filter((id) => brief.sections[id].total > 0).map(
    (id) => `${brief.sections[id].total} ${SECTION_TITLES[id].replace(/ \(.*\)$/, "").toLowerCase()}`,
  );
  const lines = [
    `Taskfold brief: ${brief.total} card(s)${counts.length ? ` -- ${counts.join(", ")}` : ""}${brief.agentId ? ` (agent: ${brief.agentId})` : ""}`,
  ];
  const shown = fitSectionItems(brief, maxLines);
  for (const id of TASKFOLD_BRIEF_SECTIONS) {
    const section = brief.sections[id];
    if (section.total === 0) {
      continue;
    }
    lines.push(`${SECTION_TITLES[id]} (${section.total}):`);
    for (const item of section.items.slice(0, shown[id])) {
      lines.push(itemLine(item, displayIds));
    }
    if (section.total > shown[id]) {
      lines.push(`  +${section.total - shown[id]} more`);
    }
  }
  if (lines.length === 1) {
    lines.push(brief.total === 0 ? "No cards yet. Create one with `taskfold create`." : "Nothing in progress, blocked or startable.");
  }
  if (lines.length > maxLines) {
    return [...lines.slice(0, maxLines - 1), "  ... (truncated; `taskfold brief --json` has every section)"];
  }
  return lines;
}
