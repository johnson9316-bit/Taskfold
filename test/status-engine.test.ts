import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTaskfoldFileStores } from "@taskfold/core/file-store.js";
import { cardPhase } from "@taskfold/core/card-phase.js";
import { UNCONFIGURED_STATUS_REGISTRY } from "@taskfold/core/status-registry.js";
import { TaskfoldStore } from "../packages/openclaw/src/backend/src/store.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

async function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "taskfold-status-engine-"));
  roots.push(root);
  const dataDir = path.join(root, "repo", ".taskfold");
  const stores = createTaskfoldFileStores({ dataDir });
  const store = TaskfoldStore.fromStores(stores);
  const phase = async (id: string, now = Date.now()) =>
    cardPhase((await store.get(id))!, UNCONFIGURED_STATUS_REGISTRY, now);
  return { store, dataDir, phase };
}

describe("统一 7 态引擎生命周期与状态标记", () => {
  it("新卡默认 ready-for-agent；认领后进入 claimed；完成进入 resolved", async () => {
    const { store, phase } = await setup();
    const card = await store.create({ title: "A", boardId: "demo" });
    expect(card.status).toBe("ready-for-agent");

    const claimed = await store.claim(card.id, { ownerId: "worker", ttlSeconds: 60 });
    expect(claimed.card.status).toBe("claimed");
    expect(await phase(card.id)).toBe("running");

    const done = await store.complete(card.id, { summary: "ok", ownerId: "worker", token: claimed.token });
    expect(done.status).toBe("resolved");
    expect(done.completedAt).toBeTypeOf("number");
  });

  it("阻塞只加标记，卡留在原状态；解除阻塞退回默认未开始状态 ready-for-agent", async () => {
    const { store, phase } = await setup();
    const card = await store.create({ title: "A", boardId: "demo" });
    const claimed = await store.claim(card.id, { ownerId: "worker", ttlSeconds: 60 });

    const blocked = await store.block(card.id, {
      reason: "等接口",
      ownerId: "worker",
      token: claimed.token,
    });
    expect(blocked.status).toBe("claimed");
    expect(blocked.metadata?.blocked).toMatchObject({ reason: "等接口" });
    expect(await phase(card.id)).toBe("blocked");
    expect((blocked.events ?? []).some((event) => event.kind === "blocked")).toBe(true);

    const unblocked = await store.unblock(card.id);
    expect(unblocked.status).toBe("ready-for-agent");
    expect(unblocked.metadata?.blocked).toBeUndefined();
    expect(await phase(card.id)).toBe("todo");
    expect(unblocked.events?.at(-1)).toMatchObject({
      kind: "moved",
      fromStatus: "claimed",
      toStatus: "ready-for-agent",
    });

    const parked = await store.create({ title: "B", boardId: "demo" });
    await store.block(parked.id, { reason: "等人" });
    const cleared = await store.unblock(parked.id);
    expect(cleared.status).toBe("ready-for-agent");
    expect(cleared.events?.at(-1)?.kind).toBe("unblocked");
  });

  it("specify 把 needs-triage 状态里的卡移到 ready-for-agent", async () => {
    const { store, phase } = await setup();
    const card = await store.create({ title: "A", boardId: "demo", status: "needs-triage" });
    expect(await phase(card.id)).toBe("triage");

    const specified = await store.specify(card.id, { summary: "拆清楚了" });
    expect(specified.status).toBe("ready-for-agent");
    expect(await phase(card.id)).toBe("todo");
  });

  it("已有进行中的卡不能被 specify", async () => {
    const { store } = await setup();
    const card = await store.create({ title: "A", boardId: "demo", status: "claimed" });
    await expect(store.specify(card.id, {})).rejects.toThrow(/can be specified/);
  });

  it("里程碑完成：已取消（wontfix）的卡也算办完", async () => {
    const { store } = await setup();
    const milestone = await store.createMilestone({ boardId: "demo", title: "M1" });
    const a = await store.create({ title: "A", boardId: "demo", milestoneId: milestone.id, status: "resolved" });
    const b = await store.create({ title: "B", boardId: "demo", milestoneId: milestone.id, status: "wontfix" });
    expect([a.status, b.status]).toEqual(["resolved", "wontfix"]);
    await expect(store.completeMilestone(milestone.id)).resolves.toBeTruthy();
  });

  it("创建时 started 状态 + 有父卡：退回 ready-for-agent", async () => {
    const { store } = await setup();
    const parent = await store.create({ title: "P", boardId: "demo" });
    const child = await store.create({ title: "C", boardId: "demo", status: "claimed", parents: [parent.id] });
    expect(child.status).toBe("ready-for-agent");
  });
});

