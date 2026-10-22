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
/** 分支配色（按根下第几个分组循环取色），连线和卡片左侧色条共用。 */
const BRANCH_COLORS = ["#2f80ed", "#27ae60", "#f2994a", "#bb6bd9", "#eb5757", "#00a3a3", "#a38f00", "#e056a0"];
const branchColor = (branch: number): string | undefined => (branch >= 0 ? BRANCH_COLORS[branch % BRANCH_COLORS.length] : undefined);

type Lod = "near" | "far";

/** 根下的分组按「可见行数」贪心分到左右两侧，让两边高度尽量接近（顺序保持）。 */
function balanceSides(nodes: readonly MindNode[]): Map<string, "left" | "right"> {
  const rows = new Map<number, number>();
  for (const node of nodes) if (node.branch >= 0 && node.childIds.length === 0) rows.set(node.branch, (rows.get(node.branch) ?? 0) + 1);
  const sides = new Map<string, "left" | "right">();
  let right = 0;
  let left = 0;
  for (const group of nodes.filter((node) => node.depth === 1)) {
    const weight = Math.max(1, rows.get(group.branch) ?? 1);
    if (right <= left) { sides.set(group.id, "right"); right += weight; } else { sides.set(group.id, "left"); left += weight; }
  }
  return sides;
}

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
    level: { attribute: false },
  };

  declare model: GraphModel | null;
  declare editable: boolean;
  /** 状态 id → 状态类别（unstarted / started / completed / cancelled），用来给状态点着色、算进度。 */
  declare categoryOf: (status: string) => string;
  /** 「展开到几级」：0 = 默认规则，1～3 = 到第几级，Infinity = 全部。由父组件持有，键盘 Alt+数字会通过 graph-level 事件请它改。 */
  declare level: number;
  private appliedLevel = 0;
  private pendingFit = false;
  /** 新建卡片后要选中并滚入视野的节点：记下建之前已有的节点 id，新节点出现（标题、父节点相同）就选它。 */
  private pendingReveal: { parentId: string; title: string; known: Set<string> } | null = null;
  private dropTargetId = "";
  private graph: Graph | null = null;
  private lod: Lod = "near";
  private selectedId = "";
  private readonly expandedMore = new Set<string>();
  private readonly toggled = new Set<string>();
  private parentOf = new Map<string, string>();
  private nodes = new Map<string, MindNode>();
  /** 正在输入标题的临时节点的放弃函数；点别处、按 Esc、再开一个新节点时都要先收掉它。 */
  private cancelTemporary: (() => void) | null = null;
  /** 「展开到 N 级」；undefined = 默认规则。 */
  private levelLimit: number | undefined;
  /** 根下每个分组画在左边还是右边（两侧均衡布局）。 */
  private sideOf = new Map<string, "left" | "right">();
  /** 上一次画出去的内容签名：父组件每次重渲染都会传新的 model 对象，内容没变就不要重画。 */
  private signature = "";

  constructor() {
    super();
    this.model = null;
    this.editable = false;
    this.categoryOf = () => "";
    this.level = 0;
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
    const color = branchColor(node.branch);
    if (color) card.style.setProperty("--tf-branch", color);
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
    if (this.level !== this.appliedLevel) this.applyLevel(this.level);
    const tree = buildMindTree(this.model, {
      expandedMore: this.expandedMore,
      toggled: this.toggled,
      levelLimit: this.levelLimit,
      isDone: (status) => this.categoryOf(status) === "completed",
      moreLabel: (count) => t("taskfoldProject.graphMore", { count: String(count) }),
    });
    const signature = JSON.stringify([tree, this.editable]);
    if (signature === this.signature) return;
    this.signature = signature;
    this.nodes = new Map(tree.nodes.map((node) => [node.id, node]));
    this.parentOf = new Map(tree.edges.map((edge) => [edge.target, edge.source]));
    this.sideOf = balanceSides(tree.nodes);
    const data = {
      nodes: tree.nodes.map((node) => ({
        id: node.id,
        type: "html",
        children: node.childIds,
        data: { kind: node.kind, cardId: node.cardId, moreOf: node.moreOf },
        style: this.nodeStyle(node),
      })),
      edges: tree.edges.map((edge) => ({ ...edge, style: { stroke: branchColor(this.nodes.get(edge.target)?.branch ?? -1) ?? "#8a96a3" } })),
    };
    if (this.graph) {
      const graph = this.graph;
      graph.setData(data);
      if (this.pendingFit) {
        this.pendingFit = false;
        void graph.render().then(() => this.fitReadable()).catch((error: unknown) => this.fail(error));
        return;
      }
      void this.keepView(async () => { await graph.render(); }).then(() => this.revealCreated()).catch((error: unknown) => this.fail(error));
      return;
    }
    this.pendingFit = false;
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
        direction: "H",
        getSide: (child: { id: string }) => this.sideOf.get(child.id) ?? "right",
        getWidth: () => this.size()[0],
        getHeight: () => this.size()[1],
        getVGap: () => (this.lod === "far" ? 4 : 10),
        getHGap: () => 50,
      },
      behaviors: [
        "drag-canvas",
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
    graph.on<IElementDragEvent>(NodeEvent.DRAG, (event) => {
      const client = (event as unknown as { client?: { x: number; y: number } }).client;
      this.markDropTarget(client ? this.nodeUnder(client.x, client.y, dragging) : "");
    });
    graph.on<IElementDragEvent>(NodeEvent.DRAG_END, (event) => {
      // HTML 节点不会触发 G6 的 node:drop：按指针位置自己找落点下的卡片
      const source = dragging;
      dragging = "";
      const client = (event as unknown as { client?: { x: number; y: number } }).client;
      this.markDropTarget("");
      if (source && client) {
        const target = this.nodeUnder(client.x, client.y, source);
        if (target) this.emit("graph-drop", { source, target });
      }
      void graph.layout().catch((error: unknown) => this.fail(error));
    });
    host.addEventListener("keydown", (event) => this.onKey(event));
    // 通行的导图手势：滚轮 = 平移，Ctrl / ⌘ + 滚轮（含触控板捏合）= 以指针为中心缩放。
    // G6 自带的 scroll-canvas 只监听底层 canvas，节点是叠在上面的 HTML 层，滚轮落在节点上会被吞掉，所以自己接。
    host.addEventListener("wheel", (event) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const box = host.getBoundingClientRect();
        void graph.zoomBy(Math.exp(-event.deltaY * 0.0015), false, [event.clientX - box.left, event.clientY - box.top])
          .catch((error: unknown) => this.fail(error));
      } else {
        void graph.translateBy([-event.deltaX, -event.deltaY], false).catch((error: unknown) => this.fail(error));
      }
    }, { passive: false });
    // 首屏：远档单行文字，缩放到可读的 INITIAL_ZOOM，根节点靠左居中；不对全图 fit（几十张卡 fit 后文字不可读）。
    // 缩放监听必须等首轮渲染结束再挂：G6 在渲染途中就会触发 AFTER_TRANSFORM，此时 getZoom 还取不到视口，
    // 回调里抛异常会打断 G6 自己的异步渲染链。
    void graph.render().then(async () => {
      await this.setLod("far");
      await this.home();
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

  /** 指针（屏幕坐标）下面的卡片节点 id，排除正在拖的那个。 */
  private nodeUnder(x: number, y: number, exclude: string): string {
    for (const element of document.elementsFromPoint(x, y)) {
      const id = element.closest<HTMLElement>(`.${CARD}[data-id]`)?.dataset.id;
      if (id && id !== exclude) return id;
    }
    return "";
  }

  private markDropTarget(id: string): void {
    if (id === this.dropTargetId) return;
    this.querySelector(`.${CARD}.tf-is-drop-target`)?.classList.remove("tf-is-drop-target");
    this.dropTargetId = id;
    if (id) this.querySelector(`.${CARD}[data-id="${CSS.escape(id)}"]`)?.classList.add("tf-is-drop-target");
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
    this.selectNode(id);
    this.emit("graph-select", { id });
  }

  /** 输入框收掉之后把键盘焦点还给画布，否则接着按 Enter / F2 / 方向键没人接。 */
  private focusCanvas(): void {
    this.querySelector<HTMLElement>(".taskfold-project__mind")?.focus({ preventScroll: true });
  }

  private selectNode(id: string): void {
    this.selectedId = id;
    this.querySelectorAll(`.${CARD}.tf-is-selected`).forEach((element) => element.classList.remove("tf-is-selected"));
    if (id) this.querySelector(`.${CARD}[data-id="${CSS.escape(id)}"]`)?.classList.add("tf-is-selected");
  }

  private onKey(event: KeyboardEvent): void {
    if ((event.target as HTMLElement).tagName === "INPUT" || !this.editable) return;
    const digit = /^Digit([0-3])$/.exec(event.code)?.[1];
    if (event.altKey && digit !== undefined) {
      event.preventDefault();
      this.setLevel(digit === "0" ? Infinity : Number(digit));
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === "0") {
      event.preventDefault();
      void this.home().catch((error: unknown) => this.fail(error));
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
    } else if (event.key === "F2" && node.cardId && (node.kind === "card" || node.kind === "requirement")) {
      event.preventDefault();
      this.renameInline(node);
    } else if (event.key === "Tab" && node.kind !== "card" && node.kind !== "more") {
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

  private sideOfNode(node: MindNode): "left" | "right" {
    let current: MindNode | undefined = node;
    while (current && current.depth > 1) current = current.parentId ? this.nodes.get(current.parentId) : undefined;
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
      if (node.depth === 1) siblings = siblings.filter((id) => this.sideOf.get(id) === this.sideOf.get(node.id));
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
    const host = this.querySelector<HTMLElement>(".taskfold-project__mind");
    const element = this.querySelector<HTMLElement>(`.${CARD}[data-id="${CSS.escape(id)}"]`);
    if (!host || !element || !this.graph) return;
    const box = host.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    const margin = 32;
    if (rect.left < box.left + margin || rect.right > box.right - margin || rect.top < box.top + margin || rect.bottom > box.bottom - margin) {
      void this.graph.focusElement(id, false).catch((error: unknown) => this.fail(error));
    }
  }

  /** F2：把卡片标题换成输入框，回车保存（交给宿主改卡），Esc 放弃。 */
  private renameInline(node: MindNode): void {
    const title = this.querySelector<HTMLElement>(`.${CARD}[data-id="${CSS.escape(node.id)}"] .${CARD}__title`);
    if (!title || !node.cardId) return;
    const cardId = node.cardId;
    const input = document.createElement("input");
    input.className = `${CARD}__input`;
    input.value = node.title;
    input.setAttribute("aria-label", t("taskfoldProject.graphRenameLabel"));
    const restore = () => { title.textContent = node.title; this.focusCanvas(); };
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      const next = input.value.trim();
      if (save && next && next !== node.title) {
        title.textContent = next;
        this.emit("graph-rename", { id: cardId, title: next });
        this.focusCanvas();
      } else restore();
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") finish(true);
      else if (event.key === "Escape") finish(false);
      event.stopPropagation();
    });
    input.addEventListener("blur", () => finish(true));
    title.textContent = "";
    title.append(input);
    input.focus();
    input.select();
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
      this.focusCanvas();
      if (title.trim()) {
        this.pendingReveal = { parentId, title: title.trim(), known: new Set(this.nodes.keys()) };
        this.emit("graph-create", { parentId, title: title.trim() });
      }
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

  private applyLevel(level: number): void {
    this.appliedLevel = level;
    this.levelLimit = level > 0 ? level : undefined;
    this.toggled.clear();
    this.expandedMore.clear();
    if (level === Infinity) for (const node of this.nodes.values()) if (node.kind === "group") this.expandedMore.add(node.id);
    this.pendingFit = true;
  }

  /** 请父组件把「展开到几级」改成 level（0 = 默认，Infinity = 全部）。 */
  setLevel(level: number): void {
    this.emit("graph-level", { level });
  }

  /** 新建卡片出现后选中它（它藏在折叠的父节点下就先展开父节点），连续按 Enter / Tab 可以接着建。 */
  private revealCreated(): void {
    const pending = this.pendingReveal;
    if (!pending) return;
    const created = [...this.nodes.values()].find((node) => !pending.known.has(node.id) && node.title === pending.title && node.parentId === pending.parentId);
    if (created) {
      this.pendingReveal = null;
      this.selectNode(created.id);
      this.emit("graph-select", { id: created.id });
      this.reveal(created.id);
      this.focusCanvas();
      return;
    }
    const parent = this.nodes.get(pending.parentId);
    if (parent?.collapsed && parent.childCount > 0) this.toggleBranch(parent.id);
    else if (parent && this.nodes.has(`${parent.id}:more`)) {
      this.expandedMore.add(parent.id);
      this.requestUpdate();
    } else this.pendingReveal = null;
  }

  /** 适配到可读的缩放：内容小就放大一点（最多 1.1），内容很大也不缩到 0.6 以下，再把根节点放到中间。 */
  private async fitReadable(): Promise<void> {
    const graph = this.graph;
    if (!graph) return;
    await graph.fitView({}, false);
    await graph.zoomTo(Math.min(1.1, Math.max(0.6, graph.getZoom())), false);
    await graph.focusElement(ROOT_ID, false);
  }

  /** 回到首屏视角：可读缩放，根节点靠左居中。 */
  async home(): Promise<void> {
    const graph = this.graph;
    const host = this.querySelector<HTMLElement>(".taskfold-project__mind");
    if (!graph || !host) return;
    await graph.zoomTo(INITIAL_ZOOM, false);
    await graph.focusElement(ROOT_ID, false);
  }

  fit(): void { void this.fitReadable().catch((error: unknown) => this.fail(error)); }
  zoomBy(ratio: number): void { void this.graph?.zoomBy(ratio); }
  focusNode(id: string): void { void this.graph?.focusElement(id); }
}

if (!customElements.get("taskfold-graph-mind-canvas")) {
  customElements.define("taskfold-graph-mind-canvas", TaskfoldGraphMindCanvas);
}
