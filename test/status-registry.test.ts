import { describe, expect, it } from "vitest";
import { TASKFOLD_STATUS_ROLES, TASKFOLD_STATUSES } from "@taskfold/core/contract/index.js";
import {
  acceptsStatusInput,
  createStatusRegistry,
  DEFAULT_TASKFOLD_STATUSES,
  MATTPOCOCK_STATUS_IDS,
  MATTPOCOCK_STATUSES,
  resolveCanonicalTaskfoldStatus,
  resolveStatusRegistry,
  UNCONFIGURED_STATUS_REGISTRY,
} from "@taskfold/core/status-registry.js";
import { normalizeStatus } from "@taskfold/core/store-normalizers.js";

describe("状态注册表（统一 7 态）", () => {
  it("固定为 mattpocock/skills 7 态且顺序固定，默认新建状态为 ready-for-agent", () => {
    expect(MATTPOCOCK_STATUS_IDS).toBe(TASKFOLD_STATUSES);
    expect(TASKFOLD_STATUS_ROLES).toEqual(["intake"]);
    expect(DEFAULT_TASKFOLD_STATUSES.map((status) => status.id)).toEqual([...MATTPOCOCK_STATUS_IDS]);
    expect(MATTPOCOCK_STATUSES.map((status) => status.id)).toEqual([
      "needs-triage",
      "needs-info",
      "ready-for-agent",
      "ready-for-human",
      "claimed",
      "resolved",
      "wontfix",
    ]);
    expect(UNCONFIGURED_STATUS_REGISTRY.defaultStatus).toBe("ready-for-agent");
    expect(resolveStatusRegistry().ids).toEqual(UNCONFIGURED_STATUS_REGISTRY.ids);
  });

  it("按类别与 role 查询，兼容历史别名和已退役状态分类", () => {
    const registry = createStatusRegistry(MATTPOCOCK_STATUSES);
    expect(registry.firstOf("started")).toBe("claimed");
    expect(registry.firstOf("completed")).toBe("resolved");
    expect(registry.firstOf("cancelled")).toBe("wontfix");
    expect(registry.withRole("intake")).toBe("needs-triage");
    expect(registry.isTerminal("resolved")).toBe(true);
    expect(registry.isTerminal("wontfix")).toBe(true);
    expect(registry.isTerminal("claimed")).toBe(false);
    // 历史别名分类与排序
    expect(registry.category("todo")).toBe("unstarted");
    expect(registry.category("running")).toBe("started");
    expect(registry.category("review")).toBe("started");
    expect(registry.category("done")).toBe("completed");
    expect(registry.category("cancelled")).toBe("cancelled");
    expect(registry.category("blocked")).toBe("started");
    expect(registry.category("ready")).toBe("unstarted");
    expect(registry.category("nope")).toBeUndefined();
    expect(registry.rank("claimed")).toBe(4);
    expect(registry.rank("running")).toBe(4);
    expect(registry.rank("nope")).toBe(registry.list.length);
  });

  it("resolveCanonicalTaskfoldStatus 正确规整标准态和历史别名，拒绝未知或已退役状态", () => {
    expect(resolveCanonicalTaskfoldStatus("ready-for-agent")).toBe("ready-for-agent");
    expect(resolveCanonicalTaskfoldStatus("backlog")).toBe("needs-triage");
    expect(resolveCanonicalTaskfoldStatus("triage")).toBe("needs-triage");
    expect(resolveCanonicalTaskfoldStatus("todo")).toBe("ready-for-agent");
    expect(resolveCanonicalTaskfoldStatus("running")).toBe("claimed");
    expect(resolveCanonicalTaskfoldStatus("review")).toBe("claimed");
    expect(resolveCanonicalTaskfoldStatus("done")).toBe("resolved");
    expect(resolveCanonicalTaskfoldStatus("cancelled")).toBe("wontfix");
    expect(resolveCanonicalTaskfoldStatus("canceled")).toBe("wontfix");
    expect(resolveCanonicalTaskfoldStatus("blocked")).toBeUndefined();
    expect(resolveCanonicalTaskfoldStatus("nope")).toBeUndefined();
  });

  it("normalizeStatus 写入时把别名规整为标准态，拒绝未知和已退役 blocked", () => {
    expect(normalizeStatus(undefined, "ready-for-agent")).toBe("ready-for-agent");
    expect(normalizeStatus("ready-for-human", "ready-for-agent")).toBe("ready-for-human");
    expect(normalizeStatus("todo", "ready-for-agent")).toBe("ready-for-agent");
    expect(normalizeStatus("backlog", "ready-for-agent")).toBe("needs-triage");
    expect(normalizeStatus("running", "ready-for-agent")).toBe("claimed");
    expect(normalizeStatus("done", "ready-for-agent")).toBe("resolved");
    expect(normalizeStatus("cancelled", "ready-for-agent")).toBe("wontfix");
    expect(() => normalizeStatus("blocked", "ready-for-agent")).toThrow(
      "status must be one of: needs-triage, needs-info, ready-for-agent, ready-for-human, claimed, resolved, wontfix.",
    );
    expect(() => normalizeStatus("nope", "ready-for-agent")).toThrow(
      "status must be one of: needs-triage, needs-info, ready-for-agent, ready-for-human, claimed, resolved, wontfix.",
    );
  });

  it("acceptsStatusInput 同时放行标准 7 态、历史别名与退役内部状态", () => {
    expect(acceptsStatusInput(UNCONFIGURED_STATUS_REGISTRY, "needs-info")).toBe(true);
    expect(acceptsStatusInput(UNCONFIGURED_STATUS_REGISTRY, "todo")).toBe(true);
    expect(acceptsStatusInput(UNCONFIGURED_STATUS_REGISTRY, "ready")).toBe(true);
    expect(acceptsStatusInput(UNCONFIGURED_STATUS_REGISTRY, "blocked")).toBe(true);
    expect(acceptsStatusInput(UNCONFIGURED_STATUS_REGISTRY, "unknown")).toBe(false);
  });
});
