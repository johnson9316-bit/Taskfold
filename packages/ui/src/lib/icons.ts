import { nothing, svg, type TemplateResult } from "lit";

export type TaskfoldIconName =
  | "globe"
  | "plus"
  | "minus"
  | "settings"
  | "edit"
  | "refresh"
  | "close"
  | "more-vertical"
  | "more-horizontal"
  | "chevron-down"
  | "chevron-right"
  | "chevron-left"
  | "arrow-left"
  | "arrow-right"
  | "arrow-up"
  | "arrow-down"
  | "fit"
  | "check"
  | "copy"
  | "trash"
  | "eye"
  | "eye-off"
  | "restore";

export type TaskfoldIconOptions = {
  /** Pixel width and height for the square icon (`16x16` viewBox). Defaults to `14`. */
  size?: number;
  /** Override the default SVG stroke width (`1.5`, or `1.4`/`1.8` per icon). */
  strokeWidth?: number;
  /** Optional CSS class name added to the `<svg>` element. */
  className?: string;
  /** Accessible label; when omitted, `aria-hidden="true"` is set instead. */
  ariaLabel?: string;
};

type IconEntry = {
  defaultStrokeWidth?: number;
  fillOnly?: boolean;
  render: () => TemplateResult;
};

const ICON_PATHS: Readonly<Record<TaskfoldIconName, IconEntry>> = {
  globe: {
    defaultStrokeWidth: 1.4,
    render: () => svg`
      <circle cx="8" cy="8" r="6.25"></circle>
      <path d="M1.8 8h12.4M8 1.75c1.9 1.7 2.9 3.9 2.9 6.25s-1 4.55-2.9 6.25M8 1.75C6.1 3.45 5.1 5.65 5.1 8s1 4.55 2.9 6.25"></path>
    `,
  },
  plus: {
    defaultStrokeWidth: 1.8,
    render: () => svg`<path d="M8 3v10M3 8h10" stroke-linecap="round"></path>`,
  },
  minus: {
    defaultStrokeWidth: 1.8,
    render: () => svg`<path d="M3 8h10" stroke-linecap="round"></path>`,
  },
  settings: {
    defaultStrokeWidth: 1.5,
    render: () => svg`
      <circle cx="8" cy="8" r="2.2"></circle>
      <path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.6 3.6l1.05 1.05M11.35 11.35l1.05 1.05M12.4 3.6l-1.05 1.05M4.65 11.35 3.6 12.4" stroke-linecap="round"></path>
    `,
  },
  edit: {
    defaultStrokeWidth: 1.5,
    render: () => svg`
      <path d="M11.5 2.5a1.414 1.414 0 0 1 2 2L5.25 12.75l-3 .75.75-3L11.5 2.5Z" stroke-linejoin="round"></path>
    `,
  },
  refresh: {
    defaultStrokeWidth: 1.5,
    render: () => svg`
      <path d="M13.25 8a5.25 5.25 0 1 1-1.35-3.5" stroke-linecap="round"></path>
      <path d="M13.25 2.75v2.75h-2.75" stroke-linecap="round" stroke-linejoin="round"></path>
    `,
  },
  close: {
    defaultStrokeWidth: 1.6,
    render: () => svg`<path d="M4 4l8 8M12 4l-8 8" stroke-linecap="round"></path>`,
  },
  "more-vertical": {
    fillOnly: true,
    render: () => svg`
      <circle cx="8" cy="3.5" r="1.2" fill="currentColor"></circle>
      <circle cx="8" cy="8" r="1.2" fill="currentColor"></circle>
      <circle cx="8" cy="12.5" r="1.2" fill="currentColor"></circle>
    `,
  },
  "more-horizontal": {
    fillOnly: true,
    render: () => svg`
      <circle cx="3.5" cy="8" r="1.2" fill="currentColor"></circle>
      <circle cx="8" cy="8" r="1.2" fill="currentColor"></circle>
      <circle cx="12.5" cy="8" r="1.2" fill="currentColor"></circle>
    `,
  },
  "chevron-down": {
    defaultStrokeWidth: 1.6,
    render: () => svg`<path d="M4 6l4 4 4-4" stroke-linecap="round" stroke-linejoin="round"></path>`,
  },
  "chevron-right": {
    defaultStrokeWidth: 1.6,
    render: () => svg`<path d="M6 4l4 4-4 4" stroke-linecap="round" stroke-linejoin="round"></path>`,
  },
  "chevron-left": {
    defaultStrokeWidth: 1.6,
    render: () => svg`<path d="M10 4L6 8l4 4" stroke-linecap="round" stroke-linejoin="round"></path>`,
  },
  "arrow-left": {
    defaultStrokeWidth: 1.5,
    render: () => svg`
      <path d="M12.5 8H3.5M7 4.5 3.5 8 7 11.5" stroke-linecap="round" stroke-linejoin="round"></path>
    `,
  },
  "arrow-right": {
    defaultStrokeWidth: 1.5,
    render: () => svg`
      <path d="M3.5 8h9M9 4.5 12.5 8 9 11.5" stroke-linecap="round" stroke-linejoin="round"></path>
    `,
  },
  "arrow-up": {
    defaultStrokeWidth: 1.5,
    render: () => svg`
      <path d="M8 12.5v-9M4.5 7 8 3.5 11.5 7" stroke-linecap="round" stroke-linejoin="round"></path>
    `,
  },
  "arrow-down": {
    defaultStrokeWidth: 1.5,
    render: () => svg`
      <path d="M8 3.5v9M4.5 9 8 12.5 11.5 9" stroke-linecap="round" stroke-linejoin="round"></path>
    `,
  },
  fit: {
    defaultStrokeWidth: 1.5,
    render: () => svg`
      <path d="M2.5 5.5V3a.5.5 0 0 1 .5-.5h2.5M10.5 2.5H13a.5.5 0 0 1 .5.5v2.5M13.5 10.5V13a.5.5 0 0 1-.5.5h-2.5M5.5 13.5H3a.5.5 0 0 1-.5-.5v-2.5" stroke-linecap="round" stroke-linejoin="round"></path>
    `,
  },
  check: {
    defaultStrokeWidth: 1.7,
    render: () => svg`<path d="M3.5 8.5 6.5 11.5 12.5 4.5" stroke-linecap="round" stroke-linejoin="round"></path>`,
  },
  copy: {
    defaultStrokeWidth: 1.4,
    render: () => svg`
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5"></rect>
      <path d="M3.5 10.5H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v.5" stroke-linecap="round"></path>
    `,
  },
  trash: {
    defaultStrokeWidth: 1.4,
    render: () => svg`
      <path d="M2.75 4.25h10.5M6 4.25V2.75h4v1.5M4.25 4.25l.65 8.5a1 1 0 0 0 1 .92h4.2a1 1 0 0 0 1-.92l.65-8.5" stroke-linecap="round" stroke-linejoin="round"></path>
    `,
  },
  eye: {
    defaultStrokeWidth: 1.4,
    render: () => svg`
      <path d="M1.75 8s2.25-4 6.25-4 6.25 4 6.25 4-2.25 4-6.25 4-6.25-4-6.25-4Z" stroke-linejoin="round"></path>
      <circle cx="8" cy="8" r="1.75"></circle>
    `,
  },
  "eye-off": {
    defaultStrokeWidth: 1.4,
    render: () => svg`
      <path d="M2.25 2.25l11.5 11.5M6.6 4.2A6.6 6.6 0 0 1 8 4c4 0 6.25 4 6.25 4a11.3 11.3 0 0 1-2.1 2.65M9.9 11.55A6.2 6.2 0 0 1 8 12c-4 0-6.25-4-6.25-4a11.3 11.3 0 0 1 2.55-2.95" stroke-linecap="round" stroke-linejoin="round"></path>
    `,
  },
  restore: {
    defaultStrokeWidth: 1.5,
    render: () => svg`
      <path d="M2.75 8a5.25 5.25 0 1 0 1.35-3.5" stroke-linecap="round"></path>
      <path d="M2.75 2.75v2.75h2.75" stroke-linecap="round" stroke-linejoin="round"></path>
    `,
  },
};

