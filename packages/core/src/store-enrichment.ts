import { randomUUID } from "node:crypto";
import type {
  TaskfoldAttachment,
  TaskfoldCard,
  TaskfoldNotification,
  TaskfoldQuestion,
  TaskfoldWorkerLog,
} from "./contract/index.js";
import {
  cardQuestions,
  MAX_OPEN_CARD_QUESTIONS,
  MAX_OPEN_QUESTION_BYTES,
  MAX_QUESTION_ACTOR_LENGTH,
  MAX_QUESTION_ANSWER_LENGTH,
  MAX_QUESTION_TEXT_LENGTH,
  openQuestionBytes,
} from "./card-questions.js";
import type { PersistedTaskfoldAttachment } from "./persistence-types.js";
import { taskfoldCardImageRef, type TaskfoldCardImageStore } from "./file-store-card-images.js";
import { phasePatch } from "./card-phase.js";
import {
  assertCanMutateClaimedCard,
  capText,
  cardBoardId,
  cardRunId,
  cardSessionKey,
  closeRunningAttempts,
} from "./store-card-helpers.js";
import {
  MAX_CARD_ARTIFACTS,
  MAX_CARD_ATTACHMENTS,
  MAX_CARD_NOTIFICATIONS,
  MAX_CARD_PROOF,
  MAX_CARD_WORKER_LOGS,
} from "./store-constants.js";
import { TaskfoldCoreStore } from "./store-core.js";
import type {
  TaskfoldArtifactInput,
  TaskfoldAttachmentInput,
  TaskfoldCardImageContent,
  TaskfoldCardImageInput,
  TaskfoldCardImageResult,
  TaskfoldMutationScope,
  TaskfoldProofInput,
  TaskfoldProtocolViolationInput,
  TaskfoldQuestionAnswerInput,
  TaskfoldQuestionAskInput,
  TaskfoldQuestionWithdrawInput,
  TaskfoldWorkerLogInput,
} from "./store-inputs.js";
import {
  clearDiagnostics,
  normalizeArtifact,
  normalizeAttachmentInput,
  normalizeBoundedString,
  normalizeCardImageInput,
  normalizeProofInput,
} from "./store-normalizers.js";

export class TaskfoldEnrichmentStore extends TaskfoldCoreStore {
  async addProof(
    id: string,
    input: TaskfoldProofInput,
    scope?: TaskfoldMutationScope,
  ): Promise<TaskfoldCard> {
    const now = Date.now();
    const proof = normalizeProofInput(input, now);
    return await this.updateMetadata(
      id,
      (existing) => {
        assertCanMutateClaimedCard(existing, scope);
        const metadata = clearDiagnostics(existing.metadata, ["missing_proof"]);
        return {
          ...metadata,
          proof: [...(metadata.proof ?? []), proof].slice(-MAX_CARD_PROOF),
        };
      },
      { preserveProofId: proof.id },
    );
  }

  async addProofWithArtifact(
    id: string,
    proofInput: TaskfoldProofInput,
    artifactInput: TaskfoldArtifactInput,
    scope?: TaskfoldMutationScope,
  ): Promise<TaskfoldCard> {
    const now = Date.now();
    const proof = normalizeProofInput(proofInput, now);
    const artifact = normalizeArtifact({ ...artifactInput, createdAt: now });
    if (!artifact) {
      throw new Error("artifact url or path is required.");
    }
    return await this.updateMetadata(
      id,
      (existing) => {
        assertCanMutateClaimedCard(existing, scope);
        const metadata = clearDiagnostics(existing.metadata, ["missing_proof"]);
        return {
          ...metadata,
          proof: [...(metadata.proof ?? []), proof].slice(-MAX_CARD_PROOF),
          artifacts: [...(metadata.artifacts ?? []), artifact].slice(-MAX_CARD_ARTIFACTS),
        };
      },
      { preserveProofId: proof.id },
    );
  }

  async addArtifact(
    id: string,
    input: TaskfoldArtifactInput,
    scope?: TaskfoldMutationScope,
  ): Promise<TaskfoldCard> {
    const artifact = normalizeArtifact({ ...input, createdAt: Date.now() });
    if (!artifact) {
      throw new Error("artifact url or path is required.");
    }
    return await this.updateMetadata(id, (existing) => {
      assertCanMutateClaimedCard(existing, scope);
      const metadata = clearDiagnostics(existing.metadata, ["missing_proof"]);
      return {
        ...metadata,
        artifacts: [...(metadata.artifacts ?? []), artifact].slice(-MAX_CARD_ARTIFACTS),
      };
    });
  }

