import { Graph, GraphEvent, NodeEvent, type IElementDragEvent, type IElementEvent } from "@antv/g6";
import { LitElement, html } from "lit";
import { t } from "../../i18n/index.ts";
import type { GraphModel } from "./graph-model.ts";
import { buildMindTree, type MindNode } from "./graph-mind-tree.ts";

const NEAR_SIZE: [number, number] = [240, 84];
const FAR_SIZE: [number, number] = [210, 26];
/** 缩放低于它时用单行文字节点（远档），否则用完整卡片（近档）。 */
const FAR_BELOW_ZOOM = 0.8;
/** 首屏缩放：单行文字在这个缩放下仍可读（约 10px），拉近到阈值以上才变成完整卡片。 */
const INITIAL_ZOOM = 0.75;
const ROOT_ID = "project";
const CARD = "taskfold-project__mind-card";

type Lod = "near" | "far";

function div(className: string, text?: string, tag = "div"): HTMLElement {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/**
 * 导图画布：节点就是卡片（G6 `html` 节点），远处自动变成单行文字。
 * 与 `graph-canvas.ts`（流程图）对外保持同一套事件：graph-select / graph-open / graph-drop / graph-error，
 * 另有 graph-create（就地新增）与 graph-delete（Delete 键）。样式只用类名，不写内联 style（VS Code CSP 无 unsafe-inline）。
 */
export class TaskfoldGraphMindCanvas extends LitElement {
  static properties = {
    model: { attribute: false },
    editable: { attribute: false },
    categoryOf: { attribute: false },
  };

  declare model: GraphModel | null;
  declare editable: boolean;
  /** 状态 id → 状态类别（unstarted / started / completed / cancelled），用来给状态点着色、算进度。 */
  declare categoryOf: (status: string) => string;
  private graph: Graph | null = null;
  private lod: Lod = "near";
  private selectedId = "";
  private readonly expandedMore = new Set<string>();
  private readonly toggled = new Set<string>();
  private parentOf = new Map<string, string>();
  private nodes = new Map<string, MindNode>();
  /** 正在输入标题的临时节点的放弃函数；点别处、按 Esc、再开一个新节点时都要先收掉它。 */
  private cancelTemporary: (() => void) | null = null;
  /** 上一次画出去的内容签名：父组件每次重渲染都会传新的 model 对象，内容没变就不要重画。 */
  private signature = "";

  constructor() {
    super();
    this.model = null;
    this.editable = false;
    this.categoryOf = () => "";
  }

  protected createRenderRoot(): HTMLElement {
    return this;
  }

  protected render() {
    return html`<div class="taskfold-project__mind" tabindex="0" role="application" aria-label=${t("taskfoldProject.graphMindLabel")}></div>`;
  }

  private emit(name: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true }));
  }

  private fail(error: unknown): void {
    this.emit("graph-error", { error });
  }

  private size(): [number, number] {
    return this.lod === "far" ? FAR_SIZE : NEAR_SIZE;
  }

  private nodeStyle(node: MindNode): Record<string, unknown> {
    const [width, height] = this.size();
    return { size: [width, height], dx: -width / 2, dy: -height / 2, innerHTML: this.cardElement(node) };
  }

  private cardElement(node: MindNode): HTMLElement {
    const card = div(`${CARD} ${CARD}--${node.kind}`);
    card.dataset.id = node.id;
    if (node.id === this.selectedId) card.classList.add("tf-is-selected");
    if (node.kind === "more") {
      card.append(div(`${CARD}__title`, node.title));
      return card;
    }
    const head = div(`${CARD}__head`);
    const dot = div(`${CARD}__dot tf-cat-${node.status ? this.categoryOf(node.status) || "unknown" : "none"}`, undefined, "span");
    head.append(dot, div(`${CARD}__id`, node.displayId ?? "", "span"));
    if (node.priority && node.priority !== "normal") head.append(div(`${CARD}__priority`, node.priority, "span"));
    const foot = div(`${CARD}__foot`);
    if (node.statusLabel) foot.append(div(`${CARD}__chip`, node.statusLabel, "span"));
    if (node.progress && node.progress.total > 0) {
      const bar = div(`${CARD}__bar`);
      bar.style.setProperty("--tf-progress", `${Math.round((node.progress.done / node.progress.total) * 100)}%`);
      foot.append(bar, div(`${CARD}__count`, `${node.progress.done}/${node.progress.total}`, "span"));
    }
    card.append(head, div(`${CARD}__title`, node.title), foot);
    if (node.childCount > 0) {
      const fold = div(`${CARD}__fold`, node.collapsed ? "+" : "−", "button");
      fold.setAttribute("type", "button");
      fold.setAttribute("aria-label", t("taskfoldProject.graphToggleBranch"));
      fold.addEventListener("click", (event) => {
        event.stopPropagation();
        this.toggleBranch(node.id);
      });
      card.append(fold);
    }
    return card;
  }

  private toggleBranch(id: string): void {
    if (this.toggled.has(id)) this.toggled.delete(id);
    else this.toggled.add(id);
    this.requestUpdate();
  }

  protected updated(): void {
    const host = this.querySelector<HTMLElement>(".taskfold-project__mind");
    if (!host || !this.model) return;
    const tree = buildMindTree(this.model, {
      expandedMore: this.expandedMore,
      toggled: this.toggled,
      isDone: (status) => this.categoryOf(status) === "completed",
      moreLabel: (count) => t("taskfoldProject.graphMore", { count: String(count) }),
    });
    const signature = JSON.stringify([tree, this.editable]);
    if (signature === this.signature) return;
    this.signature = signature;
    this.nodes = new Map(tree.nodes.map((node) => [node.id, node]));
    this.parentOf = new Map(tree.edges.map((edge) => [edge.target, edge.source]));
    const data = {
      nodes: tree.nodes.map((node) => ({
        id: node.id,
        type: "html",
        children: node.childIds,
        data: { kind: node.kind, cardId: node.cardId, moreOf: node.moreOf },
        style: this.nodeStyle(node),
      })),
      edges: tree.edges,
    };
    if (this.graph) {
      const graph = this.graph;
      graph.setData(data);
      void this.keepView(async () => { await graph.render(); }).catch((error: unknown) => this.fail(error));
      return;
    }
    this.mount(host, data);
  }

  private mount(host: HTMLElement, data: ConstructorParameters<typeof Graph>[0]["data"]): void {
    const graph = new Graph({
      container: host,
      autoResize: true,
      padding: 24,
      animation: false,
      zoomRange: [0.1, 2],
      data,
      edge: { type: "cubic-horizontal", style: { stroke: "#8a96a3", lineWidth: 1.5 } },
      layout: {
        type: "mindmap",
        direction: "LR",
        getWidth: () => this.size()[0],
        getHeight: () => this.size()[1],
        getVGap: () => (this.lod === "far" ? 4 : 10),
        getHGap: () => 50,
      },
      behaviors: [
        "drag-canvas",
        "zoom-canvas",
        ...(this.editable
          ? [{ type: "drag-element", dropEffect: "none", enable: (event: { target: { id: string } }) => Boolean(this.nodes.get(event.target.id)?.cardId) }]
          : []),
      ],
    });
    this.graph = graph;
    graph.on<IElementEvent>(NodeEvent.CLICK, (event) => this.onClick(event.target.id));
    graph.on<IElementEvent>(NodeEvent.DBLCLICK, (event) => {
      if (this.nodes.get(event.target.id)?.cardId) this.emit("graph-open", { id: event.target.id });
    });
    let dragging = "";
    graph.on<IElementDragEvent>(NodeEvent.DRAG_START, (event) => { dragging = event.target.id; });
    graph.on<IElementDragEvent>(NodeEvent.DRAG_END, (event) => {
      // HTML 节点不会触发 G6 的 node:drop：按指针位置自己找落点下的卡片
      const source = dragging;
      dragging = "";
      const client = (event as unknown as { client?: { x: number; y: number } }).client;
      if (source && client) {
        const target = document.elementsFromPoint(client.x, client.y)
          .map((element) => element.closest<HTMLElement>(`.${CARD}[data-id]`)?.dataset.id)
          .find((id) => id && id !== source);
        if (target) this.emit("graph-drop", { source, target });
      }
      void graph.layout().catch((error: unknown) => this.fail(error));
    });
    host.addEventListener("keydown", (event) => this.onKey(event));
    // 首屏：远档单行文字，缩放到可读的 INITIAL_ZOOM，根节点靠左居中；不对全图 fit（几十张卡 fit 后文字不可读）。
    // 缩放监听必须等首轮渲染结束再挂：G6 在渲染途中就会触发 AFTER_TRANSFORM，此时 getZoom 还取不到视口，
    // 回调里抛异常会打断 G6 自己的异步渲染链。
    void graph.render().then(async () => {
      await this.setLod("far");
      await graph.zoomTo(INITIAL_ZOOM, false);
      await graph.focusElement(ROOT_ID, false);
      await graph.translateBy([-host.clientWidth * 0.3, 0], false);
      graph.on(GraphEvent.AFTER_TRANSFORM, () => {
        const next: Lod = graph.getZoom() < FAR_BELOW_ZOOM ? "far" : "near";
        if (next !== this.lod) void this.setLod(next).catch((error: unknown) => this.fail(error));
      });
    }).catch((error: unknown) => this.fail(error));
  }

  /** 重排 / 重画前后保持根节点在屏幕上的位置，避免新增、折叠时整张图跳走。 */
  private async keepView(work: () => Promise<void>): Promise<void> {
    const graph = this.graph;
    if (!graph) return;
    const anchor = () => {
      try {
        return graph.getViewportByCanvas(graph.getElementPosition(ROOT_ID) as [number, number]);
      } catch {
        return null;
      }
    };
    const before = anchor();
    await work();
    const after = anchor();
    if (before && after) await graph.translateBy([before[0] - after[0], before[1] - after[1]], false);
  }

  private async setLod(lod: Lod): Promise<void> {
    const graph = this.graph;
    if (!graph) return;
    this.lod = lod;
    this.querySelector(".taskfold-project__mind")?.classList.toggle("tf-lod-far", lod === "far");
    graph.updateNodeData([...this.nodes.values()].map((node) => ({ id: node.id, style: this.nodeStyle(node) })));
    await this.keepView(async () => {
      await graph.layout();
      await graph.draw();
    });
  }

  private onClick(id: string): void {
    this.cancelTemporary?.();
    const node = this.nodes.get(id);
    if (!node) return;
    if (node.kind === "more" && node.moreOf) {
      this.expandedMore.add(node.moreOf);
      this.requestUpdate();
      return;
    }
    this.selectedId = id;
    this.querySelectorAll(`.${CARD}.tf-is-selected`).forEach((element) => element.classList.remove("tf-is-selected"));
    this.querySelector(`.${CARD}[data-id="${CSS.escape(id)}"]`)?.classList.add("tf-is-selected");
    this.emit("graph-select", { id });
  }

  private onKey(event: KeyboardEvent): void {
    if ((event.target as HTMLElement).tagName === "INPUT" || !this.editable) return;
    const node = this.nodes.get(this.selectedId);
    if (!node) return;
    if (event.key === "Tab" && node.kind !== "card" && node.kind !== "more") {
      event.preventDefault();
      void this.addTemporary(node.id);
    } else if (event.key === "Enter" && (node.kind === "card" || node.kind === "requirement")) {
      event.preventDefault();
      const parent = this.parentOf.get(node.id);
      if (parent) void this.addTemporary(parent);
    } else if (event.key === "Delete" && node.cardId) {
      event.preventDefault();
      this.emit("graph-delete", { ids: [node.cardId] });
    }
  }

  /** 在 parentId 下放一个临时节点，里面是标题输入框：回车才真正新建卡片，Esc 或空标题放弃。 */
  private async addTemporary(parentId: string): Promise<void> {
    const graph = this.graph;
    if (!graph) return;
    this.cancelTemporary?.();
    const id = `temporary:${Date.now()}`;
    const edgeId = `${parentId}>${id}`;
    const card = div(`${CARD} ${CARD}--card ${CARD}--new`);
    const input = document.createElement("input");
    input.className = `${CARD}__input`;
    input.placeholder = t("taskfoldProject.graphNewCardPlaceholder");
    input.setAttribute("aria-label", t("taskfoldProject.graphNewCardPlaceholder"));
    card.append(input);
    let finished = false;
    const finish = (title: string) => {
      if (finished) return;
      finished = true;
      this.cancelTemporary = null;
      graph.removeEdgeData([edgeId]);
      graph.removeNodeData([id]);
      void this.keepView(async () => { await graph.layout(); await graph.draw(); }).catch((error: unknown) => this.fail(error));
      if (title.trim()) this.emit("graph-create", { parentId, title: title.trim() });
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") finish(input.value);
      else if (event.key === "Escape") finish("");
      event.stopPropagation();
    });
    this.cancelTemporary = () => finish("");
    const [width, height] = this.size();
    graph.addNodeData([{ id, type: "html", data: { kind: "card" }, style: { size: [width, height], dx: -width / 2, dy: -height / 2, innerHTML: card } }]);
    graph.addEdgeData([{ id: edgeId, source: parentId, target: id }]);
    try {
      await this.keepView(async () => {
        await graph.layout();
        await graph.draw();
      });
      input.focus();
    } catch (error) {
      this.fail(error);
    }
  }

  disconnectedCallback(): void {
    this.graph?.destroy();
    this.graph = null;
    super.disconnectedCallback();
  }

  fit(): void { void this.graph?.fitView(); }
  zoomBy(ratio: number): void { void this.graph?.zoomBy(ratio); }
  focusNode(id: string): void { void this.graph?.focusElement(id); }
}

if (!customElements.get("taskfold-graph-mind-canvas")) {
  customElements.define("taskfold-graph-mind-canvas", TaskfoldGraphMindCanvas);
}
