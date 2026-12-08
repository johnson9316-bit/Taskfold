export type CopyTextOptions = {
  /**
   * CSS class applied to the temporary offscreen `<textarea>` fallback.
   * Defaults to `"taskfold-project__clipboard-fallback"`.
   */
  fallbackClassName?: string;
};

export type CopyTextResult = {
  copied: boolean;
  method?: "clipboard" | "execCommand";
  error?: unknown;
};

/**
 * Copy text to the clipboard using `navigator.clipboard.writeText` with an offscreen
 * `<textarea>` + `document.execCommand("copy")` fallback for sandboxed webviews.
 * Returns structured status including the last failure reason if both paths fail.
 */
export async function copyTextToClipboardDetailed(
  text: string,
  options: CopyTextOptions = {},
): Promise<CopyTextResult> {
  let clipboardError: unknown;
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  if (clipboard && typeof clipboard.writeText === "function") {
    try {
      await clipboard.writeText(text);
      return { copied: true, method: "clipboard" };
    } catch (error) {
      clipboardError = error;
    }
  }

  if (typeof document === "undefined" || !document.body) {
    return { copied: false, ...(clipboardError !== undefined ? { error: clipboardError } : {}) };
  }

  const textarea = document.createElement("textarea");
  textarea.className = options.fallbackClassName ?? "taskfold-project__clipboard-fallback";
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.setAttribute("aria-hidden", "true");
  textarea.tabIndex = -1;
  document.body.append(textarea);
  textarea.select();

  let copied = false;
  let fallbackError: unknown;
  try {
    copied = typeof document.execCommand === "function" && document.execCommand("copy");
  } catch (error) {
    fallbackError = error;
    copied = false;
  } finally {
    textarea.remove();
  }

  if (copied) {
    return { copied: true, method: "execCommand" };
  }
  const error = fallbackError ?? clipboardError;
  return { copied: false, ...(error !== undefined ? { error } : {}) };
}

/**
 * Copy plain text to the clipboard with offscreen `<textarea>` fallback.
 * Never throws; resolves to `true` when copied and `false` otherwise.
 */
export async function copyTextToClipboard(
  text: string,
  options: CopyTextOptions = {},
): Promise<boolean> {
  const result = await copyTextToClipboardDetailed(text, options);
  return result.copied;
}