describe("派发标记（原 ready）", () => {
  it("promote 打标记、状态不变；已派发的卡再 promote 不会把标记清掉", async () => {
    const { store, phase } = await setup();
    const card = await store.create({ title: "A", boardId: "demo" });
    const first = await store.promote(card.id);
    expect(first.status).toBe("ready-for-agent");
    expect(first.metadata?.dispatchReady).toBe(true);
    expect(await phase(card.id)).toBe("ready");
    expect(first.events?.some((event) => event.kind === "queued")).toBe(true);

    const second = await store.promote(card.id, { reason: "再来一次" });
    expect(second.metadata?.dispatchReady).toBe(true);
    expect(await phase(card.id)).toBe("ready");
  });

  it("显式把状态改回去会收回派发标记", async () => {
    const { store, phase } = await setup();
    const card = await store.create({ title: "A", boardId: "demo" });
    await store.promote(card.id);

    const back = await store.update(card.id, { status: "ready-for-agent" });
    expect(back.metadata?.dispatchReady).toBeUndefined();
    expect(await phase(card.id)).toBe("todo");
    expect(back.events?.some((event) => event.kind === "unqueued")).toBe(true);
  });

  it("移到别的状态会清掉原样带过来的标记", async () => {
    const { store, phase } = await setup();
    const card = await store.create({ title: "A", boardId: "demo" });
    await store.promote(card.id);

    const moved = await store.move(card.id, "claimed", undefined);
    expect(moved.metadata?.dispatchReady).toBeUndefined();
    expect(await phase(card.id)).toBe("running");
  });

  it("旧值输入：status=ready 被翻译成 ready-for-agent + 派发标记", async () => {
    const { store, phase } = await setup();
    const created = await store.create({ title: "A", boardId: "demo", status: "ready" });
    expect(created.status).toBe("ready-for-agent");
    expect(created.metadata?.dispatchReady).toBe(true);
    expect(await phase(created.id)).toBe("ready");

    const other = await store.create({ title: "B", boardId: "demo" });
    const moved = await store.move(other.id, "ready", undefined);
    expect(moved.status).toBe("ready-for-agent");
    expect(await phase(other.id)).toBe("ready");
  });

  it("旧值输入：status=blocked 被翻译成阻塞标记，卡留在原状态", async () => {
    const { store, phase } = await setup();
    const card = await store.create({ title: "A", boardId: "demo", status: "claimed" });
    const blocked = await store.move(card.id, "blocked", undefined);
    expect(blocked.status).toBe("claimed");
    expect(await phase(card.id)).toBe("blocked");
  });

  it("历史别名写入：todo / running / done / cancelled 自动规整成标准 7 态", async () => {
    const { store } = await setup();
    const a = await store.create({ title: "Alias", boardId: "demo", status: "todo" });
    expect(a.status).toBe("ready-for-agent");
    const b = await store.move(a.id, "running", undefined);
    expect(b.status).toBe("claimed");
    const c = await store.move(a.id, "done", undefined);
    expect(c.status).toBe("resolved");
    const d = await store.create({ title: "Cancel", boardId: "demo", status: "cancelled" });
    expect(d.status).toBe("wontfix");
  });
});

describe("依赖与定时", () => {
  it("所有父卡完成后，子卡被 dispatch 放行（打派发标记）；父卡没完成时不放行", async () => {
    const { store, phase } = await setup();
    const parent = await store.create({ title: "P", boardId: "demo" });
    const child = await store.create({ title: "C", boardId: "demo", parents: [parent.id] });
    expect(await phase(child.id)).toBe("todo");

    const claimed = await store.claim(parent.id, { ownerId: "worker", ttlSeconds: 60 });
    await store.complete(parent.id, { summary: "done", ownerId: "worker", token: claimed.token });

    const result = await store.dispatch(Date.now());
    expect(result.promoted.map((entry) => entry.id)).toContain(child.id);
    expect(await phase(child.id)).toBe("ready");
    expect((await store.get(child.id))?.status).toBe("ready-for-agent");
    expect((await store.get(child.id))?.metadata?.automation?.dispatchCount).toBe(1);
  });

  it("定时：创建时 scheduledAt 在将来 → scheduled，状态仍是 ready-for-agent；到点由 dispatch 放行一次", async () => {
    const { store, phase } = await setup();
    const now = Date.now();
    const card = await store.create({ title: "A", boardId: "demo", scheduledAt: now + 3_600_000 });
    expect(card.status).toBe("ready-for-agent");
    expect(await phase(card.id, now)).toBe("scheduled");

    await store.dispatch(now + 60_000);
    expect(await phase(card.id, now + 60_000)).toBe("scheduled");

    await store.dispatch(now + 3_600_001);
    expect(await phase(card.id, now + 3_600_001)).toBe("ready");
  });

  it("到点放行之后人工退回待办，不会被再次放行", async () => {
    const { store, phase } = await setup();
    const now = Date.now();
    const card = await store.create({ title: "A", boardId: "demo", scheduledAt: now + 1_000 });
    await store.dispatch(now + 2_000);
    expect(await phase(card.id, now + 2_000)).toBe("ready");

    await store.update(card.id, { status: "ready-for-agent" });
    await store.dispatch(Date.now() + 5_000);
    expect(await phase(card.id, Date.now() + 5_000)).toBe("todo");
  });

  it("claim 一张定时未到的卡被拒绝", async () => {
    const { store } = await setup();
    const card = await store.create({ title: "A", boardId: "demo", scheduledAt: Date.now() + 3_600_000 });
    await expect(store.claim(card.id, { ownerId: "worker" })).rejects.toThrow("card is scheduled for later.");
  });

  it("promote 一张定时未到的卡被拒绝，force 可以越过", async () => {
    const { store } = await setup();
    const card = await store.create({ title: "A", boardId: "demo", scheduledAt: Date.now() + 3_600_000 });
    await expect(store.promote(card.id)).rejects.toThrow("card is scheduled for later.");
    await expect(store.promote(card.id, { force: true })).resolves.toMatchObject({
      metadata: { dispatchReady: true },
    });
  });
});

