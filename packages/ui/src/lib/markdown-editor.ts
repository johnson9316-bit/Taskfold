// 所见即所得的 Markdown 编辑器核心（Milkdown / ProseMirror / remark），与 Lit 无关，便于单测。
//
// 存的永远是原样的 Markdown。选 Milkdown 而不是 Tiptap，是因为卡片 notes 多是 AI / CLI 手写的
// Markdown（含 `<id>`、`&`、表格、任务列表、HTML 注释、代码标识符），Tiptap 的序列化会把 `<id>`
// 转成 `&lt;id&gt;`、丢掉任务列表和表格；Milkdown 基于 remark，这些都能原样往返。
//
// 图片在 Markdown 里是 `![alt](../attachments/<卡 uuid>/<文件>)`（见 @taskfold/core 的
// card-image-ref.ts），编辑器里按这个引用向宿主取图、以 data URL 显示；其他来源的图片
// （外链、别的相对路径）一律不加载。
//
// CSP：VS Code Webview 的 `style-src` 不允许 <style> 标签与 style 属性，所以样式都放在
// styles/taskfold-project.css，这里只用 CSSOM / class。
import {
  Editor,
  defaultValueCtx,
  editorViewCtx,
  editorViewOptionsCtx,
  remarkStringifyOptionsCtx,
  rootCtx,
} from "@milkdown/kit/core";
import { history, redoCommand, undoCommand } from "@milkdown/kit/plugin/history";
import { upload, uploadConfig } from "@milkdown/kit/plugin/upload";
import {
  commonmark,
  imageSchema,
  insertImageCommand,
  linkSchema,
  paragraphSchema,
  remarkPreserveEmptyLinePlugin,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleStrongCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { $prose, $view, callCommand, getMarkdown, replaceAll } from "@milkdown/kit/utils";
import { parseTaskfoldCardImageRef } from "@taskfold/core/card-image-ref.js";
import { isSupportedCardImageFile, UnsupportedImageFileError } from "./card-images.ts";

export type MarkdownEditorOptions = {
  element: HTMLElement;
  /** 初始 Markdown。 */
  value: string;
  /** 用户编辑后的 Markdown（程序化的 `setMarkdown` 不触发）。 */
  onChange: (markdown: string) => void;
  /** 粘贴 / 拖入图片时存盘，返回写进 Markdown 的引用；不给就不接收图片。 */
  uploadImage?: (file: File) => Promise<string>;
  /** 引用 → 可显示的 data URL；取不到返回 `undefined`。 */
  resolveImage?: (ref: string) => Promise<string | undefined>;
  /** 哪些引用值得去 `resolveImage`；默认只认卡片图片引用，外链与别的相对路径一律不加载。 */
  acceptRef?: (ref: string) => boolean;
  /** 上传失败时的提示（编辑器本身不展示错误）。 */
  onError?: (error: unknown) => void;
  /** 每次粘贴 / 拖入 / 选择图片批次开始时触发，便于外层清掉上一批遗留的报错。 */
  onUploadStart?: () => void;
  /** 进行中的图片上传总数变化。 */
  onUploadingChange?: (count: number) => void;
  /** Mod-Enter（Ctrl/Cmd+Enter）。 */
  onSubmit?: () => void;
  /** 图片上传期间占位的文字。 */
  uploadingLabel?: string;
  editable?: boolean;
};

export type MarkdownEditorCommand =
  | "bold"
  | "italic"
  | "code"
  | "heading"
  | "bulletList"
  | "orderedList"
  | "quote"
  | "undo"
  | "redo";

export type MarkdownEditorHandle = {
  getMarkdown(): string;
  /** 外部改了值（切换卡片、重置表单）；与当前内容相同则不动，避免光标跳动。 */
  setMarkdown(markdown: string): void;
  setEditable(editable: boolean): void;
  focus(): void;
  /** 工具栏命令。 */
  command(command: MarkdownEditorCommand): void;
  /** 工具栏「插入图片」：存盘后在光标处插入。没配 `uploadImage` 时什么都不做。 */
  insertImage(file: File): Promise<void>;
  /** 批量插入图片：保持顺序，不合法类型立即报错但不阻塞同批其余图片。 */
  insertImages(files: readonly File[]): Promise<void>;
  /** 编辑区的 DOM（`.ProseMirror`），测试与样式用。 */
  readonly contentElement: HTMLElement;
  destroy(): Promise<void>;
};

function altFromFile(file: File): string {
  const base = file.name.replace(/\.[^.]+$/, "").trim();
  // 截图粘贴进来通常叫 image.png，没有信息量。
  return base && base.toLowerCase() !== "image" ? base : "";
}

type PlaceholderAction =
  | { type: "add"; token: symbol; pos: number; label: string }
  | { type: "remove"; token: symbol };

const uploadPlaceholderKey = new PluginKey<DecorationSet>("taskfold-upload-placeholder");

function createUploadPlaceholderWidget(label: string): HTMLElement {
  const widget = document.createElement("span");
  widget.className = "taskfold-markdown-upload";
  widget.textContent = label;
  return widget;
}

const uploadPlaceholderPlugin = $prose(
  () =>
    new Plugin<DecorationSet>({
      key: uploadPlaceholderKey,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, set) {
          let next = tr.docChanged ? set.map(tr.mapping, tr.doc) : set;
          const meta = tr.getMeta(uploadPlaceholderKey) as PlaceholderAction | undefined;
          if (meta?.type === "add") {
            const widget = Decoration.widget(meta.pos, () => createUploadPlaceholderWidget(meta.label), {
              token: meta.token,
              side: 1,
            });
            next = next.add(tr.doc, [widget]);
          } else if (meta?.type === "remove") {
            const matches = next.find(undefined, undefined, (spec) => spec.token === meta.token);
            if (matches.length > 0) {
              next = next.remove(matches);
            }
          }
          return next;
        },
      },
      props: {
        decorations(state) {
          return this.getState(state);
        },
      },
    }),
);

