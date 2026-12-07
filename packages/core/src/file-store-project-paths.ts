import path from "node:path";
import type { TaskfoldCard, TaskfoldProjectDocument } from "./contract/index.js";
import type { TaskfoldCardCodec } from "./file-store-codec.js";
import { isAbsoluteWorkspacePath } from "./workspace-path.js";

const URI_SCHEME_PREFIX = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:/;

function shouldKeepTargetAsIs(value: string): boolean {
  return (
    !value.trim() ||
    path.isAbsolute(value) ||
    isAbsoluteWorkspacePath(value) ||
    WINDOWS_DRIVE_PREFIX.test(value) ||
    URI_SCHEME_PREFIX.test(value)
  );
}

function isEscapingRelativePath(relative: string): boolean {
  return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
}

/** `.taskfold/` 中的相对路径（含 `./` 与裸相对路径）以项目主 checkout 为根；外部绝对路径与 URL 保持原值。 */
export function projectPath(root: string, value: string, direction: "read" | "write"): string {
  if (shouldKeepTargetAsIs(value)) {
    if (direction === "write" && path.isAbsolute(value)) {
      const relative = path.relative(root, value);
      if (!isEscapingRelativePath(relative)) {
        return `./${relative.split(path.sep).join("/")}`;
      }
    }
    return value;
  }
  const resolved = path.resolve(root, value);
  const relative = path.relative(root, resolved);
  if (isEscapingRelativePath(relative)) {
    throw new Error("project-relative path escapes the project root.");
  }
  return direction === "read" ? resolved : `./${relative.split(path.sep).join("/")}`;
}

export function mapCardProjectPaths(root: string, card: TaskfoldCard, direction: "read" | "write"): TaskfoldCard {
  const references = card.sourceReferences?.map((reference) => ({
    ...reference,
    target: projectPath(root, reference.target, direction),
  }));
  const automation = card.metadata?.automation;
  const workspace = automation?.workspace;
  return {
    ...card,
    ...(references ? { sourceReferences: references } : {}),
    ...(workspace ? {
      metadata: {
        ...card.metadata,
        automation: {
          ...automation,
          workspace: {
            ...workspace,
            ...(workspace.path ? { path: projectPath(root, workspace.path, direction) } : {}),
            ...(workspace.sourcePath ? { sourcePath: projectPath(root, workspace.sourcePath, direction) } : {}),
          },
        },
      },
    } : {}),
  };
}

export function mapDocumentProjectPath(
  root: string,
  document: TaskfoldProjectDocument,
  direction: "read" | "write",
): TaskfoldProjectDocument {
  return document.type === "path" && document.target
    ? { ...document, target: projectPath(root, document.target, direction) }
    : document;
}

export function withProjectPaths(codec: TaskfoldCardCodec, root: string): TaskfoldCardCodec {
  return {
    parse: (content) => mapCardProjectPaths(root, codec.parse(content), "read"),
    serialize: (card, previousContent, displayIdHint) =>
      codec.serialize(mapCardProjectPaths(root, card, "write"), previousContent, displayIdHint),
  };
}
