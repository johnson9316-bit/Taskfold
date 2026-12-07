import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { initTaskfoldProject } from "@taskfold/cli/project.js";
import { redactClaimToken } from "@taskfold/core/card-redaction.js";
import type { TaskfoldCard, TaskfoldMilestone, TaskfoldProjectDocument } from "@taskfold/core/contract/index.js";
import { createTaskfoldFileStores } from "@taskfold/core/file-store.js";
import { cardRequirementId } from "@taskfold/core/store-card-helpers.js";
import {
  createSharedTaskfoldRpcHandlers,
  isCardRevisionConflict,
  optionalExpectedRevisionParam,
  parseGraphRelationParams,
  parseOptionalRequirementIdParam,
  pickParams,
  requiredStringParam,
  type SharedTaskfoldRpcAdapter,
  type SharedTaskfoldRpcProject,
} from "@taskfold/core/rpc-router.js";
import { TaskfoldRevisionConflictError } from "@taskfold/core/store-core.js";
import { TaskfoldDispatchStore } from "@taskfold/core/store-dispatch.js";
import { cleanupTempDirs, makeTempDir } from "./helpers/cli-harness.js";

afterAll(() => {
  cleanupTempDirs();
});

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("rpc-router helpers", () => {
  it("pickParams selects defined listed keys and keeps falsy values", () => {
    expect(
      pickParams(
        {
          title: "Card",
          archived: false,
          position: 0,
          empty: "",
          nullable: null,
          missing: undefined,
          extra: "ignored",
        },
        ["title", "archived", "position", "empty", "nullable", "missing"],
      ),
    ).toEqual({
      title: "Card",
      archived: false,
      position: 0,
      empty: "",
      nullable: null,
    });
  });

  it("requiredStringParam trims valid strings and rejects missing or blank values", () => {
    expect(requiredStringParam({ proofId: "  proof-1  " }, "proofId")).toBe("proof-1");

    for (const invalid of [{}, { proofId: undefined }, { proofId: null }, { proofId: "" }, { proofId: "   " }, { proofId: 123 }]) {
      expect(() => requiredStringParam(invalid, "proofId")).toThrow("proofId is required.");
    }
  });

  it("optionalExpectedRevisionParam accepts undefined or non-negative safe integers and rejects invalid values", () => {
    expect(optionalExpectedRevisionParam({})).toBeUndefined();
    expect(optionalExpectedRevisionParam({ expectedRevision: undefined })).toBeUndefined();
    expect(optionalExpectedRevisionParam({ expectedRevision: 0 })).toBe(0);
    expect(optionalExpectedRevisionParam({ expectedRevision: 42 })).toBe(42);
    expect(optionalExpectedRevisionParam({ expectedRevision: Number.MAX_SAFE_INTEGER })).toBe(
      Number.MAX_SAFE_INTEGER,
    );

    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "1", null, {}]) {
      expect(() => optionalExpectedRevisionParam({ expectedRevision: bad })).toThrow(
        "expectedRevision must be a non-negative safe integer.",
      );
    }
  });

  it("isCardRevisionConflict returns true only for revision conflicts, excluding lock-timeout and missing", () => {
    expect(isCardRevisionConflict(new TaskfoldRevisionConflictError("card-1", 1))).toBe(true);
    expect(isCardRevisionConflict(new TaskfoldRevisionConflictError("card-1", 1, "revision"))).toBe(true);
    expect(isCardRevisionConflict(new TaskfoldRevisionConflictError("card-1", 1, "lock-timeout"))).toBe(false);
    expect(isCardRevisionConflict(new TaskfoldRevisionConflictError("card-1", 1, "missing"))).toBe(false);
    expect(isCardRevisionConflict(new Error("boom"))).toBe(false);
    expect(isCardRevisionConflict(null)).toBe(false);
  });

  it("parseOptionalRequirementIdParam trims card ids, maps empty/nullish to undefined, and rejects non-strings", () => {
    expect(parseOptionalRequirementIdParam(undefined)).toBeUndefined();
    expect(parseOptionalRequirementIdParam(null)).toBeUndefined();
    expect(parseOptionalRequirementIdParam("")).toBeUndefined();
    expect(parseOptionalRequirementIdParam("   ")).toBeUndefined();
    expect(parseOptionalRequirementIdParam("  card-req-1  ")).toBe("card-req-1");

    for (const bad of [123, true, {}, []]) {
      expect(() => parseOptionalRequirementIdParam(bad)).toThrow(
        "requirementId must be a card id or empty.",
      );
    }
  });

  it("parseGraphRelationParams validates target and supported relation types", () => {
    expect(parseGraphRelationParams({ target: "  card-2 ", type: "parent" })).toEqual({
      target: "card-2",
      type: "parent",
    });
    expect(parseGraphRelationParams({ target: "card-2", type: "blocks" })).toEqual({
      target: "card-2",
      type: "blocks",
    });
    expect(parseGraphRelationParams({ target: "card-2", type: "relates_to" })).toEqual({
      target: "card-2",
      type: "relates_to",
    });

    for (const bad of [
      {},
      { target: "", type: "parent" },
      { target: "   ", type: "blocks" },
      { target: 42, type: "relates_to" },
      { target: "card-2", type: "child" },
      { target: "card-2", type: "unknown" },
      { target: "card-2" },
    ]) {
      expect(() => parseGraphRelationParams(bad)).toThrow(
        "target and supported relation type are required.",
      );
    }
  });
});

