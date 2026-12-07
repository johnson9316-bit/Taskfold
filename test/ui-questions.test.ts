// @vitest-environment jsdom
// card-88 / card-89 / card-90 在看板里的界面：卡片上的「? N」徽标与「等你回答」筛选、详情里的问题区
// （多题一次提交、可撤回、已答历史）、review 阶段的「批准完成」、完成 / 待验收卡上的交付核对徽标与详情区。
//
// 纯模板函数（card-questions-section.ts / delivery-check-view.ts）用 lit 的 `render()` 渲染进 jsdom，
// controller 只给被测函数用到的字段；整页（筛选、徽标、详情弹窗）走导出的 `renderTaskfoldProjects`。
// 文案用的是默认的英文词条（i18n 单例启动即英文）。
import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskfoldCard, TaskfoldProjectView, TaskfoldQuestion } from "@taskfold/core/contract/index.js";
import type {
  TaskfoldDeliveryCommit,
  TaskfoldDeliveryReport,
  TaskfoldDeliveryResult,
  TaskfoldDeliveryState,
} from "@taskfold/core/delivery-verify.js";
import { createStatusRegistry, UNCONFIGURED_STATUS_REGISTRY } from "@taskfold/core/status-registry.js";
import { bindTaskfoldHost, type TaskfoldHost, type TaskfoldHostEvent } from "../packages/ui/src/host.ts";
import { en } from "../packages/ui/src/i18n/locales/en.ts";
import { zh_CN } from "../packages/ui/src/i18n/locales/zh-CN.ts";
import {
  renderApproveCompletion,
  renderQuestionBadge,
  renderQuestionFilter,
  renderQuestionsSection,
} from "../packages/ui/src/pages/projects/card-questions-section.ts";
import {
  renderDeliveryCheckBadge,
  renderDeliveryCheckSection,
} from "../packages/ui/src/pages/projects/delivery-check-view.ts";
import {
  createTaskfoldProjectUiState,
  renderTaskfoldProjects,
  type TaskfoldProjectViewController,
} from "../packages/ui/src/pages/projects/project-view.ts";
// 副作用导入：注册 <taskfold-app>（看板宿主元素）。
import "../packages/ui/src/project-host.ts";

// 看板列里 `fitToViewport` 会 new ResizeObserver，jsdom 没有。
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as Record<string, unknown>).ResizeObserver = ResizeObserverStub;

const NOW = 1_800_000_000_000;
const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SHA_C = "c".repeat(40);

const cleanups: Array<() => void> = [];

