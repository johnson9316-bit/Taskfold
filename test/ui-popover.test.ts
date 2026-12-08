// @vitest-environment jsdom
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachPopoverDismissal, popoverDismiss } from "../packages/ui/src/lib/popover.ts";

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function pointerDownEvent(target: EventTarget): Event {
  const ctor = typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
  const event = new ctor("pointerdown", { bubbles: true, cancelable: true, composed: true });
  target.dispatchEvent(event);
  return event;
}

describe("attachPopoverDismissal", () => {
  it("dismisses on Escape while open and stops propagation to parent overlays", () => {
    const container = document.createElement("div");
    const outer = document.createElement("div");
    outer.append(container);
    document.body.append(outer);

    const onOuterKeydown = vi.fn();
    outer.addEventListener("keydown", onOuterKeydown);

    const onDismiss = vi.fn();
    const handle = attachPopoverDismissal(container, { isOpen: true, onDismiss });
    cleanups.push(() => handle.dispose());

    // IME composing Escape must be ignored.
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }),
    );
    expect(onDismiss).not.toHaveBeenCalled();

    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    container.dispatchEvent(esc);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith("escape", esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(onOuterKeydown).not.toHaveBeenCalled();
  });

  it("dismisses on outside pointerdown but ignores clicks inside the container or extra targets", () => {
    const trigger = document.createElement("button");
    const container = document.createElement("div");
    const item = document.createElement("button");
    container.append(item);
    const outside = document.createElement("button");
    document.body.append(trigger, container, outside);

    const onDismiss = vi.fn();
    const handle = attachPopoverDismissal(container, {
      isOpen: true,
      onDismiss,
      contains: (target) => target === trigger,
    });
    cleanups.push(() => handle.dispose());

    pointerDownEvent(item);
    pointerDownEvent(container);
    pointerDownEvent(trigger);
    expect(onDismiss).not.toHaveBeenCalled();

    pointerDownEvent(outside);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss.mock.calls[0]?.[0]).toBe("outside-pointer");
  });

  it("keeps popover open on internal focus transfer and closes when focus leaves container", () => {
    const container = document.createElement("div");
    const input = document.createElement("input");
    const menuItem = document.createElement("button");
    const outside = document.createElement("button");
    container.append(input, menuItem);
    document.body.append(container, outside);

    const onDismiss = vi.fn();
    const handle = attachPopoverDismissal(container, { isOpen: true, onDismiss });
    cleanups.push(() => handle.dispose());

    // Internal focus transfer (input -> menuItem) must NOT dismiss.
    input.focus();
    input.dispatchEvent(
      new FocusEvent("focusout", { bubbles: true, relatedTarget: menuItem }),
    );
    expect(onDismiss).not.toHaveBeenCalled();

    // Pointerdown on non-focusable region inside container followed by focusout(null) must NOT dismiss.
    pointerDownEvent(container);
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
    expect(onDismiss).not.toHaveBeenCalled();

    // Focus moving outside container MUST dismiss.
    menuItem.dispatchEvent(
      new FocusEvent("focusout", { bubbles: true, relatedTarget: outside }),
    );
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss.mock.calls[0]?.[0]).toBe("focusout");
  });

  it("detaches listeners when closed or disposed without memory leaks", () => {
    const addSpy = vi.spyOn(document, "addEventListener");
    const removeSpy = vi.spyOn(document, "removeEventListener");

    const container = document.createElement("div");
    const outside = document.createElement("button");
    document.body.append(container, outside);

    const onDismiss = vi.fn();
    const handle = attachPopoverDismissal(container, { isOpen: false, onDismiss });

    // Closed at mount: zero document listeners attached.
    expect(addSpy).not.toHaveBeenCalled();

    handle.update({ isOpen: true, onDismiss });
    expect(addSpy).toHaveBeenCalledWith("pointerdown", expect.any(Function), true);
    expect(addSpy).toHaveBeenCalledWith("keydown", expect.any(Function), true);

    // Closing detaches document listeners.
    handle.update({ isOpen: false, onDismiss });
    expect(removeSpy).toHaveBeenCalledWith("pointerdown", expect.any(Function), true);
    expect(removeSpy).toHaveBeenCalledWith("keydown", expect.any(Function), true);

    pointerDownEvent(outside);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(onDismiss).not.toHaveBeenCalled();

    // Re-open then dispose: listeners are fully removed and later events do nothing.
    handle.update({ isOpen: true, onDismiss });
    handle.dispose();
    pointerDownEvent(outside);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    container.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: outside }));
    expect(onDismiss).not.toHaveBeenCalled();
  });
});

describe("popoverDismiss Lit directive", () => {
  it("tracks open state across Lit re-renders and cleans up when unmounted", () => {
    const removeSpy = vi.spyOn(document, "removeEventListener");
    const host = document.createElement("div");
    const outside = document.createElement("button");
    document.body.append(host, outside);

    let open = true;
    const onDismiss = vi.fn(() => {
      open = false;
      draw();
    });

    const draw = (mounted = true) => {
      render(
        mounted
          ? html`
              <div class="menu" ${popoverDismiss(open, onDismiss)}>
                <button type="button">Item</button>
              </div>
            `
          : html``,
        host,
      );
    };

    draw(true);
    pointerDownEvent(outside);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(open).toBe(false);

    // Re-open and unmount: listeners are cleaned up on disconnect.
    open = true;
    draw(true);
    draw(false);
    expect(removeSpy).toHaveBeenCalledWith("pointerdown", expect.any(Function), true);
    expect(removeSpy).toHaveBeenCalledWith("keydown", expect.any(Function), true);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
