import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { createTaskfoldFileStores } from "@taskfold/core/file-store.js";
import { projectPath } from "@taskfold/core/file-store-project-paths.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it("仓库内路径写为 ./，读回当前项目的绝对路径；旧仓库外绝对路径保持原值", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "taskfold-paths-"));
  roots.push(root);
  const stores = createTaskfoldFileStores({ dataDir: path.join(root, ".taskfold") });
  const file = path.join(root, "docs", "spec.md");
  const card = {
    id: "card-paths",
    title: "Relative paths",
    status: "todo" as const,
    priority: "normal" as const,
    labels: [],
    position: 1000,
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    sourceReferences: [{ id: "ref", label: "spec", target: file, position: 1, createdAt: 1, updatedAt: 1 }],
    metadata: { automation: { boardId: "default", workspace: { kind: "dir" as const, path: root } } },
  };
  await stores.cards.register(card.id, { version: 1, card });
  const saved = fs.readFileSync(path.join(root, ".taskfold", "cards", fs.readdirSync(path.join(root, ".taskfold", "cards"))[0]!), "utf8");
  expect(saved).toContain('"target": "./docs/spec.md"');
  expect(saved).toContain('"path": "./"');
  expect((await stores.cards.lookup(card.id))?.card.sourceReferences?.[0]?.target).toBe(file);
  expect((await stores.cards.lookup(card.id))?.card.metadata?.automation?.workspace?.path).toBe(root);

  const document = {
    id: "doc", boardId: "default", key: "spec", section: "project" as const,
    source: "project" as const, type: "path" as const, title: "Spec", target: file,
    position: 1000, system: false, createdAt: 1, updatedAt: 1,
  };
  await stores.documents.register(document.id, { version: 1, document });
  expect(JSON.parse(fs.readFileSync(path.join(root, ".taskfold", "documents", "spec.json"), "utf8")).target).toBe("./docs/spec.md");
  expect((await stores.documents.lookup(document.id))?.document.target).toBe(file);
  expect(projectPath(root, "/some/old/external.md", "read")).toBe("/some/old/external.md");
  expect(() => projectPath(root, "./../outside.md", "read")).toThrow("escapes");
});

