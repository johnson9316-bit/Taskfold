import type {
  TaskfoldProjectDocument,
  TaskfoldProjectDocumentRead,
} from "@taskfold/core/contract/index.js";
import type { TaskfoldHost } from "../host.ts";
import { i18n } from "../i18n/index.ts";
import {
  createCardImageClient,
  createDocumentImageClient,
  isPendingImageRef,
  type CardImageClient,
  type DocumentImageClient,
} from "../lib/card-images.ts";
import type {
  TaskfoldProjectUiState,
  TaskfoldProjectViewController,
} from "../pages/projects/project-view-types.ts";

type ProjectDocumentsResponse = {
  documents: TaskfoldProjectDocument[];
};

type ProjectDocumentReadResponse = {
  preview: TaskfoldProjectDocumentRead;
};

type ProjectDocumentWriteResponse = {
  preview: TaskfoldProjectDocumentRead;
};

export type DocumentControllerDeps = {
  state: TaskfoldProjectUiState;
  getHost: () => TaskfoldHost;
  isConnected: () => boolean;
  isStopped: () => boolean;
  requestUpdate: () => void;
  mutate: (
    action: () => Promise<string | void>,
    options?: { closeModal?: boolean; queue?: boolean },
  ) => Promise<void>;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function normalizeProjectDocument(
  document: TaskfoldProjectDocument,
): TaskfoldProjectDocument {
  return {
    ...document,
    source: document.source ?? "project",
  };
}

export function normalizeProjectDocumentRead(
  preview: TaskfoldProjectDocumentRead,
): TaskfoldProjectDocumentRead {
  return {
    ...preview,
    document: normalizeProjectDocument(preview.document),
  };
}

/** 资料库文档列表、读写、注册、排序以及卡片/文档图片上传解析与灯箱预览协调器。 */
export class DocumentController {
  /** 卡片图片（粘贴进 notes / 评论的截图）：上传、取图缓存、新建卡片时的暂存。 */
  readonly cardImages: CardImageClient;
  /** 资料库文档里的图片：存在文档旁的 `<文档名>.assets/`。 */
  readonly documentImages: DocumentImageClient;
  private readonly viewCardImages: TaskfoldProjectViewController["cardImages"];
  private readonly viewDocumentImages: TaskfoldProjectViewController["documentImages"];

  constructor(private readonly deps: DocumentControllerDeps) {
    const request = (method: string, params: Record<string, unknown>) =>
      this.deps.getHost().request(method, params);
    this.cardImages = createCardImageClient(request);
    this.documentImages = createDocumentImageClient(request);
    this.viewCardImages = {
      upload: (cardId, file) => this.cardImages.upload(cardId, file),
      stage: (file) => this.cardImages.stage(file),
      resolve: (ref) =>
        isPendingImageRef(ref) ? this.cardImages.resolvePending(ref) : this.cardImages.resolve(ref),
      isPending: isPendingImageRef,
    };
    this.viewDocumentImages = {
      upload: (documentId, file) => this.documentImages.upload(documentId, file),
      resolve: (documentId, ref) => this.documentImages.resolve(documentId, ref),
    };
  }

  getViewCardImages(): TaskfoldProjectViewController["cardImages"] {
    return this.viewCardImages;
  }

  getViewDocumentImages(): TaskfoldProjectViewController["documentImages"] {
    return this.viewDocumentImages;
  }

  /** 刷新资料库列表，并在当前选中文档已不存在时清理预览与编辑草稿。 */
  async refreshList(boardId: string, isCurrentGeneration: () => boolean): Promise<void> {
    const { state } = this.deps;
    const documents = await this.deps.getHost().request<ProjectDocumentsResponse>(
      "taskfold.projects.documents.list",
      { boardId, includeHidden: true },
    );
    if (!isCurrentGeneration()) {
      return;
    }
    state.documents = documents.documents.map(normalizeProjectDocument);
    if (
      state.selectedDocumentId &&
      !documents.documents.some((document) => document.id === state.selectedDocumentId)
    ) {
      this.clearSelection();
    }
  }

  clearSelection(): void {
    const { state } = this.deps;
    state.selectedDocumentId = null;
    state.documentPreview = null;
    state.documentPreviewError = null;
    state.documentEditing = false;
    state.documentDraft = null;
  }

  openDocument(id: string): void {
    void this.readDocument(id);
  }

  refreshDocument(): void {
    if (this.deps.state.selectedDocumentId) {
      void this.readDocument(this.deps.state.selectedDocumentId);
    }
  }

  startDocumentEdit(): void {
    const { state } = this.deps;
    const document = state.documents.find((candidate) => candidate.id === state.selectedDocumentId);
    const preview = state.documentPreview;
    if (
      !document ||
      !preview ||
      preview.document.id !== document.id ||
      (document.type !== "markdown" && !(document.type === "path" && preview.source === "path"))
    ) {
      return;
    }
    state.documentDraft ??= preview.content;
    state.documentEditing = true;
    state.documentPreviewError = null;
    this.deps.requestUpdate();
  }

  previewDocumentDraft(): void {
    const { state } = this.deps;
    if (state.documentDraft === null) {
      return;
    }
    state.documentEditing = false;
    this.deps.requestUpdate();
  }

  cancelDocumentEdit(): void {
    const { state } = this.deps;
    state.documentEditing = false;
    state.documentDraft = null;
    state.documentPreviewError = null;
    this.deps.requestUpdate();
  }

  saveDocumentContent(): void {
    const { state } = this.deps;
    const document = state.documents.find((candidate) => candidate.id === state.selectedDocumentId);
    const preview = state.documentPreview;
    const content = state.documentDraft;
    if (
      state.busy ||
      !document ||
      !preview ||
      preview.document.id !== document.id ||
      content === null
    ) {
      return;
    }
    if (!this.deps.isConnected()) {
      state.documentPreviewError = i18n.t("taskfoldProject.connectionRequired");
      this.deps.requestUpdate();
      return;
    }
    state.busy = true;
    state.documentPreviewError = null;
    this.deps.requestUpdate();
    void this.deps
      .getHost()
      .request<ProjectDocumentWriteResponse>("taskfold.projects.documents.write", {
        id: document.id,
        content,
        expectedRevision: preview.revision,
      })
      .then((response) => {
        if (state.selectedDocumentId !== document.id) {
          return;
        }
        state.documents = state.documents.map((candidate) =>
          candidate.id === document.id
            ? normalizeProjectDocument(response.preview.document)
            : candidate,
        );
        state.documentPreview = normalizeProjectDocumentRead(response.preview);
        state.documentEditing = false;
        state.documentDraft = null;
      })
      .catch((error) => {
        if (state.selectedDocumentId === document.id) {
          state.documentPreviewError = errorMessage(error);
        }
      })
      .finally(() => {
        state.busy = false;
        if (!this.deps.isStopped()) {
          this.deps.requestUpdate();
        }
      });
  }

  async readDocument(id: string): Promise<void> {
    const { state } = this.deps;
    if (state.documentPreviewLoading) {
      return;
    }
    const document = state.documents.find((candidate) => candidate.id === id);
    const selectionChanged = state.selectedDocumentId !== id;
    state.selectedDocumentId = id;
    state.documentPreview = null;
    state.documentPreviewError = null;
    if (selectionChanged || (document && document.type !== "markdown" && document.type !== "path")) {
      state.documentEditing = false;
      state.documentDraft = null;
    }
    if (
      document &&
      (document.type === "link" || document.type === "json" || document.type === "secret_ref")
    ) {
      state.documentPreviewLoading = false;
      state.documentPreview = {
        document: normalizeProjectDocument(document),
        content: document.content ?? "",
        source: "stored",
        revision: `metadata:${document.updatedAt}`,
      };
      this.deps.requestUpdate();
      return;
    }
    state.documentPreviewLoading = true;
    this.deps.requestUpdate();
    try {
      const response = await this.deps.getHost().request<ProjectDocumentReadResponse>(
        "taskfold.projects.documents.read",
        { id },
      );
      if (state.selectedDocumentId === id) {
        state.documentPreview = normalizeProjectDocumentRead(response.preview);
      }
    } catch (error) {
      if (state.selectedDocumentId === id) {
        state.documentPreviewError = errorMessage(error);
      }
    } finally {
      if (state.selectedDocumentId === id) {
        state.documentPreviewLoading = false;
        if (!this.deps.isStopped()) {
          this.deps.requestUpdate();
        }
      }
    }
  }

  saveDocument(data: Record<string, string>): void {
    const { state } = this.deps;
    const project = state.project;
    if (!project) {
      return;
    }
    let updatedSelectedId: string | undefined;
    void this.deps
      .mutate(async () => {
        const common = {
          title: data.title,
          type: data.type,
          summary: data.summary,
          target: data.target,
          content: data.content,
        };
        if (data.id) {
          await this.deps.getHost().request("taskfold.projects.documents.update", {
            id: data.id,
            ...common,
          });
          if (state.selectedDocumentId === data.id) {
            updatedSelectedId = data.id;
          }
          return;
        }
        await this.deps.getHost().request("taskfold.projects.documents.create", {
          boardId: project.board.id,
          key: data.key,
          section: data.section,
          ...common,
        });
      })
      .then(() => {
        if (updatedSelectedId && state.selectedDocumentId === updatedSelectedId) {
          void this.readDocument(updatedSelectedId);
        }
      });
  }

  hideDocument(id: string, hidden: boolean): void {
    void this.deps.mutate(
      async () => {
        await this.deps.getHost().request(
          hidden ? "taskfold.projects.documents.hide" : "taskfold.projects.documents.restore",
          { id },
        );
      },
      { closeModal: false },
    );
  }

  async deleteDocument(id: string): Promise<void> {
    if (!(await this.deps.getHost().confirm(i18n.t("taskfoldProject.common.delete")))) {
      return;
    }
    void this.deps.mutate(
      async () => {
        await this.deps.getHost().request("taskfold.projects.documents.delete", { id });
      },
      { closeModal: false },
    );
  }

  reorderDocuments(documentIds: string[]): void {
    const project = this.deps.state.project;
    if (!project) {
      return;
    }
    void this.deps.mutate(
      async () => {
        await this.deps.getHost().request("taskfold.projects.documents.reorder", {
          boardId: project.board.id,
          documentIds,
        });
      },
      { closeModal: false },
    );
  }

  openImagePreview(items: Array<{ src: string; alt: string }>, index: number): void {
    if (items.length === 0) {
      return;
    }
    const clamped = Math.max(0, Math.min(index, items.length - 1));
    this.deps.state.cardImagePreview = { items, index: clamped };
    this.deps.requestUpdate();
  }

  closeImagePreview(): void {
    if (!this.deps.state.cardImagePreview) {
      return;
    }
    this.deps.state.cardImagePreview = null;
    this.deps.requestUpdate();
  }
}