  async deleteProof(
    id: string,
    proofId: string,
    scope?: TaskfoldMutationScope,
  ): Promise<TaskfoldCard> {
    return await this.updateMetadata(id, (existing) => {
      assertCanMutateClaimedCard(existing, scope);
      const proof = existing.metadata?.proof ?? [];
      if (!proof.some((entry) => entry.id === proofId)) {
        throw new Error(`proof not found: ${proofId}`);
      }
      return {
        ...existing.metadata,
        proof: proof.filter((entry) => entry.id !== proofId),
      };
    });
  }

  async deleteArtifact(
    id: string,
    artifactId: string,
    scope?: TaskfoldMutationScope,
  ): Promise<TaskfoldCard> {
    return await this.updateMetadata(id, (existing) => {
      assertCanMutateClaimedCard(existing, scope);
      const artifacts = existing.metadata?.artifacts ?? [];
      if (!artifacts.some((entry) => entry.id === artifactId)) {
        throw new Error(`artifact not found: ${artifactId}`);
      }
      return {
        ...existing.metadata,
        artifacts: artifacts.filter((entry) => entry.id !== artifactId),
      };
    });
  }

  async addAttachment(
    id: string,
    input: TaskfoldAttachmentInput,
    scope?: TaskfoldMutationScope,
  ): Promise<TaskfoldCard> {
    return await this.retryOnRevisionConflict(async () => await this.enqueueMutation(async () => {
      const existing = await this.get(id);
      if (!existing) {
        throw new Error(`card not found: ${id}`);
      }
      assertCanMutateClaimedCard(existing, scope);
      const now = Date.now();
      const { attachment, contentBase64 } = normalizeAttachmentInput(id, input, now);
      await this.attachmentStore.register(attachment.id, {
        version: 1,
        attachment,
        contentBase64,
      });
      try {
        const updated = await this.updateCard(id, {
          metadata: {
            ...clearDiagnostics(existing.metadata, ["missing_proof"]),
            attachments: [...(existing.metadata?.attachments ?? []), attachment].slice(
              -MAX_CARD_ATTACHMENTS,
            ),
          },
        }, { expectedRevision: existing.revision });
        if (!updated.metadata?.attachments?.some((entry) => entry.id === attachment.id)) {
          await this.attachmentStore.delete(attachment.id);
          throw new Error("attachment metadata was trimmed before it could be indexed.");
        }
        return updated;
      } catch (error) {
        await this.attachmentStore.delete(attachment.id);
        throw error;
      }
    }));
  }

  /**
   * 给卡片存一张图（粘贴进 notes / 评论的截图），写到 `attachments/<卡 uuid>/`。
   * 不动卡片本身（不涨 revision）：文件夹就是真相，引用由调用方写进 Markdown。
   * `id` 必须是卡 uuid。大小不设业务上限（受调用方传输层限制）。
   */
  async addCardImage(id: string, input: TaskfoldCardImageInput): Promise<TaskfoldCardImageResult> {
    const images = this.requireCardImageStore();
    const card = await this.get(id);
    if (!card) {
      throw new Error(`card not found: ${id}`);
    }
    const { extension, bytes, mimeType } = normalizeCardImageInput(input);
    const name = await images.put(card.id, extension, bytes);
    return {
      cardId: card.id,
      name,
      ref: taskfoldCardImageRef(card.id, name),
      mimeType,
      byteSize: bytes.byteLength,
    };
  }

  async getCardImage(id: string, name: string): Promise<TaskfoldCardImageContent | undefined> {
    const images = this.requireCardImageStore();
    const image = await images.get(id.trim(), name.trim());
    return image
      ? { name: name.trim(), mimeType: image.mimeType, contentBase64: Buffer.from(image.bytes).toString("base64") }
      : undefined;
  }

  private requireCardImageStore(): TaskfoldCardImageStore {
    if (!this.cardImageStore) {
      throw new Error("card images are not supported by this store backend");
    }
    return this.cardImageStore;
  }

  async listAttachments(id: string): Promise<{
    card: TaskfoldCard;
    attachments: TaskfoldAttachment[];
  }> {
    const card = await this.get(id);
    if (!card) {
      throw new Error(`card not found: ${id}`);
    }
    return { card, attachments: card.metadata?.attachments ?? [] };
  }

  async getAttachment(id: string): Promise<PersistedTaskfoldAttachment | undefined> {
    const attachmentId = id.trim();
    const entry = await this.attachmentStore.lookup(attachmentId);
    return entry?.version === 1 ? entry : undefined;
  }