describe("磁盘上的旧值：读取兼容，写入换成标准 7 态", () => {
  it("手写的 `status: ready` 卡片被识别为 ready，认领后写成 status: claimed", async () => {
    const { store, dataDir } = await setup();
    const card = await store.create({ title: "A", boardId: "demo" });
    const cardsDir = path.join(dataDir, "cards");
    const file = fs.readdirSync(cardsDir).find((name) => name.endsWith(".md"))!;
    const filePath = path.join(cardsDir, file);
    fs.writeFileSync(filePath, fs.readFileSync(filePath, "utf8").replace(/^status: .*$/m, "status: ready"));

    const legacy = (await store.get(card.id))!;
    expect(legacy.status).toBe("ready");
    expect(cardPhase(legacy, UNCONFIGURED_STATUS_REGISTRY)).toBe("ready");

    const claimed = await store.claim(card.id, { ownerId: "worker", ttlSeconds: 60 });
    expect(claimed.card.status).toBe("claimed");
    expect(claimed.card.metadata?.dispatchReady).toBeUndefined();
    expect(fs.readFileSync(filePath, "utf8")).toMatch(/^status: claimed$/m);
  });

  it("旧的 blocked 卡：unblock 回到 ready-for-agent", async () => {
    const { store, dataDir } = await setup();
    const card = await store.create({ title: "A", boardId: "demo" });
    const cardsDir = path.join(dataDir, "cards");
    const file = fs.readdirSync(cardsDir).find((name) => name.endsWith(".md"))!;
    const filePath = path.join(cardsDir, file);
    fs.writeFileSync(filePath, fs.readFileSync(filePath, "utf8").replace(/^status: .*$/m, "status: blocked"));

    expect(cardPhase((await store.get(card.id))!, UNCONFIGURED_STATUS_REGISTRY)).toBe("blocked");
    const unblocked = await store.unblock(card.id);
    expect(unblocked.status).toBe("ready-for-agent");
  });
});

