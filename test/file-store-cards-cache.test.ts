import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PersistedTaskfoldCard } from "@taskfold/core/persistence-types.js";
import { createTaskfoldFileStores } from "@taskfold/core/file-store.js";
import { createMarkdownCardCodec } from "@taskfold/core/file-store-codec.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function tempRoots(): { dataDir: string; pluginDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "taskfold-file-store-cache-"));
  roots.push(root);
  return {
    dataDir: path.join(root, "repo", ".taskfold"),
    pluginDir: path.join(root, "plugin-state", "plugins", "taskfold"),
  };
}

function baseCard(overrides: Partial<PersistedTaskfoldCard["card"]> = {}): PersistedTaskfoldCard {
  const now = Date.now();
  return {
    version: 1,
    card: {
      id: "00000000-0000-4000-8000-000000000001",
      title: "示例卡片",
      status: "backlog",
      priority: "normal",
      labels: ["alpha"],
      position: 1,
      createdAt: now,
      updatedAt: now,
      revision: 1,
      ...overrides,
    },
  };
}

function countingCardCodec() {
  const inner = createMarkdownCardCodec();
  let parseCalls = 0;
  return {
    codec: {
      serialize: (
        card: Parameters<typeof inner.serialize>[0],
        prev?: string,
        hint?: Parameters<typeof inner.serialize>[2],
      ) => inner.serialize(card, prev, hint),
      parse: (content: string) => {
        parseCalls += 1;
        return inner.parse(content);
      },
    },
    reset: () => {
      parseCalls = 0;
    },
    get calls() {
      return parseCalls;
    },
  };
}

function findCardFileByTitle(cardsDir: string, titleSubstring: string): string {
  const match = fs
    .readdirSync(cardsDir)
    .find((name) => name.endsWith(".md") && name.includes(titleSubstring));
  if (!match) {
    throw new Error(`test setup: 在 ${cardsDir} 找不到标题含"${titleSubstring}"的卡片文件`);
  }
  return path.join(cardsDir, match);
}