function createHarness(options: {
  verifyDelivery?: SharedTaskfoldRpcAdapter<SharedTaskfoldRpcProject>["verifyDelivery"];
  onCardImageAdded?: SharedTaskfoldRpcAdapter<SharedTaskfoldRpcProject>["onCardImageAdded"];
} = {}) {
  const repo = makeTempDir("taskfold-rpc-core-");
  initTaskfoldProject(repo);
  const dataDir = path.join(repo, ".taskfold");
  const stores = createTaskfoldFileStores({ dataDir });
  const store = new TaskfoldDispatchStore(stores.cards, stores);
  const project: SharedTaskfoldRpcProject = {
    boardId: "default",
    key: "host-proj-key",
    store,
  };

  const presentCard = (proj: SharedTaskfoldRpcProject, card: TaskfoldCard): TaskfoldCard => {
    const redacted = redactClaimToken(card);
    return {
      ...redacted,
      metadata: {
        ...redacted.metadata,
        automation: { ...redacted.metadata?.automation, boardId: proj.key },
      },
    } as TaskfoldCard;
  };
  const presentMilestone = (proj: SharedTaskfoldRpcProject, milestone: TaskfoldMilestone): TaskfoldMilestone => ({
    ...milestone,
    boardId: proj.key,
  });
  const presentDocument = (
    proj: SharedTaskfoldRpcProject,
    document: TaskfoldProjectDocument,
  ): TaskfoldProjectDocument => ({
    ...document,
    boardId: proj.key,
  });

  const adapter: SharedTaskfoldRpcAdapter<SharedTaskfoldRpcProject> = {
    async byKey(key) {
      if (key !== project.key) {
        throw new Error(`project not found: ${String(key)}`);
      }
      return project;
    },
    async byCardId(id) {
      if (typeof id !== "string" || !id.trim()) {
        throw new Error("id is required.");
      }
      const card = await project.store.get(id);
      if (!card) {
        throw new Error(`card not found: ${id}`);
      }
      return { project, card };
    },
    async byMilestoneId(id) {
      if (typeof id !== "string" || !id.trim()) {
        throw new Error("id is required.");
      }
      const { milestones } = await project.store.listMilestones(project.boardId);
      if (!milestones.some((m) => m.id === id)) {
        throw new Error(`milestone not found: ${id}`);
      }
      return project;
    },
    async byDocumentId(id) {
      if (typeof id !== "string" || !id.trim()) {
        throw new Error("id is required.");
      }
      const document = await project.store.getProjectDocument(id);
      return { project, document };
    },
    presentCard,
    presentMilestone,
    presentDocument,
    ...(options.verifyDelivery ? { verifyDelivery: options.verifyDelivery } : {}),
    ...(options.onCardImageAdded ? { onCardImageAdded: options.onCardImageAdded } : {}),
  };

  return {
    repo,
    project,
    store,
    handlers: createSharedTaskfoldRpcHandlers(adapter),
  };
}

