// @vitest-environment jsdom
import { render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskfoldProjectView } from "@taskfold/core/contract/index.js";
import { UNCONFIGURED_TASKFOLD_STATUSES } from "@taskfold/core/status-registry.js";
import { i18n } from "../packages/ui/src/i18n/index.ts";
import { renderGraph } from "../packages/ui/src/pages/projects/graph-view.ts";
import type { GraphModel } from "../packages/ui/src/pages/projects/graph-model.ts";
import { TaskfoldGraphCanvas } from "../packages/ui/src/pages/projects/graph-canvas.ts";
import { TaskfoldGraphMindCanvas } from "../packages/ui/src/pages/projects/graph-mind-canvas.ts";
import {
  createTaskfoldProjectUiState,
  type TaskfoldProjectViewController,
} from "../packages/ui/src/pages/projects/project-view-types.ts";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as Record<string, unknown>).ResizeObserver = ResizeObserverStub;

const originalElementsFromPoint = (document as unknown as { elementsFromPoint?: unknown }).elementsFromPoint;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(520);
});

afterEach(async () => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  await i18n.setLocale("en", { persist: false });
  if (originalElementsFromPoint === undefined) {
    delete (document as unknown as { elementsFromPoint?: unknown }).elementsFromPoint;
  } else {
    Object.defineProperty(document, "elementsFromPoint", {
      value: originalElementsFromPoint,
      configurable: true,
    });
  }
});

function sampleFlowModel(): GraphModel {
  return {
    nodes: [
      { id: "c1", cardId: "c1", title: "Card One", kind: "card", status: "todo", statusLabel: "To do", priority: "high", childCount: 1 },
      { id: "c2", cardId: "c2", title: "Card Two", kind: "requirement", status: "review", statusLabel: "In review", priority: "normal", childCount: 0 },
      { id: "c3", cardId: "c3", title: "Card Three", kind: "card", status: "done", statusLabel: "Done", priority: "low", childCount: 0 },
    ],
    edges: [
      { id: "blocks:c1:c2", source: "c1", target: "c2", relation: "blocks" },
      { id: "relates_to:c2:c3", source: "c2", target: "c3", relation: "relates_to" },
    ],
    totalCards: 3,
    truncated: false,
  };
}

function sampleMindModel(): GraphModel {
  return {
    nodes: [
      { id: "project", title: "Alpha", kind: "project", childCount: 2 },
      { id: "milestone:m1", title: "Milestone 1", kind: "group", childCount: 2 },
      { id: "milestone:m2", title: "Milestone 2", kind: "group", childCount: 1 },
      { id: "r1", cardId: "r1", displayId: "card-1", title: "Req 1", kind: "requirement", status: "todo", statusLabel: "To do", priority: "high", childCount: 1 },
      { id: "c1", cardId: "c1", displayId: "card-2", title: "Task 1", kind: "card", status: "todo", statusLabel: "To do", priority: "normal", childCount: 0 },
      { id: "c2", cardId: "c2", displayId: "card-3", title: "Task 2", kind: "card", status: "done", statusLabel: "Done", priority: "low", childCount: 0 },
      { id: "c3", cardId: "c3", displayId: "card-4", title: "Task 3", kind: "card", status: "todo", statusLabel: "To do", priority: "normal", childCount: 0 },
    ],
    edges: [
      { id: "p:m1", source: "project", target: "milestone:m1", relation: "contains" },
      { id: "p:m2", source: "project", target: "milestone:m2", relation: "contains" },
      { id: "m1:r1", source: "milestone:m1", target: "r1", relation: "contains" },
      { id: "r1:c1", source: "r1", target: "c1", relation: "contains" },
      { id: "m2:c2", source: "milestone:m2", target: "c2", relation: "contains" },
      { id: "m2:c3", source: "milestone:m2", target: "c3", relation: "contains" },
    ],
    totalCards: 4,
    truncated: false,
  };
}

