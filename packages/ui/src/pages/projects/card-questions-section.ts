// 卡片上的结构化问题（card-88）与 agent 申请完成后的批准（card-89）在看板里的样子：卡片上的
// 「? N」徽标、详情里的问题区（多题一次提交、可撤回）、review 阶段的「批准完成」按钮。
// 都不放进 renderCardFlow：VS Code 的 cardFlow 能力是关的，问题与批准在两个宿主上都要能用。
import { html, nothing } from "lit";
import { cardPhase } from "@taskfold/core/card-phase.js";
import { cardQuestions, openQuestions } from "@taskfold/core/card-questions.js";
import type { TaskfoldCard, TaskfoldQuestion } from "@taskfold/core/contract/index.js";
import type { TaskfoldStatusRegistry } from "@taskfold/core/status-registry.js";
import { t } from "../../i18n/index.ts";
import { statusLabel } from "../../lib/statuses.ts";
import type { TaskfoldProjectViewController } from "./project-view-types.ts";

export function renderQuestionBadge(card: TaskfoldCard) {
  const count = openQuestions(card).length;
  if (count === 0) {
    return nothing;
  }
  const label = t("taskfoldProject.questions.badge", { count: String(count) });
  return html`<span class="taskfold-project__mark tf-mark-question" title=${label} aria-label=${label}>? ${count}</span>`;
}

/** 看板控制栏的「等你回答（N）」开关：没有在等的问题、开关也没开时不显示。 */
export function renderQuestionFilter(controller: TaskfoldProjectViewController, waiting: number) {
  const active = controller.state.questionFilter;
  if (waiting === 0 && !active) {
    return nothing;
  }
  return html`
    <button
      type="button"
      class="taskfold-project__question-filter ${active ? "tf-is-active" : ""}"
      aria-pressed=${active ? "true" : "false"}
      title=${t("taskfoldProject.questions.filterHelp")}
      data-taskfold-action="question-filter"
      @click=${() => {
        controller.state.questionFilter = !active;
        controller.requestUpdate();
      }}
    >${t("taskfoldProject.questions.filter", { count: String(waiting) })}</button>
  `;
}

function questionMeta(question: TaskfoldQuestion, locale?: string): string {
  const time = new Date(question.askedAt).toLocaleString(locale || undefined, { dateStyle: "short", timeStyle: "short" });
  return question.askedBy ? `${t("taskfoldProject.questions.askedBy", { name: question.askedBy })} · ${time}` : time;
}

export function renderQuestionsSection(controller: TaskfoldProjectViewController, card: TaskfoldCard) {
  const questions = cardQuestions(card);
  if (questions.length === 0) {
    return nothing;
  }
  const open = questions.filter((question) => question.status === "open");
  const closed = questions.filter((question) => question.status !== "open");
  const locked = Boolean(
    controller.state.busy ||
      controller.state.project?.board.archivedAt ||
      card.metadata?.archivedAt,
  );
  return html`
    <details class="taskfold-project__detail-section taskfold-project__questions ${open.length > 0 ? "tf-has-open" : ""}" open>
      <summary>
        ${t("taskfoldProject.questions.title")}
        ${open.length ? html` <small class="tf-question-count">${open.length}</small>` : nothing}
      </summary>
      ${open.length
        ? html`
            <form
              class="taskfold-project__question-form"
              data-taskfold-form="answer-questions"
              @submit=${(event: SubmitEvent) => {
                event.preventDefault();
                if (locked) {
                  return;
                }
                const form = new FormData(event.currentTarget as HTMLFormElement);
                const answers = open
                  .map((question) => ({ questionId: question.id, answer: String(form.get(`answer-${question.id}`) ?? "").trim() }))
                  .filter((entry) => entry.answer);
                if (answers.length > 0) {
                  controller.answerQuestions(card.id, answers);
                }
              }}
            >
              ${open.map(
                (question) => html`
                  <div class="taskfold-project__question" data-question-id=${question.id}>
                    <p class="taskfold-project__question-text">${question.text}</p>
                    <small>${questionMeta(question, controller.locale)}</small>
                    <textarea
                      name=${`answer-${question.id}`}
                      rows="2"
                      placeholder=${t("taskfoldProject.questions.answerPlaceholder")}
                      aria-label=${question.text}
                      ?disabled=${locked}
                    ></textarea>
                    <button
                      class="tf-btn tf-btn--ghost tf-btn--sm"
                      type="button"
                      data-taskfold-action="withdraw-question"
                      ?disabled=${locked}
                      @click=${() => controller.withdrawQuestion(card.id, question.id)}
                    >${t("taskfoldProject.questions.withdraw")}</button>
                  </div>
                `,
              )}
              <button class="tf-btn tf-btn--primary tf-btn--sm" type="submit" ?disabled=${locked}>${t("taskfoldProject.questions.submit")}</button>
            </form>
          `
        : nothing}
      ${closed.length
        ? html`
            <details class="taskfold-project__question-history">
              <summary>${t("taskfoldProject.questions.answered", { count: String(closed.length) })}</summary>
              ${closed.map(
                (question) => html`
                  <div class="taskfold-project__question tf-is-closed">
                    <p class="taskfold-project__question-text">${question.text}</p>
                    ${question.status === "answered"
                      ? html`<p class="taskfold-project__question-answer">${question.answer}</p>
                          <small>${question.answeredBy
                            ? t("taskfoldProject.questions.answeredBy", { name: question.answeredBy })
                            : ""}</small>`
                      : html`<small>${t("taskfoldProject.questions.withdrawn")}</small>`}
                  </div>
                `,
              )}
            </details>
          `
        : nothing}
    </details>
  `;
}

/** review 阶段的卡：agent 已经 `taskfold submit` 附证据申请完成，人在这里批准。 */
export function renderApproveCompletion(
  controller: TaskfoldProjectViewController,
  card: TaskfoldCard,
  registry: TaskfoldStatusRegistry,
) {
  const done = registry.firstOf("completed");
  if (!done || cardPhase(card, registry) !== "review") {
    return nothing;
  }
  const status = statusLabel(done, registry, t);
  const locked = Boolean(
    controller.state.busy ||
      !controller.connected ||
      controller.state.project?.board.archivedAt ||
      card.metadata?.archivedAt,
  );
  return html`
    <div class="taskfold-project__approve">
      <button
        class="tf-btn tf-btn--primary tf-btn--sm"
        type="button"
        data-taskfold-action="approve-completion"
        ?disabled=${locked}
        @click=${() => controller.updateCardStatus(card.id, done)}
      >${t("taskfoldProject.approveCompletion")}</button>
      <small>${t("taskfoldProject.approveCompletionHelp", { status })}</small>
    </div>
  `;
}
