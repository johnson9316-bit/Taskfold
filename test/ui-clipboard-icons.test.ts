// @vitest-environment jsdom
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  copyTextToClipboard,
  copyTextToClipboardDetailed,
} from "../packages/ui/src/lib/clipboard.ts";
import {
  isTaskfoldIconName,
  renderIcon,
  renderWorkflowRouteIcon,
  type TaskfoldIconName,
  type WorkflowRouteIconId,
} from "../packages/ui/src/lib/icons.ts";

const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const originalExecCommandDescriptor = Object.getOwnPropertyDescriptor(document, "execCommand");

afterEach(() => {
  document.body.innerHTML = "";
  if (originalClipboardDescriptor) {
    Object.defineProperty(navigator, "clipboard", originalClipboardDescriptor);
  } else {
    Reflect.deleteProperty(navigator, "clipboard");
  }
  if (originalExecCommandDescriptor) {
    Object.defineProperty(document, "execCommand", originalExecCommandDescriptor);
  } else {
    Reflect.deleteProperty(document, "execCommand");
  }
  vi.restoreAllMocks();
});

describe("clipboard helpers", () => {
  it("copies text via navigator.clipboard.writeText when available", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    await expect(copyTextToClipboard("hello")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
  });

  it("falls back to offscreen textarea + execCommand when navigator.clipboard rejects or is unavailable", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("Clipboard permission denied");
    });
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    let capturedClassName = "";
    let capturedValue = "";
    const execCommand = vi.fn(() => {
      const textarea = document.querySelector("textarea");
      capturedClassName = textarea?.className ?? "";
      capturedValue = textarea?.value ?? "";
      return true;
    });
    Object.defineProperty(document, "execCommand", {
      value: execCommand,
      configurable: true,
    });

    const result = await copyTextToClipboardDetailed("fallback-text", {
      fallbackClassName: "taskfold-antigravity-clipboard-fallback",
    });
    expect(result).toEqual({ copied: true, method: "execCommand" });
    expect(capturedClassName).toBe("taskfold-antigravity-clipboard-fallback");
    expect(capturedValue).toBe("fallback-text");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("returns copied: false with clipboard error when both navigator.clipboard and execCommand fail", async () => {
    const permissionError = new Error("Clipboard permission denied");
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => Promise.reject(permissionError)) },
      configurable: true,
    });
    Object.defineProperty(document, "execCommand", {
      value: vi.fn(() => false),
      configurable: true,
    });

    const result = await copyTextToClipboardDetailed("text");
    expect(result.copied).toBe(false);
    expect(result.error).toBe(permissionError);
    expect(document.querySelector("textarea")).toBeNull();
  });
});

describe("inline SVG icons", () => {
  const ALL_ICONS: readonly TaskfoldIconName[] = [
    "globe",
    "plus",
    "minus",
    "settings",
    "edit",
    "refresh",
    "close",
    "more-vertical",
    "more-horizontal",
    "chevron-down",
    "chevron-right",
    "chevron-left",
    "arrow-left",
    "arrow-right",
    "arrow-up",
    "arrow-down",
    "fit",
    "check",
    "copy",
    "trash",
    "eye",
    "eye-off",
    "restore",
  ];

  const ALL_ROUTES: readonly WorkflowRouteIconId[] = [
    "init",
    "clear_goal",
    "foggy_goal",
    "bug_triage",
  ];

  it("renders all UI icons and route illustrations with zero inline styles or hardcoded colors", () => {
    const container = document.createElement("div");
    document.body.append(container);

    render(
      html`
        <div>
          ${ALL_ICONS.map((name) => renderIcon(name, { className: `icon-${name}`, size: 16 }))}
          ${renderIcon("edit", { ariaLabel: "Edit title" })}
          ${ALL_ROUTES.map((routeId) => renderWorkflowRouteIcon(routeId))}
        </div>
      `,
      container,
    );

    const svgs = [...container.querySelectorAll("svg")];
    expect(svgs).toHaveLength(ALL_ICONS.length + 1 + ALL_ROUTES.length);

    for (const icon of ALL_ICONS) {
      expect(isTaskfoldIconName(icon)).toBe(true);
      const el = container.querySelector(`svg.icon-${icon}`);
      expect(el).not.toBeNull();
      expect(el?.children.length).toBeGreaterThan(0);
    }

    const labelled = container.querySelector('svg[aria-label="Edit title"]');
    expect(labelled?.getAttribute("role")).toBe("img");
    expect(labelled?.hasAttribute("aria-hidden")).toBe(false);

    expect(container.querySelectorAll("[style]")).toHaveLength(0);
    const serialized = svgs.map((el) => el.outerHTML).join("\n");
    expect(serialized).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(serialized).not.toMatch(/\brgba?\s*\(/i);
  });
});