function assertCspClean(root: HTMLElement): void {
  expect(root.querySelectorAll("style").length).toBe(0);
  // SVG paths use CSS classes, never inline style attributes
  for (const path of root.querySelectorAll("svg path")) {
    expect(path.getAttribute("style")).toBeNull();
  }
}

describe("TaskfoldGraphCanvas", () => {
  it("defines custom element and renders SVG paths and HTML nodes without <style> tags", async () => {
    expect(customElements.get("taskfold-graph-canvas")).toBe(TaskfoldGraphCanvas);

    const el = document.createElement("taskfold-graph-canvas") as TaskfoldGraphCanvas;
    el.model = sampleFlowModel();
    document.body.append(el);
    await el.updateComplete;

    assertCspClean(el);
    const stage = el.querySelector<HTMLElement>(".taskfold-project__graph-stage")!;
    expect(stage).toBeTruthy();
    expect(stage.style.getPropertyValue("--tf-scale")).not.toBe("");

    const svg = el.querySelector<SVGSVGElement>("svg.taskfold-project__graph-svg")!;
    expect(svg).toBeTruthy();
    expect(svg.querySelectorAll("defs marker").length).toBeGreaterThanOrEqual(1);
    const paths = svg.querySelectorAll("path.taskfold-project__graph-edge");
    expect(paths.length).toBe(2);
    expect(svg.querySelector("path.taskfold-project__graph-edge--blocks")?.getAttribute("marker-end")).toMatch(/^url\(#/);
    expect(svg.querySelector("path.taskfold-project__graph-edge--relates_to")?.getAttribute("marker-end")).toBeNull();

    const nodes = el.querySelectorAll<HTMLElement>(".taskfold-project__flow-node");
    expect(nodes.length).toBe(3);
    expect(nodes[0]!.style.getPropertyValue("--tf-x")).toMatch(/px$/);
    expect(nodes[0]!.style.getPropertyValue("--tf-y")).toMatch(/px$/);
  });

  it("emits graph-select on click, graph-open on dblclick, and supports fit/zoomBy/focusNode/graph-drop", async () => {
    const el = document.createElement("taskfold-graph-canvas") as TaskfoldGraphCanvas;
    el.model = sampleFlowModel();
    el.editable = true;
    document.body.append(el);
    await el.updateComplete;

    const selected: string[] = [];
    const opened: string[] = [];
    const dropped: Array<{ source: string; target: string }> = [];
    el.addEventListener("graph-select", (e) => selected.push((e as CustomEvent<{ id: string }>).detail.id));
    el.addEventListener("graph-open", (e) => opened.push((e as CustomEvent<{ id: string }>).detail.id));
    el.addEventListener("graph-drop", (e) => dropped.push((e as CustomEvent<{ source: string; target: string }>).detail));

    const c1 = el.querySelector<HTMLElement>('.taskfold-project__flow-node[data-id="c1"]')!;
    const c2 = el.querySelector<HTMLElement>('.taskfold-project__flow-node[data-id="c2"]')!;
    c1.click();
    c1.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(selected).toEqual(["c1"]);
    expect(opened).toEqual(["c1"]);

    const stage = el.querySelector<HTMLElement>(".taskfold-project__graph-stage")!;
    const beforeScale = Number(stage.style.getPropertyValue("--tf-scale"));
    el.zoomBy(1.25);
    const afterScale = Number(stage.style.getPropertyValue("--tf-scale"));
    expect(afterScale).toBeCloseTo(beforeScale * 1.25, 3);

    el.focusNode("c2");
    el.fit();
    expect(Number.isFinite(Number.parseFloat(stage.style.getPropertyValue("--tf-tx")))).toBe(true);

    Object.defineProperty(document, "elementsFromPoint", {
      value: () => [c1, c2],
      configurable: true,
    });
    c1.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 30, clientY: 30 }));
    expect(c2.classList.contains("tf-is-drop-target")).toBe(true);
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 30, clientY: 30 }));
    expect(dropped).toEqual([{ source: "c1", target: "c2" }]);
    expect(c2.classList.contains("tf-is-drop-target")).toBe(false);
  });
});

