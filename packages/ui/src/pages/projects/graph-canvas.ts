import { LitElement, html, nothing, svg } from "lit";
import { t } from "../../i18n/index.ts";
import { styleProperties } from "../../lib/style-properties.ts";
import { layoutFlowGraph, type FlowLayoutResult } from "./graph-layout.ts";
import type { GraphModel, GraphNode, GraphRelation } from "./graph-model.ts";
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

// 流程图画布（关系图）：有边时按拓扑分层，没有边时退化成网格。层级导图是另一个元素，见 graph-mind-canvas.ts。

const NODE_WIDTH = 220;
const NODE_HEIGHT = 58;
const SVG_PAD = 120;
const ZOOM_LIMITS: ZoomLimits = { minZoom: 0.25, maxZoom: 2 };
const DIRECTED_RELATIONS: ReadonlyArray<Exclude<GraphRelation, "relates_to">> = [
  "blocks",
  "parent",
  "contains",
];
const EMPTY_LAYOUT: FlowLayoutResult = {
  width: 0,
  height: 0,
  positions: new Map(),
  routedEdges: [],
};

let nextCanvasId = 0;

function formatPriority(priority: string | undefined): string {
  if (!priority) return "";
  const key = `taskfoldProject.priorityValue.${priority}`;
  const label = t(key);
  return label === key ? priority : label;
}

function nodeMeta(node: GraphNode): string {
  if (!node.status) return "";
  return [node.statusLabel ?? node.status, formatPriority(node.priority)].filter(Boolean).join(" · ");
}

export class TaskfoldGraphCanvas extends LitElement {
  static properties = {
    model: { attribute: false },
    editable: { attribute: false },
    selectedId: { attribute: false },
  };

  declare model: GraphModel | null;
  declare editable: boolean;
  declare selectedId: string;
  private dropTargetId = "";

  private readonly markerPrefix = `tf-flow-${++nextCanvasId}`;
  private layoutSignature = "";
  private layoutResult: FlowLayoutResult = EMPTY_LAYOUT;
  private viewport: ViewportState = { tx: 0, ty: 0, scale: 1 };
  private viewportInitialized = false;
  private detachInteractions: (() => void) | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private dragCleanup: (() => void) | null = null;
  private suppressClickId = "";
  private lastWidth = 0;
  private userMoved = false;

  constructor() {
    super();
    this.model = null;
    this.editable = false;
    this.selectedId = "";
    this.dropTargetId = "";
  }

  protected createRenderRoot(): HTMLElement {
    return this;
  }

  private viewportContainer(): HTMLElement | null {
    return this.querySelector<HTMLElement>(".taskfold-project__graph-canvas");
  }

  private viewportSize() {
    return viewportSizeOf(this.viewportContainer() ?? this);
  }

  private setViewport(next: ViewportState, userAction = false): void {
    if (userAction) this.userMoved = true;
    this.viewport = next;
    const stage = this.querySelector<HTMLElement>(".taskfold-project__graph-stage");
    if (stage) applyViewportTransform(stage, next);
  }

  private computeInitialViewport(): ViewportState {
    if (!this.model || this.model.nodes.length === 0) {
      return { tx: 0, ty: 0, scale: 1 };
    }
    const size = this.viewportSize();
    if (this.model.nodes.length > 10) {
      const firstId = this.model.nodes[0]!.id;
      const pos = this.layoutResult.positions.get(firstId);
      if (pos) {
        return focusPoint(
          { x: pos.x + NODE_WIDTH / 2, y: pos.y + NODE_HEIGHT / 2 },
          size,
          0.8,
        );
      }
    }
    return fitBounds(
      { minX: 0, minY: 0, maxX: this.layoutResult.width, maxY: this.layoutResult.height },
      size,
      { padding: 28, ...ZOOM_LIMITS },
    );
  }

