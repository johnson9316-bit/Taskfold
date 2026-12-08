import type {
  TaskfoldBoardViewSettings,
  TaskfoldPriority,
  TaskfoldProjectView,
  TaskfoldStatus,
} from "@taskfold/core/contract/index.js";
import { activeTaskfoldBoardView } from "@taskfold/core/board-view.js";
import type { TaskfoldCardWriteResult, TaskfoldHost } from "../host.ts";
import { i18n } from "../i18n/index.ts";
import type { CardImageClient } from "../lib/card-images.ts";
import {
  clearBoardViewFilter,
  createBoardView,
  projectBoardViewSettings,
  removeBoardView,
  updateBoardViewEntry,
} from "../pages/projects/board-views.ts";
import type { GraphRelation } from "../pages/projects/graph-model.ts";
import type {
  TaskfoldPendingCardFieldPatch,
  TaskfoldProjectModal,
  TaskfoldProjectUiState,
} from "../pages/projects/project-view-types.ts";

type ProjectResponse = {
  project: TaskfoldProjectView;
};

export type BoardActionsControllerDeps = {
  state: TaskfoldProjectUiState;
  getHost: () => TaskfoldHost;
  isStopped: () => boolean;
  requestUpdate: () => void;
  mutate: (
    action: () => Promise<string | void>,
    options?: { closeModal?: boolean; queue?: boolean },
  ) => Promise<void>;
  openModal: (
    modal: TaskfoldProjectModal,
    options?: { syncRoute?: boolean; pushHistory?: boolean },
  ) => void;
  closeModal: (options?: { syncRoute?: boolean }) => void;
  cardRevision: (id: string) => number | undefined;
  casParams: (expectedRevision: number | undefined) => { expectedRevision?: number };
  applyCardWriteResult: (
    result: unknown,
    cardId: string,
    expectedRevision: number | undefined,
  ) => Promise<TaskfoldCardWriteResult["conflict"]>;
  syncCardDraftRevision: (
    result: unknown,
    cardId: string,
    prevRevision: number | undefined,
  ) => void;
  cardImages: CardImageClient;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 看板视图筛选/聚焦、里程碑、图谱关系与卡片增删改查/流转操作协调器。 */
export class BoardActionsController {
  private pendingFieldSeq = 0;
  private readonly pendingCardFieldSeq = new Map<string, number>();

  constructor(private readonly deps: BoardActionsControllerDeps) {}

  resetPendingFields(): void {
    this.pendingCardFieldSeq.clear();
    this.deps.state.pendingCardFields = {};
  }

  private setPendingCardField<K extends keyof TaskfoldPendingCardFieldPatch>(
    cardId: string,
    key: K,
    value: TaskfoldPendingCardFieldPatch[K],
  ): number {
    const seq = ++this.pendingFieldSeq;
    this.pendingCardFieldSeq.set(`${cardId}:${String(key)}`, seq);
    const { state } = this.deps;
    const current = state.pendingCardFields?.[cardId] ?? {};
    state.pendingCardFields = {
      ...state.pendingCardFields,
      [cardId]: { ...current, [key]: value },
    };
    return seq;
  }

  private clearPendingCardField(
    cardId: string,
    key: keyof TaskfoldPendingCardFieldPatch,
    seq: number,
  ): void {
    const mapKey = `${cardId}:${String(key)}`;
    if (this.pendingCardFieldSeq.get(mapKey) !== seq) {
      return;
    }
    this.pendingCardFieldSeq.delete(mapKey);
    const { state } = this.deps;
    const current = state.pendingCardFields?.[cardId];
    if (!current) {
      return;
    }
    const { [key]: _removed, ...rest } = current;
    const next = { ...state.pendingCardFields };
    if (Object.keys(rest).length === 0) {
      delete next[cardId];
    } else {
      next[cardId] = rest;
    }
    state.pendingCardFields = next;
  }

  createCard(data: Record<string, string>): void {
    const project = this.deps.state.project;
    if (!project) {
      return;
    }
    const relatedCardId = data.relatedCardId || undefined;
    const relation = relatedCardId ? data.relation : "";
    void this.deps.mutate(async () => {
      // 新建时还没有卡 id，粘贴的图片先暂存在内存里（`pending:<n>`）：卡创建好之后再上传、换成真实引用。
      const notes = data.notes ?? "";
      const hasPendingImages = this.deps.cardImages.hasPending(notes);
      const response = await this.deps.getHost().request<{ card: { id: string } }>(
        "taskfold.cards.create",
        {
          boardId: project.board.id,
          title: data.title,
          notes: hasPendingImages ? this.deps.cardImages.stripPending(notes) : notes,
          status: data.status,
          priority: data.priority,
          agentId: data.agentId,
          ...(data.milestoneId ? { milestoneId: data.milestoneId } : {}),
          ...(data.requirementId ? { requirementId: data.requirementId } : {}),
          ...(data.cardKind === "requirement" ? { kind: "requirement" } : {}),
          ...(relation === "follows" ? { parents: [relatedCardId] } : {}),
        },
      );
      if (
        relatedCardId &&
        (relation === "precedes" || relation === "blocks" || relation === "relates_to")
      ) {
        await this.deps.getHost().request("taskfold.cards.relation.create", {
          id: response.card.id,
          target: relatedCardId,
          type: relation === "precedes" ? "parent" : relation,
        });
      }
      if (hasPendingImages) {
        try {
          const settled = await this.deps.cardImages.flushPendingSettled(response.card.id, notes);
          if (settled.markdown !== this.deps.cardImages.stripPending(notes)) {
            await this.deps.getHost().request("taskfold.cards.update", {
              id: response.card.id,
              notes: settled.markdown,
            });
          }
          if (settled.failed.length > 0) {
            return i18n.t("taskfoldProject.cardCreatedImagesFailed", {
              message: errorMessage(settled.failed[0]!.error),
            });
          }
        } catch (error) {
          // 卡已经建好，只是图没传上去：留在弹窗之外，把原因告诉用户。
          return i18n.t("taskfoldProject.cardCreatedImagesFailed", {
            message: errorMessage(error),
          });
        } finally {
          this.deps.cardImages.clearPending();
        }
      }
    });
  }

  updateCardStatus(id: string, status: TaskfoldStatus): void {
    const seq = this.setPendingCardField(id, "status", status);
    void this.deps.mutate(
      async () => {
        const expectedRevision = this.deps.cardRevision(id);
        try {
          const result = await this.deps.getHost().request("taskfold.cards.move", {
            id,
            status,
            ...this.deps.casParams(expectedRevision),
          });
          await this.deps.applyCardWriteResult(result, id, expectedRevision);
        } finally {
          this.clearPendingCardField(id, "status", seq);
        }
      },
      { closeModal: false, queue: true },
    );
  }

  /** 负责人视图里把卡片拖到别的列：空串表示清空负责人。 */
  updateCardAgent(id: string, agentId: string): void {
    const seq = this.setPendingCardField(id, "agentId", agentId);
    this.patchCard(id, { agentId }, () => this.clearPendingCardField(id, "agentId", seq));
  }

  updateCardTitle(id: string, title: string): void {
    const next = title.trim();
    if (!next) {
      return;
    }
    const detailUi = this.deps.state.detailSectionUi;
    if (detailUi.editingTitleCardId === id) {
      detailUi.editingTitleCardId = null;
      detailUi.titleDraft = "";
    }
    this.patchCard(id, { title: next });
  }

  updateCardPriority(id: string, priority: TaskfoldPriority): void {
    const seq = this.setPendingCardField(id, "priority", priority);
    this.patchCard(id, { priority }, () => this.clearPendingCardField(id, "priority", seq));
  }

  updateCardLabels(id: string, labels: string[]): void {
    this.patchCard(id, { labels });
  }

  /** 详情右栏与内联字段的就地更新：只发改动的字段，带前端读到的 revision 做 CAS。 */
  private patchCard(id: string, patch: Record<string, unknown>, onFinally?: () => void): void {
    void this.deps.mutate(
      async () => {
        const expectedRevision = this.deps.cardRevision(id);
        try {
          const result = await this.deps.getHost().request("taskfold.cards.update", {
            id,
            ...patch,
            ...this.deps.casParams(expectedRevision),
          });
          await this.deps.applyCardWriteResult(result, id, expectedRevision);
        } finally {
          onFinally?.();
        }
      },
      { closeModal: false, queue: true },
    );
  }

  /** 标记阻塞（能力开关 `cardFlow`）：卡留在原状态，只打标记并记原因。 */
  blockCard(id: string, reason: string): void {
    const prevRevision = this.deps.cardRevision(id);
    void this.deps.mutate(
      async () => {
        const result = await this.deps.getHost().request("taskfold.cards.block", {
          id,
          reason: reason.trim() || undefined,
        });
        this.deps.syncCardDraftRevision(result, id, prevRevision);
        this.deps.state.cardBlockFormOpen = false;
      },
      { closeModal: false },
    );
  }

  unblockCard(id: string): void {
    const prevRevision = this.deps.cardRevision(id);
    void this.deps.mutate(
      async () => {
        const result = await this.deps.getHost().request("taskfold.cards.unblock", { id });
        this.deps.syncCardDraftRevision(result, id, prevRevision);
      },
      { closeModal: false },
    );
  }

  /** 加入派发队列：人工批准 agent 来领这张卡。 */
  promoteCard(id: string): void {
    const prevRevision = this.deps.cardRevision(id);
    void this.deps.mutate(
      async () => {
        const result = await this.deps.getHost().request("taskfold.cards.promote", { id });
        this.deps.syncCardDraftRevision(result, id, prevRevision);
      },
      { closeModal: false },
    );
  }

  /** 复制：同项目新建一张卡，带走备注、优先级、负责人、标签、里程碑；状态回到项目默认的未开始状态。 */
  duplicateCard(id: string): void {
    const project = this.deps.state.project;
    const card = project?.cards.find((candidate) => candidate.id === id);
    if (!project || !card) {
      return;
    }
    void this.deps.mutate(
      async () => {
        const response = await this.deps.getHost().request<{ card: { id: string } }>(
          "taskfold.cards.create",
          {
            boardId: project.board.id,
            title: i18n.t("taskfoldProject.duplicateTitle", { title: card.title }),
            notes: card.notes,
            priority: card.priority,
            agentId: card.agentId,
            labels: card.labels,
            ...(card.milestoneId ? { milestoneId: card.milestoneId } : {}),
          },
        );
        // 备注里的图片引用指向原卡的文件夹，原卡一删就裂：把图拷到新卡，引用改成新卡的。
        if (card.notes) {
          const notes = await this.deps.cardImages.copyImages(
            card.id,
            response.card.id,
            card.notes,
          );
          if (notes !== card.notes) {
            await this.deps.getHost().request("taskfold.cards.update", {
              id: response.card.id,
              notes,
            });
          }
        }
        this.deps.openModal({ kind: "card-detail", cardId: response.card.id });
      },
      { closeModal: false },
    );
  }

  async deleteCard(id: string): Promise<void> {
    const card = this.deps.state.project?.cards.find((candidate) => candidate.id === id);
    if (!card) {
      return;
    }
    if (
      !(await this.deps
        .getHost()
        .confirm(i18n.t("taskfoldProject.deleteCardConfirm", { title: card.title })))
    ) {
      return;
    }
    void this.deps.mutate(async () => {
      await this.deps.getHost().request("taskfold.cards.delete", { id });
    });
  }

  archiveCard(id: string, archived: boolean): void {
    void this.deps.mutate(
      async () => {
        await this.deps.getHost().request("taskfold.cards.archive", { id, archived });
      },
      { closeModal: false },
    );
  }

  moveCardMilestone(id: string, milestoneId?: string, position?: number): void {
    const project = this.deps.state.project;
    if (project?.board.archivedAt) {
      return;
    }
    const seq =
      position === undefined
        ? this.setPendingCardField(id, "milestoneId", milestoneId ?? "")
        : undefined;
    void this.deps.mutate(
      async () => {
        const expectedRevision = this.deps.cardRevision(id);
        try {
          const result = await this.deps.getHost().request("taskfold.cards.moveMilestone", {
            id,
            ...(milestoneId ? { milestoneId } : {}),
            ...(position !== undefined ? { position } : {}),
            ...this.deps.casParams(expectedRevision),
          });
          await this.deps.applyCardWriteResult(result, id, expectedRevision);
        } finally {
          if (seq !== undefined) {
            this.clearPendingCardField(id, "milestoneId", seq);
          }
        }
      },
      { closeModal: false, queue: true },
    );
  }

  moveCardRequirement(id: string, requirementId?: string): void {
    const project = this.deps.state.project;
    if (project?.board.archivedAt) {
      return;
    }
    const seq = this.setPendingCardField(id, "requirementId", requirementId ?? "");
    void this.deps.mutate(
      async () => {
        const prevRevision = this.deps.cardRevision(id);
        try {
          const result = await this.deps.getHost().request("taskfold.cards.requirement.set", {
            id,
            ...(requirementId ? { requirementId } : {}),
          });
          this.deps.syncCardDraftRevision(result, id, prevRevision);
        } finally {
          this.clearPendingCardField(id, "requirementId", seq);
        }
      },
      { closeModal: false, queue: true },
    );
  }

  /**
   * 聚焦某个需求子树 / 退出聚焦（需求/24 §四 P4，「子看板」的轻形态）：纯会话态，不写 `boardView`、
   * 不发给宿主；从详情或列菜单里点，顺手关掉弹窗并切到看板。
   */
  focusRequirement(requirementId?: string): void {
    const { state } = this.deps;
    this.deps.closeModal();
    state.focusRequirementId = requirementId ?? null;
    if (requirementId) {
      state.screen = "board";
    }
    this.deps.requestUpdate();
  }

  /**
   * 「显示全部」：撤掉会话聚焦，并把当前视图的过滤也清掉。只清会话态的话，视图自身的过滤还在，
   * 用户会觉得按钮没生效。过滤是偏好数据（不动卡片），改了随视图一起存。
   */
  clearRequirementFocus(): void {
    const { state } = this.deps;
    state.focusRequirementId = null;
    const project = state.project;
    if (project) {
      const settings = projectBoardViewSettings(project.board);
      const active = activeTaskfoldBoardView(settings);
      if (active.filter) {
        this.updateBoardView(clearBoardViewFilter(settings, active.id));
      }
    }
    this.deps.requestUpdate();
  }

  /** 视图表单（新建 / 改当前视图）：名字与「只看某需求子树」整体覆盖，提交后成为当前视图。 */
  saveBoardView(data: Record<string, string>): void {
    const project = this.deps.state.project;
    if (!project) {
      return;
    }
    const settings = projectBoardViewSettings(project.board);
    const patch = { name: data.name ?? "", requirementId: data.requirementId ?? "" };
    const viewId = data.viewId?.trim();
    const next = viewId
      ? updateBoardViewEntry(settings, viewId, patch)
      : createBoardView(settings, patch).settings;
    this.updateBoardView(next);
    this.deps.closeModal();
  }

  /** 删一个视图；只剩一个视图时不动（界面也会把删除按钮藏起来）。 */
  deleteBoardView(viewId: string): void {
    const project = this.deps.state.project;
    if (!project) {
      return;
    }
    const next = removeBoardView(projectBoardViewSettings(project.board), viewId);
    if (next) {
      this.updateBoardView(next);
    }
    this.deps.closeModal();
  }

  updateBoardView(boardView: TaskfoldBoardViewSettings): void {
    const project = this.deps.state.project;
    if (!project || project.board.archivedAt) {
      return;
    }
    void this.deps.mutate(
      async () => {
        await this.deps.getHost().request("taskfold.projects.boardView.update", {
          id: project.board.id,
          boardView,
        });
      },
      { closeModal: false },
    );
  }

  setGraphMode(mode: TaskfoldProjectUiState["graphMode"]): void {
    this.deps.state.graphMode = mode;
    this.deps.requestUpdate();
  }

  setGraphZoom(zoom: number): void {
    this.deps.state.graphZoom = Math.min(1.5, Math.max(0.7, Math.round(zoom * 10) / 10));
    this.deps.requestUpdate();
  }

  createGraphRelation(
    source: string,
    target: string,
    type: Exclude<GraphRelation, "contains">,
  ): void {
    const prevRevision = this.deps.cardRevision(source);
    void this.deps.mutate(
      async () => {
        const result = await this.deps.getHost().request("taskfold.cards.relation.create", {
          id: source,
          target,
          type,
        });
        this.deps.syncCardDraftRevision(result, source, prevRevision);
      },
      { closeModal: false },
    );
  }

  deleteGraphRelation(
    source: string,
    target: string,
    type: Exclude<GraphRelation, "contains">,
  ): void {
    const prevRevision = this.deps.cardRevision(source);
    void this.deps.mutate(
      async () => {
        const result = await this.deps.getHost().request("taskfold.cards.relation.delete", {
          id: source,
          target,
          type,
        });
        this.deps.syncCardDraftRevision(result, source, prevRevision);
      },
      { closeModal: false },
    );
  }

  moveCardProject(id: string, boardId: string, milestoneId: string): void {
    const target = this.deps.state.projects.find((project) => project.id === boardId);
    if (!target || !milestoneId) {
      return;
    }
    void this.deps.mutate(async () => {
      await this.deps.getHost().request("taskfold.cards.moveProject", {
        id,
        boardId,
        milestoneId,
      });
    });
  }

  selectMoveCardProjectTarget(cardId: string, boardId: string): void {
    const { state } = this.deps;
    if (!boardId) {
      state.modal = { kind: "move-project", cardId };
      this.deps.requestUpdate();
      return;
    }
    state.modal = { kind: "move-project", cardId, boardId };
    state.busy = true;
    state.error = null;
    this.deps.requestUpdate();
    void this.deps
      .getHost()
      .request<ProjectResponse>("taskfold.projects.get", { id: boardId })
      .then((response) => {
        const modal = state.modal;
        if (
          modal?.kind === "move-project" &&
          modal.cardId === cardId &&
          modal.boardId === boardId
        ) {
          state.modal = { ...modal, targetProject: response.project };
        }
      })
      .catch((error) => {
        state.error = errorMessage(error);
      })
      .finally(() => {
        state.busy = false;
        if (!this.deps.isStopped()) {
          this.deps.requestUpdate();
        }
      });
  }

  reorderMilestones(milestoneIds: string[]): void {
    const project = this.deps.state.project;
    if (!project || project.board.archivedAt) {
      return;
    }
    void this.deps.mutate(
      async () => {
        await this.deps.getHost().request("taskfold.projects.milestones.reorder", {
          boardId: project.board.id,
          milestoneIds,
        });
      },
      { closeModal: false },
    );
  }

  saveMilestone(data: Record<string, string>): void {
    const project = this.deps.state.project;
    if (!project) {
      return;
    }
    void this.deps.mutate(async () => {
      if (data.id) {
        await this.deps.getHost().request("taskfold.projects.milestones.update", {
          id: data.id,
          title: data.title,
          description: data.description,
          color: data.color,
        });
        return;
      }
      await this.deps.getHost().request("taskfold.projects.milestones.create", {
        boardId: project.board.id,
        title: data.title,
        description: data.description,
        color: data.color,
      });
    });
  }

  async completeMilestone(id: string): Promise<void> {
    if (
      !(await this.deps.getHost().confirm(i18n.t("taskfoldProject.completeMilestoneConfirm")))
    ) {
      return;
    }
    void this.deps.mutate(
      async () => {
        await this.deps.getHost().request("taskfold.projects.milestones.complete", { id });
      },
      { closeModal: false },
    );
  }

  async archiveMilestone(id: string, archived: boolean): Promise<void> {
    if (
      archived &&
      !(await this.deps.getHost().confirm(i18n.t("taskfoldProject.archiveMilestoneConfirm")))
    ) {
      return;
    }
    void this.deps.mutate(
      async () => {
        await this.deps.getHost().request(
          archived ? "taskfold.projects.milestones.archive" : "taskfold.projects.milestones.restore",
          { id },
        );
      },
      { closeModal: false },
    );
  }
}
