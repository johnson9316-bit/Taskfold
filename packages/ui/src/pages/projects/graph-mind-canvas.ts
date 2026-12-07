import { LitElement, html, nothing, svg } from "lit";
import { t } from "../../i18n/index.ts";
import { styleProperties } from "../../lib/style-properties.ts";
import { layoutMindTree, type MindLayoutResult } from "./graph-layout.ts";
import { buildMindTree, type MindNode, type MindTree } from "./graph-mind-tree.ts";
import type { GraphModel } from "./graph-model.ts";
import {
  applyViewportTransform,
  attachViewportInteractions,
  fitBounds,
  focusPoint,
  viewportSizeOf,
  zoomBy as zoomViewportBy,
  type ViewportState,
  type ZoomLimits,
} from "./graph-viewport.ts";

const NEAR_SIZE: readonly [number, number] = [240, 84];
const FAR_SIZE: readonly [number, number] = [210, 26];
/** 缩放低于它时用单行文字节点（远档），否则用完整卡片（近档）。 */
const FAR_BELOW_ZOOM = 0.8;
/** 首屏缩放：单行文字在这个缩放下仍可读（约 10px），拉近到阈值以上才变成完整卡片。 */
const INITIAL_ZOOM = 0.75;
const ROOT_ID = "project";
const CARD = "taskfold-project__mind-card";
const SVG_PAD = 120;
const ZOOM_LIMITS: ZoomLimits = { minZoom: 0.1, maxZoom: 2 };
/** 分支配色（按根下第几个分组循环取色），连线和卡片左侧色条共用。 */
const BRANCH_COLORS = ["#2f80ed", "#27ae60", "#f2994a", "#bb6bd9", "#eb5757", "#00a3a3", "#a38f00", "#e056a0"];
const branchColor = (branch: number): string | undefined =>
  branch >= 0 ? BRANCH_COLORS[branch % BRANCH_COLORS.length] : undefined;
const branchClass = (branch: number): string =>
  branch >= 0 ? `tf-branch-${branch % BRANCH_COLORS.length}` : "";

const EMPTY_LAYOUT: MindLayoutResult = {
  minX: 0,
  minY: 0,
  maxX: 0,
  maxY: 0,
  positions: new Map(),
  edges: [],
};

type Lod = "near" | "far";

/** 根下的分组按「可见行数」贪心分到左右两侧，让两边高度尽量接近（顺序保持）。 */
function balanceSides(nodes: readonly MindNode[]): Map<string, "left" | "right"> {
  const rows = new Map<number, number>();
  for (const node of nodes) {
    if (node.branch >= 0 && node.childIds.length === 0) {
      rows.set(node.branch, (rows.get(node.branch) ?? 0) + 1);
    }
  }
  const sides = new Map<string, "left" | "right">();
  let right = 0;
  let left = 0;
  for (const group of nodes.filter((node) => node.depth === 1)) {
    const weight = Math.max(1, rows.get(group.branch) ?? 1);
    if (right <= left) {
      sides.set(group.id, "right");
      right += weight;
    } else {
      sides.set(group.id, "left");
      left += weight;
    }
  }
  return sides;
}

/**
 * 导图画布：SVG 连线 + CSSOM 定位 HTML 卡片，远处自动变成单行文字。
 * 与 `graph-canvas.ts`（流程图）对外保持同一套事件：graph-select / graph-open / graph-drop / graph-error，
 * 另有 graph-create（就地新增）、graph-rename（就地改名）、graph-level 与 graph-delete（Delete 键）。
 */
export class TaskfoldGraphMindCanvas extends LitElement {
  static properties = {
    model: { attribute: false },
    editable: { attribute: false },
    categoryOf: { attribute: false },
    level: { attribute: false },
    renamingId: { state: true },
  };

  declare model: GraphModel | null;
  declare editable: boolean;
  /** 状态 id → 状态类别（unstarted / started / completed / cancelled），用来给状态点着色、算进度。 */
  declare categoryOf: (status: string) => string;
  /** 「展开到几级」：0 = 默认规则，1～3 = 到第几级，Infinity = 全部。 */
  declare level: number;
  declare private renamingId: string | null;

  private lod: Lod = "far";

  private selectedId = "";
  private dropTargetId = "";