export function isTaskfoldIconName(value: string): value is TaskfoldIconName {
  return Object.hasOwn(ICON_PATHS, value);
}

/**
 * Render an inline 16x16 UI `<svg>` icon with zero external assets and zero inline `style` attributes.
 */
export function renderIcon(
  name: TaskfoldIconName,
  options: TaskfoldIconOptions = {},
): TemplateResult {
  const entry = ICON_PATHS[name];
  const size = options.size ?? 14;
  const strokeWidth = options.strokeWidth ?? entry.defaultStrokeWidth ?? 1.5;
  const className = options.className?.trim();
  const ariaLabel = options.ariaLabel?.trim();
  return svg`
    <svg
      class=${className || nothing}
      viewBox="0 0 16 16"
      width=${String(size)}
      height=${String(size)}
      fill=${entry.fillOnly ? "currentColor" : "none"}
      stroke=${entry.fillOnly ? "none" : "currentColor"}
      stroke-width=${entry.fillOnly ? nothing : String(strokeWidth)}
      role=${ariaLabel ? "img" : nothing}
      aria-label=${ariaLabel || nothing}
      aria-hidden=${ariaLabel ? nothing : "true"}
    >${entry.render()}</svg>
  `;
}

export type WorkflowRouteIconId = "init" | "clear_goal" | "foggy_goal" | "bug_triage";

