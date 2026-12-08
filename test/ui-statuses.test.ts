import { describe, expect, it } from "vitest";
import type { TaskfoldCard, TaskfoldStatusDefinition } from "@taskfold/core/contract/index.js";
import { MATTPOCOCK_STATUS_IDS } from "@taskfold/core/status-registry.js";
import {
  boardStatusColumns,
  cardMark,
  checkedStatusFor,
  displayStatusId,
  isCompletedCard,
  isFinishedCard,
  statusLabel,
  statusRegistryOf,
} from "../packages/ui/src/lib/statuses.ts";

const NOW = 1_800_000_000_000;
const dictionary: Record<string, string> = {
  "taskfoldProject.statusDefault.ready-for-agent": "待代理",
  "taskfoldProject.statusDefault.claimed": "已认领",
  "taskfoldProject.statusDefault.resolved": "已完成",
  "taskfoldProject.statusDefault.running": "进行中",
};
const translate = (key: string) => dictionary[key] ?? key;
const ignoredCustom: TaskfoldStatusDefinition[] = [
  { id: "next", name: "排队", category: "unstarted", default: true },
  { id: "dev", category: "started" },
];
function card(status: string, metadata: TaskfoldCard["metadata"] = {}): TaskfoldCard {
  return {
    id: status,
    title: status,
    status,
    priority: "normal",
    labels: [],
    position: 1,
    createdAt: 1,
    updatedAt: 1,
    revision: 1,
    metadata,
  };
}

describe("前端状态辅助（统一 7 态）", () => {
  it("无论传入何种 statuses 定义，一律返回统一 7 态注册表并按同一实例缓存", () => {
    expect(statusRegistryOf(undefined).ids).toEqual([...MATTPOCOCK_STATUS_IDS]);
    expect(statusRegistryOf({ statuses: [] }).ids).toEqual([...MATTPOCOCK_STATUS_IDS]);
    expect(statusRegistryOf({ statuses: ignoredCustom }).ids).toEqual([...MATTPOCOCK_STATUS_IDS]);
    expect(statusRegistryOf(undefined)).toBe(statusRegistryOf({ statuses: ignoredCustom }));
  });

  it("显示名：内置译名 > 状态自定义 name > id", () => {
    const registry = statusRegistryOf(undefined);
    expect(statusLabel("ready-for-agent", registry, translate)).toBe("待代理");
    expect(statusLabel("claimed", registry, translate)).toBe("已认领");
    expect(statusLabel("resolved", registry, translate)).toBe("已完成");
    expect(statusLabel("running", registry, translate)).toBe("进行中");
    expect(statusLabel("whatever", registry, translate)).toBe("whatever");
  });

  it("旧卡上已退役与历史状态名落在 7 态归宿列，不会产生多余列", () => {
    const registry = statusRegistryOf(undefined);
    expect(displayStatusId(card("backlog"), registry)).toBe("needs-triage");
    expect(displayStatusId(card("triage"), registry)).toBe("needs-triage");
    expect(displayStatusId(card("todo"), registry)).toBe("ready-for-agent");
    expect(displayStatusId(card("ready"), registry)).toBe("ready-for-agent");
    expect(displayStatusId(card("scheduled"), registry)).toBe("ready-for-agent");
    expect(displayStatusId(card("running"), registry)).toBe("claimed");
    expect(displayStatusId(card("review"), registry)).toBe("claimed");
    expect(displayStatusId(card("blocked"), registry)).toBe("claimed");
    expect(displayStatusId(card("done"), registry)).toBe("resolved");
    expect(displayStatusId(card("cancelled"), registry)).toBe("wontfix");
  });

  it("状态视图固定展示 7 列，未知 orphan id 才额外追加", () => {
    const registry = statusRegistryOf(undefined);
    const columns = boardStatusColumns(registry, [card("claimed"), card("todo"), card("mystery"), card("mystery")]);
    expect(columns.map((column) => column.id)).toEqual([...MATTPOCOCK_STATUS_IDS, "mystery"]);
    expect(columns.at(-1)).toMatchObject({ id: "mystery", orphan: true });
    expect(columns.slice(0, 7).every((column) => !column.orphan)).toBe(true);
  });

  it("已完成与已取消都置灰；勾选框只对已完成打勾", () => {
    const registry = statusRegistryOf(undefined);
    expect(isFinishedCard(card("resolved"), registry)).toBe(true);
    expect(isFinishedCard(card("wontfix"), registry)).toBe(true);
    expect(isFinishedCard(card("done"), registry)).toBe(true);
    expect(isFinishedCard(card("cancelled"), registry)).toBe(true);
    expect(isFinishedCard(card("claimed"), registry)).toBe(false);
    expect(isCompletedCard(card("wontfix"), registry)).toBe(false);
    expect(isCompletedCard(card("resolved"), registry)).toBe(true);
    expect(isCompletedCard(card("done"), registry)).toBe(true);
    expect(checkedStatusFor(registry, true)).toBe("resolved");
    expect(checkedStatusFor(registry, false)).toBe("ready-for-agent");
  });

  it("卡片标记：阻塞 / 已派发 / 定时未到 / 待评审；普通卡没有标记", () => {
    const registry = statusRegistryOf(undefined);
    expect(cardMark(card("claimed", { blocked: { at: NOW } }), registry, NOW)).toBe("blocked");
    expect(cardMark(card("ready-for-agent", { dispatchReady: true }), registry, NOW)).toBe("ready");
    expect(cardMark(card("ready-for-agent", { automation: { scheduledAt: NOW + 1000 } }), registry, NOW)).toBe("scheduled");
    expect(cardMark(card("claimed"), registry, NOW)).toBeUndefined();
    expect(
      cardMark(
        {
          ...card("claimed"),
          delivery: { implementationState: "code_complete", updatedAt: 1 },
        },
        registry,
        NOW,
      ),
    ).toBe("review");
    expect(cardMark(card("resolved", { blocked: { at: NOW } }), registry, NOW)).toBeUndefined();
    // 旧的 ready 状态（磁盘上还没迁移）也认
    expect(cardMark(card("ready"), registry, NOW)).toBe("ready");
  });
});
