// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskfoldProjectDocument, TaskfoldProjectView } from "@taskfold/core/contract/index.js";
import { renderDocuments } from "../packages/ui/src/pages/projects/documents-view.ts";
import {
  createTaskfoldProjectUiState,
  type TaskfoldProjectViewController,
} from "../packages/ui/src/pages/projects/project-view-types.ts";
import { renderSettings, renderTrash } from "../packages/ui/src/pages/projects/settings-view.ts";

const containers: HTMLElement[] = [];

afterEach(() => {
  for (const container of containers.splice(0)) {
    container.remove();
  }
});

function createMount(): HTMLElement {
  const el = document.createElement("div");
  document.body.append(el);
  containers.push(el);
  return el;
}

function makeProject(archivedAt?: number): TaskfoldProjectView {
  return {
    board: {
      id: "alpha",
      name: "Alpha",
      version: "0.2.0",
      currentObjective: "Keep docs & settings clean",
      coreValue: "Single source of truth",
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      ...(archivedAt ? { archivedAt } : {}),
    },
    milestones: [],
    cards: [
      {
        id: "card-1",
        displayId: "card-1",
        title: "Archived cleanup task",
        status: "resolved",
        priority: "normal",
        labels: [],
        position: 1024,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_100_000,
        revision: 2,
        metadata: { archivedAt: 1_700_000_200_000 },
      },
    ],
    statuses: [
      { id: "ready-for-agent", category: "unstarted", default: true },
      { id: "resolved", category: "completed" },
    ],
  };
}

