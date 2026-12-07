// TASK-10：position 相同时卡片的次级排序键。
//
// compareCards 按 status → position → createdAt 排序；三者都相同时显式以 id 字节序
// 作为最后一级，确保文件后端（目录顺序按文件名 card-N）无论写入顺序如何都给出确定性顺序。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import { createTaskfoldFileStores } from "@taskfold/core/file-store.js";
import { TaskfoldStore } from "../packages/openclaw/src/backend/src/store.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function tempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "taskfold-card-order-"));
  roots.push(root);
  return root;
}

const CREATED = Date.UTC(2026, 6, 29, 2, 41, 42, 225);

function tiedCard(id: string): TaskfoldCard {
  return {
    id,
    title: `卡 ${id}`,
    status: "done",
    priority: "normal",
    labels: [],
    position: 1000,
    createdAt: CREATED,
    updatedAt: CREATED,
    revision: 1,
    metadata: { automation: { boardId: "demo" } },
  };
}

// 写入顺序故意与 id 字节序不同，且含 "-" 与字母混排（localeCompare 会忽略 "-"，与字节序不同）。
const WRITE_ORDERS = [
  ["c-b", "cb", "c-a"],
  ["cb", "c-a", "c-b"],
] as const;

describe("compareCards：status/position/createdAt 全相同时按 id 字节序", () => {
  it.each(WRITE_ORDERS)("文件后端无论写入顺序如何都按 id 字节序确定性排序: %j", async (...idsInWriteOrder) => {
    const root = tempRoot();
    const files = createTaskfoldFileStores({ dataDir: path.join(root, "repo", ".taskfold") });
    for (const id of idsInWriteOrder) {
      await files.cards.register(id, { version: 1, card: tiedCard(id) });
    }
    const fileOrder = (await TaskfoldStore.fromStores(files).list({ boardId: "demo" })).map((c) => c.id);
    expect(fileOrder).toEqual(["c-a", "c-b", "cb"]);
  });
});