describe("待核验（review / code_complete）返工复位与非返工保留", () => {
  it("requestCompletion 进入 review -> 退回 ready-for-agent -> claim 后 cardPhase 回到 running", async () => {
    const { store, phase } = await setup();
    const card = await store.create({ title: "Rework", boardId: "demo" });
    const firstClaim = await store.claim(card.id, { ownerId: "worker-1", ttlSeconds: 60 });
    expect(await phase(card.id)).toBe("running");

    const submitted = await store.requestCompletion(card.id, {
      evidence: [{ kind: "path", path: "./packages/core/src/store-core.ts" }],
      summary: "首次提交",
    });
    expect(submitted.card.status).toBe("claimed");
    expect(submitted.card.delivery?.implementationState).toBe("code_complete");
    expect(submitted.card.delivery?.verificationState).toBe("human_required");
    expect(await phase(card.id)).toBe("review");

    await store.releaseClaim(card.id, {
      ownerId: "worker-1",
      token: firstClaim.token,
      status: "ready-for-agent",
    });
    const returned = (await store.get(card.id))!;
    expect(returned.status).toBe("ready-for-agent");
    expect(returned.delivery?.implementationState).toBe("not_started");
    expect(returned.delivery?.verificationState).toBe("not_started");
    expect(await phase(card.id)).toBe("todo");

    await store.claim(card.id, { ownerId: "worker-2", ttlSeconds: 60 });
    expect(await phase(card.id)).toBe("running");
  });

  it("review 卡手动 move/update 到 claimed，以及重新 acceptExecutionLaunch 均复位为 running", async () => {
    const { store, phase } = await setup();
    const card = await store.create({ title: "Manual rework", boardId: "demo" });
    await store.claim(card.id, { ownerId: "worker-1", ttlSeconds: 60 });
    await store.requestCompletion(card.id, {
      evidence: [{ kind: "url", url: "https://example.com/pr/1" }],
    });
    expect(await phase(card.id)).toBe("review");

    const movedToClaimed = await store.move(card.id, "claimed", undefined);
    expect(movedToClaimed.status).toBe("claimed");
    expect(movedToClaimed.delivery?.implementationState).toBe("in_progress");
    expect(movedToClaimed.delivery?.verificationState).toBe("not_started");
    expect(await phase(card.id)).toBe("running");

    // 再次进入 review（保留 passed 核验态），经 openExecutionLaunch + acceptExecutionLaunch 重跑后应回到 running
    await store.update(card.id, {
      delivery: { implementationState: "code_complete", verificationState: "passed", updatedAt: Date.now() },
    });
    expect(await phase(card.id)).toBe("review");

    await store.releaseClaim(card.id);
    const claimedExec = await store.claimExecution(card.id, {
      ownerId: "dispatcher",
      expectedRevision: (await store.get(card.id))!.revision,
      ttlSeconds: 60,
    });
    const opened = await store.openExecutionLaunch(card.id, {
      requestedSessionKey: "agent:main:subagent:rework-1",
      scope: { ownerId: "dispatcher", token: claimedExec.token },
    });
    const accepted = await store.acceptExecutionLaunch(card.id, {
      expectedLaunch: opened.launch,
      acceptedAt: Date.now() + 10,
      sessionKey: "agent:main:subagent:rework-1",
      runId: "host-run-rework-1",
    });
    expect(accepted?.delivery?.implementationState).toBe("in_progress");
    expect(accepted?.delivery?.verificationState).toBe("passed");
    expect(await phase(card.id)).toBe("running");
  });

  it("review 卡直接通过 block -> unblock -> claim 重领也回到 running", async () => {
    const { store, phase } = await setup();
    const card = await store.create({ title: "Block unblock", boardId: "demo" });
    const claimed = await store.claim(card.id, { ownerId: "worker-1", ttlSeconds: 60 });
    await store.requestCompletion(card.id, { evidence: [{ kind: "path", path: "./README.md" }] });

    const blocked = await store.block(card.id, {
      reason: "等待环境",
      ownerId: "worker-1",
      token: claimed.token,
    });
    expect(blocked.delivery?.implementationState).toBe("code_complete");
    expect(await phase(card.id)).toBe("blocked");

    const unblocked = await store.unblock(card.id);
    expect(unblocked.status).toBe("ready-for-agent");
    expect(unblocked.delivery?.implementationState).toBe("code_complete");
    expect(await phase(card.id)).toBe("todo");

    const reclaimed = await store.claim(card.id, { ownerId: "worker-2", ttlSeconds: 60 });
    expect(reclaimed.card.delivery?.implementationState).toBe("in_progress");
    expect(reclaimed.card.delivery?.verificationState).toBe("not_started");
    expect(await phase(card.id)).toBe("running");
  });

  it("review 卡做评论、心跳、标题编辑、重复提交与批准为 resolved 时保留 code_complete", async () => {
    const { store, phase } = await setup();
    const card = await store.create({ title: "Preserve", boardId: "demo" });
    const claimed = await store.claim(card.id, { ownerId: "worker-1", ttlSeconds: 60 });
    await store.requestCompletion(card.id, {
      evidence: [{ kind: "path", path: "./README.md" }],
      summary: "完成提交",
    });

    const commented = await store.addComment(
      card.id,
      { body: "补充说明" },
      { ownerId: "worker-1", token: claimed.token },
    );
    expect(commented.delivery?.implementationState).toBe("code_complete");
    expect(await phase(card.id)).toBe("review");

    const pulsed = await store.heartbeat(card.id, {
      ownerId: "worker-1",
      token: claimed.token,
      note: "等待评审",
    });
    expect(pulsed.delivery?.implementationState).toBe("code_complete");
    expect(await phase(card.id)).toBe("review");

    const renamed = await store.update(card.id, { title: "Preserve (edited)" });
    expect(renamed.delivery?.implementationState).toBe("code_complete");
    expect(await phase(card.id)).toBe("review");

    const resubmitted = await store.requestCompletion(card.id, {
      evidence: [{ kind: "url", url: "https://example.com/pr/2" }],
      summary: "补一条证据",
    });
    expect(resubmitted.card.delivery?.implementationState).toBe("code_complete");
    expect(await phase(card.id)).toBe("review");

    const approved = await store.update(card.id, { status: "resolved" });
    expect(approved.status).toBe("resolved");
    expect(approved.delivery?.implementationState).toBe("code_complete");
    expect(await phase(card.id)).toBe("done");
  });
});