  async deleteAttachment(
    cardId: string,
    attachmentId: string,
    scope?: TaskfoldMutationScope,
  ): Promise<TaskfoldCard> {
    return await this.retryOnRevisionConflict(async () => await this.enqueueMutation(async () => {
      const existing = await this.get(cardId);
      if (!existing) {
        throw new Error(`card not found: ${cardId}`);
      }
      assertCanMutateClaimedCard(existing, scope);
      const attachments = existing.metadata?.attachments ?? [];
      if (!attachments.some((attachment) => attachment.id === attachmentId)) {
        throw new Error(`attachment not found: ${attachmentId}`);
      }
      await this.attachmentStore.delete(attachmentId);
      return await this.updateCard(
        cardId,
        {
          metadata: {
            ...existing.metadata,
            attachments: attachments.filter((attachment) => attachment.id !== attachmentId),
          },
        },
        { expectedRevision: existing.revision },
      );
    }));
  }

  async addWorkerLog(
    id: string,
    input: TaskfoldWorkerLogInput,
    scope?: TaskfoldMutationScope,
  ): Promise<TaskfoldCard> {
    const now = Date.now();
    const message = normalizeBoundedString(input.message, undefined, 800, "worker log message");
    if (!message) {
      throw new Error("worker log message is required.");
    }
    const level =
      input.level === "warning" || input.level === "error" || input.level === "info"
        ? input.level
        : "info";
    const sessionKey = normalizeBoundedString(input.sessionKey, undefined, 240, "session key");
    const runId = normalizeBoundedString(input.runId, undefined, 160, "run id");
    const log: TaskfoldWorkerLog = {
      id: randomUUID(),
      level,
      message,
      createdAt: now,
      ...(sessionKey ? { sessionKey } : {}),
      ...(runId ? { runId } : {}),
    };
    return await this.updateMetadata(id, (existing) => {
      assertCanMutateClaimedCard(existing, scope);
      return {
        ...existing.metadata,
        workerLogs: [...(existing.metadata?.workerLogs ?? []), log].slice(-MAX_CARD_WORKER_LOGS),
      };
    });
  }

  async recordProtocolViolation(
    id: string,
    input: TaskfoldProtocolViolationInput = {},
    scope?: TaskfoldMutationScope,
  ): Promise<TaskfoldCard> {
    return await this.retryOnRevisionConflict(async () => await this.enqueueMutation(async () => {
      const card = await this.get(id);
      if (!card) {
        throw new Error(`card not found: ${id}`);
      }
      assertCanMutateClaimedCard(card, scope);
      const now = Date.now();
      const detail =
        normalizeBoundedString(input.detail, undefined, 800, "protocol violation detail") ??
        "Worker stopped without completing or blocking the card.";
      const sessionKey = normalizeBoundedString(input.sessionKey, undefined, 240, "session key");
      const runId = normalizeBoundedString(input.runId, undefined, 160, "run id");
      const log: TaskfoldWorkerLog = {
        id: randomUUID(),
        level: "error",
        message: detail,
        createdAt: now,
        ...(sessionKey ? { sessionKey } : {}),
        ...(runId ? { runId } : {}),
      };
      const execution =
        card.execution?.status === "running"
          ? { ...card.execution, status: "blocked" as const, updatedAt: now }
          : card.execution;
      const attempts = closeRunningAttempts(card.metadata?.attempts, now, "blocked", detail);
      const notification: TaskfoldNotification = {
        id: randomUUID(),
        kind: "failed",
        createdAt: now,
        sequence: this.nextNotificationSequence(now),
        message: capText(detail, 240) ?? "Worker protocol violation.",
        ...(sessionKey || cardSessionKey(card)
          ? { sessionKey: sessionKey ?? cardSessionKey(card) }
          : {}),
        ...(runId || cardRunId(card) ? { runId: runId ?? cardRunId(card) } : {}),
      };
      const registry = await this.statusRegistryFor(cardBoardId(card));
      const blockedPatch = registry.isTerminal(card.status)
        ? undefined
        : phasePatch(card, "blocked", registry, { reason: detail, now });
      return await this.updateCard(card.id, {
        status: blockedPatch?.status ?? card.status,
        ...(execution ? { execution } : {}),
        metadata: {
          ...card.metadata,
          ...(blockedPatch?.flags ?? {}),
          workerLogs: [...(card.metadata?.workerLogs ?? []), log].slice(-MAX_CARD_WORKER_LOGS),
          workerProtocol: {
            state: "violated",
            updatedAt: now,
            detail,
          },
          claim: undefined,
          ...(attempts ? { attempts } : {}),
          failureCount: (card.metadata?.failureCount ?? 0) + 1,
          notifications: [...(card.metadata?.notifications ?? []), notification].slice(
            -MAX_CARD_NOTIFICATIONS,
          ),
        },
      }, { expectedRevision: card.revision });
    }));
  }

