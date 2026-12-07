// 交付核对（card-90）在看板里的样子：完成 / 待验收卡片上的徽标（已合入 / 未合入 / 提交不存在 /
// 无关联提交），详情里逐个列出关联提交。数据来自宿主的 `taskfold.projects.delivery.verify`（git 事实，
// 不落盘），拿不到时什么都不显示。
import { html, nothing } from "lit";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import type { TaskfoldDeliveryResult } from "@taskfold/core/delivery-verify.js";
import { t } from "../../i18n/index.ts";
import type { TaskfoldProjectViewController } from "./project-view-types.ts";

function deliveryResult(controller: TaskfoldProjectViewController, card: TaskfoldCard) {
  const delivery = controller.state.delivery;
  const report = delivery && delivery.boardId === controller.state.project?.board.id ? delivery.report : null;
  if (!report?.base) {
    return undefined;
  }
  const result = report.results.find((entry) => entry.cardId === card.id);
  return result ? { result, base: report.base.ref } : undefined;
}

export function deliveryCheckStateForCard(
  controller: TaskfoldProjectViewController,
  card: TaskfoldCard,
): { state: TaskfoldDeliveryResult["state"]; base: string; commitCount: number } | undefined {
  const found = deliveryResult(controller, card);
  if (!found || found.result.state === "unknown") {
    return undefined;
  }
  return {
    state: found.result.state,
    base: found.base,
    commitCount: found.result.commits.length,
  };
}

function badgeLabel(result: TaskfoldDeliveryResult, base: string): string {
  return t(`taskfoldProject.deliveryCheck.${result.state}`, { base });
}

/**
 * 卡片上的徽标。`none`（没有任何关联提交）只在待验收的卡上显示：已完成的老卡大多没有按卡号写提交，
 * 全显示出来是噪音；待验收时它正是批准前要看的信息。
 */
export function renderDeliveryCheckBadge(controller: TaskfoldProjectViewController, card: TaskfoldCard, phase: string) {
  const found = deliveryResult(controller, card);
  if (!found || found.result.state === "unknown" || (found.result.state === "none" && phase !== "review")) {
    return nothing;
  }
  const { result, base } = found;
  const commits = result.commits.map((commit) => `${commit.sha.slice(0, 7)} ${commit.subject}`).join("\n");
  return html`<span
    class="taskfold-project__mark tf-delivery-${result.state}"
    data-delivery-state=${result.state}
    title=${commits || t("taskfoldProject.deliveryCheck.hint")}
  >${badgeLabel(result, base)}</span>`;
}

export function renderDeliveryCheckSection(controller: TaskfoldProjectViewController, card: TaskfoldCard) {
  const found = deliveryResult(controller, card);
  if (!found || found.result.state === "unknown") {
    return nothing;
  }
  const { result, base } = found;
  return html`
    <details class="taskfold-project__detail-section taskfold-project__delivery-check" ?open=${result.state !== "merged"}>
      <summary>
        ${t("taskfoldProject.deliveryCheck.title")}
        <small class="tf-delivery-${result.state}">${badgeLabel(result, base)}</small>
      </summary>
      <div class="taskfold-project__detail-list">
        ${result.commits.length
          ? result.commits.map(
              (commit) => html`
                <div class="taskfold-project__evidence-item">
                  <span><code>${commit.sha.slice(0, 7)}</code> ${commit.subject}</span>
                  <small>${!commit.exists
                    ? t("taskfoldProject.deliveryCheck.commitMissing")
                    : commit.inBase
                      ? t("taskfoldProject.deliveryCheck.commitInBase", { base })
                      : t("taskfoldProject.deliveryCheck.commitNotInBase", { base })}</small>
                </div>
              `,
            )
          : html`<p class="taskfold-project__detail-empty">${t("taskfoldProject.deliveryCheck.hint")}</p>`}
        ${result.staleEvidence
          ? html`<p class="taskfold-project__detail-empty">${t("taskfoldProject.deliveryCheck.staleEvidence", { base })}</p>`
          : nothing}
      </div>
    </details>
  `;
}