afterEach(() => {
  document.body.innerHTML = "";
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

// --- 夹具 -------------------------------------------------------------------------------------

function question(id: string, overrides: Partial<TaskfoldQuestion> = {}): TaskfoldQuestion {
  return { id, text: `问题 ${id}`, status: "open", askedAt: NOW, ...overrides };
}

function answered(id: string, answer: string, overrides: Partial<TaskfoldQuestion> = {}): TaskfoldQuestion {
  return question(id, { status: "answered", answer, answeredAt: NOW + 1, ...overrides });
}

function withdrawn(id: string): TaskfoldQuestion {
  return question(id, { status: "withdrawn", withdrawnAt: NOW + 1 });
}

function card(id: string, status = "todo", questions?: TaskfoldQuestion[], extra: Partial<TaskfoldCard> = {}): TaskfoldCard {
  return {
    id,
    title: `Card ${id}`,
    status,
    priority: "normal",
    labels: [],
    position: 1000,
    createdAt: 1,
    updatedAt: 1,
    revision: 1,
    ...(questions ? { metadata: { questions } } : {}),
    ...extra,
  } as TaskfoldCard;
}

function projectOf(cards: TaskfoldCard[], boardView?: unknown): TaskfoldProjectView {
  return {
    board: { id: "alpha", name: "Alpha", createdAt: 1, updatedAt: 1, ...(boardView ? { boardView } : {}) },
    milestones: [],
    cards,
    statuses: [],
    statusesConfigured: false,
  } as unknown as TaskfoldProjectView;
}

function commit(sha: string, overrides: Partial<TaskfoldDeliveryCommit> = {}): TaskfoldDeliveryCommit {
  return { sha, subject: `subject of ${sha.slice(0, 7)}`, sources: ["evidence"], exists: true, inBase: false, ...overrides };
}

function result(
  cardId: string,
  state: TaskfoldDeliveryState,
  commits: TaskfoldDeliveryCommit[] = [],
  staleEvidence = false,
): TaskfoldDeliveryResult {
  return { cardId, state, staleEvidence, commits };
}

function report(results: TaskfoldDeliveryResult[], base: TaskfoldDeliveryReport["base"] = { ref: "main", sha: SHA_C }): TaskfoldDeliveryReport {
  return { repoRoot: "/repo", base, results, computedAt: NOW };
}

/** 被测函数只用到 state 与这几个动作；其余字段不给（类型转换）。 */
function makeController(options: {
  project?: TaskfoldProjectView | null;
  delivery?: { boardId: string; report: TaskfoldDeliveryReport } | null;
  busy?: boolean;
  connected?: boolean;
  questionFilter?: boolean;
} = {}) {
  const state = createTaskfoldProjectUiState();
  state.project = options.project === undefined ? projectOf([]) : options.project;
  state.delivery = options.delivery ?? null;
  state.busy = options.busy ?? false;
  state.questionFilter = options.questionFilter ?? false;
  const spies = {
    requestUpdate: vi.fn(),
    answerQuestions: vi.fn(),
    withdrawQuestion: vi.fn(),
    updateCardStatus: vi.fn(),
  };
  const controller = {
    state,
    connected: options.connected ?? true,
    locale: "en",
    ...spies,
  } as unknown as TaskfoldProjectViewController;
  return { controller, state, ...spies };
}

/** 整页渲染用：没列出的 controller 方法（弹窗、拖拽、刷新……）一律空操作。 */
function makePageController(state: ReturnType<typeof createTaskfoldProjectUiState>) {
  const spies = {
    requestUpdate: vi.fn(),
    answerQuestions: vi.fn(),
    withdrawQuestion: vi.fn(),
    updateCardStatus: vi.fn(),
  };
  const base: Record<string | symbol, unknown> = {
    state,
    connected: true,
    locale: "en",
    executionEnabled: false,
    cardEditingEnabled: false,
    projectManagementEnabled: false,
    documentsEnabled: false,
    openCardFileEnabled: false,
    cardFlowEnabled: false,
    ...spies,
  };
  const controller = new Proxy(base, {
    get: (target, prop) => (prop in target ? target[prop] : () => undefined),
  }) as unknown as TaskfoldProjectViewController;
  return { controller, ...spies };
}

function mount(template: unknown): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  render(template as Parameters<typeof render>[0], container);
  return container;
}

function text(element: Element | null | undefined): string {
  return (element?.textContent ?? "").replace(/\s+/g, " ").trim();
}

// --- 卡片上的「? N」徽标 ------------------------------------------------------------------------

describe("renderQuestionBadge", () => {
  it("renders nothing for a card without questions, or with only answered / withdrawn ones", () => {
    for (const questions of [undefined, [], [answered("q1", "好"), withdrawn("q2")]]) {
      const container = mount(renderQuestionBadge(card("c1", "todo", questions)));
      expect(container.querySelector(".tf-mark-question")).toBeNull();
      expect(text(container)).toBe("");
    }
  });

  it("shows \"? 2\" with the tf-mark-question class for two unanswered questions (closed ones do not count)", () => {
    const container = mount(
      renderQuestionBadge(card("c1", "todo", [question("q1"), answered("q2", "好"), question("q3"), withdrawn("q4")])),
    );

    const badge = container.querySelector(".tf-mark-question");
    expect(badge).not.toBeNull();
    expect(badge!.classList.contains("taskfold-project__mark")).toBe(true);
    expect(text(badge)).toBe("? 2");
    expect(badge!.getAttribute("title")).toBe("2 question(s) waiting for your answer");
    expect(badge!.getAttribute("aria-label")).toBe("2 question(s) waiting for your answer");
  });

  it("shows \"? 1\" for a single unanswered question", () => {
    expect(text(mount(renderQuestionBadge(card("c1", "todo", [question("q1")]))))).toBe("? 1");
  });
});

// --- 「等你回答」筛选开关 -----------------------------------------------------------------------

describe("renderQuestionFilter", () => {
  it("renders nothing when nobody is waiting and the filter is off", () => {
    const { controller } = makeController();
    const container = mount(renderQuestionFilter(controller, 0));
    expect(container.querySelector("button")).toBeNull();
  });

  it("stays visible while active even if nobody is waiting, so the filter can be switched off", () => {
    const { controller } = makeController({ questionFilter: true });
    const button = mount(renderQuestionFilter(controller, 0)).querySelector("button");
    expect(button).not.toBeNull();
    expect(button!.getAttribute("aria-pressed")).toBe("true");
    expect(button!.classList.contains("tf-is-active")).toBe(true);
    expect(text(button)).toBe("Waiting for you (0)");
  });

  it("clicking toggles state.questionFilter and asks the host to re-render", () => {
    const { controller, state, requestUpdate } = makeController();
    const container = mount(renderQuestionFilter(controller, 3));
    let button = container.querySelector("button")!;
    expect(text(button)).toBe("Waiting for you (3)");
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.classList.contains("tf-is-active")).toBe(false);
    expect(button.getAttribute("data-taskfold-action")).toBe("question-filter");

    button.click();
    expect(state.questionFilter).toBe(true);
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    // 宿主重新渲染后按钮是「已开」；再点一次关掉。
    render(renderQuestionFilter(controller, 3), container);
    button = container.querySelector("button")!;
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.classList.contains("tf-is-active")).toBe(true);
    button.click();
    expect(state.questionFilter).toBe(false);
    expect(requestUpdate).toHaveBeenCalledTimes(2);
  });
});

// --- 详情里的问题区 ----------------------------------------------------------------------------