describe("file-store-cards 进程内 stat 校验读缓存与 UUID 索引", () => {
  const CARD_COUNT = 6;

  async function seedCards() {
    const { dataDir, pluginDir } = tempRoots();
    const counter = countingCardCodec();
    const stores = createTaskfoldFileStores({ dataDir, pluginDir, cardCodec: counter.codec });
    const uuids: string[] = [];
    for (let i = 1; i <= CARD_COUNT; i += 1) {
      const uuid = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      uuids.push(uuid);
      await stores.cards.register(uuid, baseCard({ id: uuid, title: `缓存卡-${i}`, position: i }));
    }
    return { dataDir, pluginDir, stores, counter, uuids };
  }

  it("1. 磁盘无变更时连续调用 entries()：每个文件仅调用一次 codec.parse", async () => {
    const { stores, counter } = await seedCards();
    counter.reset();

    const first = await stores.cards.entries();
    expect(first).toHaveLength(CARD_COUNT);
    expect(counter.calls).toBe(CARD_COUNT);

    const second = await stores.cards.entries();
    expect(second).toHaveLength(CARD_COUNT);
    // 两次 entries() 合计仍只有 CARD_COUNT 次 parse（第二次全部命中 stat 缓存）
    expect(counter.calls).toBe(CARD_COUNT);
  });

  it("2. 磁盘无变更时重复调用 lookup(id)：仅首次 parse，后续命中缓存不增加 parse", async () => {
    const { stores, counter, uuids } = await seedCards();
    const targetId = uuids[2]!;
    counter.reset();

    // register() 不预填 readCacheByFileName，因此首次 lookup() 必须 parse 一次
    const first = await stores.cards.lookup(targetId);
    expect(first?.card.title).toBe("缓存卡-3");
    expect(counter.calls).toBe(1);

    const second = await stores.cards.lookup(targetId);
    expect(second?.card.title).toBe("缓存卡-3");
    expect(counter.calls).toBe(1);
  });

  it("3. 外部修改单个 .md 文件只失效该文件缓存：entries() 仅重解析这 1 张，lookup() 返回新内容与递增后的 revision", async () => {
    const { dataDir, stores, counter, uuids } = await seedCards();
    const cardsDir = path.join(dataDir, "cards");
    counter.reset();

    // 预热缓存
    expect(await stores.cards.entries()).toHaveLength(CARD_COUNT);
    expect(counter.calls).toBe(CARD_COUNT);

    // 外部手工修改第 2 张卡的 title 与长度
    const targetFile = findCardFileByTitle(cardsDir, "缓存卡-2");
    const original = fs.readFileSync(targetFile, "utf8");
    const modified = original.replace("title: 缓存卡-2", "title: 缓存卡-2-外部手工修改加长标题");
    expect(modified.length).toBeGreaterThan(original.length);
    fs.writeFileSync(targetFile, modified, "utf8");

    counter.reset();
    const afterEntries = await stores.cards.entries();
    expect(afterEntries).toHaveLength(CARD_COUNT);
    expect(counter.calls).toBe(1);

    const updatedFromEntries = afterEntries.find((entry) => entry.key === uuids[1]);
    expect(updatedFromEntries?.value.card.title).toBe("缓存卡-2-外部手工修改加长标题");
    expect(updatedFromEntries?.value.card.revision).toBe(2);

    // 未修改的其他卡仍然命中缓存，不增加 parse
    const beforeUnchangedLookup = counter.calls;
    const unchanged = await stores.cards.lookup(uuids[0]!);
    expect(unchanged?.card.title).toBe("缓存卡-1");
    expect(counter.calls).toBe(beforeUnchangedLookup);

    // 被外部修改的卡（runtimeChanged 为 true 时未写入缓存）通过 lookup 也能看到新内容与递增 revision
    const lookedUp = await stores.cards.lookup(uuids[1]!);
    expect(lookedUp?.card.title).toBe("缓存卡-2-外部手工修改加长标题");
    expect(lookedUp?.card.revision).toBe(2);
  });

  it("4. 外部删除 .md 文件后清除缓存条目：entries() 与 lookup() 不再返回该卡片", async () => {
    const { dataDir, stores, counter, uuids } = await seedCards();
    const cardsDir = path.join(dataDir, "cards");
    const targetId = uuids[3]!;

    // 预热缓存
    await stores.cards.entries();
    expect(await stores.cards.lookup(targetId)).toBeDefined();

    // 外部直接删除文件
    fs.unlinkSync(findCardFileByTitle(cardsDir, "缓存卡-4"));

    counter.reset();
    const allAfterDelete = await stores.cards.entries();
    expect(allAfterDelete).toHaveLength(CARD_COUNT - 1);
    expect(allAfterDelete.some((entry) => entry.key === targetId)).toBe(false);
    // 其余未变文件全部命中缓存
    expect(counter.calls).toBe(0);

    await expect(stores.cards.lookup(targetId)).resolves.toBeUndefined();
    expect(counter.calls).toBe(0);
  });

  it("5. 调用方修改隔离：修改 lookup()/entries() 返回卡上的字段或数组不污染后续缓存读取", async () => {
    const { stores, counter, uuids } = await seedCards();
    const targetId = uuids[0]!;

    const fromLookup = await stores.cards.lookup(targetId);
    expect(fromLookup).toBeDefined();
    fromLookup!.card.title = "被调用方原地篡改的标题";
    fromLookup!.card.labels.push("dirty-from-lookup");

    counter.reset();
    const lookupAgain = await stores.cards.lookup(targetId);
    expect(lookupAgain?.card.title).toBe("缓存卡-1");
    expect(lookupAgain?.card.labels).toEqual(["alpha"]);
    expect(counter.calls).toBe(0);

    const fromEntries = await stores.cards.entries();
    const entry0 = fromEntries.find((entry) => entry.key === targetId)!;
    entry0.value.card.title = "被 entries 调用方篡改的标题";
    entry0.value.card.labels.push("dirty-from-entries");

    const entriesAgain = await stores.cards.entries();
    const cleanEntry0 = entriesAgain.find((entry) => entry.key === targetId)!;
    expect(cleanEntry0.value.card.title).toBe("缓存卡-1");
    expect(cleanEntry0.value.card.labels).toEqual(["alpha"]);

    const lookupAfterEntriesMutation = await stores.cards.lookup(targetId);
    expect(lookupAfterEntriesMutation?.card.title).toBe("缓存卡-1");
    expect(lookupAfterEntriesMutation?.card.labels).toEqual(["alpha"]);
  });

  it("6. 仅运行态变更与 CAS 写入会使缓存失效：后续 lookup()/entries() 读到最新字段", async () => {
    const { dataDir, pluginDir, stores, counter, uuids } = await seedCards();
    const targetId = uuids[0]!;

    // 先通过 lookup 与 entries 预热缓存
    const initial = await stores.cards.lookup(targetId);
    expect(initial?.card.revision).toBe(1);
    await stores.cards.entries();

    // (a) 同实例 CAS 仅改运行态字段（sessionKey 不写 md，只写 .runtime/cards/*.json）
    const swappedRuntimeOnly = await stores.cards.compareAndSwap!(targetId, 1, {
      version: 1,
      card: {
        ...initial!.card,
        sessionKey: "session-cas-runtime",
        revision: 2,
      },
    });
    expect(swappedRuntimeOnly).toBe(true);

    const afterCasLookup = await stores.cards.lookup(targetId);
    expect(afterCasLookup?.card.sessionKey).toBe("session-cas-runtime");
    expect(afterCasLookup?.card.revision).toBe(2);

    // 再次 entries() 应命中刚由 lookup 填充的新缓存，且包含最新运行态字段
    counter.reset();
    const afterCasEntries = await stores.cards.entries();
    expect(counter.calls).toBe(0);
    expect(afterCasEntries.find((entry) => entry.key === targetId)?.value.card.sessionKey).toBe(
      "session-cas-runtime",
    );

    // (b) 外部实例（跨进程等价）仅改运行态：.md 字节与 stat 不变，仅 runtime 文件变
    const otherInstance = createTaskfoldFileStores({ dataDir, pluginDir });
    const swappedByOther = await otherInstance.cards.compareAndSwap!(targetId, 2, {
      version: 1,
      card: {
        ...afterCasLookup!.card,
        sessionKey: "session-external-runtime",
        revision: 3,
      },
    });
    expect(swappedByOther).toBe(true);

    const observedByLookup = await stores.cards.lookup(targetId);
    expect(observedByLookup?.card.sessionKey).toBe("session-external-runtime");
    expect(observedByLookup?.card.revision).toBe(3);

    const observedByEntries = await stores.cards.entries();
    expect(observedByEntries.find((entry) => entry.key === targetId)?.value.card.sessionKey).toBe(
      "session-external-runtime",
    );
    expect(observedByEntries.find((entry) => entry.key === targetId)?.value.card.revision).toBe(3);

    // (c) 同实例 CAS 改 md 字段（title）同样使缓存失效
    const swappedTitle = await stores.cards.compareAndSwap!(targetId, 3, {
      version: 1,
      card: {
        ...observedByLookup!.card,
        title: "CAS改过的标题",
        revision: 4,
      },
    });
    expect(swappedTitle).toBe(true);
    expect((await stores.cards.lookup(targetId))?.card.title).toBe("CAS改过的标题");
    expect(
      (await stores.cards.entries()).find((entry) => entry.key === targetId)?.value.card.revision,
    ).toBe(4);
  });

  it("7. register/registerIfAbsent 不预填缓存，覆写/delete/CAS 冲突会清理对应缓存", async () => {
    const { dataDir, pluginDir, stores, counter, uuids } = await seedCards();
    const targetId = uuids[0]!;

    // registerIfAbsent 写入的新卡不预填读缓存：首次 lookup 解析 1 次，第二次 0 次
    const newId = "00000000-0000-4000-8000-000000000099";
    counter.reset();
    expect(
      await stores.cards.registerIfAbsent!(newId, baseCard({ id: newId, title: "独占新建卡" })),
    ).toBe(true);
    expect(counter.calls).toBe(0);
    expect((await stores.cards.lookup(newId))?.card.title).toBe("独占新建卡");
    expect(counter.calls).toBe(1);
    expect((await stores.cards.lookup(newId))?.card.title).toBe("独占新建卡");
    expect(counter.calls).toBe(1);

    // 预热 targetId 缓存
    const warm = await stores.cards.lookup(targetId);
    expect(warm?.card.title).toBe("缓存卡-1");

    // 另一实例更新后，本实例用旧 revision 做 CAS 冲突失败时必须清除旧缓存
    const otherInstance = createTaskfoldFileStores({ dataDir, pluginDir });
    expect(
      await otherInstance.cards.compareAndSwap!(targetId, 1, {
        version: 1,
        card: { ...warm!.card, title: "并发者写入的新标题", revision: 2 },
      }),
    ).toBe(true);
    let rejectReason: string | undefined;
    expect(
      await stores.cards.compareAndSwap!(
        targetId,
        1,
        { version: 1, card: { ...warm!.card, title: "过期CAS", revision: 2 } },
        (reason) => {
          rejectReason = reason;
        },
      ),
    ).toBe(false);
    expect(rejectReason).toBe("revision");

    counter.reset();
    const freshAfterConflict = await stores.cards.lookup(targetId);
    expect(counter.calls).toBe(1);
    expect(freshAfterConflict?.card.title).toBe("并发者写入的新标题");
    expect(freshAfterConflict?.card.revision).toBe(2);

    // register() 覆写已缓存卡片应清除旧缓存，且不预填缓存
    await stores.cards.register(targetId, baseCard({ id: targetId, title: "register覆写标题", revision: 3 }));
    counter.reset();
    expect((await stores.cards.lookup(targetId))?.card.title).toBe("register覆写标题");
    expect(counter.calls).toBe(1);

    // 预热全部卡片缓存后 delete()，验证清除缓存与索引且其余卡片仍命中缓存
    await stores.cards.entries();
    expect(await stores.cards.delete(targetId)).toBe(true);
    counter.reset();
    await expect(stores.cards.lookup(targetId)).resolves.toBeUndefined();
    const remaining = await stores.cards.entries();
    expect(remaining).toHaveLength(CARD_COUNT);
    expect(remaining.some((entry) => entry.key === targetId)).toBe(false);
    expect(counter.calls).toBe(0);
  });
});