function makeDocuments(): TaskfoldProjectDocument[] {
  return [
    {
      id: "doc-md",
      boardId: "alpha",
      key: "arch",
      section: "project",
      source: "project",
      type: "markdown",
      title: "Architecture",
      target: "./docs/arch.md",
      position: 1024,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: "doc-link",
      boardId: "alpha",
      key: "runbook",
      section: "environment",
      source: "project",
      type: "link",
      title: "Runbook URL",
      target: "https://example.com/runbook",
      summary: "Ops link",
      position: 2048,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
}

function makeController(
  project = makeProject(),
  documents = makeDocuments(),
): TaskfoldProjectViewController {
  const state = createTaskfoldProjectUiState();
  state.project = project;
  state.documents = documents;
  state.selectedProjectId = project.board.id;
  state.selectedDocumentId = "doc-md";
  state.documentPreview = {
    document: documents[0]!,
    content: "# Architecture\n\nParagraph text.",
    source: "path",
    path: "./docs/arch.md",
    revision: "rev-1",
  };
  return {
    state,
    connected: true,
    executionEnabled: false,
    cardEditingEnabled: true,
    projectManagementEnabled: true,
    documentsEnabled: true,
    openCardFileEnabled: false,
    cardFlowEnabled: false,
    locale: "en",
    requestUpdate: vi.fn(),
    refresh: vi.fn(),
    setLocale: vi.fn(),
    selectProject: vi.fn(),
    setScreen: vi.fn(),
    openModal: vi.fn(),
    closeModal: vi.fn(),
    createProject: vi.fn(),
    updateProject: vi.fn(),
    archiveProject: vi.fn(),
    createCard: vi.fn(),
    cardImages: {
      upload: vi.fn(),
      stage: vi.fn(),
      resolve: vi.fn(),
      isPending: () => false,
    },
    updateCardStatus: vi.fn(),
    updateCardAgent: vi.fn(),
    updateCardPriority: vi.fn(),
    updateCardTitle: vi.fn(),
    updateCardLabels: vi.fn(),
    addCardComment: vi.fn(),
    blockCard: vi.fn(),
    unblockCard: vi.fn(),
    promoteCard: vi.fn(),
    duplicateCard: vi.fn(),
    deleteCard: vi.fn(),
    archiveCard: vi.fn(),
    moveCardMilestone: vi.fn(),
    moveCardRequirement: vi.fn(),
    focusRequirement: vi.fn(),
    clearRequirementFocus: vi.fn(),
    saveBoardView: vi.fn(),
    deleteBoardView: vi.fn(),
    moveCardProject: vi.fn(),
    updateBoardView: vi.fn(),
    setGraphMode: vi.fn(),
    setGraphZoom: vi.fn(),
    createGraphRelation: vi.fn(),
    deleteGraphRelation: vi.fn(),
    selectMoveCardProjectTarget: vi.fn(),
    reorderProjects: vi.fn(),
    reorderMilestones: vi.fn(),
    reorderDocuments: vi.fn(),
    openDocument: vi.fn(),
    refreshDocument: vi.fn(),
    startDocumentEdit: vi.fn(),
    previewDocumentDraft: vi.fn(),
    cancelDocumentEdit: vi.fn(),
    saveDocumentContent: vi.fn(),
    documentImages: { upload: vi.fn(), resolve: vi.fn() },
    saveMilestone: vi.fn(),
    completeMilestone: vi.fn(),
    archiveMilestone: vi.fn(),
    saveDocument: vi.fn(),
    hideDocument: vi.fn(),
    deleteDocument: vi.fn(),
    updateCardDelivery: vi.fn(),
    beginDeliveryEdit: vi.fn(),
    startCardEdit: vi.fn(),
    cancelCardEdit: vi.fn(),
    saveCardEdit: vi.fn(),
    openCardFile: vi.fn(),
    prepareCardExecution: vi.fn(),
    startCardExecution: vi.fn(),
    refreshCardExecution: vi.fn(),
    steerCardExecution: vi.fn(),
    abortCardExecution: vi.fn(),
    createSourceReference: vi.fn(),
    updateSourceReference: vi.fn(),
    deleteSourceReference: vi.fn(),
    reorderSourceReferences: vi.fn(),
    addProof: vi.fn(),
    deleteProof: vi.fn(),
    addArtifact: vi.fn(),
    deleteArtifact: vi.fn(),
    answerQuestions: vi.fn(),
    withdrawQuestion: vi.fn(),
  };
}

describe("documents-and-markdown.css & settings-and-trash.css 样式规范守卫", () => {
  it("遵守令牌、字号统一、编辑/预览一致、行宽与响应式断点规范", () => {
    const docsCss = fs.readFileSync(
      path.resolve(process.cwd(), "packages/ui/src/styles/documents-and-markdown.css"),
      "utf8",
    );
    const settingsCss = fs.readFileSync(
      path.resolve(process.cwd(), "packages/ui/src/styles/settings-and-trash.css"),
      "utf8",
    );

    for (const css of [docsCss, settingsCss]) {
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(css).not.toMatch(/\brgba?\s*\(/i);
      expect(css).not.toMatch(/\bhsl\s*\(/i);
      expect(css).not.toMatch(/:root\b/);
      expect(css).not.toMatch(/transition\s*:\s*all\b/i);
      // 检查不存在未限定作用域的裸 HTML 标签选择器
      const stripped = css
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/@media[^{]*\{([\s\S]*?\})\s*\}/g, "$1");
      const selectorHeaders = [...stripped.matchAll(/([^{}]+)\{/g)].map((m) => m[1]!.trim());
      for (const header of selectorHeaders) {
        for (const selector of header.split(",")) {
          const s = selector.trim();
          if (!s || s.startsWith("@")) {
            continue;
          }
          expect(s).toMatch(/^[.:]|^taskfold-markdown-editor\b/);
        }
      }
      // 除相对内联代码的 0.92em 外，全部字号必须使用 --tf-text-* 令牌
      const fontSizeMatches = [...css.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1]!.trim());
      expect(fontSizeMatches.length).toBeGreaterThan(0);
      for (const value of fontSizeMatches) {
        expect(value === "0.92em" || value.startsWith("var(--tf-text-")).toBe(true);
      }
      // 响应式断点按 max-width 从大到小排列
      const breakpoints = [...css.matchAll(/@media\s*\(\s*max-width:\s*(\d+)px\s*\)/g)].map((m) =>
        Number(m[1]),
      );
      for (let i = 1; i < breakpoints.length; i += 1) {
        expect(breakpoints[i]!).toBeLessThanOrEqual(breakpoints[i - 1]!);
      }
    }

    expect(docsCss).toContain("max-width: 74ch;");
    expect(docsCss).toContain("font-variant-numeric: tabular-nums;");
    expect(docsCss).toContain(".taskfold-project__icon-button--danger:hover:not(:disabled)");
    expect(docsCss).toMatch(/\.taskfold-markdown-editor__surface\s*\{[^}]*font-size:\s*var\(--tf-text-body\)/s);
    expect(docsCss).toMatch(/\.taskfold-markdown\s*\{[^}]*font-size:\s*var\(--tf-text-body\)/s);

    expect(settingsCss).toContain("min-height: 76px;");
    expect(settingsCss).toContain("resize: vertical;");
    expect(settingsCss).toContain("@media (max-width: 640px)");
    expect(settingsCss).toContain("font-variant-numeric: tabular-nums;");
    expect(settingsCss).toContain("white-space: nowrap;");
  });
});

describe("documents-view UI 行为与按钮层次", () => {
  it("只读态保留 Edit 按钮并分组图标按钮；编辑态隐藏头部重复 Edit 并规范底部按钮", () => {
    const controller = makeController();
    const root = createMount();

    // 1. 只读态
    render(renderDocuments(controller), root);
    const addBtn = root.querySelector<HTMLButtonElement>(".taskfold-project__documents-controls button.tf-btn--primary");
    expect(addBtn?.classList.contains("tf-btn--sm")).toBe(true);
    expect(root.querySelector(".taskfold-project__document-index-item.tf-is-selected")?.getAttribute("aria-current")).toBe("true");
    expect(root.querySelector(".taskfold-project__document-index-item.tf-is-selected")?.textContent?.trim()).toBe("Architecture");

    const textButtons = [...root.querySelectorAll<HTMLButtonElement>(".taskfold-project__document-reader-text-actions button")];
    expect(textButtons.map((b) => b.textContent?.trim())).toEqual(["Edit"]);
    expect(root.querySelector(".taskfold-project__document-reader-icon-actions .taskfold-project__icon-button--danger")).not.toBeNull();

    // 2. 编辑态（无未保存改动）：头部不渲染重复 Edit，底部取消为 ghost
    controller.state.documentEditing = true;
    render(renderDocuments(controller), root);
    expect(root.querySelector(".taskfold-project__document-reader-text-actions")).toBeNull();
    const editorButtons = [...root.querySelectorAll<HTMLButtonElement>(".taskfold-project__document-editor-actions button")];
    expect(editorButtons).toHaveLength(3);
    expect(editorButtons[0]?.classList.contains("tf-btn--ghost")).toBe(true);
    expect(editorButtons[0]?.classList.contains("tf-btn--sm")).toBe(true);
    expect(editorButtons[1]?.classList.contains("tf-btn--sm")).toBe(true);
    expect(editorButtons[2]?.classList.contains("tf-btn--primary")).toBe(true);

    // 3. 预览未保存草稿（documentEditing = false 且 dirty = true）：头部出现 Edit + ghost Cancel + primary Save
    controller.state.documentEditing = false;
    controller.state.documentDraft = "# Architecture\n\nEdited paragraph.";
    render(renderDocuments(controller), root);
    const dirtyButtons = [...root.querySelectorAll<HTMLButtonElement>(".taskfold-project__document-reader-text-actions button")];
    expect(dirtyButtons.map((b) => b.textContent?.trim())).toEqual(["Edit", "Cancel", "Save document"]);
    expect(dirtyButtons[1]?.classList.contains("tf-btn--ghost")).toBe(true);
    expect(dirtyButtons[2]?.classList.contains("tf-btn--primary")).toBe(true);
  });
});

describe("settings-view 与 trash-view UI 层次与布局", () => {
  it("设置页底部更新项目为唯一 primary 按钮，顶部归档/恢复按钮为紧凑 sm", () => {
    const controller = makeController();
    const root = createMount();

    render(renderSettings(controller), root);
    const primaryBtns = [...root.querySelectorAll<HTMLButtonElement>("button.tf-btn--primary")];
    expect(primaryBtns).toHaveLength(1);
    expect(primaryBtns[0]?.textContent?.trim()).toBe("Save settings");

    const archiveBtn = root.querySelector<HTMLButtonElement>(".taskfold-project__section-heading button");
    expect(archiveBtn?.classList.contains("tf-btn--danger")).toBe(true);
    expect(archiveBtn?.classList.contains("tf-btn--sm")).toBe(true);

    // 已归档项目展示紧凑恢复按钮
    controller.state.project = makeProject(1_700_000_300_000);
    render(renderSettings(controller), root);
    const restoreBtn = root.querySelector<HTMLButtonElement>(".taskfold-project__section-heading button");
    expect(restoreBtn?.classList.contains("tf-btn--sm")).toBe(true);
    expect(restoreBtn?.classList.contains("tf-btn--danger")).toBe(false);
  });

  it("回收站表格包含卡号/状态/时间/紧凑操作按钮，且在空 locale 替身下不抛异常", () => {
    const controller = makeController();
    (controller as { locale: string }).locale = "";
    const root = createMount();

    render(renderTrash(controller), root);
    expect(root.querySelector("tbody td.taskfold-project__trash-number")?.textContent?.trim()).toBe("card-1");
    expect(root.querySelector("tbody td.taskfold-project__trash-status")?.textContent?.trim()).toBe("Resolved");
    expect(root.querySelector("tbody td.taskfold-project__trash-time")?.textContent?.trim().length).toBeGreaterThan(0);

    const actionButtons = [...root.querySelectorAll<HTMLButtonElement>(".taskfold-project__trash-actions button")];
    expect(actionButtons).toHaveLength(2);
    expect(actionButtons[0]?.classList.contains("tf-btn--sm")).toBe(true);
    expect(actionButtons[1]?.classList.contains("tf-btn--ghost")).toBe(true);
    expect(actionButtons[1]?.classList.contains("tf-btn--sm")).toBe(true);
    expect(actionButtons[1]?.classList.contains("taskfold-project__trash-delete")).toBe(true);
  });
});