describe("TaskfoldGraphMindCanvas", () => {
  it("starts in far LOD, toggles .tf-lod-far across 0.8 zoom, and stays CSP-clean", async () => {
    expect(customElements.get("taskfold-graph-mind-canvas")).toBe(TaskfoldGraphMindCanvas);

    const el = document.createElement("taskfold-graph-mind-canvas") as TaskfoldGraphMindCanvas;
    el.categoryOf = (status) => (status === "done" ? "completed" : "unstarted");
    el.model = sampleMindModel();
    document.body.append(el);
    await el.updateComplete;

    assertCspClean(el);
    const host = el.querySelector<HTMLElement>(".taskfold-project__mind")!;
    const stage = el.querySelector<HTMLElement>(".taskfold-project__graph-stage")!;
    expect(host.classList.contains("tf-lod-far")).toBe(true);
    expect(Number(stage.style.getPropertyValue("--tf-scale"))).toBeCloseTo(0.75, 2);

    // Zoom above 0.8 -> switches to near LOD
    el.zoomBy(1.5);
    await el.updateComplete;
    expect(Number(stage.style.getPropertyValue("--tf-scale"))).toBeGreaterThanOrEqual(0.8);
    expect(host.classList.contains("tf-lod-far")).toBe(false);

    // Zoom back below 0.8 -> switches back to far LOD
    el.zoomBy(0.5);
    await el.updateComplete;
    expect(Number(stage.style.getPropertyValue("--tf-scale"))).toBeLessThan(0.8);
    expect(host.classList.contains("tf-lod-far")).toBe(true);

    // home() resets zoom to 0.75
    el.zoomBy(1.6);
    await el.home();
    await el.updateComplete;
    expect(Number(stage.style.getPropertyValue("--tf-scale"))).toBeCloseTo(0.75, 2);
    expect(host.classList.contains("tf-lod-far")).toBe(true);

    el.fit();
    el.focusNode("milestone:m1");
    expect(Number.isFinite(Number.parseFloat(stage.style.getPropertyValue("--tf-tx")))).toBe(true);
  });

  it("supports click select, dblclick open, keyboard nav/shortcuts, inline rename/create, and pointer drag-drop", async () => {
    const el = document.createElement("taskfold-graph-mind-canvas") as TaskfoldGraphMindCanvas;
    el.editable = true;
    el.categoryOf = (status) => (status === "done" ? "completed" : "unstarted");
    el.model = sampleMindModel();
    document.body.append(el);
    await el.updateComplete;

    const selected: string[] = [];
    const opened: string[] = [];
    const renamed: Array<{ id: string; title: string }> = [];
    const created: Array<{ parentId: string; title: string }> = [];
    const deleted: Array<{ ids: string[] }> = [];
    const levels: number[] = [];
    const dropped: Array<{ source: string; target: string }> = [];

    el.addEventListener("graph-select", (e) => selected.push((e as CustomEvent<{ id: string }>).detail.id));
    el.addEventListener("graph-open", (e) => opened.push((e as CustomEvent<{ id: string }>).detail.id));
    el.addEventListener("graph-rename", (e) => renamed.push((e as CustomEvent<{ id: string; title: string }>).detail));
    el.addEventListener("graph-create", (e) => created.push((e as CustomEvent<{ parentId: string; title: string }>).detail));
    el.addEventListener("graph-delete", (e) => deleted.push((e as CustomEvent<{ ids: string[] }>).detail));
    el.addEventListener("graph-level", (e) => levels.push((e as CustomEvent<{ level: number }>).detail.level));
    el.addEventListener("graph-drop", (e) => dropped.push((e as CustomEvent<{ source: string; target: string }>).detail));

    const host = el.querySelector<HTMLElement>(".taskfold-project__mind")!;
    const stage = el.querySelector<HTMLElement>(".taskfold-project__graph-stage")!;

    // Click & dblclick on c2
    const c2 = el.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id="c2"]')!;
    c2.click();
    expect(selected).toContain("c2");
    c2.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(opened).toEqual(["c2"]);

    // Click root project -> ArrowRight navigates to right-side child (milestone:m1)
    el.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id="project"]')!.click();
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(selected.at(-1)).toBe("milestone:m1");

    // ArrowRight again enters r1 -> Space expands r1 (which starts collapsed)
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(selected.at(-1)).toBe("r1");
    expect(el.querySelector('.taskfold-project__mind-card[data-id="c1"]')).toBeNull();
    host.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    await el.updateComplete;
    expect(el.querySelector('.taskfold-project__mind-card[data-id="c1"]')).toBeTruthy();

    // F2 inline rename on r1
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
    await el.updateComplete;
    const renameInput = el.querySelector<HTMLInputElement>(".taskfold-project__mind-card__input")!;
    expect(renameInput).toBeTruthy();
    renameInput.value = "Req 1 Renamed";
    renameInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(renamed).toEqual([{ id: "r1", title: "Req 1 Renamed" }]);

    // Tab inline temporary child creation on r1
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    await el.updateComplete;
    const tempCard = el.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id^="temporary:"]')!;
    expect(tempCard).toBeTruthy();
    const createInput = tempCard.querySelector<HTMLInputElement>(".taskfold-project__mind-card__input")!;
    createInput.value = "Child Task";
    createInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(created).toEqual([{ parentId: "r1", title: "Child Task" }]);

    // Select c2 and press Enter to create sibling under milestone:m2
    el.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id="c2"]')!.click();
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await el.updateComplete;
    const siblingInput = el.querySelector<HTMLInputElement>('.taskfold-project__mind-card[data-id^="temporary:"] .taskfold-project__mind-card__input')!;
    siblingInput.value = "Sibling Task";
    siblingInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(created).toEqual([
      { parentId: "r1", title: "Child Task" },
      { parentId: "milestone:m2", title: "Sibling Task" },
    ]);

    // Delete key emits graph-delete
    el.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id="c2"]')!.click();
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    expect(deleted).toEqual([{ ids: ["c2"] }]);

    // Alt+1 -> setLevel(1)
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "1", code: "Digit1", altKey: true, bubbles: true }));
    expect(levels).toContain(1);
    el.setLevel(2);
    expect(levels).toContain(2);

    // + / - / Ctrl+0 zoom shortcuts
    const s0 = Number(stage.style.getPropertyValue("--tf-scale"));
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true }));
    const s1 = Number(stage.style.getPropertyValue("--tf-scale"));
    expect(s1).toBeGreaterThan(s0);
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "-", bubbles: true }));
    expect(Number(stage.style.getPropertyValue("--tf-scale"))).toBeCloseTo(s0, 3);
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "0", ctrlKey: true, bubbles: true }));
    expect(Number(stage.style.getPropertyValue("--tf-scale"))).toBeCloseTo(0.75, 2);

    // Pointer drag-and-drop (drag c2 onto milestone:m2)
    const c2Card = el.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id="c2"]')!;
    const m2Card = el.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id="milestone:m2"]')!;
    Object.defineProperty(document, "elementsFromPoint", {
      value: () => [c2Card, m2Card],
      configurable: true,
    });
    c2Card.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, clientY: 100 }));
    window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 120, clientY: 120 }));
    expect(m2Card.classList.contains("tf-is-drop-target")).toBe(true);
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 120, clientY: 120 }));
    expect(dropped).toEqual([{ source: "c2", target: "milestone:m2" }]);
    expect(m2Card.classList.contains("tf-is-drop-target")).toBe(false);
  });

  it("supports wheel pan/ctrl-zoom, background drag pan, Escape deselect, pendingReveal, and editable=false guard", async () => {
    const el = document.createElement("taskfold-graph-mind-canvas") as TaskfoldGraphMindCanvas;
    el.editable = false;
    el.categoryOf = (status) => (status === "done" ? "completed" : "unstarted");
    el.model = sampleMindModel();
    document.body.append(el);
    await el.updateComplete;

    const host = el.querySelector<HTMLElement>(".taskfold-project__mind")!;
    const stage = el.querySelector<HTMLElement>(".taskfold-project__graph-stage")!;

    // Plain wheel pans tx/ty
    const tx0 = Number.parseFloat(stage.style.getPropertyValue("--tf-tx"));
    const ty0 = Number.parseFloat(stage.style.getPropertyValue("--tf-ty"));
    host.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: 25, deltaY: 15 }));
    expect(Number.parseFloat(stage.style.getPropertyValue("--tf-tx"))).toBeCloseTo(tx0 - 25, 2);
    expect(Number.parseFloat(stage.style.getPropertyValue("--tf-ty"))).toBeCloseTo(ty0 - 15, 2);

    // Ctrl+wheel zooms around pointer
    const scale0 = Number.parseFloat(stage.style.getPropertyValue("--tf-scale"));
    host.dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120, ctrlKey: true, clientX: 200, clientY: 200 }),
    );
    expect(Number.parseFloat(stage.style.getPropertyValue("--tf-scale"))).toBeGreaterThan(scale0);

    // Background drag pans stage, whereas pointerdown on card does NOT pan stage
    const txBeforePan = Number.parseFloat(stage.style.getPropertyValue("--tf-tx"));
    host.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 50, clientY: 30 }));
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 50, clientY: 30 }));
    expect(Number.parseFloat(stage.style.getPropertyValue("--tf-tx"))).toBeCloseTo(txBeforePan + 40, 2);

    // When editable=false, F2/Tab/Enter/Delete do not trigger edits
    const creates: unknown[] = [];
    const deletes: unknown[] = [];
    el.addEventListener("graph-create", (e) => creates.push(e));
    el.addEventListener("graph-delete", (e) => deletes.push(e));

    const c2 = el.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id="c2"]')!;
    c2.click();
    expect(c2.classList.contains("tf-is-selected")).toBe(true);
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
    expect(el.querySelector(".taskfold-project__mind-card__input")).toBeNull();
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    expect(deletes).toHaveLength(0);

    // Escape deselects
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(el.querySelector('.taskfold-project__mind-card.tf-is-selected')).toBeNull();
    expect(creates).toHaveLength(0);

    // pendingReveal expands collapsed parent and selects newly created card
    el.editable = true;
    await el.updateComplete;
    el.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id="r1"]')!.click();
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    const tempInput = el.querySelector<HTMLInputElement>('.taskfold-project__mind-card[data-id^="temporary:"] .taskfold-project__mind-card__input')!;
    tempInput.value = "Revealed Child";
    tempInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    const nextModel = sampleMindModel();
    nextModel.nodes.push({
      id: "c_new",
      cardId: "c_new",
      displayId: "card-99",
      title: "Revealed Child",
      kind: "card",
      status: "todo",
      statusLabel: "To do",
      priority: "normal",
      childCount: 0,
    });
    nextModel.edges.push({ id: "r1:c_new", source: "r1", target: "c_new", relation: "contains" });
    el.model = nextModel;
    await el.updateComplete;
    await el.updateComplete;

    const revealedCard = el.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id="c_new"]');
    expect(revealedCard).toBeTruthy();
    expect(revealedCard!.classList.contains("tf-is-selected")).toBe(true);
  });

  it("initializes flow canvas >10 nodes at 0.8 zoom and handles empty models safely", async () => {
    const flowEl = document.createElement("taskfold-graph-canvas") as TaskfoldGraphCanvas;
    flowEl.model = {
      nodes: Array.from({ length: 12 }, (_, idx) => ({
        id: `n${idx}`,
        cardId: `n${idx}`,
        title: `Card ${idx}`,
        kind: "card" as const,
        childCount: 0,
      })),
      edges: [],
      totalCards: 12,
      truncated: false,
    };
    document.body.append(flowEl);
    await flowEl.updateComplete;

    const stage = flowEl.querySelector<HTMLElement>(".taskfold-project__graph-stage")!;
    expect(Number.parseFloat(stage.style.getPropertyValue("--tf-scale"))).toBeCloseTo(0.8, 2);

    flowEl.model = {
      nodes: [
        { id: "noprio", cardId: "noprio", title: "No Prio", kind: "card", status: "todo", statusLabel: "To do", childCount: 0 },
      ],
      edges: [],
      totalCards: 1,
      truncated: false,
    };
    await flowEl.updateComplete;
    expect(flowEl.querySelector(".taskfold-project__flow-node__meta")?.textContent?.trim()).toBe("To do");

    flowEl.model = { nodes: [], edges: [], totalCards: 0, truncated: false };
    await flowEl.updateComplete;
    expect(flowEl.querySelectorAll(".taskfold-project__flow-node").length).toBe(0);
  });

  it("clears pendingFit on preset level mount without refitting on first zoom cross", async () => {
    const el = document.createElement("taskfold-graph-mind-canvas") as TaskfoldGraphMindCanvas;
    el.categoryOf = () => "unstarted";
    el.level = 2;
    el.model = {
      nodes: [
        { id: "project", title: "Project", kind: "project", childCount: 1 },
        { id: "milestone:m1", title: "M1", kind: "group", childCount: 1 },
        { id: "c1", cardId: "c1", title: "Leaf", kind: "card", status: "todo", statusLabel: "To do", childCount: 0 },
      ],
      edges: [
        { id: "p>m1", source: "project", target: "milestone:m1", relation: "contains" },
        { id: "m1>c1", source: "milestone:m1", target: "c1", relation: "contains" },
      ],
      totalCards: 1,
      truncated: false,
    };
    document.body.append(el);
    await el.updateComplete;

    const stage = el.querySelector<HTMLElement>(".taskfold-project__graph-stage")!;
    expect(Number(stage.style.getPropertyValue("--tf-scale"))).toBeCloseTo(0.75, 2);

    // Zoom immediately crosses 0.8 (0.75 -> 1.125): must keep user zoom rather than firing stale pendingFit
    el.zoomBy(1.5);
    await el.updateComplete;
    expect(Number(stage.style.getPropertyValue("--tf-scale"))).toBeCloseTo(0.75 * 1.5, 2);
    expect(el.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id="c1"]')?.style.getPropertyValue("--tf-h")).toBe("84px");
  });

  it("consumes pendingFit on shallow level changes and refreshes layoutSignature across LOD return", async () => {
    const el = document.createElement("taskfold-graph-mind-canvas") as TaskfoldGraphMindCanvas;
    el.categoryOf = () => "unstarted";
    el.level = 2;
    el.model = {
      nodes: [
        { id: "project", title: "Project", kind: "project", childCount: 1 },
        { id: "milestone:m1", title: "M1", kind: "group", childCount: 1 },
        { id: "c1", cardId: "c1", title: "Leaf", kind: "card", status: "todo", statusLabel: "To do", childCount: 0 },
      ],
      edges: [
        { id: "p>m1", source: "project", target: "milestone:m1", relation: "contains" },
        { id: "m1>c1", source: "milestone:m1", target: "c1", relation: "contains" },
      ],
      totalCards: 1,
      truncated: false,
    };
    document.body.append(el);
    await el.updateComplete;

    const stage = el.querySelector<HTMLElement>(".taskfold-project__graph-stage")!;
    // Changing level when the rendered tree stays identical triggers fit immediately into near LOD (>= 0.8)
    el.level = 3;
    await el.updateComplete;
    const scaleAfterLevelChange = Number(stage.style.getPropertyValue("--tf-scale"));
    expect(scaleAfterLevelChange).toBeGreaterThanOrEqual(0.8);
    expect(el.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id="c1"]')?.style.getPropertyValue("--tf-h")).toBe("84px");

    // Zooming back below 0.8 crosses near -> far and must recompute far layout (--tf-h: 26px) cleanly
    el.zoomBy(0.5);
    await el.updateComplete;
    expect(Number(stage.style.getPropertyValue("--tf-scale"))).toBeCloseTo(scaleAfterLevelChange * 0.5, 2);
    expect(el.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id="c1"]')?.style.getPropertyValue("--tf-h")).toBe("26px");
  });

  it("localizes graph canvas aria-label, removes inline hex branch colors, and applies inspector button hierarchy", async () => {
    const flowEl = document.createElement("taskfold-graph-canvas") as TaskfoldGraphCanvas;
    flowEl.model = sampleFlowModel();
    document.body.append(flowEl);
    await flowEl.updateComplete;
    expect(flowEl.querySelector(".taskfold-project__graph-canvas")?.getAttribute("aria-label")).toBe("Taskfold graph");

    await i18n.setLocale("zh-CN", { persist: false });
    flowEl.requestUpdate();
    await flowEl.updateComplete;
    expect(flowEl.querySelector(".taskfold-project__graph-canvas")?.getAttribute("aria-label")).toBe(
      "Taskfold 关系图谱",
    );

    // External selectedId prop syncs .tf-is-selected onto matching flow node
    flowEl.selectedId = "c1";
    await flowEl.updateComplete;
    expect(
      flowEl.querySelector('.taskfold-project__flow-node[data-id="c1"]')?.classList.contains("tf-is-selected"),
    ).toBe(true);
    expect(
      flowEl.querySelector('.taskfold-project__flow-node[data-id="c2"]')?.classList.contains("tf-is-selected"),
    ).toBe(false);
    flowEl.selectedId = "c2";
    await flowEl.updateComplete;
    expect(
      flowEl.querySelector('.taskfold-project__flow-node[data-id="c1"]')?.classList.contains("tf-is-selected"),
    ).toBe(false);
    expect(
      flowEl.querySelector('.taskfold-project__flow-node[data-id="c2"]')?.classList.contains("tf-is-selected"),
    ).toBe(true);

    const mindEl = document.createElement("taskfold-graph-mind-canvas") as TaskfoldGraphMindCanvas;
    mindEl.categoryOf = (status) => (status === "done" ? "completed" : "unstarted");
    mindEl.model = sampleMindModel();
    document.body.append(mindEl);
    await mindEl.updateComplete;
    const m1Card = mindEl.querySelector<HTMLElement>('.taskfold-project__mind-card[data-id="milestone:m1"]')!;
    expect(m1Card.classList.contains("tf-branch-0")).toBe(true);
    expect(m1Card.style.getPropertyValue("--tf-branch")).toBe("");

    await i18n.setLocale("en", { persist: false });
    const state = createTaskfoldProjectUiState();
    state.screen = "graph";
    state.graphMode = "flow";
    const project: TaskfoldProjectView = {
      board: {
        id: "b1",
        name: "Graph Project",
        position: 1000,
        createdAt: 1000,
        updatedAt: 1000,
      },
      milestones: [],
      cards: [
        {
          id: "c1",
          title: "Card One",
          status: "todo",
          priority: "high",
          labels: [],
          position: 1000,
          createdAt: 1000,
          updatedAt: 1000,
          revision: 1,
          metadata: {
            links: [{ id: "l1", type: "blocks", targetCardId: "c2", createdAt: 1000 }],
          },
        },
        {
          id: "c2",
          title: "Card Two",
          status: "todo",
          priority: "normal",
          labels: [],
          position: 2000,
          createdAt: 1000,
          updatedAt: 1000,
          revision: 1,
        },
      ],
      statuses: [...UNCONFIGURED_TASKFOLD_STATUSES],
    };
    state.project = project;
    state.selectedProjectId = "b1";

    const controller = {
      state,
      connected: true,
      executionEnabled: false,
      cardEditingEnabled: true,
      projectManagementEnabled: true,
      documentsEnabled: true,
      openCardFileEnabled: false,
      cardFlowEnabled: true,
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
      cardImages: { upload: vi.fn(), stage: vi.fn(), resolve: vi.fn(), isPending: () => false },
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
      requestCancelCardEdit: vi.fn(),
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
      dispatchCardToAgent: vi.fn(),
      dispatchFeatureToAgent: vi.fn(),
      dispatchFrontierToAgent: vi.fn(),
      refreshWorkflowEnv: vi.fn(),
      selectWorkflowRoute: vi.fn(),
      selectWorkflowNode: vi.fn(),
      dispatchSkillToAgent: vi.fn(),
      openScratchFeatureDoc: vi.fn(),
      attachCardContext: vi.fn(),
      copyConversationLink: vi.fn(),
    } as unknown as TaskfoldProjectViewController;

    const host = document.createElement("div");
    document.body.append(host);

    // No selection: "New card" is the sole primary CTA
    render(renderGraph(controller), host);
    const inspector = host.querySelector(".taskfold-project__graph-inspector")!;
    const initialNewCardBtn = inspector.querySelector("button.tf-btn--primary");
    expect(inspector.querySelectorAll("button.tf-btn--primary")).toHaveLength(1);
    expect(initialNewCardBtn?.textContent?.trim()).toBe("New card");

    // Selected card c1: "Open card" becomes sole primary CTA in an isolated template branch (no reused button transition),
    // flow canvas receives .selectedId so node c1 displays .tf-is-selected, secondary/add-relation use tf-btn--sm,
    // and remove uses compact ghost
    state.graphSelectedId = "c1";
    render(renderGraph(controller), host);
    const canvasEl = host.querySelector("taskfold-graph-canvas") as TaskfoldGraphCanvas;
    await canvasEl.updateComplete;
    expect(canvasEl.selectedId).toBe("c1");
    expect(
      canvasEl.querySelector('.taskfold-project__flow-node[data-id="c1"]')?.classList.contains("tf-is-selected"),
    ).toBe(true);

    const primaryAfterSelect = inspector.querySelectorAll("button.tf-btn--primary");
    expect(primaryAfterSelect).toHaveLength(1);
    expect(primaryAfterSelect[0]?.textContent?.trim()).toBe("Open card");
    expect(primaryAfterSelect[0]?.classList.contains("tf-btn--sm")).toBe(true);
    expect(primaryAfterSelect[0]).not.toBe(initialNewCardBtn);

    const secondaryNewCardBtn = [...inspector.querySelectorAll<HTMLButtonElement>(".taskfold-project__graph-inspector-actions button")].find(
      (btn) => btn.textContent?.trim() === "New card",
    );
    expect(secondaryNewCardBtn).not.toBeUndefined();
    expect(secondaryNewCardBtn).not.toBe(initialNewCardBtn);
    expect(secondaryNewCardBtn?.classList.contains("tf-btn--primary")).toBe(false);

    const actionButtons = [...inspector.querySelectorAll<HTMLButtonElement>(".taskfold-project__graph-inspector-actions button")];
    expect(actionButtons.every((btn) => btn.classList.contains("tf-btn") && btn.classList.contains("tf-btn--sm"))).toBe(true);

    // Clearing selection reverts cleanly to a single primary "New card" button
    state.graphSelectedId = "";
    render(renderGraph(controller), host);
    await canvasEl.updateComplete;
    expect(canvasEl.querySelector('.taskfold-project__flow-node.tf-is-selected')).toBeNull();
    expect(inspector.querySelectorAll("button.tf-btn--primary")).toHaveLength(1);
    expect(inspector.querySelector("button.tf-btn--primary")?.textContent?.trim()).toBe("New card");

    // Re-select c1 for relation remove check
    state.graphSelectedId = "c1";
    render(renderGraph(controller), host);

    const removeBtn = inspector.querySelector<HTMLButtonElement>(
      ".taskfold-project__graph-relation-list .taskfold-project__graph-relation-remove",
    )!;
    expect(removeBtn.classList.contains("tf-btn--xs")).toBe(true);
    expect(removeBtn.classList.contains("tf-btn--ghost")).toBe(true);
    removeBtn.click();
    expect(controller.deleteGraphRelation).toHaveBeenCalledWith("c1", "c2", "blocks");
  });
});