describe("createSharedTaskfoldRpcHandlers", () => {
  it("exposes delivery.verify only when adapter.verifyDelivery is provided", async () => {
    const withoutVerify = createHarness();
    expect(withoutVerify.handlers["taskfold.projects.delivery.verify"]).toBeUndefined();

    const verifyDelivery = vi.fn(async (project: SharedTaskfoldRpcProject) => ({
      report: { repoRoot: null, base: null, reason: "not-a-repository", results: [], boardKey: project.key },
    }));
    const withVerify = createHarness({ verifyDelivery });
    expect(withVerify.handlers["taskfold.projects.delivery.verify"]).toBeDefined();

    const res = (await withVerify.handlers["taskfold.projects.delivery.verify"]!({
      boardId: withVerify.project.key,
    })) as { report: { boardKey: string } };
    expect(verifyDelivery).toHaveBeenCalledTimes(1);
    expect(verifyDelivery).toHaveBeenCalledWith(withVerify.project);
    expect(res.report.boardKey).toBe(withVerify.project.key);
  });

  it("handles statuses.*, milestones.*, and documents.{list,reorder,hide,restore,delete}", async () => {
    const { project, store, handlers } = createHarness();

    // 1. statuses.*
    const listedStatuses = (await handlers["taskfold.statuses.list"]({ boardId: project.key })) as {
      statuses: Array<{ id: string }>;
    };
    expect(listedStatuses.statuses.map((s) => s.id)).toContain("todo");

    const savedStatuses = (await handlers["taskfold.statuses.save"]({
      boardId: project.key,
      statuses: [
        { id: "todo", category: "unstarted", default: true },
        { id: "doing", name: "Doing", category: "started" },
        { id: "done", category: "completed" },
      ],
    })) as { statuses: Array<{ id: string }> };
    expect(savedStatuses.statuses.map((s) => s.id)).toEqual(["todo", "doing", "done"]);

    const migrated = (await handlers["taskfold.statuses.migrate"]({
      boardId: project.key,
      dryRun: true,
    })) as { boardId: string; dryRun: boolean; changed: boolean };
    expect(migrated).toMatchObject({ boardId: project.key, dryRun: true, changed: false });

    const cardInDoing = await store.create({
      boardId: project.boardId,
      title: "Card for status delete",
      status: "doing",
    });
    const deletedStatus = (await handlers["taskfold.statuses.delete"]({
      boardId: project.key,
      id: "doing",
      moveCardsTo: "todo",
    })) as { moved: number; statuses: Array<{ id: string }> };
    expect(deletedStatus.moved).toBe(1);
    expect(deletedStatus.statuses.map((s) => s.id)).toEqual(["todo", "done"]);
    await store.delete(cardInDoing.id);

    // 2. milestones.*
    const createdM1 = (await handlers["taskfold.projects.milestones.create"]({
      boardId: project.key,
      title: "M1",
      description: "First",
      color: "#2563eb",
      position: 500,
    })) as { milestone: TaskfoldMilestone };
    expect(createdM1.milestone).toMatchObject({
      boardId: project.key,
      title: "M1",
      description: "First",
      color: "#2563eb",
      position: 500,
    });
    const createdM2 = (await handlers["taskfold.projects.milestones.create"]({
      boardId: project.key,
      title: "M2",
    })) as { milestone: TaskfoldMilestone };

    const listedMilestones = (await handlers["taskfold.projects.milestones.list"]({
      boardId: project.key,
    })) as { milestones: TaskfoldMilestone[] };
    expect(listedMilestones.milestones.map((m) => m.id)).toEqual([
      createdM1.milestone.id,
      createdM2.milestone.id,
    ]);
    expect(listedMilestones.milestones.every((m) => m.boardId === project.key)).toBe(true);

    const updatedM1 = (await handlers["taskfold.projects.milestones.update"]({
      id: createdM1.milestone.id,
      title: "M1 Updated",
    })) as { milestone: TaskfoldMilestone };
    expect(updatedM1.milestone).toMatchObject({ boardId: project.key, title: "M1 Updated" });

    const reordered = (await handlers["taskfold.projects.milestones.reorder"]({
      boardId: project.key,
      milestoneIds: [createdM2.milestone.id, createdM1.milestone.id],
    })) as { milestones: TaskfoldMilestone[] };
    expect(reordered.milestones.map((m) => m.id)).toEqual([createdM2.milestone.id, createdM1.milestone.id]);
    expect(reordered.milestones.every((m) => m.boardId === project.key)).toBe(true);

    const archivedM2 = (await handlers["taskfold.projects.milestones.archive"]({
      id: createdM2.milestone.id,
    })) as { milestone: TaskfoldMilestone };
    expect(archivedM2.milestone).toMatchObject({ boardId: project.key, state: "archived" });

    const restoredM2 = (await handlers["taskfold.projects.milestones.restore"]({
      id: createdM2.milestone.id,
    })) as { milestone: TaskfoldMilestone };
    expect(restoredM2.milestone).toMatchObject({ boardId: project.key, state: "active" });

    const completedM2 = (await handlers["taskfold.projects.milestones.complete"]({
      id: createdM2.milestone.id,
    })) as { milestone: TaskfoldMilestone };
    expect(completedM2.milestone).toMatchObject({ boardId: project.key, state: "completed" });

    // 3. documents.{list,reorder,hide,restore,delete}
    const d1 = await store.createProjectDocument({
      boardId: project.boardId,
      key: "doc-1",
      section: "project",
      type: "markdown",
      title: "Doc One",
      content: "hello",
    });
    const d2 = await store.createProjectDocument({
      boardId: project.boardId,
      key: "doc-2",
      section: "project",
      type: "markdown",
      title: "Doc Two",
      content: "world",
    });

    const hiddenD1 = (await handlers["taskfold.projects.documents.hide"]({ id: d1.id })) as {
      document: TaskfoldProjectDocument;
    };
    expect(hiddenD1.document.boardId).toBe(project.key);
    expect(typeof hiddenD1.document.hiddenAt).toBe("number");

    const visibleOnly = (await handlers["taskfold.projects.documents.list"]({
      boardId: project.key,
      includeHidden: false,
    })) as { documents: TaskfoldProjectDocument[] };
    expect(visibleOnly.documents.map((d) => d.id)).toEqual([d2.id]);
    expect(visibleOnly.documents[0]?.boardId).toBe(project.key);

    const restoredD1 = (await handlers["taskfold.projects.documents.restore"]({ id: d1.id })) as {
      document: TaskfoldProjectDocument;
    };
    expect(restoredD1.document.hiddenAt).toBeUndefined();
    expect(restoredD1.document.boardId).toBe(project.key);

    const reorderedDocs = (await handlers["taskfold.projects.documents.reorder"]({
      boardId: project.key,
      documentIds: [d2.id, d1.id],
    })) as { documents: TaskfoldProjectDocument[] };
    expect(reorderedDocs.documents.map((d) => d.id)).toEqual([d2.id, d1.id]);
    expect(reorderedDocs.documents.every((d) => d.boardId === project.key)).toBe(true);

    expect(await handlers["taskfold.projects.documents.delete"]({ id: d2.id })).toEqual({ deleted: true });
    const afterDelete = (await handlers["taskfold.projects.documents.list"]({
      boardId: project.key,
    })) as { documents: TaskfoldProjectDocument[] };
    expect(afterDelete.documents.map((d) => d.id)).toEqual([d1.id]);
  });

  it("handles cards.{archive,comment,images,requirement,relation,sources,questions,proof,artifact,delete}", async () => {
    const onCardImageAdded = vi.fn();
    const { project, store, handlers } = createHarness({ onCardImageAdded });

    const reqCard = await store.create({
      boardId: project.boardId,
      title: "Requirement",
      kind: "requirement",
      status: "todo",
    });
    const card = await store.create({
      boardId: project.boardId,
      title: "Worker Card",
      status: "todo",
    });
    const peer = await store.create({
      boardId: project.boardId,
      title: "Peer Card",
      status: "todo",
    });

    // 认领卡片以便验证 presentCard 自动脱敏 claim token 并改写 boardId
    const claimed = await store.claim(card.id, { ownerId: "agent-a" });
    expect(claimed.token).toBeTruthy();

    // comment
    const commented = (await handlers["taskfold.cards.comment"]({
      id: card.id,
      body: "first note",
    })) as { card: TaskfoldCard };
    expect(commented.card.metadata?.automation?.boardId).toBe(project.key);
    expect(commented.card.metadata?.claim?.token).toBe("[redacted]");
    expect(commented.card.metadata?.comments?.map((c) => c.body)).toEqual(["first note"]);

    // images.add & images.get
    const spyAddImage = vi.spyOn(store, "addCardImage");
    const addedImg = (await handlers["taskfold.cards.images.add"]({
      id: card.id,
      fileName: "clip.png",
      mimeType: "image/png",
      contentBase64: TINY_PNG_BASE64,
      ignoredExtra: "should-not-forward",
    })) as { name: string; ref: string };
    expect(spyAddImage).toHaveBeenCalledWith(card.id, {
      fileName: "clip.png",
      mimeType: "image/png",
      contentBase64: TINY_PNG_BASE64,
    });
    expect(onCardImageAdded).toHaveBeenCalledTimes(1);
    expect(onCardImageAdded).toHaveBeenCalledWith(project);

    const gotImg = (await handlers["taskfold.cards.images.get"]({
      id: card.id,
      name: `  ${addedImg.name}  `,
    })) as { contentBase64: string };
    expect(gotImg.contentBase64).toBe(TINY_PNG_BASE64);
    await expect(handlers["taskfold.cards.images.get"]({ id: card.id, name: "  " })).rejects.toThrow(
      "name is required.",
    );
    await expect(
      handlers["taskfold.cards.images.get"]({ id: card.id, name: "missing.png" }),
    ).rejects.toThrow("card image not found: missing.png");

    // 释放认领以便修改关系/需求/归档等字段
    await store.releaseClaim(card.id, { ownerId: "agent-a", token: claimed.token });

    // requirement.set
    const withReq = (await handlers["taskfold.cards.requirement.set"]({
      id: card.id,
      requirementId: `  ${reqCard.id}  `,
    })) as { card: TaskfoldCard };
    expect(cardRequirementId(withReq.card)).toBe(reqCard.id);

    const clearedReq = (await handlers["taskfold.cards.requirement.set"]({
      id: card.id,
      requirementId: null,
    })) as { card: TaskfoldCard };
    expect(cardRequirementId(clearedReq.card)).toBeUndefined();

    await expect(
      handlers["taskfold.cards.requirement.set"]({ id: card.id, requirementId: 42 }),
    ).rejects.toThrow("requirementId must be a card id or empty.");

    // relation.create & relation.delete
    const withRel = (await handlers["taskfold.cards.relation.create"]({
      id: card.id,
      target: ` ${peer.id} `,
      type: "relates_to",
    })) as { card: TaskfoldCard };
    expect(withRel.card.metadata?.links?.some((l) => l.targetCardId === peer.id && l.type === "relates_to")).toBe(
      true,
    );
    const withoutRel = (await handlers["taskfold.cards.relation.delete"]({
      id: card.id,
      target: peer.id,
      type: "relates_to",
    })) as { card: TaskfoldCard };
    expect(withoutRel.card.metadata?.links ?? []).toEqual([]);

    // sources.*
    const src1Res = (await handlers["taskfold.cards.sources.create"]({
      id: card.id,
      label: "Spec",
      target: "docs/spec.md",
      note: "primary",
    })) as { card: TaskfoldCard };
    const src1Id = src1Res.card.sourceReferences![0]!.id;
    const src2Res = (await handlers["taskfold.cards.sources.create"]({
      id: card.id,
      label: "Guide",
      target: "docs/guide.md",
    })) as { card: TaskfoldCard };
    const src2Id = src2Res.card.sourceReferences![1]!.id;

    const srcUpdated = (await handlers["taskfold.cards.sources.update"]({
      id: card.id,
      sourceReferenceId: src1Id,
      label: "Spec v2",
    })) as { card: TaskfoldCard };
    expect(srcUpdated.card.sourceReferences?.find((s) => s.id === src1Id)?.label).toBe("Spec v2");

    const srcReordered = (await handlers["taskfold.cards.sources.reorder"]({
      id: card.id,
      sourceReferenceIds: [src2Id, src1Id],
    })) as { card: TaskfoldCard };
    expect(srcReordered.card.sourceReferences?.map((s) => s.id)).toEqual([src2Id, src1Id]);

    const srcDeleted = (await handlers["taskfold.cards.sources.delete"]({
      id: card.id,
      sourceReferenceId: src2Id,
    })) as { card: TaskfoldCard };
    expect(srcDeleted.card.sourceReferences?.map((s) => s.id)).toEqual([src1Id]);

    // questions.answer & questions.withdraw
    const q1 = (await store.askQuestion(card.id, { text: "Q1?" })).question;
    const q2 = (await store.askQuestion(card.id, { text: "Q2?" })).question;
    const q3 = (await store.askQuestion(card.id, { text: "Q3?" })).question;

    const answeredDefault = (await handlers["taskfold.cards.questions.answer"]({
      id: card.id,
      answers: [{ questionId: q1.id, answer: "A1" }],
    })) as { card: TaskfoldCard };
    expect(answeredDefault.card.metadata?.questions?.find((q) => q.id === q1.id)).toMatchObject({
      status: "answered",
      answer: "A1",
      answeredBy: "board",
    });

    const answeredCustom = (await handlers["taskfold.cards.questions.answer"]({
      id: card.id,
      answers: [{ questionId: q2.id, answer: "A2" }],
      answeredBy: "alice",
    })) as { card: TaskfoldCard };
    expect(answeredCustom.card.metadata?.questions?.find((q) => q.id === q2.id)).toMatchObject({
      status: "answered",
      answer: "A2",
      answeredBy: "alice",
    });

    const withdrawn = (await handlers["taskfold.cards.questions.withdraw"]({
      id: card.id,
      questionId: q3.id,
    })) as { card: TaskfoldCard };
    expect(withdrawn.card.metadata?.questions?.find((q) => q.id === q3.id)?.status).toBe("withdrawn");

    // proof & proof.delete
    const addedProof = (await handlers["taskfold.cards.proof"]({
      id: card.id,
      status: "passed",
      label: "Tests",
      command: "npm test",
      note: "green",
    })) as { card: TaskfoldCard };
    const proofId = addedProof.card.metadata!.proof![0]!.id;
    const deletedProof = (await handlers["taskfold.cards.proof.delete"]({
      id: card.id,
      proofId: ` ${proofId} `,
    })) as { card: TaskfoldCard };
    expect(deletedProof.card.metadata?.proof ?? []).toEqual([]);
    await expect(handlers["taskfold.cards.proof.delete"]({ id: card.id, proofId: " " })).rejects.toThrow(
      "proofId is required.",
    );

    // artifact & artifact.delete
    const addedArtifact = (await handlers["taskfold.cards.artifact"]({
      id: card.id,
      label: "PR",
      url: "https://example.com/pr/1",
    })) as { card: TaskfoldCard };
    const artifactId = addedArtifact.card.metadata!.artifacts![0]!.id;
    const deletedArtifact = (await handlers["taskfold.cards.artifact.delete"]({
      id: card.id,
      artifactId: ` ${artifactId} `,
    })) as { card: TaskfoldCard };
    expect(deletedArtifact.card.metadata?.artifacts ?? []).toEqual([]);
    await expect(
      handlers["taskfold.cards.artifact.delete"]({ id: card.id, artifactId: "" }),
    ).rejects.toThrow("artifactId is required.");

    // archive & unarchive
    const archived = (await handlers["taskfold.cards.archive"]({
      id: card.id,
      archived: true,
    })) as { card: TaskfoldCard };
    expect(typeof archived.card.metadata?.archivedAt).toBe("number");
    expect(archived.card.metadata?.archivedAt).toBeGreaterThan(0);

    const unarchived = (await handlers["taskfold.cards.archive"]({
      id: card.id,
      archived: false,
    })) as { card: TaskfoldCard };
    expect(unarchived.card.metadata?.archivedAt).toBeUndefined();

    // delete
    expect(await handlers["taskfold.cards.delete"]({ id: card.id })).toEqual({ deleted: true });
    expect(await store.get(card.id)).toBeUndefined();
  });
});