  private appliedLevel = 0;
  private pendingFit = false;
  /** 新建卡片后要选中并滚入视野的节点：记下建之前已有的节点 id，新节点出现（标题、父节点相同）就选它。 */
  private pendingReveal: { parentId: string; title: string; known: Set<string> } | null = null;
  private readonly expandedMore = new Set<string>();
  private readonly toggled = new Set<string>();
  private parentOf = new Map<string, string>();
  private nodes = new Map<string, MindNode>();
  private baseNodeIds = new Set<string>();
  private levelLimit: number | undefined;
  private sideOf = new Map<string, "left" | "right">();
  private layoutSignature = "";
  private modelSignature = "";
  private revealJustCreatedId: string | null = null;
  private layoutResult: MindLayoutResult = EMPTY_LAYOUT;
  private layoutNodeSize: readonly [number, number] = FAR_SIZE;
  private currentTree: MindTree = { nodes: [], edges: [] };
  private viewport: ViewportState = { tx: 0, ty: 0, scale: INITIAL_ZOOM };
  private hasMountedViewport = false;
  private tempNode: { id: string; parentId: string } | null = null;
  private tempSeq = 0;
  private focusPendingInput = false;
  private selectPendingInput = false;
  private inUpdate = false;
  private detachInteractions: (() => void) | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private dragCleanup: (() => void) | null = null;
  private suppressClickId = "";
  private lastWidth = 0;
  private userMoved = false;
  private renameFinishedForId: string | null = null;

  constructor() {
    super();
    this.model = null;
    this.editable = false;
    this.categoryOf = () => "";
    this.level = 0;
    this.renamingId = null;
  }

  protected createRenderRoot(): HTMLElement {
    return this;
  }