it("projectPath 在 read 方向支持裸相对路径并保留协议前缀、盘符路径与越界校验", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "taskfold-bare-paths-"));
  roots.push(root);

  expect(projectPath(root, "GUIDE.md", "read")).toBe(path.join(root, "GUIDE.md"));
  expect(projectPath(root, "docs/spec.md", "read")).toBe(path.join(root, "docs", "spec.md"));
  expect(projectPath(root, "./docs/spec.md", "read")).toBe(path.join(root, "docs", "spec.md"));
  expect(projectPath(root, "docs/../GUIDE.md", "read")).toBe(path.join(root, "GUIDE.md"));
  expect(projectPath(root, "http://example.com/GUIDE.md", "read")).toBe("http://example.com/GUIDE.md");
  expect(projectPath(root, "https://example.com/docs/spec.md", "read")).toBe("https://example.com/docs/spec.md");
  expect(projectPath(root, "C:\\repo\\GUIDE.md", "read")).toBe("C:\\repo\\GUIDE.md");
  expect(projectPath(root, "C:/repo/docs/spec.md", "read")).toBe("C:/repo/docs/spec.md");
  expect(projectPath(root, "\\\\server\\share\\GUIDE.md", "read")).toBe("\\\\server\\share\\GUIDE.md");
  expect(() => projectPath(root, "../outside.md", "read")).toThrow("escapes");
  expect(() => projectPath(root, "docs/../../outside.md", "read")).toThrow("escapes");

  expect(projectPath(root, path.join(root, "GUIDE.md"), "write")).toBe("./GUIDE.md");
  expect(projectPath(root, path.join(root, "docs", "spec.md"), "write")).toBe("./docs/spec.md");
  expect(projectPath(root, "/some/old/external.md", "write")).toBe("/some/old/external.md");
  expect(projectPath(root, "https://example.com/docs/spec.md", "write")).toBe("https://example.com/docs/spec.md");

  const stores = createTaskfoldFileStores({ dataDir: path.join(root, ".taskfold") });
  const docsDir = path.join(root, ".taskfold", "documents");
  fs.writeFileSync(
    path.join(docsDir, "guide.json"),
    JSON.stringify({
      id: "doc-guide",
      boardId: "default",
      key: "guide",
      section: "project",
      source: "project",
      type: "path",
      title: "Guide",
      target: "GUIDE.md",
      position: 1000,
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  fs.writeFileSync(
    path.join(docsDir, "nested.json"),
    JSON.stringify({
      id: "doc-nested",
      boardId: "default",
      key: "nested",
      section: "project",
      source: "project",
      type: "path",
      title: "Nested",
      target: "docs/spec.md",
      position: 2000,
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  expect((await stores.documents.lookup("doc-guide"))?.document.target).toBe(path.join(root, "GUIDE.md"));
  expect((await stores.documents.lookup("doc-nested"))?.document.target).toBe(
    path.join(root, "docs", "spec.md"),
  );
});

it("projectPath 在 write 方向拒绝相对越界路径落盘，且不影响仓外绝对路径与有效相对路径", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "taskfold-write-escape-"));
  roots.push(root);

  expect(() => projectPath(root, "../../etc/passwd", "write")).toThrow("escapes");
  expect(() => projectPath(root, "../outside.md", "write")).toThrow("escapes");
  expect(() => projectPath(root, "./../outside.md", "write")).toThrow("escapes");
  expect(projectPath(root, "GUIDE.md", "write")).toBe("./GUIDE.md");
  expect(projectPath(root, "docs/spec.md", "write")).toBe("./docs/spec.md");
  expect(projectPath(root, "/some/old/external.md", "write")).toBe("/some/old/external.md");
  expect(projectPath(root, "https://example.com/docs/spec.md", "write")).toBe("https://example.com/docs/spec.md");

  const stores = createTaskfoldFileStores({ dataDir: path.join(root, ".taskfold") });

  await expect(
    stores.documents.register("doc-escape", {
      version: 1,
      document: {
        id: "doc-escape",
        boardId: "default",
        key: "escape",
        section: "project",
        source: "project",
        type: "path",
        title: "Escape",
        target: "../../etc/passwd",
        position: 1000,
        createdAt: 1,
        updatedAt: 1,
      },
    }),
  ).rejects.toThrow("escapes");
  expect(fs.existsSync(path.join(root, ".taskfold", "documents", "escape.json"))).toBe(false);
  expect(await stores.documents.entries()).toEqual([]);

  await expect(
    stores.cards.register("card-escape", {
      version: 1,
      card: {
        id: "card-escape",
        title: "Escape ref",
        status: "todo",
        priority: "normal",
        labels: [],
        position: 1000,
        revision: 1,
        createdAt: 1,
        updatedAt: 1,
        sourceReferences: [
          { id: "ref-1", label: "bad", target: "../outside.md", position: 1, createdAt: 1, updatedAt: 1 },
        ],
      },
    }),
  ).rejects.toThrow("escapes");
  expect(fs.readdirSync(path.join(root, ".taskfold", "cards"))).toEqual([]);
  expect(await stores.cards.entries()).toEqual([]);

  await stores.documents.register("doc-external", {
    version: 1,
    document: {
      id: "doc-external",
      boardId: "default",
      key: "external",
      section: "project",
      source: "project",
      type: "path",
      title: "External",
      target: "/some/old/external.md",
      position: 2000,
      createdAt: 1,
      updatedAt: 1,
    },
  });
  expect(
    JSON.parse(fs.readFileSync(path.join(root, ".taskfold", "documents", "external.json"), "utf8")).target,
  ).toBe("/some/old/external.md");
  expect((await stores.documents.entries()).map((entry) => entry.value.document.target)).toEqual([
    "/some/old/external.md",
  ]);
});
