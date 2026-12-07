import DOMPurify from "dompurify";
import { marked, type Token } from "marked";
import { noChange } from "lit";
import { Directive, directive, type ElementPart, type PartInfo, PartType } from "lit/directive.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { isTaskfoldDocumentImageRef, parseTaskfoldCardImageRef } from "@taskfold/core/card-image-ref.js";

/**
 * 只读渲染用的净化器：放行 `<img>`，但只认卡片图片引用（`../attachments/<卡 uuid>/<文件>`），
 * 资料库文档另加「相对文档所在目录的图片路径」（渲染时用 `documentImages` 选项开启）。
 * 引用挪到 `data-tf-ref`、不留 `src`——浏览器不会去请求任何地址；真正的图由
 * {@link hydrateMarkdownImages} 经宿主取回后补成 data URL。外链、别的相对路径、
 * `srcset` 等一律丢弃，整张图删掉。
 * 单独一个 DOMPurify 实例，钩子不会影响编辑器 HTML 那条路径（它仍然禁 img）。
 */
let renderPurify: ReturnType<typeof DOMPurify> | undefined;
/** 本次渲染是否也放行「相对文档所在目录的图片路径」（资料库文档）；净化是同步的，钩子读这个变量。 */
let acceptDocumentImages = false;
function renderingPurify() {
  if (!renderPurify) {
    renderPurify = DOMPurify(window);
    renderPurify.addHook("afterSanitizeAttributes", (node) => {
      if (node.nodeName !== "IMG") {
        return;
      }
      const image = node as HTMLImageElement;
      const src = image.getAttribute("src") ?? "";
      const alt = image.getAttribute("alt");
      const title = image.getAttribute("title");
      for (const name of image.getAttributeNames()) {
        image.removeAttribute(name);
      }
      let decoded = src;
      try {
        decoded = decodeURIComponent(src);
      } catch {
        // 保持原样，下面的判断会拒绝。
      }
      const accepted =
        parseTaskfoldCardImageRef(src) !== undefined ||
        (acceptDocumentImages && isTaskfoldDocumentImageRef(src) && isTaskfoldDocumentImageRef(decoded));
      if (!accepted) {
        image.remove();
        return;
      }
      image.setAttribute("data-tf-ref", src);
      image.setAttribute("alt", alt ?? "");
      if (title) {
        image.setAttribute("title", title);
      }
    });
  }
  return renderPurify;
}

/**
 * 旧版编辑器把手打的网址存成普通文字，GFM 序列化转义成 `https\://a.com/x?a=1\&b=2`，marked 就不认它是
 * 链接了（编辑器那边的 micromark 照样认，两边显示不一致）。渲染前把网址里的反斜杠转义去掉；磁盘上的
 * 数据不动，在编辑器里改一次就会存成 `<https://…>`。
 */
const ESCAPED_URL = /\b(https?)\\:(\/\/[^\s<>]*)/g;
/** 围栏代码块与行内代码原样保留（奇数下标是代码片段）。 */
const CODE_SEGMENT = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/;