/**
 * Render the 68x36 inline route illustration SVG used on workflow scenario cards.
 * Uses only CSS custom properties (`var(--warn)`, `var(--success)`, etc.) without inline styles.
 */
export function renderWorkflowRouteIcon(
  routeId: WorkflowRouteIconId,
  className = "taskfold-workflow__route-icon",
): TemplateResult {
  switch (routeId) {
    case "init":
      return svg`
        <svg class=${className} width="68" height="36" viewBox="0 0 68 36" fill="none" aria-hidden="true">
          <rect x="4" y="10" width="20" height="16" rx="4" class="tf-stroke-warn" stroke="var(--warn)" stroke-width="1.5" stroke-dasharray="3 2" />
          <path d="M27 18 H40" class="tf-stroke-warn" stroke="var(--warn)" stroke-width="1.5" />
          <path d="M37 14 L42 18 L37 22" class="tf-stroke-warn" stroke="var(--warn)" stroke-width="1.5" fill="none" />
          <circle cx="54" cy="18" r="8" class="tf-stroke-success" stroke="var(--success)" stroke-width="1.5" />
          <path d="M50.5 18 L53 20.5 L57.5 15.5" class="tf-stroke-success" stroke="var(--success)" stroke-width="1.5" fill="none" />
        </svg>
      `;
    case "clear_goal":
      return svg`
        <svg class=${className} width="68" height="36" viewBox="0 0 68 36" fill="none" aria-hidden="true">
          <rect x="3" y="12" width="16" height="12" rx="6" class="tf-stroke-accent" stroke="var(--accent)" stroke-width="1.5" />
          <path d="M19 18 C25 18, 25 8, 31 8 M19 18 H31 M19 18 C25 18, 25 28, 31 28" class="tf-stroke-accent" stroke="var(--accent)" stroke-width="1.2" />
          <rect x="31" y="4" width="14" height="7" rx="2" class="tf-stroke-accent" stroke="var(--accent)" stroke-width="1.2" />
          <rect x="31" y="14.5" width="14" height="7" rx="2" class="tf-stroke-accent" stroke="var(--accent)" stroke-width="1.2" />
          <rect x="31" y="25" width="14" height="7" rx="2" class="tf-stroke-accent" stroke="var(--accent)" stroke-width="1.2" />
          <path d="M45 8 C50 8, 50 18, 54 18 M45 18 H54 M45 28 C50 28, 50 18, 54 18" class="tf-stroke-accent" stroke="var(--accent)" stroke-width="1.2" />
          <circle cx="60" cy="18" r="6" class="tf-stroke-success" stroke="var(--success)" stroke-width="1.5" />
        </svg>
      `;
    case "foggy_goal":
      return svg`
        <svg class=${className} width="68" height="36" viewBox="0 0 68 36" fill="none" aria-hidden="true">
          <rect x="3" y="12" width="16" height="12" rx="6" class="tf-stroke-warn" stroke="var(--warn)" stroke-width="1.5" stroke-dasharray="3 2" />
          <path d="M19 18 C25 18, 25 8, 32 8 M19 18 H32 M19 18 C25 18, 25 28, 32 28" class="tf-stroke-warn" stroke="var(--warn)" stroke-width="1.2" />
          <circle cx="38" cy="8" r="5" class="tf-stroke-warn" stroke="var(--warn)" stroke-width="1.2" />
          <circle cx="38" cy="18" r="5" class="tf-stroke-warn" stroke="var(--warn)" stroke-width="1.2" />
          <circle cx="38" cy="28" r="5" class="tf-stroke-warn" stroke="var(--warn)" stroke-width="1.2" />
          <path d="M43 8 C49 8, 49 18, 54 18 M43 18 H54 M43 28 C49 28, 49 18, 54 18" class="tf-stroke-muted" stroke="var(--muted)" stroke-width="1.2" stroke-dasharray="2 2" />
          <circle cx="60" cy="18" r="6" class="tf-stroke-accent" stroke="var(--accent)" stroke-width="1.5" />
        </svg>
      `;
    case "bug_triage":
      return svg`
        <svg class=${className} width="68" height="36" viewBox="0 0 68 36" fill="none" aria-hidden="true">
          <circle cx="14" cy="18" r="8" class="tf-stroke-danger" stroke="var(--danger)" stroke-width="1.5" />
          <path d="M22 18 H42" class="tf-stroke-accent" stroke="var(--accent)" stroke-width="1.5" />
          <path d="M39 14 L44 18 L39 22" class="tf-stroke-accent" stroke="var(--accent)" stroke-width="1.5" fill="none" />
          <rect x="46" y="10" width="18" height="16" rx="4" class="tf-stroke-success" stroke="var(--success)" stroke-width="1.5" />
        </svg>
      `;
  }
}