// 网址候选：遇到空白、尖括号、引号或中文标点就停（中文里网址后面常紧跟「，」「。」）。
const URL_CANDIDATE = /https?:\/\/[^\s<>"'`　-〿＀-￯]+/g;
const TRAILING_PUNCTUATION = /[.,;:!?'"*_~]+$/;

/** 去掉网址末尾的句读，以及没有配对的右括号（`(见 https://a.com/x)`）。 */
function trimUrl(candidate: string): string {
  let url = candidate.replace(TRAILING_PUNCTUATION, "");
  for (const [open, close] of [["(", ")"], ["[", "]"]] as const) {
    while (url.endsWith(close) && url.split(close).length > url.split(open).length) {
      url = url.slice(0, -1).replace(TRAILING_PUNCTUATION, "");
    }
  }
  return url;
}

/**
 * 一段纯文本里能自动成链接的网址及其位置。只认 http / https（链接 href 不经别的校验就进 DOM，
 * 不能放过 `javascript:` 之类），主机名要像个域名或是 localhost。`to` 是去掉末尾句读后的终点，
 * `end` 是原始候选串的终点（含被去掉的句读），用来判断光标是否还贴着这个网址。
 */
export function findAutolinks(text: string): { from: number; to: number; end: number; href: string }[] {
  const links: { from: number; to: number; end: number; href: string }[] = [];
  for (const match of text.matchAll(URL_CANDIDATE)) {
    const href = trimUrl(match[0]);
    let host: string;
    try {
      host = new URL(href).hostname;
    } catch {
      continue;
    }
    if (host.includes(".") || host === "localhost") {
      links.push({ from: match.index, to: match.index + href.length, end: match.index + match[0].length, href });
    }
  }
  return links;
}

/**
 * 输入 / 粘贴的网址自动加 link mark（需求：手打的网址原先存成普通文字，GFM 序列化会把冒号
 * 转义成 `https\:`，只读渲染就不再认它是链接）。成了链接节点之后序列化为 `<https://…>`，
 * 编辑器与 marked 都认。
 *
 * - 粘贴：本次改动范围里的网址全部成链接。
 * - 输入：光标离开网址才成链接（后面敲了空格、中文标点，或回车另起一段）。光标还贴着网址
 *   末尾时不动，免得敲到一半就被截断成链接。
 * - 行内代码、代码块与已有链接里的文字不碰；程序化的 `setMarkdown` 不触发（`isSilent`）。
 */
function autolink(isSilent: () => boolean) {
  return $prose(
    (ctx) =>
      new Plugin({
        appendTransaction: (transactions, previous, state) => {
          if (isSilent() || !transactions.some((tr) => tr.docChanged)) {
            return null;
          }
          // 本次改动在新文档里的范围：新旧文档第一处与最后一处不同。
          const start = previous.doc.content.findDiffStart(state.doc.content);
          if (start === null) {
            return null;
          }
          const diffEnd = previous.doc.content.findDiffEnd(state.doc.content);
          const end = Math.max(start, diffEnd?.b ?? state.doc.content.size);
          const pasted = transactions.some((tr) => tr.getMeta("paste"));
          const linkType = linkSchema.type(ctx);
          const blocks = new Map<number, ProseNode>();
          state.doc.nodesBetween(start, end, (node, pos) => {
            if (node.isTextblock) {
              blocks.set(pos, node);
              return false;
            }
            return true;
          });
          // 回车拆段：网址留在上一段末尾，改动范围只落在段与段之间。
          const before = state.doc.resolve(start).nodeBefore;
          if (before?.isTextblock) {
            blocks.set(start - before.nodeSize, before);
          }
          const { head } = state.selection;
          let tr = state.tr;
          for (const [blockPos, block] of blocks) {
            if (block.type.spec.code) {
              continue;
            }
            const blockStart = blockPos + 1;
            block.forEach((child, offset) => {
              if (!child.isText || child.marks.some((mark) => mark.type === linkType || mark.type.spec.code)) {
                return;
              }
              const childStart = blockStart + offset;
              for (const link of findAutolinks(child.text ?? "")) {
                const from = childStart + link.from;
                const to = childStart + link.to;
                // 光标还在网址里或紧贴其末尾，就当用户还没敲完（`https://a.com.` 后面可能还有 `cn`）。
                const typing = head >= from && head <= childStart + link.end;
                if (pasted || !typing) {
                  tr = tr.addMark(from, to, linkType.create({ href: link.href }));
                }
              }
            });
          }
          return tr.docChanged ? tr : null;
        },
      }),
  );
}

// 禁用空段落转 `<br />`（Milkdown remarkPreserveEmptyLinePlugin），且不在 MDAST 中输出空段占位，
// 让连敲两次回车保留为标准 Markdown 空行，不向磁盘注入字面 `<br />`（card-99）。
const OMIT_COMMONMARK_PLUGINS = new Set<unknown>([remarkPreserveEmptyLinePlugin].flat());
const COMMONMARK_PLUGINS = commonmark.filter((plugin) => !OMIT_COMMONMARK_PLUGINS.has(plugin));
const collapseEmptyParagraphPlugin = paragraphSchema.extendSchema((prev) => (ctx) => {
  const spec = prev(ctx);
  return {
    ...spec,
    toMarkdown: {
      match: spec.toMarkdown.match,
      runner: (state, node) => {
        if (!node.content || node.content.size === 0) {
          return;
        }
        spec.toMarkdown.runner(state, node);
      },
    },
  };
});

/** 图片节点视图：`src` 属性保存引用，显示用的 data URL 只放在 DOM 上，不进文档。 */
function imageView(
  resolveImage: MarkdownEditorOptions["resolveImage"],
  acceptRef: (ref: string) => boolean,
) {
  return $view(imageSchema.node, () => (initial) => {
    const img = document.createElement("img");
    img.className = "taskfold-markdown-image";
    let currentSrc: string | undefined;
    const apply = (attrs: { src?: unknown; alt?: unknown; title?: unknown }) => {
      const src = typeof attrs.src === "string" ? attrs.src : "";
      img.alt = typeof attrs.alt === "string" ? attrs.alt : "";
      if (typeof attrs.title === "string" && attrs.title) {
        img.title = attrs.title;
      } else {
        img.removeAttribute("title");
      }
      if (src === currentSrc) {
        return;
      }
      currentSrc = src;
      img.removeAttribute("src");
      if (!resolveImage || !acceptRef(src)) {
        img.dataset.state = "blocked";
        return;
      }
      img.dataset.state = "loading";
      resolveImage(src)
        .then((url) => {
          if (src !== currentSrc) {
            return;
          }
          if (url) {
            img.src = url;
            img.dataset.state = "ready";
          } else {
            img.dataset.state = "error";
          }
        })
        .catch(() => {
          if (src === currentSrc) {
            img.dataset.state = "error";
          }
        });
    };
    apply(initial.attrs);
    return {
      dom: img,
      update(updated) {
        if (updated.type !== initial.type) {
          return false;
        }
        apply(updated.attrs);
        return true;
      },
    };
  });
}

export async function createMarkdownEditor(options: MarkdownEditorOptions): Promise<MarkdownEditorHandle> {
  const { uploadImage, resolveImage, onError, onUploadStart, onUploadingChange } = options;
  let editable = options.editable ?? true;
  let silent = false;
  let destroyed = false;
  let activeUploads = 0;

  const updateActiveUploads = (delta: number) => {
    activeUploads = Math.max(0, activeUploads + delta);
    onUploadingChange?.(activeUploads);
  };

  // 文档一变就同步回调：listener 插件的 markdownUpdated 带 200ms 防抖，用户敲完立刻点保存时会读到旧值。
  const changeNotifier = $prose(
    (ctx) =>
      new Plugin({
        view: () => ({
          update: (view, previous) => {
            if (!silent && !view.state.doc.eq(previous.doc)) {
              options.onChange(getMarkdown()(ctx));
            }
          },
        }),
      }),
  );

  const submitKey = $prose(
    () =>
      new Plugin({
        props: {
          handleKeyDown: (_view, event) => {
            if (options.onSubmit && event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
              event.preventDefault();
              options.onSubmit();
              return true;
            }
            return false;
          },
        },
      }),
  );

  const editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, options.element);
      ctx.set(defaultValueCtx, options.value);
      ctx.update(editorViewOptionsCtx, (previous) => ({
        ...previous,
        editable: () => editable,
        attributes: { class: "taskfold-markdown-editor__content", role: "textbox", "aria-multiline": "true" },
      }));
      // 序列化风格贴近手写 Markdown，少改动用户原有的写法。
      ctx.update(remarkStringifyOptionsCtx, (previous) => ({
        ...previous,
        bullet: "-" as const,
        bulletOther: "*" as const,
        emphasis: "*" as const,
        strong: "*" as const,
        rule: "-" as const,
        fence: "`" as const,
        fences: true,
        listItemIndent: "one" as const,
      }));
      if (uploadImage) {
        ctx.update(uploadConfig.key, (previous) => ({
          ...previous,
          // 从网页「复制图片」时剪贴板同时带 text/html 与图片文件，也按图片处理。
          enableHtmlFileUploader: true,
          uploadWidgetFactory: (pos, spec) => {
            const widget = createUploadPlaceholderWidget(options.uploadingLabel ?? "…");
            return Decoration.widget(pos, widget, spec);
          },
          uploader: async (files, schema) => {
            const imageType = schema.nodes.image;
            const list = Array.from(files);
            if (list.length > 0) {
              onUploadStart?.();
            }
            const nodes = [];
            updateActiveUploads(1);
            try {
              for (const file of list) {
                if (!imageType || !isSupportedCardImageFile(file)) {
                  onError?.(new UnsupportedImageFileError(file.name));
                  continue;
                }
                try {
                  const src = await uploadImage(file);
                  nodes.push(imageType.createAndFill({ src, alt: altFromFile(file) })!);
                } catch (error) {
                  onError?.(error);
                }
              }
              return nodes;
            } finally {
              updateActiveUploads(-1);
            }
          },
        }));
      }
    })
    .use(COMMONMARK_PLUGINS)
    .use(collapseEmptyParagraphPlugin)
    .use(gfm)
    .use(history)
    .use(changeNotifier)
    .use(autolink(() => silent))
    .use(uploadPlaceholderPlugin)
    .use(imageView(resolveImage, options.acceptRef ?? ((ref) => parseTaskfoldCardImageRef(ref) !== undefined)))
    .use(submitKey);
  if (uploadImage) {
    editor.use(upload);
  }
  await editor.create();

  const view = () => editor.ctx.get(editorViewCtx);
  const insertSingleImage = async (file: File) => {
    if (!uploadImage) {
      return;
    }
    if (!isSupportedCardImageFile(file)) {
      onError?.(new UnsupportedImageFileError(file.name));
      return;
    }
    const token = Symbol("upload");
    const currentView = view();
    const initialPos = currentView.state.selection.from;
    currentView.dispatch(
      currentView.state.tr.setMeta(uploadPlaceholderKey, {
        type: "add",
        token,
        pos: initialPos,
        label: options.uploadingLabel ?? "…",
      } satisfies PlaceholderAction),
    );
    try {
      const src = await uploadImage(file);
      if (destroyed) {
        return;
      }
      const nextView = view();
      const decos = uploadPlaceholderKey.getState(nextView.state);
      const placeholder = decos?.find(undefined, undefined, (spec) => spec.token === token)[0];
      const targetPos = Math.min(placeholder?.from ?? initialPos, nextView.state.doc.content.size);
      const imageType = imageSchema.type(editor.ctx);
      const imageNode = imageType.createAndFill({ src, alt: altFromFile(file) });
      let tr = nextView.state.tr.setMeta(uploadPlaceholderKey, { type: "remove", token } satisfies PlaceholderAction);
      if (imageNode) {
        const $pos = nextView.state.doc.resolve(targetPos);
        if (!$pos.parent.type.spec.code && $pos.parent.canReplaceWith($pos.index(), $pos.index(), imageNode.type)) {
          tr = tr.insert(targetPos, imageNode);
        } else {
          // 落点不在可插入行内节点的块里时退回 ProseMirror 默认插入（不主动抢焦点）。
          nextView.dispatch(tr);
          editor.action(callCommand(insertImageCommand.key, { src, alt: altFromFile(file) }));
          return;
        }
      }
      if (options.element.contains(document.activeElement)) {
        tr = tr.scrollIntoView();
      }
      nextView.dispatch(tr);
    } catch (error) {
      if (!destroyed) {
        const nextView = view();
        nextView.dispatch(
          nextView.state.tr.setMeta(uploadPlaceholderKey, { type: "remove", token } satisfies PlaceholderAction),
        );
      }
      onError?.(error);
    }
  };
  const insertBatchImages = async (files: readonly File[]) => {
    if (!uploadImage || files.length === 0) {
      return;
    }
    onUploadStart?.();
    const validCount = files.filter((file) => isSupportedCardImageFile(file)).length;
    let remaining = validCount;
    if (remaining > 0) {
      updateActiveUploads(remaining);
    }
    for (const file of files) {
      const valid = isSupportedCardImageFile(file);
      try {
        await insertSingleImage(file);
      } finally {
        if (valid && remaining > 0) {
          remaining -= 1;
          updateActiveUploads(-1);
        }
      }
    }
  };
  return {
    getMarkdown: () => editor.action(getMarkdown()),
    setMarkdown(markdown) {
      if (editor.action(getMarkdown()).trimEnd() === markdown.trimEnd()) {
        return;
      }
      silent = true;
      try {
        editor.action(replaceAll(markdown));
      } finally {
        silent = false;
      }
    },
    setEditable(next) {
      editable = next;
      // 重新求值 `editable()`。
      view().setProps({ editable: () => editable });
    },
    focus: () => view().focus(),
    command(name) {
      const run: Record<MarkdownEditorCommand, () => void> = {
        bold: () => editor.action(callCommand(toggleStrongCommand.key)),
        italic: () => editor.action(callCommand(toggleEmphasisCommand.key)),
        code: () => editor.action(callCommand(toggleInlineCodeCommand.key)),
        heading: () => editor.action(callCommand(wrapInHeadingCommand.key, 2)),
        bulletList: () => editor.action(callCommand(wrapInBulletListCommand.key)),
        orderedList: () => editor.action(callCommand(wrapInOrderedListCommand.key)),
        quote: () => editor.action(callCommand(wrapInBlockquoteCommand.key)),
        undo: () => editor.action(callCommand(undoCommand.key)),
        redo: () => editor.action(callCommand(redoCommand.key)),
      };
      run[name]();
      view().focus();
    },
    insertImage: (file) => insertBatchImages([file]),
    insertImages: (files) => insertBatchImages(files),
    get contentElement() {
      return view().dom as HTMLElement;
    },
    destroy: async () => {
      destroyed = true;
      await editor.destroy();
    },
  };
}
