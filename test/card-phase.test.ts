import { describe, expect, it } from "vitest";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import {
  activeStatusOf,
  cardPhase,
  isBlockedCard,
  isDependencyPromotableCard,
  isDispatchReadyCard,
  isStartablePhase,
  matchesTaskfoldStatusFilter,
  pendingReviewDeliveryPatch,
  phasePatch,
} from "@taskfold/core/card-phase.js";
import { UNCONFIGURED_STATUS_REGISTRY } from "@taskfold/core/status-registry.js";

const NOW = 1_800_000_000_000;

function card(
  status: string,
  metadata: TaskfoldCard["metadata"] = {},
  extra: Partial<Pick<TaskfoldCard, "delivery" | "execution">> = {},
): Pick<TaskfoldCard, "status" | "metadata" | "delivery" | "execution"> {
  return { status, metadata, ...extra };
}

describe("cardPhase：由统一 7 态、交付状态与标记推导阶段", () => {
  it("标准 7 态归类，claimed+code_complete 推导为 review", () => {
    expect(cardPhase(card("needs-triage"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("triage");
    expect(cardPhase(card("needs-info"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("todo");
    expect(cardPhase(card("ready-for-agent"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("todo");
    expect(cardPhase(card("ready-for-human"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("todo");
    expect(cardPhase(card("claimed"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("running");
    expect(
      cardPhase(
        card("claimed", {}, { delivery: { implementationState: "code_complete", updatedAt: NOW } }),
        UNCONFIGURED_STATUS_REGISTRY,
        NOW,
      ),
    ).toBe("review");
    expect(
      cardPhase(
        card("claimed", {}, {
          execution: {
            id: "exec-1",
            kind: "agent-session",
            mode: "autonomous",
            startedAt: NOW,
            status: "review",
            updatedAt: NOW,
          },
        }),
        UNCONFIGURED_STATUS_REGISTRY,
        NOW,
      ),
    ).toBe("running");
    expect(cardPhase(card("resolved"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("done");
    expect(cardPhase(card("wontfix"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("cancelled");
  });

  it("读取兼容：历史别名与退役内部状态仍能正确归类", () => {
    expect(cardPhase(card("triage"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("triage");
    expect(cardPhase(card("backlog"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("triage");
    expect(cardPhase(card("todo"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("todo");
    expect(cardPhase(card("running"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("running");
    expect(cardPhase(card("review"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("review");
    expect(cardPhase(card("done"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("done");
    expect(cardPhase(card("cancelled"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("cancelled");

    expect(cardPhase(card("ready"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("ready");
    expect(cardPhase(card("scheduled"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("scheduled");
    expect(cardPhase(card("blocked"), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("blocked");
    expect(isBlockedCard(card("blocked"))).toBe(true);
    expect(isDispatchReadyCard(card("ready"))).toBe(true);
    expect(UNCONFIGURED_STATUS_REGISTRY.category("blocked")).toBe("started");
    expect(UNCONFIGURED_STATUS_REGISTRY.category("ready")).toBe("unstarted");
  });

  it("标记：派发 → ready，阻塞 → blocked（在任何未结束状态里）", () => {
    expect(cardPhase(card("ready-for-agent", { dispatchReady: true }), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("ready");
    expect(cardPhase(card("needs-triage", { dispatchReady: true }), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("ready");
    expect(cardPhase(card("claimed", { blocked: { at: NOW } }), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("blocked");
    expect(cardPhase(card("ready-for-agent", { blocked: { at: NOW } }), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("blocked");
    // 已结束的卡不看阻塞标记
    expect(cardPhase(card("resolved", { blocked: { at: NOW } }), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("done");
  });

  it("定时：未开始且 scheduledAt 在将来 → scheduled，且优先于派发标记", () => {
    const future = { automation: { scheduledAt: NOW + 60_000 } };
    expect(cardPhase(card("ready-for-agent", future), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("scheduled");
    expect(cardPhase(card("ready-for-agent", { ...future, dispatchReady: true }), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("scheduled");
    expect(cardPhase(card("ready-for-agent", { automation: { scheduledAt: NOW - 1 } }), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("todo");
    // 进行中的卡不受 scheduledAt 影响
    expect(cardPhase(card("claimed", future), UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe("running");
  });

  it("依赖链路只推进未开始且没被阻塞的卡", () => {
    expect(isDependencyPromotableCard(card("ready-for-agent"), UNCONFIGURED_STATUS_REGISTRY)).toBe(true);
    expect(isDependencyPromotableCard(card("needs-triage"), UNCONFIGURED_STATUS_REGISTRY)).toBe(true);
    expect(isDependencyPromotableCard(card("ready-for-agent", { blocked: { at: NOW } }), UNCONFIGURED_STATUS_REGISTRY)).toBe(false);
    expect(isDependencyPromotableCard(card("claimed"), UNCONFIGURED_STATUS_REGISTRY)).toBe(false);
    expect(isDependencyPromotableCard(card("resolved"), UNCONFIGURED_STATUS_REGISTRY)).toBe(false);
    expect(isDependencyPromotableCard(card("ready"), UNCONFIGURED_STATUS_REGISTRY)).toBe(true);
    expect(isDependencyPromotableCard(card("blocked"), UNCONFIGURED_STATUS_REGISTRY)).toBe(false);
  });

  it("认领后能自动进入进行中的只有 todo 与 ready", () => {
    expect(["triage", "todo", "scheduled", "ready", "running", "review", "blocked", "done"].filter((phase) =>
      isStartablePhase(phase as never),
    )).toEqual(["todo", "ready"]);
  });
});

describe("phasePatch：把目标阶段翻译成标准 7 态与标记", () => {
  const base = card("ready-for-agent");

  it("running / review → claimed；done → resolved；cancelled → wontfix；triage → needs-triage", () => {
    expect(phasePatch(base, "running", UNCONFIGURED_STATUS_REGISTRY).status).toBe("claimed");
    expect(phasePatch(base, "review", UNCONFIGURED_STATUS_REGISTRY).status).toBe("claimed");
    expect(phasePatch(base, "done", UNCONFIGURED_STATUS_REGISTRY).status).toBe("resolved");
    expect(phasePatch(base, "cancelled", UNCONFIGURED_STATUS_REGISTRY).status).toBe("wontfix");
    expect(phasePatch(base, "triage", UNCONFIGURED_STATUS_REGISTRY).status).toBe("needs-triage");
    expect(activeStatusOf(UNCONFIGURED_STATUS_REGISTRY)).toBe("claimed");
  });

  it("todo / ready：未开始的标准态留在自身，历史别名规整为标准态，已结束/进行中退回 ready-for-agent", () => {
    expect(phasePatch(card("needs-triage"), "todo", UNCONFIGURED_STATUS_REGISTRY).status).toBe("needs-triage");
    expect(phasePatch(card("needs-info"), "todo", UNCONFIGURED_STATUS_REGISTRY).status).toBe("needs-info");
    expect(phasePatch(card("triage"), "todo", UNCONFIGURED_STATUS_REGISTRY).status).toBe("needs-triage");
    expect(phasePatch(card("claimed"), "todo", UNCONFIGURED_STATUS_REGISTRY).status).toBe("ready-for-agent");
    expect(phasePatch(card("claimed"), "ready", UNCONFIGURED_STATUS_REGISTRY)).toMatchObject({
      status: "ready-for-agent",
      flags: { dispatchReady: true, blocked: undefined },
    });
    expect(phasePatch(card("ready"), "todo", UNCONFIGURED_STATUS_REGISTRY).status).toBe("ready-for-agent");
  });

  it("blocked：留在原标准状态并带上原因与时间；旧的内部状态换成标准状态", () => {
    expect(phasePatch(card("claimed"), "blocked", UNCONFIGURED_STATUS_REGISTRY, { reason: " 超时 ", now: NOW })).toEqual({
      status: "claimed",
      flags: { blocked: { at: NOW, reason: "超时" }, dispatchReady: undefined },
    });
    expect(phasePatch(card("blocked"), "blocked", UNCONFIGURED_STATUS_REGISTRY, { now: NOW }).status).toBe("claimed");
    expect(phasePatch(card("ready"), "blocked", UNCONFIGURED_STATUS_REGISTRY, { now: NOW }).status).toBe("ready-for-agent");
    expect(phasePatch(card("ready-for-agent"), "blocked", UNCONFIGURED_STATUS_REGISTRY, { now: NOW }).flags.blocked).toEqual({ at: NOW });
  });

  it("别的阶段一律清掉两个标记", () => {
    for (const phase of ["triage", "todo", "scheduled", "running", "review", "done", "cancelled"] as const) {
      const patch = phasePatch(card("claimed", { blocked: { at: NOW }, dispatchReady: true }), phase, UNCONFIGURED_STATUS_REGISTRY);
      expect(patch.flags).toEqual({ blocked: undefined, dispatchReady: undefined });
    }
  });
});

describe("matchesTaskfoldStatusFilter 与 pendingReviewDeliveryPatch", () => {
  it("空过滤串匹配全部卡片", () => {
    expect(matchesTaskfoldStatusFilter(card("ready-for-agent"), "", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("resolved"), "   ", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
  });

  it("review 过滤按推导阶段匹配待核验卡（排除普通 running、blocked 与已结束卡）", () => {
    const reviewCard = card("claimed", {}, { delivery: { implementationState: "code_complete", updatedAt: NOW } });
    const legacyReviewCard = card("review");
    const runningCard = card("claimed");
    const blockedReviewCard = card(
      "claimed",
      { blocked: { at: NOW } },
      { delivery: { implementationState: "code_complete", updatedAt: NOW } },
    );
    const doneCodeComplete = card("resolved", {}, { delivery: { implementationState: "code_complete", updatedAt: NOW } });

    expect(matchesTaskfoldStatusFilter(reviewCard, "review", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(reviewCard, " REVIEW ", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(legacyReviewCard, "review", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(runningCard, "review", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(false);
    expect(matchesTaskfoldStatusFilter(blockedReviewCard, "review", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(false);
    expect(matchesTaskfoldStatusFilter(doneCodeComplete, "review", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(false);
  });

  it("已退役状态 ready / scheduled / blocked 按推导阶段匹配", () => {
    const readyCard = card("ready-for-agent", { dispatchReady: true });
    const todoCard = card("ready-for-agent");
    const scheduledCard = card("ready-for-agent", {
      dispatchReady: true,
      automation: { scheduledAt: NOW + 60_000 },
    });
    const dueCard = card("ready-for-agent", { automation: { scheduledAt: NOW - 1 } });
    const blockedClaimed = card("claimed", { blocked: { at: NOW } });
    const doneBlocked = card("resolved", { blocked: { at: NOW } });

    expect(matchesTaskfoldStatusFilter(readyCard, "ready", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("ready"), "ready", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(todoCard, "ready", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(false);
    expect(matchesTaskfoldStatusFilter(scheduledCard, "ready", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(false);

    expect(matchesTaskfoldStatusFilter(scheduledCard, "scheduled", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("scheduled"), "scheduled", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(dueCard, "scheduled", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(false);

    expect(matchesTaskfoldStatusFilter(blockedClaimed, "blocked", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("blocked"), "blocked", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(doneBlocked, "blocked", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(false);
  });

  it("标准 7 态与历史别名双向等价匹配，未知状态仅严格相等匹配", () => {
    expect(matchesTaskfoldStatusFilter(card("ready-for-agent"), "ready-for-agent", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("todo"), "ready-for-agent", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("ready-for-agent"), "todo", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("claimed"), "running", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("running"), "claimed", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("resolved"), "done", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("done"), "resolved", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("wontfix"), "cancelled", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("needs-triage"), "backlog", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("ready-for-human"), "ready-for-human", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("needs-info"), "needs-info", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
    expect(matchesTaskfoldStatusFilter(card("ready-for-agent"), "nonexistent", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(false);
    expect(matchesTaskfoldStatusFilter(card("nonexistent"), "nonexistent", UNCONFIGURED_STATUS_REGISTRY, NOW)).toBe(true);
  });

  it("pendingReviewDeliveryPatch 置 code_complete 并保留已有 passed，否则置 human_required", () => {
    expect(pendingReviewDeliveryPatch(undefined, NOW)).toEqual({
      implementationState: "code_complete",
      verificationState: "human_required",
      updatedAt: NOW,
    });
    expect(
      pendingReviewDeliveryPatch(
        {
          objective: "完成认证",
          implementationState: "in_progress",
          verificationState: "passed",
          updatedAt: NOW - 100,
        },
        NOW,
      ),
    ).toEqual({
      objective: "完成认证",
      implementationState: "code_complete",
      verificationState: "passed",
      updatedAt: NOW,
    });
    expect(
      pendingReviewDeliveryPatch(
        {
          implementationState: "in_progress",
          verificationState: "partial",
          updatedAt: NOW - 100,
        },
        NOW,
      ),
    ).toEqual({
      implementationState: "code_complete",
      verificationState: "human_required",
      updatedAt: NOW,
    });
  });
});
