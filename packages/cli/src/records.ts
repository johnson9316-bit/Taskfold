// 项目级记录（里程碑、资料库文档）在 `--json` 里的视图与 id 解析；来源资料属于卡片，视图在 cards.ts。
// 约定同 cards.ts：时间一律 ISO 字符串，缺省值用 null，不省略键。
import type { TaskfoldMilestone, TaskfoldProjectDocument } from "@taskfold/core/contract/index.js";
import { mapDocumentProjectPath } from "@taskfold/core/file-store-project-paths.js";
import type { TaskfoldProjectStore } from "@taskfold/core/store-projects.js";
import { isoTime, pickById, projectRootOf, SHORT_ID_LENGTH } from "./cards.js";

export type TaskfoldCliMilestone = {
  id: string;
  shortId: string;
  boardId: string;
  title: string;
  description: string | null;
  color: string | null;
  position: number;
  /** active / completed / archived。 */
  state: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  archivedAt: string | null;
};

export function toMilestoneView(milestone: TaskfoldMilestone): TaskfoldCliMilestone {
  return {
    id: milestone.id,
    shortId: milestone.id.slice(0, SHORT_ID_LENGTH),
    boardId: milestone.boardId,
    title: milestone.title,
    description: milestone.description ?? null,
    color: milestone.color ?? null,
    position: milestone.position,
    state: milestone.state,
    createdAt: isoTime(milestone.createdAt),
    updatedAt: isoTime(milestone.updatedAt),
    completedAt: milestone.completedAt === undefined ? null : isoTime(milestone.completedAt),
    archivedAt: milestone.archivedAt === undefined ? null : isoTime(milestone.archivedAt),
  };
}

export type TaskfoldCliDocument = {
  id: string;
  shortId: string;
  boardId: string;
  key: string;
  section: string;
  /** project（人或 AI 登记）/ ai_system（宿主自动发现）。 */
  source: string;
  type: string;
  title: string;
  summary: string | null;
  /** path / link / secret_ref 文档的目标；markdown / json 文档为 null。 */
  target: string | null;
  /** markdown / json 文档的内联内容；其余类型为 null。 */
  content: string | null;
  position: number;
  hidden: boolean;
  system: boolean;
  createdAt: string;
  updatedAt: string;
};

/** path 文档的 `./x` 目标同来源资料：store 读出来是绝对路径，输出时还原（见 cards.ts 的 toSourceReferenceView）。 */
export function toDocumentView(document: TaskfoldProjectDocument, dataDir: string): TaskfoldCliDocument {
  const portable = mapDocumentProjectPath(projectRootOf(dataDir), document, "write");
  return {
    id: portable.id,
    shortId: portable.id.slice(0, SHORT_ID_LENGTH),
    boardId: portable.boardId,
    key: portable.key,
    section: portable.section,
    source: portable.source,
    type: portable.type,
    title: portable.title,
    summary: portable.summary ?? null,
    target: portable.target ?? null,
    content: portable.content ?? null,
    position: portable.position,
    hidden: portable.hiddenAt !== undefined,
    system: portable.system === true,
    createdAt: isoTime(portable.createdAt),
    updatedAt: isoTime(portable.updatedAt),
  };
}

/** 有卡片的 board 加上 `default`（没有卡片的 board 不在其中，要找它的记录得显式给 board）。 */
async function boardIdsOf(store: TaskfoldProjectStore): Promise<string[]> {
  return (await store.listBoards()).boards.map((board) => board.id);
}

/** 完整 id 或唯一前缀 → 里程碑。给了 `boardId` 只在那个 board 里找，否则找遍所有 board。 */
export async function resolveMilestone(
  store: TaskfoldProjectStore,
  idOrPrefix: string,
  boardId?: string,
): Promise<TaskfoldMilestone> {
  const boardIds = boardId === undefined ? await boardIdsOf(store) : [boardId];
  const lists = await Promise.all(boardIds.map((id) => store.listMilestones(id)));
  return pickById(
    lists.flatMap((list) => list.milestones),
    idOrPrefix,
    "milestone",
  );
}

/** `--milestone` 的取值：里程碑 id / 唯一前缀，或 `unassigned`（不挂里程碑，返回 undefined）。 */
export async function resolveMilestoneOption(
  store: TaskfoldProjectStore,
  boardId: string,
  value: string,
): Promise<TaskfoldMilestone | undefined> {
  return value.trim() === "unassigned" ? undefined : await resolveMilestone(store, value, boardId);
}

/** 完整 id 或唯一前缀 → 资料库文档（含已隐藏的），找遍所有 board。 */
export async function resolveDocument(
  store: TaskfoldProjectStore,
  idOrPrefix: string,
): Promise<TaskfoldProjectDocument> {
  const lists = await Promise.all(
    (await boardIdsOf(store)).map((id) => store.listProjectDocuments(id, { includeHidden: true })),
  );
  return pickById(
    lists.flatMap((list) => list.documents),
    idOrPrefix,
    "document",
  );
}
