import { describe, expect, it } from "vitest";
import {
  analyzeCardFrontier,
  computeTaskfoldFrontier,
  recommendedScratchSkillForCard,
  recommendedScratchSkillForFeature,
} from "../packages/core/src/board-frontier.js";
import type { TaskfoldCard, TaskfoldProjectDocument } from "../packages/core/src/contract/index.js";
import { UNCONFIGURED_STATUS_REGISTRY } from "../packages/core/src/status-registry.js";

function makeCard(overrides: Partial<TaskfoldCard> & { id: string; title: string }): TaskfoldCard {
  return {
    status: "todo",
    priority: "normal",
    labels: [],
    position: 1000,
    createdAt: 1000,
    updatedAt: 1000,
    revision: 1,
    ...overrides,
  };
}

describe("board-frontier", () => {
  it("computes eligible frontier cards, respects resolved vs cancelled blockers, and flags unresolved refs", () => {
    const now = 100_000;
    const doneDep = makeCard({
      id: "c-01",
      displayId: "auth#01",
      title: "Setup schema",
      status: "done",
      scratch: {
        source: "scratch",
        feature: "auth",
        issueNumber: 1,
        relativePath: "auth/issues/01-schema.md",
        scratchRoot: "/repo/.scratch",
      },
    });
    const wontfixDep = makeCard({
      id: "c-02",
      displayId: "auth#02",
      title: "Skipped legacy adapter",
      status: "cancelled",
      scratch: {
        source: "scratch",
        feature: "auth",
        issueNumber: 2,
        relativePath: "auth/issues/02-legacy.md",
        scratchRoot: "/repo/.scratch",
      },
    });
    const readyCard = makeCard({
      id: "c-03",
      displayId: "auth#03",
      title: "Build login endpoint",
      status: "todo",
      labels: ["ready-for-agent"],
      position: 5000,
      metadata: {
        links: [
          { id: "l1", type: "blocked_by", targetCardId: "c-01", createdAt: 1 },
          { id: "l2", type: "blocked_by", targetCardId: "c-02", createdAt: 1 },
        ],
      },
      scratch: {
        source: "scratch",
        feature: "auth",
        issueNumber: 3,
        relativePath: "auth/issues/03-login.md",
        scratchRoot: "/repo/.scratch",
      },
    });
    const earlierScratch = makeCard({
      id: "c-00",
      displayId: "billing#01",
      title: "Billing setup",
      status: "todo",
      position: 9000,
      scratch: {
        source: "scratch",
        feature: "billing",
        issueNumber: 1,
        relativePath: "billing/issues/01-setup.md",
        scratchRoot: "/repo/.scratch",
      },
    });
    const humanCard = makeCard({
      id: "c-04",
      displayId: "auth#04",
      title: "Provision Stripe key",
      status: "todo",
      labels: ["ready-for-human"],
      scratch: {
        source: "scratch",
        feature: "auth",
        issueNumber: 4,
        relativePath: "auth/issues/04-stripe.md",
        scratchRoot: "/repo/.scratch",
      },
    });
    const needsInfoCard = makeCard({
      id: "c-05",
      displayId: "auth#05",
      title: "Unclear session TTL",
      status: "triage",
      labels: ["needs-info"],
    });
    const claimedCard = makeCard({
      id: "c-06",
      title: "Claimed work",
      status: "todo",
      metadata: {
        claim: {
          ownerId: "agent",
          token: "tok",
          claimedAt: now - 10,
          lastHeartbeatAt: now - 10,
          expiresAt: now + 60_000,
        },
      },
    });
    const unresolvedBlocked = makeCard({
      id: "c-07",
      displayId: "auth#07",
      title: "Depends on missing #99",
      status: "todo",
      scratch: {
        source: "scratch",
        feature: "auth",
        issueNumber: 7,
        relativePath: "auth/issues/07-missing-dep.md",
        scratchRoot: "/repo/.scratch",
        blockedByRefs: ["#99"],
      },
    });
    const nativeReady = makeCard({
      id: "c-native",
      displayId: "card-1",
      title: "Native card",
      status: "todo",
      position: 100,
    });

    const all = [
      doneDep,
      wontfixDep,
      readyCard,
      earlierScratch,
      humanCard,
      needsInfoCard,
      claimedCard,
      unresolvedBlocked,
      nativeReady,
    ];
    const byId = new Map(all.map((c) => [c.id, c]));

    expect(analyzeCardFrontier(readyCard, byId, UNCONFIGURED_STATUS_REGISTRY, now)).toEqual({
      cardId: "c-03",
      eligible: true,
      reason: "ready",
      blockerRefs: [],
      unresolvedBlockerRefs: [],
    });
    expect(analyzeCardFrontier(humanCard, byId, UNCONFIGURED_STATUS_REGISTRY, now).reason).toBe(
      "ready_for_human",
    );
    expect(analyzeCardFrontier(needsInfoCard, byId, UNCONFIGURED_STATUS_REGISTRY, now).reason).toBe(
      "needs_info",
    );
    expect(analyzeCardFrontier(claimedCard, byId, UNCONFIGURED_STATUS_REGISTRY, now).reason).toBe(
      "claimed",
    );
    expect(analyzeCardFrontier(unresolvedBlocked, byId, UNCONFIGURED_STATUS_REGISTRY, now)).toEqual({
      cardId: "c-07",
      eligible: false,
      reason: "blocked",
      blockerRefs: ["#99"],
      unresolvedBlockerRefs: ["#99"],
    });

    const frontier = computeTaskfoldFrontier(all, UNCONFIGURED_STATUS_REGISTRY, { now });
    expect(frontier.map((entry) => entry.card.id)).toEqual(["c-00", "c-03", "c-native"]);

    const authOnly = computeTaskfoldFrontier(all, UNCONFIGURED_STATUS_REGISTRY, {
      feature: "auth",
      now,
    });
    expect(authOnly.map((entry) => entry.card.id)).toEqual(["c-03"]);
  });

  it("recommends situational mattpocock skills for cards and features", () => {
    const emptyDocs: TaskfoldProjectDocument[] = [];
    expect(recommendedScratchSkillForFeature([], emptyDocs, "auth")).toBe("/wayfinder");
    expect(
      recommendedScratchSkillForFeature(
        [],
        [
          {
            id: "d1",
            boardId: "default",
            key: "file.map",
            section: "project",
            source: "project",
            type: "path",
            title: "map",
            target: "/repo/.scratch/auth/map.md",
            position: 1000,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        "auth",
      ),
    ).toBe("/to-spec");
    expect(
      recommendedScratchSkillForFeature(
        [],
        [
          {
            id: "d2",
            boardId: "default",
            key: "file.spec",
            section: "project",
            source: "project",
            type: "path",
            title: "spec",
            target: "/repo/.scratch/auth/spec.md",
            position: 1000,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        "auth",
      ),
    ).toBe("/to-tickets");

    const triageCard = makeCard({ id: "t1", title: "Triage me", status: "triage" });
    const reviewCard = makeCard({ id: "r1", title: "Review me", status: "review" });
    const todoCard = makeCard({ id: "i1", title: "Implement me", status: "todo" });
    const byId = new Map([triageCard, reviewCard, todoCard].map((c) => [c.id, c]));

    expect(
      recommendedScratchSkillForCard(
        triageCard,
        analyzeCardFrontier(triageCard, byId, UNCONFIGURED_STATUS_REGISTRY),
        UNCONFIGURED_STATUS_REGISTRY,
      ),
    ).toBe("/triage");
    expect(
      recommendedScratchSkillForCard(
        reviewCard,
        analyzeCardFrontier(reviewCard, byId, UNCONFIGURED_STATUS_REGISTRY),
        UNCONFIGURED_STATUS_REGISTRY,
      ),
    ).toBe("/code-review");
    expect(
      recommendedScratchSkillForCard(
        todoCard,
        analyzeCardFrontier(todoCard, byId, UNCONFIGURED_STATUS_REGISTRY),
        UNCONFIGURED_STATUS_REGISTRY,
      ),
    ).toBe("/implement");
  });
});
