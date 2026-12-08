// 迁移前对应 `test/project-ui-state.test.ts`。原文件里同时测了状态工厂/纯数组算法/链接
// 构造（纯逻辑）与 `renderTaskfoldProjects` 的渲染文本（Lit 组件渲染细节）；这里只保留前者——
// 后者按本次任务的判断标准（Lit 渲染留给浏览器实机验证）不再迁移，见
// `test/project-language-ui.test.ts`（同一批被删除、且完全是渲染文本用例，因此整份放弃）。
//
// `project-view.ts` 顶部有一条 `import "../../components/modal-dialog.ts"` 副作用导入，
// 该文件在模块顶层执行 `class extends HTMLElement` 和 `customElements.define(...)`。
// 这两行本身与本文件要测的纯函数无关，但没有它们模块就无法在纯 Node 环境下被 import。
// 用两个最小 stub（而不是引入 jsdom）满足这条副作用导入，是被删除的旧测试本就采用的做法。
import { beforeAll, describe, expect, it } from "vitest";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import { buildRequirementTreeIndex } from "../packages/ui/src/pages/projects/requirement-tree.ts";
import {
  resetCardDetailUiState,
  resetProjectUiViewState,
  resetWorkflowPanelUiState,
} from "../packages/ui/src/pages/projects/project-view-types.ts";

let createTaskfoldProjectUiState: typeof import("../packages/ui/src/pages/projects/project-view.ts")["createTaskfoldProjectUiState"];
let reorderVisibleItemIds: typeof import("../packages/ui/src/pages/projects/project-view.ts")["reorderVisibleItemIds"];
let taskfoldNativeChatHref: typeof import("../packages/ui/src/pages/projects/project-view.ts")["taskfoldNativeChatHref"];
let resolveRequirementFocus: typeof import("../packages/ui/src/pages/projects/project-view.ts")["resolveRequirementFocus"];
let applyRequirementFocus: typeof import("../packages/ui/src/pages/projects/project-view.ts")["applyRequirementFocus"];

beforeAll(async () => {
  class HTMLElementShim {}
  Object.assign(globalThis, {
    HTMLElement: HTMLElementShim,
    customElements: {
      define() {},
      get() {
        return undefined;
      },
    },
  });
  ({ createTaskfoldProjectUiState, reorderVisibleItemIds, taskfoldNativeChatHref, resolveRequirementFocus, applyRequirementFocus } =
    await import("../packages/ui/src/pages/projects/project-view.ts"));
});

describe("createTaskfoldProjectUiState", () => {
  it("starts at the project overview with no selection, modal or drag in progress", () => {
    expect(createTaskfoldProjectUiState()).toMatchObject({
      screen: "overview",
      selectedProjectId: null,
      project: null,
      modal: null,
      draggedCardId: null,
      graphMode: "mindmap",
      graphZoom: 1,
      languageSwitching: false,
      languageError: null,
      projectMenuOpen: false,
      tabsMoreOpen: false,
      languageMenuOpen: false,
      showArchivedProjects: false,
      showHiddenDocuments: false,
      documentEditing: false,
      documentDraft: null,
      documentSourceFilter: "all",
      executionPreparation: null,
      executionInspection: null,
      detailSectionUi: {
        cardId: null,
        activeTab: "overview",
        editingTitleCardId: null,
        titleDraft: "",
      },
      workflowPanelUi: {
        narrowInspectorOpen: false,
      },
    });
  });

  it("resets detailSectionUi, workflowPanelUi, and project-scoped state cleanly", () => {
    const state = createTaskfoldProjectUiState();
    state.focusRequirementId = "req-1";
    state.collapsedCardIds.add("req-1");
    state.questionFilter = true;
    state.frontierFilter = true;
    state.detailSectionUi = {
      cardId: "card-1",
      activeTab: "execution",
      editingTitleCardId: "card-1",
      titleDraft: "Edited",
    };
    state.cardCommentDraft = "draft";
    state.workflowPanelUi = {
      envExpanded: true,
      supportingExpanded: true,
      narrowInspectorOpen: true,
    };

    resetCardDetailUiState(state);
    expect(state.detailSectionUi).toEqual({
      cardId: null,
      activeTab: "overview",
      editingTitleCardId: null,
      titleDraft: "",
    });
    expect(state.cardCommentDraft).toBe("");

    resetWorkflowPanelUiState(state);
    expect(state.workflowPanelUi).toEqual({ narrowInspectorOpen: false });

    state.detailSectionUi.activeTab = "activity";
    state.workflowPanelUi.narrowInspectorOpen = true;
    resetProjectUiViewState(state);
    expect(state.focusRequirementId).toBeNull();
    expect(state.collapsedCardIds.size).toBe(0);
    expect(state.questionFilter).toBe(false);
    expect(state.frontierFilter).toBe(false);
    expect(state.detailSectionUi.activeTab).toBe("overview");
    expect(state.workflowPanelUi.narrowInspectorOpen).toBe(false);
  });
});