  protected willUpdate(): void {
    if (!this.model) {
      this.layoutSignature = "";
      this.layoutResult = EMPTY_LAYOUT;
      return;
    }
    const signature = JSON.stringify(this.model);
    if (signature === this.layoutSignature) return;
    this.layoutSignature = signature;
    try {
      this.layoutResult = layoutFlowGraph(this.model.nodes, this.model.edges, {
        nodeWidth: NODE_WIDTH,
        nodeHeight: NODE_HEIGHT,
        colCount: 2,
        nodeGap: this.model.edges.length ? 34 : 28,
        rankGap: 70,
      });
      if (!this.viewportInitialized || !this.userMoved) {
        this.viewportInitialized = true;
        this.viewport = this.computeInitialViewport();
      }
    } catch (error) {
      this.dispatchEvent(new CustomEvent("graph-error", { detail: { error }, bubbles: true }));
    }
  }

  protected firstUpdated(): void {
    const container = this.viewportContainer();
    if (!container) return;
    this.lastWidth = container.clientWidth;
    this.detachInteractions = attachViewportInteractions({
      container,
      getState: () => this.viewport,
      setState: (next) => this.setViewport(next, true),
      limits: ZOOM_LIMITS,
      ignoreTarget: (target) =>
        target instanceof Element && Boolean(target.closest(".taskfold-project__flow-node, button, input")),
    });
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        const w = container.clientWidth;
        if (this.lastWidth === 0 && w > 0 && !this.userMoved) {
          this.setViewport(this.computeInitialViewport());
        }
        this.lastWidth = w;
      });
      this.resizeObserver.observe(container);
    }
  }

  protected updated(): void {
    const stage = this.querySelector<HTMLElement>(".taskfold-project__graph-stage");
    if (stage) applyViewportTransform(stage, this.viewport);
  }

  private nodeUnder(x: number, y: number, exclude: string): string {
    if (typeof document.elementsFromPoint !== "function") return "";
    for (const element of document.elementsFromPoint(x, y)) {
      const id = element.closest<HTMLElement>(".taskfold-project__flow-node[data-id]")?.dataset.id;
      if (id && id !== exclude) return id;
    }
    return "";
  }

  private selectNode(id: string): void {
    if (this.selectedId === id) return;
    this.querySelector(".taskfold-project__flow-node.tf-is-selected")?.classList.remove("tf-is-selected");
    this.selectedId = id;
    if (id) {
      this.querySelector(`.taskfold-project__flow-node[data-id="${CSS.escape(id)}"]`)?.classList.add(
        "tf-is-selected",
      );
    }
    this.requestUpdate();
  }

  private markDropTarget(id: string): void {
    if (this.dropTargetId === id) return;
    this.querySelector(".taskfold-project__flow-node.tf-is-drop-target")?.classList.remove(
      "tf-is-drop-target",
    );
    this.dropTargetId = id;
    if (id) {
      this.querySelector(`.taskfold-project__flow-node[data-id="${CSS.escape(id)}"]`)?.classList.add(
        "tf-is-drop-target",
      );
    }
  }

  private onNodeClick(node: GraphNode): void {
    if (this.suppressClickId === node.id) {
      this.suppressClickId = "";
      return;
    }
    this.selectNode(node.id);
    this.dispatchEvent(new CustomEvent("graph-select", { detail: { id: node.id }, bubbles: true }));
  }

  private onNodeDblClick(node: GraphNode): void {
    this.dispatchEvent(new CustomEvent("graph-open", { detail: { id: node.id }, bubbles: true }));
  }

  private onNodePointerDown(event: PointerEvent, node: GraphNode): void {
    if (!this.editable || !node.cardId || event.button !== 0) return;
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
        const target = emitDrop ? this.nodeUnder(ev.clientX, ev.clientY, node.id) : "";
        this.markDropTarget("");
        if (target) {
          this.dispatchEvent(
            new CustomEvent("graph-drop", { detail: { source: node.id, target }, bubbles: true }),
          );
        }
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

  protected render() {
    const layout = this.layoutResult;
    const svgX = -SVG_PAD;
    const svgY = -SVG_PAD;
    const svgW = Math.max(1, layout.width + SVG_PAD * 2);
    const svgH = Math.max(1, layout.height + SVG_PAD * 2);
    const nodes = this.model?.nodes ?? [];

    return html`
      <div class="taskfold-project__graph-canvas" role="img" aria-label=${t("taskfoldProject.graphCanvasLabel")}>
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
              <defs>
                ${DIRECTED_RELATIONS.map(
                  (relation) => svg`
                    <marker
                      id="${this.markerPrefix}-${relation}"
                      class="taskfold-project__graph-marker taskfold-project__graph-marker--${relation}"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 10 5 L 0 8.5 z"></path>
                    </marker>
                  `,
                )}
              </defs>
              ${layout.routedEdges.map(
                (edge) => svg`
                  <path
                    class="taskfold-project__graph-edge taskfold-project__graph-edge--${edge.relation}"
                    d=${edge.path}
                    marker-end=${edge.relation !== "relates_to" ? `url(#${this.markerPrefix}-${edge.relation})` : nothing}
                  ></path>
                `,
              )}
            `}
          </svg>
          ${nodes.map((node) => {
            const pos = layout.positions.get(node.id);
            if (!pos) return nothing;
            const meta = nodeMeta(node);
            const selected = Boolean(this.selectedId) && node.id === this.selectedId;
            const dropTarget = node.id === this.dropTargetId;
            return html`
              <div
                class="taskfold-project__flow-node taskfold-project__flow-node--${node.kind}${selected ? " tf-is-selected" : ""}${dropTarget ? " tf-is-drop-target" : ""}${node.isFrontier ? " tf-is-frontier" : ""}"
                data-id=${node.id}
                ${styleProperties({
                  "--tf-x": `${pos.x}px`,
                  "--tf-y": `${pos.y}px`,
                  "--tf-w": `${NODE_WIDTH}px`,
                  "--tf-h": `${NODE_HEIGHT}px`,
                })}
                @pointerdown=${(event: PointerEvent) => this.onNodePointerDown(event, node)}
                @click=${() => this.onNodeClick(node)}
                @dblclick=${() => this.onNodeDblClick(node)}
              >
                <div class="taskfold-project__flow-node__title">
                  ${node.title}${!meta && node.childCount ? html`<span class="taskfold-project__flow-node__count">(${node.childCount})</span>` : nothing}
                </div>
                ${meta
                  ? html`
                      <div class="taskfold-project__flow-node__meta">
                        ${meta}${node.childCount ? html`<span class="taskfold-project__flow-node__count">(${node.childCount})</span>` : nothing}
                      </div>
                    `
                  : nothing}
              </div>
            `;
          })}
        </div>
      </div>
    `;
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

  fit(): void {
    if (!this.model || this.model.nodes.length === 0) return;
    this.setViewport(
      fitBounds(
        { minX: 0, minY: 0, maxX: this.layoutResult.width, maxY: this.layoutResult.height },
        this.viewportSize(),
        { padding: 28, ...ZOOM_LIMITS },
      ),
      true,
    );
  }

  zoomBy(ratio: number): void {
    this.setViewport(zoomViewportBy(this.viewport, this.viewportSize(), ratio, undefined, ZOOM_LIMITS), true);
  }

  focusNode(id: string): void {
    const pos = this.layoutResult.positions.get(id);
    if (!pos) return;
    this.setViewport(
      focusPoint(
        { x: pos.x + NODE_WIDTH / 2, y: pos.y + NODE_HEIGHT / 2 },
        this.viewportSize(),
        this.viewport.scale,
      ),
      true,
    );
  }
}

if (!customElements.get("taskfold-graph-canvas")) {
  customElements.define("taskfold-graph-canvas", TaskfoldGraphCanvas);
}
