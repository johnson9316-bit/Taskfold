export type ViewportState = {
  tx: number;
  ty: number;
  scale: number;
};

export type ViewportSize = {
  width: number;
  height: number;
};

export type ViewportBounds = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

export type ZoomLimits = {
  minZoom?: number;
  maxZoom?: number;
};

export type FitBoundsOptions = ZoomLimits & {
  padding?: number;
};

const DEFAULT_WIDTH = 800;
const DEFAULT_HEIGHT = 520;
const DEFAULT_MIN_ZOOM = 0.1;
const DEFAULT_MAX_ZOOM = 2;

export function viewportSizeOf(element: HTMLElement | null | undefined): ViewportSize {
  const width = element?.clientWidth ?? 0;
  const height = element?.clientHeight ?? 0;
  return {
    width: width > 0 ? width : DEFAULT_WIDTH,
    height: height > 0 ? height : DEFAULT_HEIGHT,
  };
}

function normalizeSize(size: ViewportSize): ViewportSize {
  return {
    width: size.width > 0 ? size.width : DEFAULT_WIDTH,
    height: size.height > 0 ? size.height : DEFAULT_HEIGHT,
  };
}

export function clampScale(scale: number, limits: ZoomLimits = {}): number {
  const minZoom = limits.minZoom ?? DEFAULT_MIN_ZOOM;
  const maxZoom = limits.maxZoom ?? DEFAULT_MAX_ZOOM;
  if (!Number.isFinite(scale) || scale <= 0) return minZoom;
  return Math.min(maxZoom, Math.max(minZoom, scale));
}

export function applyViewportTransform(stage: HTMLElement, state: ViewportState): void {
  stage.style.setProperty("--tf-tx", `${state.tx}px`);
  stage.style.setProperty("--tf-ty", `${state.ty}px`);
  stage.style.setProperty("--tf-scale", String(state.scale));
}

export function zoomTo(
  state: ViewportState,
  viewportSize: ViewportSize,
  nextScale: number,
  anchor?: { x: number; y: number },
  limits: ZoomLimits = {},
): ViewportState {
  const size = normalizeSize(viewportSize);
  const ax = anchor?.x ?? size.width / 2;
  const ay = anchor?.y ?? size.height / 2;
  const currentScale = state.scale > 0 && Number.isFinite(state.scale) ? state.scale : 1;
  const clamped = clampScale(nextScale, limits);
  const worldX = (ax - state.tx) / currentScale;
  const worldY = (ay - state.ty) / currentScale;
  return {
    tx: ax - worldX * clamped,
    ty: ay - worldY * clamped,
    scale: clamped,
  };
}

export function zoomBy(
  state: ViewportState,
  viewportSize: ViewportSize,
  ratio: number,
  anchor?: { x: number; y: number },
  limits: ZoomLimits = {},
): ViewportState {
  if (!Number.isFinite(ratio) || ratio <= 0) return state;
  return zoomTo(state, viewportSize, state.scale * ratio, anchor, limits);
}

export function focusPoint(
  worldPoint: { x: number; y: number },
  viewportSize: ViewportSize,
  scale: number,
): ViewportState {
  const size = normalizeSize(viewportSize);
  const safeScale = scale > 0 && Number.isFinite(scale) ? scale : 1;
  return {
    tx: size.width / 2 - worldPoint.x * safeScale,
    ty: size.height / 2 - worldPoint.y * safeScale,
    scale: safeScale,
  };
}

export function fitBounds(
  bounds: ViewportBounds,
  viewportSize: ViewportSize,
  options: FitBoundsOptions = {},
): ViewportState {
  const size = normalizeSize(viewportSize);
  const padding = options.padding ?? 24;
  const spanX = bounds.maxX - bounds.minX;
  const spanY = bounds.maxY - bounds.minY;
  if (!Number.isFinite(spanX) || !Number.isFinite(spanY) || spanX <= 0 || spanY <= 0) {
    const scale = clampScale(1, options);
    if (Number.isFinite(bounds.minX) && Number.isFinite(bounds.minY)) {
      return focusPoint({ x: bounds.minX, y: bounds.minY }, size, scale);
    }
    return { tx: 0, ty: 0, scale };
  }
  const availW = Math.max(1, size.width - padding * 2);
  const availH = Math.max(1, size.height - padding * 2);
  const scale = clampScale(Math.min(availW / spanX, availH / spanY), options);
  return focusPoint(
    { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 },
    size,
    scale,
  );
}

export type AttachViewportOptions = {
  container: HTMLElement;
  getState: () => ViewportState;
  setState: (next: ViewportState, source: "wheel" | "zoom" | "pan") => void;
  limits?: ZoomLimits;
  /** 返回 true 时跳过背景拖动画布，把指针交给节点交互（点击 / 拖拽）。 */
  ignoreTarget?: (target: EventTarget | null) => boolean;
};

/**
 * 绑定画布交互：
 * - `Ctrl / Meta + 滚轮` 以指针为中心缩放，普通滚轮平移；
 * - 背景指针拖拽平移，忽略命中的交互节点。
 */
export function attachViewportInteractions(options: AttachViewportOptions): () => void {
  const { container, getState, setState, limits, ignoreTarget } = options;

  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const state = getState();
    if (event.ctrlKey || event.metaKey) {
      const box = container.getBoundingClientRect();
      const anchor = { x: event.clientX - box.left, y: event.clientY - box.top };
      const next = zoomBy(state, viewportSizeOf(container), Math.exp(-event.deltaY * 0.0015), anchor, limits);
      setState(next, "zoom");
    } else {
      setState(
        { tx: state.tx - event.deltaX, ty: state.ty - event.deltaY, scale: state.scale },
        "wheel",
      );
    }
  };

  let panning = false;
  let lastX = 0;
  let lastY = 0;

  const onPointerMove = (event: PointerEvent): void => {
    if (!panning) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    if (dx === 0 && dy === 0) return;
    const state = getState();
    setState({ tx: state.tx + dx, ty: state.ty + dy, scale: state.scale }, "pan");
  };

  const stopPan = (): void => {
    if (!panning) return;
    panning = false;
    container.classList.remove("tf-is-panning");
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", stopPan);
    window.removeEventListener("pointercancel", stopPan);
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || ignoreTarget?.(event.target)) return;
    panning = true;
    lastX = event.clientX;
    lastY = event.clientY;
    container.classList.add("tf-is-panning");
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stopPan);
    window.addEventListener("pointercancel", stopPan);
  };

  container.addEventListener("wheel", onWheel, { passive: false });
  container.addEventListener("pointerdown", onPointerDown);

  return () => {
    stopPan();
    container.removeEventListener("wheel", onWheel);
    container.removeEventListener("pointerdown", onPointerDown);
  };
}