function unescapeLegacyUrls(content: string): string {
  return content
    .split(CODE_SEGMENT)
    .map((segment, index) =>
      index % 2 === 1
        ? segment
        : segment.replace(ESCAPED_URL, (_match, scheme: string, rest: string) => `${scheme}:${rest.replace(/\\([!-/:-@[-`{-~])/g, "$1")}`),
    )
    .join("");
}

const MAX_MARKDOWN_CACHE = 128;
const markdownHtmlCache = new Map<string, string>();

function renderedMarkdownHtml(content: string, documentImages: boolean): string {
  const key = `${documentImages ? "1" : "0"}:${content}`;
  const cached = markdownHtmlCache.get(key);
  if (cached !== undefined) {
    markdownHtmlCache.delete(key);
    markdownHtmlCache.set(key, cached);
    return cached;
  }
  const rendered = marked.parse(unescapeLegacyUrls(content), { async: false, breaks: false, gfm: true }) as string;
  acceptDocumentImages = documentImages;
  let sanitized: string;
  try {
    sanitized = renderingPurify().sanitize(rendered, {
      FORBID_TAGS: ["button", "form", "iframe", "input", "script", "style"],
      FORBID_ATTR: ["srcset"],
      USE_PROFILES: { html: true },
    });
  } finally {
    acceptDocumentImages = false;
  }
  if (markdownHtmlCache.size >= MAX_MARKDOWN_CACHE) {
    const oldestKey = markdownHtmlCache.keys().next().value;
    if (oldestKey !== undefined) {
      markdownHtmlCache.delete(oldestKey);
    }
  }
  markdownHtmlCache.set(key, sanitized);
  return sanitized;
}

/** `documentImages`：资料库文档里的图片是相对文档所在目录的路径，渲染时也要放行（卡片 notes 不需要）。 */
export function renderTaskfoldMarkdown(content: string, options: { documentImages?: boolean } = {}) {
  return unsafeHTML(renderedMarkdownHtml(content, options.documentImages === true));
}

/** 看板卡片小标签里的备注预览：它直接输出原文，图片引用会变成一长串路径，去掉只留 alt。 */
export function plainTextFromMarkdown(content: string): string {
  return content.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\n{3,}/g, "\n\n");
}

const BASIC_HTML_ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

function decodeBasicEntities(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/g, (entity) => BASIC_HTML_ENTITIES[entity] ?? entity);
}

function collectTokenSummaryText(tokens: readonly Token[] | undefined, parts: string[]): void {
  if (!tokens) {
    return;
  }
  for (const token of tokens) {
    switch (token.type) {
      case "space":
      case "hr":
      case "br":
        parts.push(" ");
        break;
      case "heading":
      case "paragraph":
      case "blockquote":
        collectTokenSummaryText(token.tokens, parts);
        parts.push(" ");
        break;
      case "list":
        for (const item of token.items) {
          collectTokenSummaryText(item.tokens, parts);
          parts.push(" ");
        }
        break;
      case "table":
        for (const cell of token.header) {
          collectTokenSummaryText(cell.tokens, parts);
          parts.push(" ");
        }
        for (const row of token.rows) {
          for (const cell of row) {
            collectTokenSummaryText(cell.tokens, parts);
            parts.push(" ");
          }
        }
        break;
      case "code":
        parts.push(token.text, " ");
        break;
      case "codespan":
        parts.push(token.text);
        break;
      case "image":
        if (token.text) {
          parts.push(decodeBasicEntities(token.text));
        }
        break;
      case "html": {
        const cleaned = decodeBasicEntities(token.text.replace(/<[^>]+>/g, " ")).trim();
        if (cleaned) {
          parts.push(cleaned, " ");
        }
        break;
      }
      case "strong":
      case "em":
      case "del":
      case "link":
        if ("tokens" in token && Array.isArray(token.tokens) && token.tokens.length > 0) {
          collectTokenSummaryText(token.tokens, parts);
        } else if ("text" in token && typeof token.text === "string") {
          parts.push(decodeBasicEntities(token.text));
        }
        break;
      case "text":
        if ("tokens" in token && Array.isArray(token.tokens) && token.tokens.length > 0) {
          collectTokenSummaryText(token.tokens, parts);
        } else {
          parts.push(decodeBasicEntities(token.text));
        }
        break;
      default:
        if ("tokens" in token && Array.isArray(token.tokens) && token.tokens.length > 0) {
          collectTokenSummaryText(token.tokens, parts);
        } else if ("text" in token && typeof token.text === "string") {
          parts.push(decodeBasicEntities(token.text));
        }
        break;
    }
  }
}

/**
 * 看板卡片 / 历史摘要用的纯文本预览：去掉标题 `#`、列表符号、粗斜体、`[链接](url)` 语法、
 * 代码围栏、图片路径（只保留 alt）与 `<br />` 等 HTML 标签，避免界面露出原始 Markdown（card-99）。
 */
export function markdownSummaryText(content: string): string {
  const parts: string[] = [];
  collectTokenSummaryText(marked.lexer(unescapeLegacyUrls(content), { gfm: true, breaks: false }), parts);
  return parts.join("").replace(/\s+/g, " ").trim();
}

type ImageResolver = (ref: string) => Promise<string | undefined>;

/**
 * 元素指令：放在渲染了 {@link renderTaskfoldMarkdown} 的容器上，渲染提交之后给里面
 * 还没有 `src` 的 `img[data-tf-ref]` 异步补上图。取不到的标 `data-state="error"`。
 */
class HydrateMarkdownImages extends Directive {
  constructor(partInfo: PartInfo) {
    super(partInfo);
    if (partInfo.type !== PartType.ELEMENT) {
      throw new Error("hydrateMarkdownImages must be used on an element.");
    }
  }

  render(_resolve: ImageResolver | undefined) {
    return noChange;
  }

  update(part: ElementPart, [resolve]: [ImageResolver | undefined]) {
    const root = part.element;
    // 等这一轮渲染提交完（unsafeHTML 的内容在同一次提交里写入）再扫。
    queueMicrotask(() => {
      for (const image of root.querySelectorAll<HTMLImageElement>("img[data-tf-ref]:not([src])")) {
        const ref = image.getAttribute("data-tf-ref") ?? "";
        if (!resolve) {
          image.dataset.state = "error";
          continue;
        }
        image.dataset.state = "loading";
        resolve(ref)
          .then((url) => {
            if (url && image.isConnected) {
              image.src = url;
              image.dataset.state = "ready";
            } else {
              image.dataset.state = "error";
            }
          })
          .catch(() => {
            image.dataset.state = "error";
          });
      }
    });
    return noChange;
  }
}

export const hydrateMarkdownImages = directive(HydrateMarkdownImages);