  /**
   * 在卡上记一条未答问题（card-88）。未答问题最多 {@link MAX_OPEN_CARD_QUESTIONS} 条、合计不超过
   * {@link MAX_OPEN_QUESTION_BYTES}：未答问题不参与 metadata 预算裁剪，所以单独封顶。
   * 问题不受 claim 约束：提问 / 回答不改变谁在干这张卡。
   */
  async askQuestion(
    id: string,
    input: TaskfoldQuestionAskInput,
  ): Promise<{ card: TaskfoldCard; question: TaskfoldQuestion }> {
    const text = normalizeBoundedString(input.text, undefined, MAX_QUESTION_TEXT_LENGTH, "question text");
    if (!text) {
      throw new Error("question text is required.");
    }
    const askedBy = normalizeBoundedString(input.askedBy, undefined, MAX_QUESTION_ACTOR_LENGTH, "askedBy");
    const question: TaskfoldQuestion = {
      id: randomUUID(),
      text,
      status: "open",
      askedAt: Date.now(),
      ...(askedBy ? { askedBy } : {}),
    };
    const card = await this.updateMetadata(
      id,
      (existing) => {
        const questions = [...cardQuestions(existing), question];
        if (questions.filter((question) => question.status === "open").length > MAX_OPEN_CARD_QUESTIONS) {
          throw new Error(
            `card already has ${MAX_OPEN_CARD_QUESTIONS} unanswered questions; wait for answers before asking more.`,
          );
        }
        if (openQuestionBytes(questions) > MAX_OPEN_QUESTION_BYTES) {
          throw new Error("unanswered questions on this card are too long; shorten the question.");
        }
        return { ...existing.metadata, questions };
      },
      { allowQuestionWrites: true },
    );
    return { card, question };
  }

  /** 一次回答多条未答问题；任何一条不是未答状态就整体拒绝，一条都不写。 */
  async answerQuestions(id: string, input: TaskfoldQuestionAnswerInput): Promise<TaskfoldCard> {
    if (!Array.isArray(input.answers) || input.answers.length === 0) {
      throw new Error("answers must be a non-empty array of { questionId, answer }.");
    }
    const answers = new Map<string, string>();
    for (const entry of input.answers as unknown[]) {
      const record = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
      const questionId = normalizeBoundedString(record.questionId, undefined, 200, "questionId");
      const answer = normalizeBoundedString(record.answer, undefined, MAX_QUESTION_ANSWER_LENGTH, "answer");
      if (!questionId || !answer) {
        throw new Error("each answer needs a questionId and a non-empty answer.");
      }
      answers.set(questionId, answer);
    }
    const answeredBy = normalizeBoundedString(
      input.answeredBy,
      undefined,
      MAX_QUESTION_ACTOR_LENGTH,
      "answeredBy",
    );
    return await this.updateMetadata(
      id,
      (existing) => {
        const now = Date.now();
        const questions = cardQuestions(existing);
        for (const questionId of answers.keys()) {
          const target = questions.find((question) => question.id === questionId);
          if (!target) {
            throw new Error(`question not found on this card: ${questionId}`);
          }
          if (target.status !== "open") {
            throw new Error(`question is already ${target.status}: ${questionId}`);
          }
        }
        return {
          ...existing.metadata,
          questions: questions.map((question) => {
            const answer = answers.get(question.id);
            return answer === undefined
              ? question
              : {
                  ...question,
                  status: "answered" as const,
                  answer,
                  answeredAt: now,
                  ...(answeredBy ? { answeredBy } : {}),
                };
          }),
        };
      },
      { allowQuestionWrites: true },
    );
  }

  /** 撤回一条未答问题（提问方不再需要回答）。 */
  async withdrawQuestion(id: string, input: TaskfoldQuestionWithdrawInput): Promise<TaskfoldCard> {
    const questionId = normalizeBoundedString(input.questionId, undefined, 200, "questionId");
    if (!questionId) {
      throw new Error("questionId is required.");
    }
    return await this.updateMetadata(
      id,
      (existing) => {
        const questions = cardQuestions(existing);
        const target = questions.find((question) => question.id === questionId);
        if (!target) {
          throw new Error(`question not found on this card: ${questionId}`);
        }
        if (target.status !== "open") {
          throw new Error(`question is already ${target.status}: ${questionId}`);
        }
        const withdrawnAt = Date.now();
        return {
          ...existing.metadata,
          questions: questions.map((question) =>
            question.id === questionId ? { ...question, status: "withdrawn" as const, withdrawnAt } : question,
          ),
        };
      },
      { allowQuestionWrites: true },
    );
  }
}