describe("renderQuestionsSection", () => {
  const open1 = question("q-open-1", { text: "用 Redis 还是内存缓存？", askedBy: "agent-1" });
  const open2 = question("q-open-2", { text: "要不要兼容旧接口？" });
  const done = answered("q-done", "内存缓存", { text: "缓存放哪？", answeredBy: "board" });
  const gone = withdrawn("q-gone");
  const subject = card("c1", "todo", [open1, open2, done, gone]);

  function mountSection(options: Parameters<typeof makeController>[0] = {}, target: TaskfoldCard = subject) {
    const harness = makeController({ project: projectOf([target]), ...options });
    const container = mount(renderQuestionsSection(harness.controller, target));
    return { ...harness, container };
  }

  function fill(container: HTMLElement, questionId: string, value: string) {
    const textarea = container.querySelector<HTMLTextAreaElement>(`textarea[name="answer-${questionId}"]`);
    expect(textarea, `textarea for ${questionId}`).not.toBeNull();
    textarea!.value = value;
  }

  function submit(container: HTMLElement) {
    container.querySelector<HTMLFormElement>('form[data-taskfold-form="answer-questions"]')!.requestSubmit();
  }

  it("renders nothing for a card without questions", () => {
    const { container } = mountSection({}, card("c1"));
    expect(container.querySelector(".taskfold-project__questions")).toBeNull();
    expect(text(container)).toBe("");
  });

  it("lists every unanswered question with its own textarea, plus the open count in the summary", () => {
    const { container } = mountSection();

    const items = [...container.querySelectorAll(".taskfold-project__question[data-question-id]")];
    expect(items.map((item) => item.getAttribute("data-question-id"))).toEqual(["q-open-1", "q-open-2"]);
    expect(text(items[0]!.querySelector(".taskfold-project__question-text"))).toBe("用 Redis 还是内存缓存？");
    expect(text(items[0]!.querySelector("small"))).toContain("asked by agent-1");
    expect(container.querySelectorAll("textarea")).toHaveLength(2);
    expect(text(container.querySelector("summary"))).toBe("Questions 2");
    expect(container.querySelector("details")!.hasAttribute("open")).toBe(true);
    expect(container.innerHTML).not.toContain("taskfoldProject.");
  });

  it("submits only the answers that were filled in (trimmed), and leaves blank ones out", () => {
    const { container, answerQuestions } = mountSection();
    fill(container, "q-open-1", "  用 Redis  ");
    fill(container, "q-open-2", "   ");

    submit(container);

    expect(answerQuestions).toHaveBeenCalledTimes(1);
    expect(answerQuestions).toHaveBeenCalledWith("c1", [{ questionId: "q-open-1", answer: "用 Redis" }]);
  });

  it("submits every filled answer in one call, in question order", () => {
    const { container, answerQuestions } = mountSection();
    fill(container, "q-open-2", "不兼容");
    fill(container, "q-open-1", "Redis");

    submit(container);

    expect(answerQuestions).toHaveBeenCalledTimes(1);
    expect(answerQuestions).toHaveBeenCalledWith("c1", [
      { questionId: "q-open-1", answer: "Redis" },
      { questionId: "q-open-2", answer: "不兼容" },
    ]);
  });

  it("does not call answerQuestions when nothing was filled in", () => {
    const { container, answerQuestions } = mountSection();
    submit(container);
    expect(answerQuestions).not.toHaveBeenCalled();
  });

  it("the submit event is cancelled so the page never navigates", () => {
    const { container } = mountSection();
    const form = container.querySelector("form")!;
    const event = new Event("submit", { bubbles: true, cancelable: true });
    form.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("withdraw calls withdrawQuestion(cardId, questionId) for that question only, without submitting answers", () => {
    const { container, withdrawQuestion, answerQuestions } = mountSection();
    fill(container, "q-open-1", "先填了一个");

    container
      .querySelector<HTMLButtonElement>('[data-question-id="q-open-2"] [data-taskfold-action="withdraw-question"]')!
      .click();

    expect(withdrawQuestion).toHaveBeenCalledTimes(1);
    expect(withdrawQuestion).toHaveBeenCalledWith("c1", "q-open-2");
    expect(answerQuestions).not.toHaveBeenCalled();
  });

  it("disables the inputs and buttons while a mutation is in flight", () => {
    const { container } = mountSection({ busy: true });
    for (const control of container.querySelectorAll<HTMLElement & { disabled: boolean }>("textarea, button")) {
      expect(control.disabled, control.outerHTML).toBe(true);
    }
  });

  it("answered and withdrawn questions go into the history, with the answer text and who answered", () => {
    const { container } = mountSection();

    const history = container.querySelector(".taskfold-project__question-history")!;
    expect(text(history.querySelector("summary"))).toBe("Answered or withdrawn (2)");
    const closed = [...history.querySelectorAll(".taskfold-project__question.tf-is-closed")];
    expect(closed).toHaveLength(2);
    expect(text(closed[0]!.querySelector(".taskfold-project__question-text"))).toBe("缓存放哪？");
    expect(text(closed[0]!.querySelector(".taskfold-project__question-answer"))).toBe("内存缓存");
    expect(text(closed[0]!.querySelector("small"))).toBe("answered by board");
    expect(closed[1]!.querySelector(".taskfold-project__question-answer")).toBeNull();
    expect(text(closed[1]!.querySelector("small"))).toBe("Withdrawn");
    // 已结束的问题没有输入框，也不会出现在待回答区。
    expect(history.querySelector("textarea")).toBeNull();
    expect(container.querySelector('form [data-question-id="q-done"]')).toBeNull();
  });

  it("with no unanswered question the form is gone and only the history remains", () => {
    const { container } = mountSection({}, card("c1", "todo", [done, gone]));
    expect(container.querySelector("form")).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
    expect(container.querySelector(".tf-question-count")).toBeNull();
    expect(text(container.querySelector(".taskfold-project__question-history summary"))).toBe("Answered or withdrawn (2)");
  });

  it("renders question and answer text as text, never as markup", () => {
    const hostile = card("c1", "todo", [
      question("q1", { text: "<img src=x onerror=alert(1)>" }),
      answered("q2", "<script>alert(1)</script>"),
    ]);
    const { container } = mountSection({}, hostile);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(text(container.querySelector(".taskfold-project__question-text"))).toBe("<img src=x onerror=alert(1)>");
  });
});

// --- review 阶段的「批准完成」 ------------------------------------------------------------------

describe("renderApproveCompletion", () => {
  it("review phase: shows the button; clicking moves the card to the completed status", () => {
    const { controller, updateCardStatus } = makeController();
    const container = mount(renderApproveCompletion(controller, card("c1", "review"), UNCONFIGURED_STATUS_REGISTRY));

    const button = container.querySelector<HTMLButtonElement>('[data-taskfold-action="approve-completion"]');
    expect(button).not.toBeNull();
    expect(text(button)).toBe("Approve completion");
    expect(button!.disabled).toBe(false);
    expect(text(container.querySelector("small"))).toBe(
      "The agent submitted this card with evidence. Approving moves it to Done.",
    );

    button!.click();
    expect(updateCardStatus).toHaveBeenCalledTimes(1);
    expect(updateCardStatus).toHaveBeenCalledWith("c1", "done");
  });

  it("follows the project's own statuses: the review role and the first completed status, not the names", () => {
    const registry = createStatusRegistry([
      { id: "next", category: "unstarted", default: true },
      { id: "dev", category: "started" },
      { id: "qa", name: "测试中", category: "started", role: "review" },
      { id: "shipped", name: "已上线", category: "completed" },
      { id: "dropped", category: "cancelled" },
    ]);
    const { controller, updateCardStatus } = makeController();

    // qa 是 review 阶段：有按钮，批准到 shipped，帮助文字里是项目自己起的名字。
    const container = mount(renderApproveCompletion(controller, card("c1", "qa"), registry));
    expect(text(container.querySelector("small"))).toContain("已上线");
    container.querySelector<HTMLButtonElement>("button")!.click();
    expect(updateCardStatus).toHaveBeenCalledWith("c1", "shipped");

    // dev 是普通的进行中：没有按钮。
    expect(text(mount(renderApproveCompletion(controller, card("c2", "dev"), registry)))).toBe("");
  });

  it("renders nothing outside the review phase (todo, running, done, cancelled, blocked)", () => {
    const { controller } = makeController();
    const cases: Array<[string, TaskfoldCard]> = [
      ["todo", card("c1", "todo")],
      ["running", card("c2", "running")],
      ["done", card("c3", "done")],
      ["cancelled", card("c4", "cancelled")],
      // 阻塞标记让阶段变成 blocked，即使状态仍是 review。
      ["blocked review", card("c5", "review", undefined, { metadata: { blocked: { reason: "等人", at: NOW } } } as Partial<TaskfoldCard>)],
    ];
    for (const [label, subject] of cases) {
      const container = mount(renderApproveCompletion(controller, subject, UNCONFIGURED_STATUS_REGISTRY));
      expect(container.querySelector("button"), label).toBeNull();
    }
  });

  it("renders nothing when the project has no completed status to move to", () => {
    const registry = createStatusRegistry([
      { id: "todo", category: "unstarted", default: true },
      { id: "qa", category: "started", role: "review" },
    ]);
    const { controller } = makeController();
    expect(mount(renderApproveCompletion(controller, card("c1", "qa"), registry)).querySelector("button")).toBeNull();
  });

  it("is disabled while busy or disconnected", () => {
    for (const options of [{ busy: true }, { connected: false }]) {
      const { controller, updateCardStatus } = makeController(options);
      const button = mount(renderApproveCompletion(controller, card("c1", "review"), UNCONFIGURED_STATUS_REGISTRY)).querySelector("button")!;
      expect(button.disabled).toBe(true);
      button.click();
      expect(updateCardStatus).not.toHaveBeenCalled();
    }
  });
});

// --- 交付核对徽标与详情区 ----------------------------------------------------------------------

describe("renderDeliveryCheckBadge", () => {
  const review = card("c1", "review");

  function badgeFor(
    result: TaskfoldDeliveryResult | undefined,
    phase: string,
    overrides: { delivery?: { boardId: string; report: TaskfoldDeliveryReport } | null } = {},
  ): HTMLElement {
    const { controller } = makeController({
      project: projectOf([review]),
      delivery:
        overrides.delivery !== undefined ? overrides.delivery : { boardId: "alpha", report: report(result ? [result] : []) },
    });
    return mount(renderDeliveryCheckBadge(controller, review, phase));
  }

  it("unmerged: renders data-delivery-state=unmerged with the base branch, and the commits in the title", () => {
    const container = badgeFor(result("c1", "unmerged", [commit(SHA_A), commit(SHA_B, { subject: "second" })]), "review");

    const badge = container.querySelector<HTMLElement>("[data-delivery-state]");
    expect(badge).not.toBeNull();
    expect(badge!.getAttribute("data-delivery-state")).toBe("unmerged");
    expect(badge!.classList.contains("tf-delivery-unmerged")).toBe(true);
    expect(text(badge)).toBe("Not on main");
    expect(badge!.getAttribute("title")).toBe("aaaaaaa subject of aaaaaaa\nbbbbbbb second");
  });

  it("merged / missing: label per state, shown in both done and review phases", () => {
    const expected: Array<[TaskfoldDeliveryState, string]> = [
      ["merged", "On main"],
      ["missing", "Commit missing"],
    ];
    for (const [state, label] of expected) {
      for (const phase of ["done", "review"]) {
        const badge = badgeFor(result("c1", state, [commit(SHA_A)]), phase).querySelector("[data-delivery-state]");
        expect(badge?.getAttribute("data-delivery-state"), `${state}/${phase}`).toBe(state);
        expect(text(badge)).toBe(label);
      }
    }
  });

  it("none (no linked commit) only shows in review; a finished card with none is noise and stays hidden", () => {
    const inReview = badgeFor(result("c1", "none"), "review").querySelector("[data-delivery-state]");
    expect(inReview?.getAttribute("data-delivery-state")).toBe("none");
    expect(text(inReview)).toBe("No linked commit");
    // 没有提交可列时 title 退回到提示怎么关联。
    expect(inReview!.getAttribute("title")).toContain("card-12");

    expect(badgeFor(result("c1", "none"), "done").querySelector("[data-delivery-state]")).toBeNull();
    expect(badgeFor(result("c1", "none"), "todo").querySelector("[data-delivery-state]")).toBeNull();
  });

  it("unknown renders nothing", () => {
    expect(badgeFor(result("c1", "unknown"), "review").querySelector("[data-delivery-state]")).toBeNull();
  });

  it("renders nothing without usable git facts", () => {
    const unmerged = result("c1", "unmerged", [commit(SHA_A)]);
    // 没有核对结果。
    expect(badgeFor(undefined, "review", { delivery: null }).querySelector("[data-delivery-state]")).toBeNull();
    // 结果属于别的项目。
    expect(
      badgeFor(unmerged, "review", { delivery: { boardId: "beta", report: report([unmerged]) } }).querySelector("[data-delivery-state]"),
    ).toBeNull();
    // 没有主分支（不是仓库 / 找不到主分支）。
    expect(
      badgeFor(unmerged, "review", { delivery: { boardId: "alpha", report: report([unmerged], null) } }).querySelector("[data-delivery-state]"),
    ).toBeNull();
    // 报告里没有这张卡。
    expect(badgeFor(result("other-card", "unmerged"), "review").querySelector("[data-delivery-state]")).toBeNull();
  });

  it("matches the card by id when several results are in the report", () => {
    const { controller } = makeController({
      project: projectOf([review]),
      delivery: {
        boardId: "alpha",
        report: report([result("x", "merged", [commit(SHA_B)]), result("c1", "unmerged", [commit(SHA_A)])]),
      },
    });
    const badge = mount(renderDeliveryCheckBadge(controller, review, "review")).querySelector("[data-delivery-state]");
    expect(badge?.getAttribute("data-delivery-state")).toBe("unmerged");
  });
});

describe("renderDeliveryCheckSection", () => {
  const subject = card("c1", "review");

  function section(
    cardResult: TaskfoldDeliveryResult,
    overrides: { delivery?: { boardId: string; report: TaskfoldDeliveryReport } | null } = {},
  ) {
    const { controller } = makeController({
      project: projectOf([subject]),
      delivery: overrides.delivery !== undefined ? overrides.delivery : { boardId: "alpha", report: report([cardResult]) },
    });
    return mount(renderDeliveryCheckSection(controller, subject));
  }

  it("lists each linked commit with where it is relative to the base, and warns about rewritten evidence", () => {
    const container = section(
      result(
        "c1",
        "merged",
        [
          commit(SHA_A, { subject: "feature work", inBase: false }),
          commit(SHA_B, { subject: "card-1: feature work", sources: ["message"], inBase: true }),
          commit(SHA_C, { subject: "", exists: false, inBase: null }),
        ],
        true,
      ),
    );

    expect(text(container.querySelector("summary"))).toBe("Delivery check On main");
    const items = [...container.querySelectorAll(".taskfold-project__evidence-item")];
    expect(items).toHaveLength(3);
    expect(text(items[0]!.querySelector("code"))).toBe("aaaaaaa");
    expect(text(items[0])).toBe("aaaaaaa feature work not on main");
    expect(text(items[1])).toBe("bbbbbbb card-1: feature work on main");
    expect(text(items[2]!.querySelector("small"))).toBe("no longer exists");
    expect(text(container.querySelector(".taskfold-project__detail-list"))).toContain(
      "The evidence commit was rewritten; another commit for this card is on main.",
    );
    expect(container.innerHTML).not.toContain("taskfoldProject.");
  });

  it("does not show the stale-evidence warning when the evidence was not rewritten", () => {
    const container = section(result("c1", "unmerged", [commit(SHA_A)], false));
    expect(container.innerHTML).not.toContain("was rewritten");
  });

  it("is open for anything but merged: unmerged / missing / none expand by default, merged stays collapsed", () => {
    const open = (state: TaskfoldDeliveryState) =>
      section(result("c1", state, state === "none" ? [] : [commit(SHA_A)])).querySelector("details")!.hasAttribute("open");
    expect(open("unmerged")).toBe(true);
    expect(open("missing")).toBe(true);
    expect(open("none")).toBe(true);
    expect(open("merged")).toBe(false);
  });

  it("a card with no linked commits shows how to link one", () => {
    const container = section(result("c1", "none"));
    expect(container.querySelectorAll(".taskfold-project__evidence-item")).toHaveLength(0);
    expect(text(container.querySelector(".taskfold-project__detail-empty"))).toContain("card-12");
  });

  it("renders nothing for unknown, other-board, base-less or absent results", () => {
    const unmerged = result("c1", "unmerged", [commit(SHA_A)]);
    expect(section(result("c1", "unknown")).querySelector("details")).toBeNull();
    expect(section(unmerged, { delivery: null }).querySelector("details")).toBeNull();
    expect(section(unmerged, { delivery: { boardId: "beta", report: report([unmerged]) } }).querySelector("details")).toBeNull();
    expect(section(unmerged, { delivery: { boardId: "alpha", report: report([unmerged], null) } }).querySelector("details")).toBeNull();
    expect(section(result("other-card", "unmerged")).querySelector("details")).toBeNull();
  });
});

// --- 整页：筛选、徽标与详情弹窗 -----------------------------------------------------------------

describe("project board page", () => {
  const waiting = card("c-wait", "todo", [question("q1"), question("q2")], { title: "Waiting card" });
  const closedOnly = card("c-closed", "todo", [answered("q3", "好")], { title: "Closed card" });
  const plain = card("c-plain", "todo", undefined, { title: "Plain card" });

  function boardOf(cards: TaskfoldCard[], boardView?: unknown) {
    const state = createTaskfoldProjectUiState();
    state.screen = "board";
    state.project = projectOf(cards, boardView);
    const harness = makePageController(state);
    const container = document.createElement("div");
    document.body.append(container);
    const draw = () => render(renderTaskfoldProjects(harness.controller), container);
    draw();
    return { ...harness, state, container, draw };
  }

  const titles = (container: HTMLElement) =>
    [...container.querySelectorAll(".taskfold-project__card-title")].map((element) => text(element));

  it("shows the badge only on cards with unanswered questions, and counts them in the filter button", () => {
    const { container } = boardOf([waiting, closedOnly, plain]);

    expect(titles(container).toSorted()).toEqual(["Closed card", "Plain card", "Waiting card"]);
    const badges = [...container.querySelectorAll(".tf-mark-question")];
    expect(badges.map((badge) => text(badge))).toEqual(["? 2"]);
    expect(badges[0]!.closest("article")!.textContent).toContain("Waiting card");
    const filter = container.querySelector('[data-taskfold-action="question-filter"]')!;
    expect(text(filter)).toBe("Waiting for you (1)");
    expect(filter.getAttribute("aria-pressed")).toBe("false");
  });

  it("hides the filter button when no card has a question waiting", () => {
    const { container } = boardOf([closedOnly, plain]);
    expect(container.querySelector('[data-taskfold-action="question-filter"]')).toBeNull();
    expect(container.querySelector(".tf-mark-question")).toBeNull();
  });

  it("turning the filter on leaves only the cards with unanswered questions; turning it off brings the rest back", () => {
    const { container, state, draw } = boardOf([waiting, closedOnly, plain]);

    container.querySelector<HTMLButtonElement>('[data-taskfold-action="question-filter"]')!.click();
    expect(state.questionFilter).toBe(true);
    draw();
    expect(titles(container)).toEqual(["Waiting card"]);
    const filter = container.querySelector('[data-taskfold-action="question-filter"]')!;
    expect(filter.getAttribute("aria-pressed")).toBe("true");
    // 数字是「在等的卡」，不随筛选变化。
    expect(text(filter)).toBe("Waiting for you (1)");

    (filter as HTMLButtonElement).click();
    expect(state.questionFilter).toBe(false);
    draw();
    expect(titles(container).toSorted()).toEqual(["Closed card", "Plain card", "Waiting card"]);
  });

  it("the filter stays on screen after the last question is answered, so it can be switched off", () => {
    const { container, state, draw } = boardOf([waiting, plain]);
    state.questionFilter = true;
    // 回答完了：同一张卡现在没有未答问题。
    state.project = projectOf([card("c-wait", "todo", [answered("q1", "好"), answered("q2", "好")], { title: "Waiting card" }), plain]);
    draw();

    expect(titles(container)).toEqual([]);
    const filter = container.querySelector('[data-taskfold-action="question-filter"]');
    expect(filter).not.toBeNull();
    expect(text(filter)).toBe("Waiting for you (0)");
    expect(filter!.getAttribute("aria-pressed")).toBe("true");
  });

  it("the filter and the badge also work in the list layout", () => {
    const listView = {
      views: [{ id: "view-1", groupBy: "status", sortBy: "priority", sortDirection: "desc", layout: "list" }],
      activeViewId: "view-1",
    };
    const { container, state, draw } = boardOf([waiting, closedOnly, plain], listView);

    const rows = () => [...container.querySelectorAll("tbody tr")].map((row) => text(row.querySelector(".taskfold-project__list-title")));
    expect(rows()).toHaveLength(3);
    expect(container.querySelectorAll(".taskfold-project__list-title .tf-mark-question")).toHaveLength(1);
    expect(text(container.querySelector(".taskfold-project__list-title .tf-mark-question"))).toBe("? 2");

    state.questionFilter = true;
    draw();
    expect(rows()).toEqual(["Waiting card ? 2"]);
  });

  it("board cards in done / review carry the delivery badge from state.delivery", () => {
    const delivered = card("c-merged", "done", undefined, { title: "Merged card" });
    const stuck = card("c-stuck", "review", undefined, { title: "Stuck card" });
    const bare = card("c-bare", "done", undefined, { title: "Old card" });
    const state = createTaskfoldProjectUiState();
    state.screen = "board";
    state.project = projectOf([delivered, stuck, bare]);
    state.delivery = {
      boardId: "alpha",
      report: report([
        result("c-merged", "merged", [commit(SHA_A, { inBase: true })]),
        result("c-stuck", "unmerged", [commit(SHA_B)]),
        result("c-bare", "none"),
      ]),
    };
    const { controller } = makePageController(state);
    const container = document.createElement("div");
    document.body.append(container);
    render(renderTaskfoldProjects(controller), container);

    const stateOf = (title: string) =>
      [...container.querySelectorAll(".taskfold-project__card")]
        .find((article) => article.textContent?.includes(title))
        ?.querySelector("[data-delivery-state]")
        ?.getAttribute("data-delivery-state") ?? null;
    expect(stateOf("Merged card")).toBe("merged");
    expect(stateOf("Stuck card")).toBe("unmerged");
    // 完成的老卡没有关联提交：不显示。
    expect(stateOf("Old card")).toBeNull();
  });

  describe("card detail modal", () => {
    function detail(subject: TaskfoldCard, delivery?: { boardId: string; report: TaskfoldDeliveryReport }) {
      const state = createTaskfoldProjectUiState();
      state.screen = "board";
      state.project = projectOf([subject]);
      state.delivery = delivery ?? null;
      state.modal = { kind: "card-detail", cardId: subject.id };
      const harness = makePageController(state);
      const container = document.createElement("div");
      document.body.append(container);
      render(renderTaskfoldProjects(harness.controller), container);
      return { ...harness, container, state };
    }

    it("renders the questions section; the form submits to the controller", () => {
      const { container, answerQuestions, withdrawQuestion } = detail(card("c1", "todo", [question("q1"), answered("q2", "好")]));

      const overviewPanel = container.querySelector<HTMLElement>('[data-detail-tabpanel="overview"]');
      expect(overviewPanel?.hidden).toBe(false);
      expect(overviewPanel?.querySelector(".taskfold-project__questions.tf-has-open")).not.toBeNull();

      const form = container.querySelector<HTMLFormElement>('form[data-taskfold-form="answer-questions"]');
      expect(form).not.toBeNull();
      form!.querySelector<HTMLTextAreaElement>('textarea[name="answer-q1"]')!.value = "答案";
      form!.requestSubmit();
      expect(answerQuestions).toHaveBeenCalledWith("c1", [{ questionId: "q1", answer: "答案" }]);

      container.querySelector<HTMLButtonElement>('[data-taskfold-action="withdraw-question"]')!.click();
      expect(withdrawQuestion).toHaveBeenCalledWith("c1", "q1");
    });

    it("a card with no questions has no questions section", () => {
      const { container } = detail(card("c1", "todo"));
      expect(container.querySelector(".taskfold-project__questions")).toBeNull();
      expect(container.querySelector("form[data-taskfold-form]")).toBeNull();
    });

    it("a review card shows Approve completion and the delivery check; approving moves it to the completed status", () => {
      const subject = card("c1", "review");
      const { container, updateCardStatus } = detail(subject, {
        boardId: "alpha",
        report: report([result("c1", "unmerged", [commit(SHA_A, { subject: "work on the thing" })])]),
      });

      const check = container.querySelector(".taskfold-project__delivery-check");
      expect(check).not.toBeNull();
      expect(text(check)).toContain("Not on main");
      expect(text(check)).toContain("work on the thing");

      container.querySelector<HTMLButtonElement>('[data-taskfold-action="approve-completion"]')!.click();
      expect(updateCardStatus).toHaveBeenCalledWith("c1", "done");
    });

    it("a todo card has no approve button", () => {
      const { container } = detail(card("c1", "todo"));
      expect(container.querySelector('[data-taskfold-action="approve-completion"]')).toBeNull();
    });
  });
});

// --- 宿主元素：回答 / 撤回 / 交付核对的请求 -----------------------------------------------------

describe("<taskfold-app> host wiring", () => {
  type Handler = (params: Record<string, unknown>) => unknown;

  /** 一个假的宿主：按 method 名回包，`emit` 模拟「看板有外部变更」。 */
  function fakeHost(handlers: Record<string, Handler>) {
    const listeners = new Set<(event: TaskfoldHostEvent) => void>();
    const request = vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
      const handler = handlers[method];
      if (!handler) {
        throw new Error(`unexpected request: ${method}`);
      }
      return await handler(params);
    });
    const host: TaskfoldHost = {
      request: request as unknown as TaskfoldHost["request"],
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      connected: true,
      locale: { initial: () => "en", persist() {} },
      confirm: async () => true,
      capabilities: {
        execution: false,
        cardRevisionCheck: false,
        cardEditing: false,
        projectManagement: false,
        documents: false,
        openCardFile: false,
        cardFlow: false,
      },
      route: { projectId: "alpha", setProject() {}, subscribe: () => () => {} },
    };
    return { host, request, emit: (event: TaskfoldHostEvent) => listeners.forEach((listener) => listener(event)) };
  }

  const callsOf = (request: ReturnType<typeof fakeHost>["request"], method: string) =>
    request.mock.calls.filter(([name]) => name === method);

  async function mountApp(fake: ReturnType<typeof fakeHost>): Promise<HTMLElement> {
    cleanups.push(bindTaskfoldHost(fake.host));
    const element = document.createElement("taskfold-app");
    document.body.append(element);
    await vi.waitFor(() => expect(element.querySelector(".taskfold-project__board")).not.toBeNull());
    return element;
  }

  const deliveryStates = (element: HTMLElement) =>
    [...element.querySelectorAll("[data-delivery-state]")].map((badge) => badge.getAttribute("data-delivery-state"));

  function baseHandlers(current: { project: TaskfoldProjectView }, extra: Record<string, Handler> = {}) {
    return {
      "taskfold.projects.list": () => ({
        projects: [{ id: "alpha", name: "Alpha", total: 1, active: 1, archived: 0, byStatus: {} }],
      }),
      "taskfold.projects.get": () => ({ project: current.project }),
      ...extra,
    } satisfies Record<string, Handler>;
  }

  it("asks the host for the delivery check after loading the board and shows the badge", async () => {
    const current = { project: projectOf([card("c1", "review", undefined, { title: "Submitted card" })]) };
    const fake = fakeHost(
      baseHandlers(current, {
        "taskfold.projects.delivery.verify": () => ({ report: report([result("c1", "unmerged", [commit(SHA_A)])]) }),
      }),
    );

    const element = await mountApp(fake);
    await vi.waitFor(() => expect(deliveryStates(element)).toEqual(["unmerged"]));

    expect(callsOf(fake.request, "taskfold.projects.delivery.verify")[0]![1]).toEqual({ boardId: "alpha" });
  });

  it("a failing delivery check only hides the badge: no error banner, the board stays", async () => {
    const current = { project: projectOf([card("c1", "review")]) };
    let fail = false;
    const fake = fakeHost(
      baseHandlers(current, {
        "taskfold.projects.delivery.verify": () => {
          if (fail) {
            throw new Error("git is not installed");
          }
          return { report: report([result("c1", "merged", [commit(SHA_A, { inBase: true })])]) };
        },
      }),
    );
    const element = await mountApp(fake);
    await vi.waitFor(() => expect(deliveryStates(element)).toEqual(["merged"]));

    fail = true;
    fake.emit({ type: "changes" });
    await vi.waitFor(() => expect(callsOf(fake.request, "taskfold.projects.delivery.verify")).toHaveLength(2));
    await vi.waitFor(() => expect(deliveryStates(element)).toEqual([]));

    expect(element.querySelector('[role="alert"]')).toBeNull();
    expect(element.textContent).not.toContain("git is not installed");
    expect(element.querySelector(".taskfold-project__board")).not.toBeNull();
  });

  it("when delivery checks overlap, the newest request wins even if an older one answers last", async () => {
    const current = { project: projectOf([card("c1", "review")]) };
    let resolveFirst!: (value: unknown) => void;
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    let calls = 0;
    const fake = fakeHost(
      baseHandlers(current, {
        "taskfold.projects.delivery.verify": () => {
          calls += 1;
          return calls === 1 ? first : { report: report([result("c1", "unmerged", [commit(SHA_A)])]) };
        },
      }),
    );
    const element = await mountApp(fake);
    await vi.waitFor(() => expect(calls).toBe(1));

    fake.emit({ type: "changes" });
    await vi.waitFor(() => expect(deliveryStates(element)).toEqual(["unmerged"]));

    // 较早的那次请求现在才回来（旧结果：已合入）：不能覆盖较新的。
    resolveFirst({ report: report([result("c1", "merged", [commit(SHA_A, { inBase: true })])]) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(deliveryStates(element)).toEqual(["unmerged"]);
  });

  async function openDetail(element: HTMLElement) {
    element.querySelector<HTMLButtonElement>(".taskfold-project__card-main")!.click();
    await vi.waitFor(() => expect(element.querySelector(".taskfold-project__questions")).not.toBeNull());
  }

  it("answering sends one request with every answer, keeps the detail open, then reloads the board", async () => {
    const q1 = question("q1", { text: "用 Redis 还是内存缓存？" });
    const q2 = question("q2", { text: "要不要兼容旧接口？" });
    const current = { project: projectOf([card("c1", "todo", [q1, q2], { title: "Asking card" })]) };
    const fake = fakeHost(
      baseHandlers(current, {
        "taskfold.projects.delivery.verify": () => ({ report: report([]) }),
        "taskfold.cards.questions.answer": (params) => {
          current.project = projectOf([
            card("c1", "todo", [answered("q1", "Redis", { text: q1.text, answeredBy: "board" }), answered("q2", "不兼容", { text: q2.text, answeredBy: "board" })], {
              title: "Asking card",
            }),
          ]);
          return { card: current.project.cards[0], received: params };
        },
      }),
    );
    const element = await mountApp(fake);
    expect(text(element.querySelector(".tf-mark-question"))).toBe("? 2");
    await openDetail(element);
    const gets = callsOf(fake.request, "taskfold.projects.get").length;

    element.querySelector<HTMLTextAreaElement>('textarea[name="answer-q1"]')!.value = "Redis";
    element.querySelector<HTMLTextAreaElement>('textarea[name="answer-q2"]')!.value = "不兼容";
    element.querySelector<HTMLFormElement>('form[data-taskfold-form="answer-questions"]')!.requestSubmit();

    await vi.waitFor(() => expect(callsOf(fake.request, "taskfold.cards.questions.answer")).toHaveLength(1));
    expect(callsOf(fake.request, "taskfold.cards.questions.answer")[0]![1]).toEqual({
      id: "c1",
      answers: [
        { questionId: "q1", answer: "Redis" },
        { questionId: "q2", answer: "不兼容" },
      ],
    });
    // 回答后重新拉取看板：问题变成已回答，详情没有被关掉，卡片上的徽标消失。
    await vi.waitFor(() => expect(callsOf(fake.request, "taskfold.projects.get").length).toBeGreaterThan(gets));
    await vi.waitFor(() => expect(element.querySelector(".taskfold-project__questions textarea")).toBeNull());
    expect(text(element.querySelector(".taskfold-project__question-history summary"))).toBe("Answered or withdrawn (2)");
    expect(element.querySelector(".tf-mark-question")).toBeNull();
    expect(element.querySelector('[role="alert"]')).toBeNull();
  });

  it("withdrawing sends the question id and reloads", async () => {
    const q1 = question("q1", { text: "还需要吗？" });
    const current = { project: projectOf([card("c1", "todo", [q1])]) };
    const fake = fakeHost(
      baseHandlers(current, {
        "taskfold.projects.delivery.verify": () => ({ report: report([]) }),
        "taskfold.cards.questions.withdraw": () => {
          current.project = projectOf([card("c1", "todo", [withdrawn("q1")])]);
          return { card: current.project.cards[0] };
        },
      }),
    );
    const element = await mountApp(fake);
    await openDetail(element);

    element.querySelector<HTMLButtonElement>('[data-taskfold-action="withdraw-question"]')!.click();

    await vi.waitFor(() => expect(callsOf(fake.request, "taskfold.cards.questions.withdraw")).toHaveLength(1));
    expect(callsOf(fake.request, "taskfold.cards.questions.withdraw")[0]![1]).toEqual({ id: "c1", questionId: "q1" });
    await vi.waitFor(() => expect(element.querySelector(".tf-question-count")).toBeNull());
    expect(text(element.querySelector(".taskfold-project__question-history"))).toContain("Withdrawn");
  });

  it("a rejected answer shows the host's message in the error banner and unlocks the form", async () => {
    const current = { project: projectOf([card("c1", "todo", [question("q1")])]) };
    const fake = fakeHost(
      baseHandlers(current, {
        "taskfold.projects.delivery.verify": () => ({ report: report([]) }),
        "taskfold.cards.questions.answer": () => {
          throw new Error("question is already withdrawn: q1");
        },
      }),
    );
    const element = await mountApp(fake);
    await openDetail(element);

    element.querySelector<HTMLTextAreaElement>('textarea[name="answer-q1"]')!.value = "晚了";
    element.querySelector<HTMLFormElement>('form[data-taskfold-form="answer-questions"]')!.requestSubmit();

    await vi.waitFor(() => expect(text(element.querySelector('[role="alert"]'))).toBe("question is already withdrawn: q1"));
    const textarea = () => element.querySelector<HTMLTextAreaElement>('textarea[name="answer-q1"]')!;
    await vi.waitFor(() => expect(textarea().disabled).toBe(false));
    expect(textarea().value).toBe("晚了");
  });
});

// --- 文案 --------------------------------------------------------------------------------------

describe("locale keys", () => {
  type Tree = { [key: string]: string | Tree };
  const NEW_KEYS = ["questions", "approveCompletion", "approveCompletionHelp", "deliveryCheck"] as const;

  function leaves(value: string | Tree | undefined, prefix: string): Map<string, string> {
    const found = new Map<string, string>();
    if (typeof value === "string") {
      found.set(prefix, value);
    } else if (value) {
      for (const [key, child] of Object.entries(value)) {
        for (const [path, leaf] of leaves(child, `${prefix}.${key}`)) {
          found.set(path, leaf);
        }
      }
    }
    return found;
  }

  const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).toSorted();

  it("every new taskfoldProject key exists in en and zh-CN with the same placeholders (a missing zh-CN key silently falls back to English)", () => {
    const english = (en as unknown as { taskfoldProject: Tree }).taskfoldProject;
    const chinese = (zh_CN as unknown as { taskfoldProject: Tree }).taskfoldProject;
    for (const key of NEW_KEYS) {
      const enLeaves = leaves(english[key], key);
      const zhLeaves = leaves(chinese[key], key);
      expect(enLeaves.size, `en ${key}`).toBeGreaterThan(0);
      expect([...zhLeaves.keys()].toSorted(), `zh-CN ${key}`).toEqual([...enLeaves.keys()].toSorted());
      for (const [path, enText] of enLeaves) {
        expect(placeholders(zhLeaves.get(path)!), path).toEqual(placeholders(enText));
        expect(zhLeaves.get(path)!.trim(), path).not.toBe("");
      }
    }
  });
});