describe("reorderVisibleItemIds", () => {
  it("reorders only visible entries while preserving hidden entries in the full request", () => {
    const allItems = [{ id: "first" }, { id: "hidden" }, { id: "last" }];
    const visibleItems = [allItems[0]!, allItems[2]!];

    expect(reorderVisibleItemIds(allItems, visibleItems, "last", -1)).toEqual([
      "last",
      "hidden",
      "first",
    ]);
    expect(reorderVisibleItemIds(allItems, visibleItems, "first", -1)).toBeUndefined();
  });
});

describe("taskfoldNativeChatHref", () => {
  it("builds a native Chat link below the current Control UI base path", () => {
    expect(taskfoldNativeChatHref("agent:main:subagent:taskfold-alpha-card", "/plugin")).toBe(
      "/chat?session=agent%3Amain%3Asubagent%3Ataskfold-alpha-card",
    );
    expect(taskfoldNativeChatHref("session with spaces", "/control/plugin")).toBe(
      "/control/chat?session=session%20with%20spaces",
    );
  });
});

describe("需求聚焦过滤（需求/24 §四 P4）", () => {
  const cards = [
    card("R", { kind: "requirement", contains: ["S", "T"] }),
    card("S", { kind: "requirement", under: "R", contains: ["T2"] }),
    card("T", { under: "R" }),
    card("T2", { under: "S" }),
    card("Loose"),
  ];
  const tree = buildRequirementTreeIndex(cards);

  it("只留下聚焦需求的子树；目标不存在 / 不是需求卡时退回不聚焦", () => {
    const focused = applyRequirementFocus(cards, tree, "S");
    expect(focused.map((entry) => entry.id)).toEqual(["S", "T2"]);
    expect(applyRequirementFocus(cards, tree, undefined).map((entry) => entry.id)).toEqual([
      "R",
      "S",
      "T",
      "T2",
      "Loose",
    ]);
    expect(resolveRequirementFocus("S", tree)).toBe("S");
    // 被删 / 归档 / 不是需求卡 / 没有聚焦：一律当没聚焦（渲染完整板，不甩空板）。
    expect(resolveRequirementFocus("missing", tree)).toBeUndefined();
    expect(resolveRequirementFocus("T", tree)).toBeUndefined();
    expect(resolveRequirementFocus("Loose", tree)).toBeUndefined();
    expect(resolveRequirementFocus(null, tree)).toBeUndefined();
  });
});

function card(
  id: string,
  options: { kind?: "task" | "requirement"; under?: string; contains?: string[] } = {},
): TaskfoldCard {
  const links = [
    ...(options.under ? [{ id: `l-up-${id}`, type: "contained_by", targetCardId: options.under, createdAt: 1 }] : []),
    ...(options.contains ?? []).map((target, index) => ({
      id: `l-down-${id}-${index}`,
      type: "contains",
      targetCardId: target,
      createdAt: 1,
    })),
  ];
  return {
    id,
    title: id,
    status: "todo",
    priority: "normal",
    labels: [],
    position: 1000,
    createdAt: 1,
    updatedAt: 1,
    revision: 1,
    ...(options.kind ? { kind: options.kind } : {}),
    ...(links.length ? { metadata: { links } } : {}),
  } as TaskfoldCard;
}
