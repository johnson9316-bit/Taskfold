import { noChange } from "lit";
import { AsyncDirective, directive } from "lit/async-directive.js";
import { PartType, type DirectiveParameters, type ElementPart, type PartInfo } from "lit/directive.js";

export type PopoverDismissReason = "escape" | "outside-pointer" | "focusout";

export type PopoverDismissHandler = (reason: PopoverDismissReason, event: Event) => void;

export type PopoverDismissOptions = {
  /** Called when the popover should dismiss (Escape, outside pointerdown, or focus leaving). */
  onDismiss: PopoverDismissHandler;
  /**
   * Whether the popover is currently open. When `false`, document/container listeners are
   * detached. Defaults to `true` when omitted.
   */
  isOpen?: boolean | (() => boolean);
  /**
   * Optional predicate for extra nodes considered inside the popover (e.g., an external
   * trigger button or teleported floating panel).
   */
  contains?: (target: EventTarget | null, path?: readonly EventTarget[]) => boolean;
  /**
   * Stop propagation and prevent default on `Escape` when dismissing an open popover so
   * outer overlays (such as `<openclaw-modal-dialog>`) stay open. Defaults to `true`.
   */
  stopEscapePropagation?: boolean;
};

export type PopoverDismissHandle = {
  /** Update options and sync listener attachment with the latest `isOpen` state. */
  update: (nextOptions: PopoverDismissOptions) => void;
  /** Permanently detach all listeners and release internal timers. */
  dispose: () => void;
};

/**
 * Attach shared outside-click (`pointerdown`), `focusout` (`relatedTarget`), and `Escape`
 * dismissal listeners for a popover/dropdown container without leaking document listeners.
 */
export function attachPopoverDismissal(
  container: HTMLElement,
  options: PopoverDismissOptions,
): PopoverDismissHandle {
  const doc = container.ownerDocument ?? document;
  let currentOptions = options;
  let attached = false;
  let disposed = false;
  let pointerDownInside = false;
  let pointerResetTimer: ReturnType<typeof setTimeout> | undefined;

  const isOpen = (): boolean => {
    const flag = currentOptions.isOpen;
    if (typeof flag === "function") {
      return Boolean(flag());
    }
    return flag ?? true;
  };

  const clearPointerTimer = () => {
    if (pointerResetTimer !== undefined) {
      clearTimeout(pointerResetTimer);
      pointerResetTimer = undefined;
    }
  };

  const isInside = (target: EventTarget | null, path?: readonly EventTarget[]): boolean => {
    if (path?.includes(container)) {
      return true;
    }
    if (target instanceof Node && container.contains(target)) {
      return true;
    }
    if (currentOptions.contains?.(target, path)) {
      return true;
    }
    return false;
  };

  const onDocumentPointerDown = (event: PointerEvent) => {
    if (!isOpen()) {
      syncAttachment();
      return;
    }
    const path = typeof event.composedPath === "function" ? event.composedPath() : undefined;
    if (isInside(event.target, path)) {
      pointerDownInside = true;
      clearPointerTimer();
      pointerResetTimer = setTimeout(() => {
        pointerDownInside = false;
        pointerResetTimer = undefined;
      }, 0);
      return;
    }
    pointerDownInside = false;
    clearPointerTimer();
    currentOptions.onDismiss("outside-pointer", event);
  };

  const onDocumentKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.key !== "Escape") {
      return;
    }
    if (!isOpen()) {
      syncAttachment();
      return;
    }
    if (currentOptions.stopEscapePropagation !== false) {
      event.preventDefault();
      event.stopPropagation();
    }
    currentOptions.onDismiss("escape", event);
  };

  const onContainerFocusOut = (event: FocusEvent) => {
    if (!isOpen()) {
      syncAttachment();
      return;
    }
    const related = event.relatedTarget;
    if (related !== null && isInside(related)) {
      return;
    }
    if (related === null && pointerDownInside) {
      return;
    }
    currentOptions.onDismiss("focusout", event);
  };

  const attach = () => {
    if (attached || disposed) {
      return;
    }
    attached = true;
    doc.addEventListener("pointerdown", onDocumentPointerDown, true);
    doc.addEventListener("keydown", onDocumentKeyDown, true);
    container.addEventListener("focusout", onContainerFocusOut);
  };

  const detach = () => {
    if (!attached) {
      return;
    }
    attached = false;
    pointerDownInside = false;
    clearPointerTimer();
    doc.removeEventListener("pointerdown", onDocumentPointerDown, true);
    doc.removeEventListener("keydown", onDocumentKeyDown, true);
    container.removeEventListener("focusout", onContainerFocusOut);
  };

  const syncAttachment = () => {
    if (disposed) {
      detach();
      return;
    }
    if (isOpen()) {
      attach();
    } else {
      detach();
    }
  };

  syncAttachment();

  return {
    update(nextOptions: PopoverDismissOptions) {
      if (disposed) {
        return;
      }
      currentOptions = nextOptions;
      syncAttachment();
    },
    dispose() {
      disposed = true;
      detach();
    },
  };
}

type PopoverDirectiveArgs =
  | [options: PopoverDismissOptions]
  | [
      open: boolean,
      onDismiss: PopoverDismissHandler,
      extra?: Omit<PopoverDismissOptions, "isOpen" | "onDismiss">,
    ];

function normalizeDirectiveOptions(args: PopoverDirectiveArgs): PopoverDismissOptions {
  if (typeof args[0] === "object" && args[0] !== null) {
    return args[0];
  }
  const [open, onDismiss, extra] = args;
  return {
    ...extra,
    isOpen: open,
    onDismiss: onDismiss!,
  };
}

class PopoverDismissDirective extends AsyncDirective {
  private handle: PopoverDismissHandle | null = null;
  private element: HTMLElement | null = null;
  private lastOptions: PopoverDismissOptions | null = null;

  constructor(partInfo: PartInfo) {
    super(partInfo);
    if (partInfo.type !== PartType.ELEMENT) {
      throw new Error("popoverDismiss() must be used on an element.");
    }
  }

  render(..._args: PopoverDirectiveArgs) {
    return noChange;
  }

  override update(part: ElementPart, args: DirectiveParameters<this>) {
    const element = part.element as HTMLElement;
    const options = normalizeDirectiveOptions(args);
    this.lastOptions = options;
    if (this.element !== element) {
      this.handle?.dispose();
      this.element = element;
      this.handle = attachPopoverDismissal(element, options);
    } else if (!this.handle) {
      this.handle = attachPopoverDismissal(element, options);
    } else {
      this.handle.update(options);
    }
    return noChange;
  }

  override disconnected() {
    this.handle?.dispose();
    this.handle = null;
  }

  override reconnected() {
    if (this.element && this.lastOptions && !this.handle) {
      this.handle = attachPopoverDismissal(this.element, this.lastOptions);
    }
  }
}

const popoverDismissDirective = directive(PopoverDismissDirective);

/**
 * Lit element directive that binds {@link attachPopoverDismissal} to a popover container
 * and automatically disposes all listeners on element disconnect.
 */
export function popoverDismiss(options: PopoverDismissOptions): ReturnType<typeof popoverDismissDirective>;
export function popoverDismiss(
  open: boolean,
  onDismiss: PopoverDismissHandler,
  extra?: Omit<PopoverDismissOptions, "isOpen" | "onDismiss">,
): ReturnType<typeof popoverDismissDirective>;
export function popoverDismiss(...args: PopoverDirectiveArgs) {
  return popoverDismissDirective(...args);
}