  private emit(name: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true }));
  }

  private fail(error: unknown): void {
    this.emit("graph-error", { error });
  }

  private sizeFor(lod: Lod = this.lod): readonly [number, number] {
    return lod === "far" ? FAR_SIZE : NEAR_SIZE;
  }

  private hostEl(): HTMLElement | null {
    return this.querySelector<HTMLElement>(".taskfold-project__mind");
  }

  private stageEl(): HTMLElement | null {
    return this.querySelector<HTMLElement>(".taskfold-project__graph-stage");
  }

  private viewportSize() {
    return viewportSizeOf(this.hostEl() ?? this);
  }

  private computeLayoutFor(tree: MindTree, lod: Lod): MindLayoutResult {
    const size = this.sizeFor(lod);
    return layoutMindTree(tree, this.sideOf, size, {
      hGap: 50,
      vGap: lod === "far" ? 4 : 10,
    });
  }

  private computeHomeViewport(layout: MindLayoutResult = this.layoutResult, size: readonly [number, number] = this.layoutNodeSize): ViewportState {
    const rootPos = layout.positions.get(ROOT_ID);
    if (!rootPos) return { tx: 0, ty: 0, scale: INITIAL_ZOOM };
    return focusPoint(
      { x: rootPos.x + size[0] / 2, y: rootPos.y + size[1] / 2 },
      this.viewportSize(),
      INITIAL_ZOOM,
    );
  }

  private computeFitReadableViewport(): { viewport: ViewportState; lod: Lod; layout: MindLayoutResult; size: readonly [number, number] } {
    const vpSize = this.viewportSize();
    const fit = fitBounds(this.layoutResult, vpSize, { padding: 24, ...ZOOM_LIMITS });
    const targetScale = Math.min(1.1, Math.max(0.6, fit.scale));
    const targetLod: Lod = targetScale < FAR_BELOW_ZOOM ? "far" : "near";
    const targetLayout = targetLod === this.lod ? this.layoutResult : this.computeLayoutFor(this.currentTree, targetLod);
    const targetSize = this.sizeFor(targetLod);
    const rootPos = targetLayout.positions.get(ROOT_ID);
    const viewport = rootPos
      ? focusPoint({ x: rootPos.x + targetSize[0] / 2, y: rootPos.y + targetSize[1] / 2 }, vpSize, targetScale)
      : fitBounds(targetLayout, vpSize, { padding: 24, minZoom: targetScale, maxZoom: targetScale });
    return { viewport, lod: targetLod, layout: targetLayout, size: targetSize };
  }

  private applyViewport(next: ViewportState, userAction = false): void {
    if (userAction) this.userMoved = true;
    const nextLod: Lod = next.scale < FAR_BELOW_ZOOM ? "far" : "near";
    this.viewport = next;

    const host = this.hostEl();
    if (host) host.classList.toggle("tf-lod-far", nextLod === "far");
    const stage = this.stageEl();
    if (stage) applyViewportTransform(stage, next);

    if (nextLod !== this.lod) {
      this.lod = nextLod;
      this.requestUpdate();
      if (this.isConnected && !this.inUpdate) {
        this.performUpdate();
      }
    }
  }

  private flushSync(): void {
    this.requestUpdate();
    if (this.isConnected && !this.inUpdate) {
      this.performUpdate();
    }
  }

  private buildCurrentTree(): MindTree {
    if (!this.model) return { nodes: [], edges: [] };
    const tree = buildMindTree(this.model, {
      expandedMore: this.expandedMore,
      toggled: this.toggled,
      levelLimit: this.levelLimit,
      isDone: (status) => this.categoryOf(status) === "completed",
      moreLabel: (count) => t("taskfoldProject.graphMore", { count: String(count) }),
    });
    this.baseNodeIds = new Set(tree.nodes.map((node) => node.id));
    if (this.tempNode) {
      const parent = tree.nodes.find((node) => node.id === this.tempNode?.parentId);
      if (parent) {
        const temp: MindNode = {
          id: this.tempNode.id,
          kind: "card",
          title: "",
          parentId: parent.id,
          depth: parent.depth + 1,
          branch: parent.depth === 0 ? parent.childIds.length : parent.branch,
          childIds: [],
          childCount: 0,
          collapsed: false,
        };
        parent.childIds = [...parent.childIds, temp.id];
        tree.nodes.push(temp);
        tree.edges.push({ id: `${parent.id}>${temp.id}`, source: parent.id, target: temp.id });
      }
    }
    return tree;
  }

  protected willUpdate(): void {
    this.inUpdate = true;
    this.revealJustCreatedId = null;
    if (!this.model) {
      this.layoutSignature = "";
      this.modelSignature = "";
      this.currentTree = { nodes: [], edges: [] };
      this.layoutResult = EMPTY_LAYOUT;
      this.nodes = new Map();
      this.parentOf = new Map();
      return;
    }

    const nextModelSig = JSON.stringify(this.model);
    const modelChanged = nextModelSig !== this.modelSignature;
    this.modelSignature = nextModelSig;

    if (this.level !== this.appliedLevel) {
      this.applyLevel(this.level);
    }

    let tree = this.buildCurrentTree();
    if (modelChanged && this.pendingReveal) {
      tree = this.resolvePendingReveal(tree);
    }
    const signature = JSON.stringify([tree, this.lod]);
    if (signature === this.layoutSignature && !this.pendingFit) return;
    this.layoutSignature = signature;

    try {
      this.currentTree = tree;
      this.nodes = new Map(tree.nodes.map((node) => [node.id, node]));
      this.parentOf = new Map(tree.edges.map((edge) => [edge.target, edge.source]));
      this.sideOf = balanceSides(tree.nodes);

      const prevLayout = this.layoutResult;
      const prevSize = this.layoutNodeSize;
      const nextSize = this.sizeFor(this.lod);
      const nextLayout = this.computeLayoutFor(tree, this.lod);
      this.layoutResult = nextLayout;
      this.layoutNodeSize = nextSize;

      if (!this.hasMountedViewport) {
        this.hasMountedViewport = true;
        this.pendingFit = false;
        this.lod = "far";
        this.viewport = this.computeHomeViewport(nextLayout, nextSize);
      } else if (this.pendingFit) {
        this.pendingFit = false;
        const fitted = this.computeFitReadableViewport();
        this.lod = fitted.lod;
        this.layoutSignature = JSON.stringify([tree, this.lod]);
        this.layoutResult = fitted.layout;
        this.layoutNodeSize = fitted.size;
        this.viewport = fitted.viewport;
      } else {
        const beforeRoot = prevLayout.positions.get(ROOT_ID);
        const afterRoot = nextLayout.positions.get(ROOT_ID);
        if (beforeRoot && afterRoot) {
          const bCx = beforeRoot.x + prevSize[0] / 2;
          const bCy = beforeRoot.y + prevSize[1] / 2;
          const aCx = afterRoot.x + nextSize[0] / 2;
          const aCy = afterRoot.y + nextSize[1] / 2;
          const sx = bCx * this.viewport.scale + this.viewport.tx;
          const sy = bCy * this.viewport.scale + this.viewport.ty;
          this.viewport = {
            tx: sx - aCx * this.viewport.scale,
            ty: sy - aCy * this.viewport.scale,
            scale: this.viewport.scale,
          };
        }
      }
    } catch (error) {
      this.fail(error);
    }
  }

  protected firstUpdated(): void {
    const host = this.hostEl();
    if (!host) return;
    this.lastWidth = host.clientWidth;
    this.detachInteractions = attachViewportInteractions({
      container: host,
      getState: () => this.viewport,
      setState: (next) => this.applyViewport(next, true),
      limits: ZOOM_LIMITS,
      ignoreTarget: (target) =>
        target instanceof Element && Boolean(target.closest(`.${CARD}, button, input`)),
    });
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        const w = host.clientWidth;
        if (this.lastWidth === 0 && w > 0 && !this.userMoved) {
          this.applyViewport(this.computeHomeViewport());
        }
        this.lastWidth = w;
      });
      this.resizeObserver.observe(host);
    }
  }

  protected updated(): void {
    this.inUpdate = false;
    const host = this.hostEl();
    if (host) host.classList.toggle("tf-lod-far", this.lod === "far");
    const stage = this.stageEl();
    if (stage) applyViewportTransform(stage, this.viewport);

    if (this.focusPendingInput) {
      this.focusPendingInput = false;
      const shouldSelect = this.selectPendingInput;
      this.selectPendingInput = false;
      const input = this.querySelector<HTMLInputElement>(`.${CARD}__input`);
      if (input) {
        input.focus();
        if (shouldSelect) input.select();
      }
    }

    if (this.revealJustCreatedId) {
      const id = this.revealJustCreatedId;
      this.revealJustCreatedId = null;
      this.emit("graph-select", { id });
      this.reveal(id);
      this.focusCanvas();
    }
  }

  private toggleBranch(id: string): void {
    if (this.toggled.has(id)) this.toggled.delete(id);
    else this.toggled.add(id);
    this.requestUpdate();
  }

  private cancelTemporary(): void {
    if (!this.tempNode) return;
    this.tempNode = null;
    this.flushSync();
  }

  /** 指针（屏幕坐标）下面的卡片节点 id，排除正在拖的那个。 */
  private nodeUnder(x: number, y: number, exclude: string): string {
    if (typeof document.elementsFromPoint !== "function") return "";
    for (const element of document.elementsFromPoint(x, y)) {
      const id = element.closest<HTMLElement>(`.${CARD}[data-id]`)?.dataset.id;
      if (id && id !== exclude) return id;
    }
    return "";
  }

  private selectNode(id: string): void {
    this.selectedId = id;
    this.querySelectorAll(`.${CARD}.tf-is-selected`).forEach((element) =>
      element.classList.remove("tf-is-selected"),
    );
    if (id) {
      this.querySelector(`.${CARD}[data-id="${CSS.escape(id)}"]`)?.classList.add("tf-is-selected");
    }
  }

  private markDropTarget(id: string): void {
    if (id === this.dropTargetId) return;
    this.querySelector(`.${CARD}.tf-is-drop-target`)?.classList.remove("tf-is-drop-target");
    this.dropTargetId = id;
    if (id) {
      this.querySelector(`.${CARD}[data-id="${CSS.escape(id)}"]`)?.classList.add("tf-is-drop-target");
    }
  }

  private onCardClick(event: MouseEvent, node: MindNode): void {
    if ((event.target as HTMLElement)?.tagName === "INPUT") return;
    if (this.suppressClickId === node.id) {
      this.suppressClickId = "";
      return;
    }
    this.cancelTemporary();
    if (node.kind === "more" && node.moreOf) {
      this.expandedMore.add(node.moreOf);
      this.requestUpdate();
      return;
    }
    this.selectNode(node.id);
    this.emit("graph-select", { id: node.id });
  }

  private onCardDblClick(node: MindNode): void {
    if (node.cardId) this.emit("graph-open", { id: node.id });
  }

  private onCardPointerDown(event: PointerEvent, node: MindNode): void {
    if (!this.editable || !node.cardId || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest(`.${CARD}__fold, input`)) return;
    const cardEl = event.currentTarget as HTMLElement;
    const startX = event.clientX;
    const startY = event.clientY;
    let moved = false;

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      cardEl.classList.remove("tf-is-dragging");
      cardEl.style.removeProperty("--tf-dx");
      cardEl.style.removeProperty("--tf-dy");
      this.dragCleanup = null;
    };

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > 4) {
        moved = true;
        cardEl.classList.add("tf-is-dragging");
      }
      if (!moved) return;
      const scale = this.viewport.scale || 1;
      cardEl.style.setProperty("--tf-dx", `${dx / scale}px`);
      cardEl.style.setProperty("--tf-dy", `${dy / scale}px`);
      this.markDropTarget(this.nodeUnder(ev.clientX, ev.clientY, node.id));
    };

    const finish = (ev: PointerEvent, emitDrop: boolean) => {
      cleanup();
      if (moved) {
        this.suppressClickId = node.id;
        setTimeout(() => {
          if (this.suppressClickId === node.id) this.suppressClickId = "";
        }, 0);
        const dropTarget = emitDrop ? this.nodeUnder(ev.clientX, ev.clientY, node.id) : "";
        this.markDropTarget("");
        if (dropTarget) this.emit("graph-drop", { source: node.id, target: dropTarget });
      } else {
        this.markDropTarget("");
      }
    };

    const onUp = (ev: PointerEvent) => finish(ev, true);
    const onCancel = (ev: PointerEvent) => finish(ev, false);

    this.dragCleanup?.();
    this.dragCleanup = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  /** 输入框收掉之后把键盘焦点还给画布，否则接着按 Enter / F2 / 方向键没人接。 */
  private focusCanvas(): void {
    this.hostEl()?.focus({ preventScroll: true });
  }

  private onKey(event: KeyboardEvent): void {
    if ((event.target as HTMLElement)?.tagName === "INPUT") return;
    const digit =
      /^Digit([0-3])$/.exec(event.code)?.[1] ?? (/^[0-3]$/.test(event.key) ? event.key : undefined);
    if (event.altKey && digit !== undefined) {
      event.preventDefault();
      this.setLevel(digit === "0" ? Infinity : Number(digit));
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === "0") {
      event.preventDefault();
      void this.home();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "=" || event.key === "+" || event.key === "-") {
      event.preventDefault();
      this.zoomBy(event.key === "-" ? 1 / 1.2 : 1.2);
      return;
    }
    if (event.key.startsWith("Arrow")) {
      event.preventDefault();
      this.navigate(event.key);
      return;
    }
    const node = this.nodes.get(this.selectedId);
    if (!node) return;
    if (event.key === "Escape") {
      this.selectNode("");
      return;
    }
    if (event.key === " " && node.childCount > 0) {
      event.preventDefault();
      this.toggleBranch(node.id);
      return;
    }
    if (!this.editable) return;
    if (event.key === "F2" && node.cardId && (node.kind === "card" || node.kind === "requirement")) {
      event.preventDefault();
      this.renameInline(node);
    } else if (event.key === "Tab" && node.kind !== "card" && node.kind !== "more") {
      event.preventDefault();
      this.addTemporary(node.id);
    } else if (event.key === "Enter" && (node.kind === "card" || node.kind === "requirement")) {
      event.preventDefault();
      const parent = this.parentOf.get(node.id);
      if (parent) this.addTemporary(parent);
    } else if (event.key === "Delete" && node.cardId) {
      event.preventDefault();
      this.emit("graph-delete", { ids: [node.cardId] });
    }
  }

  private sideOfNode(node: MindNode): "left" | "right" {
    let current: MindNode | undefined = node;
    while (current && current.depth > 1) {
      current = current.parentId ? this.nodes.get(current.parentId) : undefined;
    }
    return (current && this.sideOf.get(current.id)) ?? "right";
  }

  /** 方向键在节点间移动选择：上下 = 同级，朝根的一侧 = 父节点，背向根的一侧 = 第一个子节点。 */
  private navigate(key: string): void {
    const node = this.nodes.get(this.selectedId) ?? this.nodes.get(ROOT_ID);
    if (!node) return;
    let target: string | undefined;
    if (key === "ArrowUp" || key === "ArrowDown") {
      const parent = node.parentId ? this.nodes.get(node.parentId) : undefined;
      let siblings = parent?.childIds ?? [];
      if (node.depth === 1) {
        siblings = siblings.filter((id) => this.sideOf.get(id) === this.sideOf.get(node.id));
      }
      target = siblings[siblings.indexOf(node.id) + (key === "ArrowUp" ? -1 : 1)];
    } else if (node.depth === 0) {
      const want = key === "ArrowRight" ? "right" : "left";
      target = node.childIds.find((id) => this.sideOf.get(id) === want);
    } else {
      const away = this.sideOfNode(node) === "right" ? "ArrowRight" : "ArrowLeft";
      target = key === away ? node.childIds[0] : node.parentId;
    }
    if (!target || target === node.id) return;
    this.selectNode(target);
    this.emit("graph-select", { id: target });
    this.reveal(target);
  }

  /** 选中的节点不在可见区域时，把它挪到视野中间。 */
  private reveal(id: string): void {
    const host = this.hostEl();
    const pos = this.layoutResult.positions.get(id);
    if (!host || !pos) return;
    const margin = 32;
    const vpSize = this.viewportSize();
    const element = this.querySelector<HTMLElement>(`.${CARD}[data-id="${CSS.escape(id)}"]`);
    const box = host.getBoundingClientRect();
    const rect = element?.getBoundingClientRect();
    if (box.width > 0 && box.height > 0 && rect && rect.width > 0) {
      if (
        rect.left < box.left + margin ||
        rect.right > box.right - margin ||
        rect.top < box.top + margin ||
        rect.bottom > box.bottom - margin
      ) {
        this.focusNode(id);
      }
      return;
    }
    const [w, h] = this.layoutNodeSize;
    const left = pos.x * this.viewport.scale + this.viewport.tx;
    const top = pos.y * this.viewport.scale + this.viewport.ty;
    const right = (pos.x + w) * this.viewport.scale + this.viewport.tx;
    const bottom = (pos.y + h) * this.viewport.scale + this.viewport.ty;
    if (
      left < margin ||
      right > vpSize.width - margin ||
      top < margin ||
      bottom > vpSize.height - margin
    ) {
      this.focusNode(id);
    }
  }

  /** F2：把卡片标题换成输入框，回车保存（交给宿主改卡），Esc 放弃。 */
  private renameInline(node: MindNode): void {
    if (!node.cardId) return;
    this.cancelTemporary();
    this.renameFinishedForId = null;
    this.renamingId = node.id;
    this.focusPendingInput = true;
    this.selectPendingInput = true;
    this.flushSync();
  }

  private finishRename(node: MindNode, input: HTMLInputElement, save: boolean): void {
    if (this.renameFinishedForId === node.id || this.renamingId !== node.id) return;
    this.renameFinishedForId = node.id;
    this.renamingId = null;
    const next = input.value.trim();
    this.flushSync();
    this.focusCanvas();
    if (save && next && next !== node.title && node.cardId) {
      this.emit("graph-rename", { id: node.cardId, title: next });
    }
  }

  /** 在 parentId 下放一个临时节点，里面是标题输入框：回车才真正新建卡片，Esc 或空标题放弃。 */
  private addTemporary(parentId: string): void {
    this.cancelTemporary();
    this.renamingId = null;
    this.tempNode = { id: `temporary:${Date.now()}-${++this.tempSeq}`, parentId };
    this.focusPendingInput = true;
    this.selectPendingInput = false;
    this.flushSync();
  }

  private finishTemporary(tempId: string, parentId: string, title: string): void {
    if (!this.tempNode || this.tempNode.id !== tempId) return;
    this.tempNode = null;
    this.flushSync();
    this.focusCanvas();
    const trimmed = title.trim();
    if (trimmed) {
      this.pendingReveal = { parentId, title: trimmed, known: new Set(this.baseNodeIds) };
      this.emit("graph-create", { parentId, title: trimmed });
    }
  }

  disconnectedCallback(): void {
    this.detachInteractions?.();
    this.detachInteractions = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.dragCleanup?.();
    this.dragCleanup = null;
    this.layoutSignature = "";
    super.disconnectedCallback();
  }

  private applyLevel(level: number): void {
    this.appliedLevel = level;
    this.levelLimit = level > 0 ? level : undefined;
    this.toggled.clear();
    this.expandedMore.clear();
    this.pendingReveal = null;
    if (level === Infinity) {
      for (const node of this.model?.nodes ?? []) {
        if (node.kind === "group") this.expandedMore.add(node.id);
      }
      for (const node of this.nodes.values()) {
        if (node.kind === "group") this.expandedMore.add(node.id);
      }
    }
    this.pendingFit = true;
  }

  /** 请父组件把「展开到几级」改成 level（0 = 默认，Infinity = 全部）。 */
  setLevel(level: number): void {
    this.level = level;
    this.emit("graph-level", { level });
    this.flushSync();
  }

  /** 新建卡片出现后选中它（它藏在折叠的父节点下就先展开父节点），连续按 Enter / Tab 可以接着建。 */
  private resolvePendingReveal(initialTree: MindTree): MindTree {
    const pending = this.pendingReveal;
    if (!pending) return initialTree;
    let tree = initialTree;
    const findCreated = (tTree: MindTree) =>
      tTree.nodes.find(
        (node) =>
          !pending.known.has(node.id) &&
          node.title === pending.title &&
          node.parentId === pending.parentId,
      );
    let created = findCreated(tree);
    if (!created) {
      const parent = tree.nodes.find((node) => node.id === pending.parentId);
      if (parent?.collapsed && parent.childCount > 0) {
        if (this.toggled.has(parent.id)) this.toggled.delete(parent.id);
        else this.toggled.add(parent.id);
        tree = this.buildCurrentTree();
        created = findCreated(tree);
      } else if (parent && tree.nodes.some((node) => node.id === `${parent.id}:more`)) {
        this.expandedMore.add(parent.id);
        tree = this.buildCurrentTree();
        created = findCreated(tree);
      }
    }
    this.pendingReveal = null;
    if (created) {
      this.selectedId = created.id;
      this.revealJustCreatedId = created.id;
    }
    return tree;
  }

  /** 回到首屏视角：可读缩放，根节点居中。 */
  async home(): Promise<void> {
    if (!this.model) return;
    const homeSize = this.sizeFor("far");
    const homeLayout = this.lod === "far" ? this.layoutResult : this.computeLayoutFor(this.currentTree, "far");
    this.applyViewport(this.computeHomeViewport(homeLayout, homeSize), true);
  }

  fit(): void {
    if (!this.model || this.layoutResult.positions.size === 0) return;
    const fitted = this.computeFitReadableViewport();
    this.applyViewport(fitted.viewport, true);
  }

  zoomBy(ratio: number): void {
    this.applyViewport(
      zoomViewportBy(this.viewport, this.viewportSize(), ratio, undefined, ZOOM_LIMITS),
      true,
    );
  }

  focusNode(id: string): void {
    const pos = this.layoutResult.positions.get(id);
    if (!pos) return;
    const [w, h] = this.layoutNodeSize;
    this.applyViewport(
      focusPoint({ x: pos.x + w / 2, y: pos.y + h / 2 }, this.viewportSize(), this.viewport.scale),
      true,
    );
  }

  private renderCard(node: MindNode) {
    const pos = this.layoutResult.positions.get(node.id);
    if (!pos) return nothing;
    const [w, h] = this.layoutNodeSize;
    const isTemp = this.tempNode?.id === node.id;
    const color = branchColor(node.branch);
    const branchCls = branchClass(node.branch);
    const selected = node.id === this.selectedId;
    const dropTarget = node.id === this.dropTargetId;
    const cardClasses = [
      CARD,
      `${CARD}--${node.kind}`,
      isTemp ? `${CARD}--new` : "",
      branchCls,
      selected ? "tf-is-selected" : "",
      dropTarget ? "tf-is-drop-target" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const cardProps = styleProperties({
      "--tf-x": `${pos.x}px`,
      "--tf-y": `${pos.y}px`,
      "--tf-w": `${w}px`,
      "--tf-h": `${h}px`,
      "--tf-branch": color,
    });

    if (isTemp) {
      const parentId = node.parentId ?? ROOT_ID;
      return html`
        <div class=${cardClasses} data-id=${node.id} ${cardProps}>
          <input
            class="${CARD}__input"
            placeholder=${t("taskfoldProject.graphNewCardPlaceholder")}
            aria-label=${t("taskfoldProject.graphNewCardPlaceholder")}
            @keydown=${(event: KeyboardEvent) => {
              const input = event.currentTarget as HTMLInputElement;
              if (event.key === "Enter") {
                event.preventDefault();
                this.finishTemporary(node.id, parentId, input.value);
              } else if (event.key === "Escape") {
                event.preventDefault();
                this.finishTemporary(node.id, parentId, "");
              }
              event.stopPropagation();
            }}
          />
        </div>
      `;
    }

    if (node.kind === "more") {
      return html`
        <div
          class=${cardClasses}
          data-id=${node.id}
          ${cardProps}
          @click=${(event: MouseEvent) => this.onCardClick(event, node)}
        >
          <div class="${CARD}__title">${node.title}</div>
        </div>
      `;
    }

    const catClass = `tf-cat-${node.status ? this.categoryOf(node.status) || "unknown" : "none"}`;
    const isRenaming = this.renamingId === node.id;

    return html`
      <div
        class=${cardClasses}
        data-id=${node.id}
        ${cardProps}
        @pointerdown=${(event: PointerEvent) => this.onCardPointerDown(event, node)}
        @click=${(event: MouseEvent) => this.onCardClick(event, node)}
        @dblclick=${() => this.onCardDblClick(node)}
      >
        <div class="${CARD}__head">
          <span class="${CARD}__dot ${catClass}"></span>
          <span class="${CARD}__id">${node.displayId ?? ""}</span>
          ${node.priority && node.priority !== "normal"
            ? html`<span class="${CARD}__priority">${node.priority}</span>`
            : nothing}
        </div>
        <div class="${CARD}__title">
          ${isRenaming
            ? html`
                <input
                  class="${CARD}__input"
                  .value=${node.title}
                  aria-label=${t("taskfoldProject.graphRenameLabel")}
                  @keydown=${(event: KeyboardEvent) => {
                    const input = event.currentTarget as HTMLInputElement;
                    if (event.key === "Enter") {
                      event.preventDefault();
                      this.finishRename(node, input, true);
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      this.finishRename(node, input, false);
                    }
                    event.stopPropagation();
                  }}
                  @blur=${(event: FocusEvent) =>
                    this.finishRename(node, event.currentTarget as HTMLInputElement, true)}
                />
              `
            : node.title}
        </div>
        <div class="${CARD}__foot">
          ${node.statusLabel ? html`<span class="${CARD}__chip">${node.statusLabel}</span>` : nothing}
          ${node.progress && node.progress.total > 0
            ? html`
                <div
                  class="${CARD}__bar"
                  ${styleProperties({
                    "--tf-progress": `${Math.round((node.progress.done / node.progress.total) * 100)}%`,
                  })}
                ></div>
                <span class="${CARD}__count">${node.progress.done}/${node.progress.total}</span>
              `
            : nothing}
        </div>
        ${node.childCount > 0
          ? html`
              <button
                class="${CARD}__fold"
                type="button"
                aria-label=${t("taskfoldProject.graphToggleBranch")}
                @click=${(event: Event) => {
                  event.stopPropagation();
                  this.toggleBranch(node.id);
                }}
              >
                ${node.collapsed ? "+" : "−"}
              </button>
            `
          : nothing}
      </div>
    `;
  }

  protected render() {
    const layout = this.layoutResult;
    const hasBounds = layout.positions.size > 0;
    const svgX = (hasBounds ? layout.minX : 0) - SVG_PAD;
    const svgY = (hasBounds ? layout.minY : 0) - SVG_PAD;
    const svgW = Math.max(1, (hasBounds ? layout.maxX - layout.minX : 0) + SVG_PAD * 2);
    const svgH = Math.max(1, (hasBounds ? layout.maxY - layout.minY : 0) + SVG_PAD * 2);

    return html`
      <div
        class="taskfold-project__mind${this.lod === "far" ? " tf-lod-far" : ""}"
        tabindex="0"
        role="application"
        aria-label=${t("taskfoldProject.graphMindLabel")}
        @keydown=${(event: KeyboardEvent) => this.onKey(event)}
        @click=${(event: MouseEvent) => {
          const target = event.target as HTMLElement | null;
          if (!target?.closest(`.${CARD}`)) this.cancelTemporary();
        }}
      >
        <div
          class="taskfold-project__graph-stage"
          ${styleProperties({
            "--tf-tx": `${this.viewport.tx}px`,
            "--tf-ty": `${this.viewport.ty}px`,
            "--tf-scale": String(this.viewport.scale),
          })}
        >
          <svg
            class="taskfold-project__graph-svg"
            aria-hidden="true"
            viewBox="${svgX} ${svgY} ${svgW} ${svgH}"
            width="${svgW}"
            height="${svgH}"
            ${styleProperties({
              "--tf-svg-x": `${svgX}px`,
              "--tf-svg-y": `${svgY}px`,
              "--tf-svg-w": `${svgW}px`,
              "--tf-svg-h": `${svgH}px`,
            })}
          >
            ${svg`
              ${layout.edges.map(
                (edge) => svg`
                  <path
                    class="taskfold-project__mind-edge ${branchClass(edge.branch)}"
                    d=${edge.path}
                  ></path>
                `,
              )}
            `}
          </svg>
          ${this.currentTree.nodes.map((node) => this.renderCard(node))}
        </div>
      </div>
    `;
  }
}

if (!customElements.get("taskfold-graph-mind-canvas")) {
  customElements.define("taskfold-graph-mind-canvas", TaskfoldGraphMindCanvas);
}
