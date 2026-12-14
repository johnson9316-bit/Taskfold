import type { TranslationMap } from "../../lib/types.ts";

export const pstack = {
  pstackView: {
    intro:
      "A reading guide for pstack, poteto's skill set for rigorous agent work. You don't need to install anything to read it — copy any example prompt into your agent. To run it, install the harness-neutral mirror: npx skills add backnotprop/pstack.",
    prefixNote:
      "Plugin installs prefix skill names (/pstack:poteto-mode); standalone installs don't. \"Run\" here sends the unprefixed name, so edit the prompt if you installed the plugin.",
    skillDescription: "What it does",
    promptLabel: "Example prompt",
    dispatchCurrent: "Run in current chat",
    dispatchNew: "Run in new chat",
    phase: {
      entry: "Entry",
      playbook: "Playbook · via /poteto-mode",
      skill: "Skill",
    },
    advice: {
      entry: "Start each new task with /poteto-mode in a fresh chat; it delegates the heavy work to subagents.",
      playbook:
        "Not a slash command: send /poteto-mode with your goal and it matches this playbook from your wording.",
      skill: "Type it as a slash command when you want exactly this step.",
    },
  },
  pstackCatalog: {
    nodes: {
      "setup-pstack": {
        tagline: "Pick a reasoning budget and a model per role; writes a models rule",
        desc: "Detects the models you can use, asks for a reasoning budget, maps a model to each pstack role (code delegates, prose and judgment, arena runners, swarm workers, interrogate reviewers) and writes an always-applied rules file. On Antigravity the mirror writes ~/.agents/pstack-models.md. Afterwards it offers once to generate a project verification skill.",
        when: "Once after installing, and whenever you want a different budget or model mix",
        defaultPrompt: "/setup-pstack",
      },
      "poteto-mode": {
        tagline: "The main entry: matches your task to a playbook and runs other skills as steps need them",
        desc: "Restates your goal and the smallest change that meets it, picks one of 22 bundled playbooks, copies its steps into a todo list and calls other skills as the steps need them. 24 principle-* skills (fix-root-causes, prove-it-works, subtract-before-you-add…) ground its decisions, and its reply names the principles that shaped each choice.",
        when: "Any task that needs rigor: bugs, features, refactors, performance, shipping",
        defaultPrompt:
          "/poteto-mode\n<goal>. Done means <a check that can pass or fail>.",
      },
      "bug-fix": {
        tagline: "Reproduce, find the root cause, fix with runtime evidence",
        desc: "You lead; investigation and the fix go to subagents. Reproduce the bug yourself on the real surface, binary-search the cause by ruling out hypotheses, and ship only the smallest change the runtime evidence justifies. A guard that \"might help\" is a hypothesis, not a fix.",
        when: "A defect with an observable symptom",
        defaultPrompt:
          "/poteto-mode\nThis has a bug: <symptom>. Reproduce it first, then fix and verify it.",
      },
      feature: {
        tagline: "New or changed behavior, built from a named data shape",
        desc: "Traces the affected subsystem, runs architect for the shape, writes a throughput checkpoint (blocking first steps, independent workstreams, shared mutable state, smallest safe decomposition), then delegates the implementation while you stay in the lead.",
        when: "Behavior that doesn't exist yet or has to change",
        defaultPrompt:
          "/poteto-mode\nBuild <feature> behind a feature flag. Verify it really works.",
      },
      refactoring: {
        tagline: "Change structure, not behavior — pin the contract first",
        desc: "Pins current behavior with a characterization test, snapshot or equivalence harness before anything moves, names the structure the code is missing, and reshapes so branches or invalid states are deleted instead of adding indirection. A bug or missing feature found on the way is split out.",
        when: "A behavior-preserving change of focused to medium size",
        defaultPrompt:
          "/poteto-mode\nRefactor <module> into <target shape> without changing behavior. Pin the current behavior first.",
      },
      "perf-issue": {
        tagline: "Tie every fix to a measurement against a baseline",
        desc: "Captures a baseline trace, vets each number with benchmark-checklist, then tries the performance mantras cheapest first: don't do it, don't do it again, do it less, later, when they're not looking, concurrently, cheaper. Stops at the first mantra that meets the target.",
        when: "A measured slowness",
        defaultPrompt:
          "/poteto-mode\n<operation> takes <N> seconds even though <context>. Run a CPU trace and tell me why.",
      },
      "runtime-forensics": {
        tagline: "Diagnose a live symptom by instrumenting the running process",
        desc: "Read-only: the deliverable is a cited diagnosis, not a fix. Captures a real artifact (CPU profile, heap snapshot, CDP trace), reduces it to the smoking gun, proves the mechanism with injected instrumentation, then maps it back to file and line.",
        when: "A leak, an idle CPU spin or a glitch in a live app",
        defaultPrompt:
          "/poteto-mode\nThe app spins the CPU while idle. Diagnose it from the running process; don't fix it yet.",
      },
      "trace-forensics": {
        tagline: "Diagnose from an already-captured profiling artifact",
        desc: "Unlike runtime forensics, the capture already exists and is a fixed dataset. Identifies the format (cpuprofile, trace, spindump, heap snapshot), turns it into a queryable shape such as sqlite before reading, then narrows to the cause: the hot path, the retainer chain to a GC root, or the blocked thread.",
        when: "You hold a profiling file and want to know what it says",
        defaultPrompt:
          "/poteto-mode\nHere is a profile: <path>. Find why <symptom>.",
      },
      hillclimb: {
        tagline: "Loop hypotheses against one metric: one change, one measurement, keep or revert",
        desc: "For sustained improvement of one measurable thing against a target. Grounds the workload first, then loops: one change, one measurement, keep or revert. Never stacks untested changes or claims a win from reading code; one commit per accepted win.",
        when: "You have a metric and a target. A one-off fix is bug-fix or perf-issue instead",
        defaultPrompt:
          "/poteto-mode\nHillclimb <metric> from <current> to <target> on <workload>.",
      },
      investigation: {
        tagline: "A read-only question: cited explanation or a recommendation",
        desc: "Produces Overview / Key Concepts / How It Works / Where Things Live / Gotchas, or a recommendation with a tradeoffs table when choosing between options. No code change and no PR; motivation questions also route through why, and the reply goes through unslop.",
        when: "How does X work, why was Y built this way, are we sure",
        defaultPrompt:
          "/poteto-mode\nHow does <X> work and where does it live? Answer read-only.",
      },
      prototype: {
        tagline: "A throwaway sketch to settle a design or empirical fork cheaply",
        desc: "You own the design decision, not the code. Speed over polish: scope the decision first (no decision means no prototype), gather references if the space is open, build variations, including ones you didn't ask for, and throw approaches away. The real build then follows the feature playbook.",
        when: "A fork you could settle by running something instead of asking",
        defaultPrompt:
          "/poteto-mode\nBuild two prototypes of <thing> so we can compare. Spawn an agent for each.",
      },
      babysit: {
        tagline: "Drive a PR or stack to merge-ready: conflicts, review threads, CI",
        desc: "Declares a mode on its first line: drive loops to merge-ready, threads-only touches only review threads, check is one status pass. Order is conflicts, threads, CI. A conflict is reported (which branch needs the rebase), never resolved; it never rebases, retargets or force-pushes. Uses gh by default.",
        when: "A PR or stack is open and needs shepherding",
        defaultPrompt:
          "/poteto-mode\nCheck on PR <number>. Anything outstanding?",
      },
      shipping: {
        tagline: "Independently verify a green stack, then land the verified run bottom-up",
        desc: "One verifier per PR runs the change the way a user would. Lands only the contiguous verified run rooted at the bottom, stopping at the first PR without PASS or PASS+NOTES, then keeps its hands off the stack. Uses gh by default.",
        when: "The stack is green and you want it merged",
        defaultPrompt:
          "/poteto-mode\nLand the stack for <branch>. Verify each PR independently first.",
      },
      "autopilot-stack": {
        tagline: "Build and verify PRs for you to review — no merge",
        desc: "Autopilot-full without the merge: one owner per PR, a swarm verifies each code-ready head, and every later change to the patch gets a fresh check. Stops at verified and hands the PRs to you. A PR is stacked only on a PR it builds on; nobody pushes after the handoff without your go.",
        when: "Several independent changes that you want to review and land yourself",
        defaultPrompt:
          "/poteto-mode\nBuild <list of changes> as PRs and verify them. Don't merge; I'll review and land.",
      },
      "autonomous-run": {
        tagline: "Drive a long task to completion without stopping",
        desc: "You own the exit condition: state it as a checkable predicate before the first iteration (tests green, N PRs merged, pixel diff zero), pick a wake mechanism (/loop in Cursor, schedule in Antigravity via the mirror's adapter), and iterate: smallest change the evidence justifies, verify, commit if it advanced, discard what didn't help.",
        when: "Long or unattended work you'll check on later",
        defaultPrompt:
          "/poteto-mode\nI'm going to bed. Land the stack even if CI flakes; I want everything merged by morning.",
      },
      "pause-safely": {
        tagline: "Suspend in-flight work cleanly so it can be resumed",
        desc: "Explicit only: \"keep going\" never triggers it. Stops at a safe boundary, takes no irreversible action (no PR or push you hadn't already made), commits edits as one wip: commit, and writes a resume note a cold-start agent can pick up.",
        when: "You must stop now and continue later",
        defaultPrompt:
          "/poteto-mode\nPause this work safely and leave a checkpoint I can resume from.",
      },
      "session-pickup": {
        tagline: "Resume or take over a prior agent's in-flight work",
        desc: "Reads the prior trail (a local transcript, a cloud-agent URL or a pushed branch) instead of redoing it: reconstructs the branch, what already landed, open todos and decisions, diffs done against pending, and names the resume point. It doesn't re-run the old repro.",
        when: "Another session left work half done",
        defaultPrompt:
          "/poteto-mode\nPick up the previous session's work on <branch>. Read its trail and continue where it stopped.",
      },
      "opening-a-pr": {
        tagline: "Small ordered commits and a briefing-style PR body",
        desc: "Invoked at the end of every other playbook. Works from a worktree off trunk, rebases into small landable commits, uses a type(scope): subject title and a body under 40 lines with ## Why, What changed, Scope, Tradeoffs, Blast Radius and Verification headings, and opens the PR ready, not draft.",
        when: "The change is done and verified",
        defaultPrompt:
          "/poteto-mode\nOpen a PR for <branch> with small ordered commits and a briefing-style description.",
      },
      architect: {
        tagline: "Sketch types, signatures and module shape before code",
        desc: "Traces every system the change touches, sketches two different shapes (types, signatures, module boundaries) and picks the one where each piece of state has one owner and callers need to know least. Redesigns instead of patching if workarounds repeat; for a large or contested design it runs arena instead.",
        when: "Non-trivial work where jumping to code would lock in the wrong shape",
        defaultPrompt: "/architect\nDesign <feature> first: two candidate shapes, then pick one.",
      },
      arena: {
        tagline: "N parallel candidates at the same task; pick a base, graft the best parts",
        desc: "Phases: Frame, Fan out, Cross-judge, Pick, Graft, Verify. Every candidate gets the same prompt, so the prompt is the contract; the cross-judge comes from a different vendor than the parent.",
        when: "One attempt at a non-trivial artifact would lock in the wrong shape",
        defaultPrompt:
          "/arena\nTake <the task> to the arena verbatim. I want to compare their proposals with yours.",
      },
      interrogate: {
        tagline: "Adversaries try to break a change; only findings proven by a run survive",
        desc: "A panel of reviewers attacks a change or design, one subagent per model entry, and only findings proven by running something survive.",
        when: "Adversarial or multi-model review, \"stress test this\", \"find blind spots\"",
        defaultPrompt:
          "/interrogate\nTear this apart: <change or design>. Only report what you can prove by running it.",
      },
      "blast-radius": {
        tagline: "Find what a change breaks elsewhere, proven by running code",
        desc: "Not a caller list (grep does that) but the breakage grep won't show. Proves the one fact the change is safe because of by running real code instead of writing it up. Companion to how (what it does) and why (why it's shaped that way).",
        when: "\"What could this break\", or a small diff you don't trust yet",
        defaultPrompt: "/blast-radius\nWhat could <this change> break somewhere else?",
      },
      tdd: {
        tagline: "Write the failing regression test first, then the fix",
        desc: "Makes the broken behavior executable before changing production code. Used only when you ask for TDD or a regression test, or when the bug has an obvious cheap local test target; skipped when the test path is unclear, expensive or integration-heavy.",
        when: "A bug with a cheap local test path",
        defaultPrompt: "/tdd\nFix <bug>: write a failing regression test first.",
      },
      "no-comments": {
        tagline: "Strip comments before review",
        desc: "Spawns Comment Sicko to delete comments, then audits its report and diff, fixes the accepted findings and offers encodings (types, tests, names) for constraints a comment only claimed. Edits to application code are rejected.",
        when: "Before review",
        defaultPrompt: "/no-comments\nScope: <diff or path>.",
      },
      "benchmark-checklist": {
        tagline: "Vet a measured number before you report or act on it",
        desc: "Answers each question with evidence from a run, not a guess about the code: limiter, tuning, limits, errors, repeatability, relevance, and whether the work happened. One run is enough for a ballpark you were asked for; a choice between options is never a ballpark.",
        when: "You ran a benchmark or measured a speedup or regression",
        defaultPrompt:
          "/benchmark-checklist\nI measured <number> for <change>. Vet it before I report it.",
      },
      how: {
        tagline: "How does X work: architecture, runtime flow, placement",
        desc: "Explores the codebase to answer how-questions, walkthroughs before a change, and placement or ownership questions (where should this live, which package owns it). If the scope is ambiguous it states its interpretation and explores. Use why for motivation.",
        when: "Onboarding, or before changing something you don't know yet",
        defaultPrompt: "/how\nHow do we <X>? Where should <Y> live?",
      },
      why: {
        tagline: "Why it's built this way, from the commit and PR record",
        desc: "Answers from the record, not the code: reads the commits and PR discussions that introduced the target and each later change, cites what the authors wrote, marks its own inferences as inferences, and says what the record doesn't answer.",
        when: "Design rationale, regressions, postmortems, data-backed thresholds",
        defaultPrompt: "/why\nWhy is <feature> shaped this way?",
      },
      "show-me-your-work": {
        tagline: "A reviewable decision trail as a TSV log",
        desc: "One TSV file, one row per decision (what, why, an evidence pointer, result). Local by default; commit it when a reviewer needs the trail to trust the result.",
        when: "Long, unattended or multi-phase work a human reviews later",
        defaultPrompt: "/show-me-your-work\nLog every decision for this run.",
      },
      "poteto-help": {
        tagline: "Ask how to use pstack; get a prompt you can send",
        desc: "Answers questions about setup, starting a task, picking a skill for a situation and fixing a run that went wrong, hands you a prompt and links the file the answer came from. It doesn't start the work, since a pstack run spends real tokens.",
        when: "You're stuck or unsure which skill fits",
        defaultPrompt: "/poteto-help\n<your question about pstack>",
      },
      "figure-it-out": {
        tagline: "Design an auditable playbook when none fits",
        desc: "For a large migration, an ambitious multi-part change or work a human reviews after stepping away. The deliverable before any code is the workflow itself: phases scaled to the task, a hypothesis loop and a decision log.",
        when: "No bundled playbook fits",
        defaultPrompt:
          "/figure-it-out\nMigrate every caller of <old API> to <new API>, keeping behavior identical. I want to trust it when I'm back.",
      },
      unslop: {
        tagline: "Cut AI tells from any writing",
        desc: "Scans text against numbered patterns (for example: no trailing \"-ing\" phrases that add no fact, no vague attributions) and rewrites while preserving meaning and tone. Other skills cite its rule numbers.",
        when: "You're cleaning up writing",
        defaultPrompt: "/unslop\n<paste the text>",
      },
      bro: {
        tagline: "Restate the last message in plain human language",
        desc: "Restates the previous message without jargon, simpler and more concise, like one human talking to another.",
        when: "The last answer was too dense",
        defaultPrompt: "/bro",
      },
    },
    routes: {
      setup: {
        badge: "/setup-pstack",
        title: "Install & configure",
        shortDesc: "First time with pstack (installing is optional for this guide)",
        flowTitle: "First-time setup",
        flowDesc:
          "pstack is a folder of plain Agent Skills, so you can read this guide without installing. To use it from Antigravity, install the mirror (npx skills add backnotprop/pstack, or agy plugin install https://github.com/backnotprop/pstack), run /setup-pstack once, then start tasks with /poteto-mode.",
        contextRule:
          "📌 Installing changes nothing until you invoke a skill. Plugin installs prefix names (/pstack:poteto-mode); standalone installs don't.",
        stages: {
          stage0: { group: "1. Configure models (once)", sessionScope: "Current chat" },
          stage1: { group: "2. Start a task", sessionScope: "New chat per task" },
        },
      },
      any_task: {
        badge: "/poteto-mode",
        title: "Any task that needs rigor",
        shortDesc: "Not sure which playbook? Describe the goal and let it pick",
        flowTitle: "One entry, 22 playbooks",
        flowDesc:
          "State the goal and how you'll know it's done. /poteto-mode restates it, picks a playbook and runs the other skills as the steps need them. Don't list the steps yourself: a hand-written sequence tends to drop or reorder steps the playbook already has.",
        contextRule:
          "📌 Start each new task with /poteto-mode in a fresh chat so it matches a fresh playbook.",
        stages: {
          stage0: { group: "1. Describe the task", sessionScope: "One message" },
          stage1: { group: "2. It picks a playbook (examples)", sessionScope: "Automatic" },
          stage2: { group: "3. Close out", sessionScope: "Same chat" },
        },
      },
      bug_fix: {
        badge: "bug-fix",
        title: "Bug fix",
        shortDesc: "A defect to reproduce, root-cause and fix with evidence",
        flowTitle: "Bug fix: reproduce first, ship the smallest proven change",
        flowDesc:
          "/poteto-mode matches the bug-fix playbook from your wording. A cheap local test path? Add /tdd for a failing regression test.",
        contextRule:
          "✂ Give the symptom and how to tell it's fixed; it reproduces the bug itself before changing code.",
        stages: {
          stage0: {
            group: "1. Reproduce & fix",
            sessionScope: "Current chat",
            sideLabel: "Optional: failing test first",
          },
          stage1: { group: "2. Review & PR", sessionScope: "Same chat" },
        },
      },
      feature: {
        badge: "feature",
        title: "New feature",
        shortDesc: "Behavior that doesn't exist yet, built from a named data shape",
        flowTitle: "Feature: design the shape, then delegate the build",
        flowDesc:
          "The feature playbook runs architect for the shape. A large or contested design can use arena (competing candidates) or interrogate (adversarial review) first.",
        contextRule:
          "📌 Name the data shape and a pass/fail check up front, and verify it behind a feature flag.",
        stages: {
          stage0: { group: "1. Playbook", sessionScope: "Current chat" },
          stage1: { group: "2. Design skills (as needed)", sessionScope: "Pick what fits" },
          stage2: { group: "3. Review & PR", sessionScope: "Same chat" },
        },
      },
      refactor: {
        badge: "refactoring",
        title: "Refactoring",
        shortDesc: "Change structure, keep behavior",
        flowTitle: "Refactoring: pin the contract, then reshape",
        flowDesc:
          "Pins current behavior first, then reshapes. Structural work that is large or cross-cutting belongs to /figure-it-out.",
        contextRule:
          "📌 A type check or lint pass is not a pin: you need a characterization test, snapshot or equivalence harness.",
        stages: {
          stage0: {
            group: "1. Pin & reshape",
            sessionScope: "Current chat",
            sideLabel: "Large or cross-cutting:",
          },
          stage1: { group: "2. Blast radius & PR", sessionScope: "Same chat" },
        },
      },
      perf: {
        badge: "perf-issue",
        title: "Performance",
        shortDesc: "Measured slowness, or one metric to push toward a target",
        flowTitle: "Performance: baseline first, one change per measurement",
        flowDesc:
          "perf-issue traces a measured slowness against a baseline. To diagnose, pick runtime forensics for a live process or trace forensics for an artifact you already captured. hillclimb is the long loop toward a target.",
        contextRule:
          "📌 Run every number through benchmark-checklist before you report or act on it.",
        stages: {
          stage0: {
            group: "1. Baseline & fix",
            sessionScope: "Current chat",
            sideLabel: "Vet each number:",
          },
          stage1: { group: "2. Diagnose (pick one)", sessionScope: "As needed" },
          stage2: { group: "3. Sustained improvement", sessionScope: "Separate long chat" },
          stage3: { group: "4. PR", sessionScope: "Same chat" },
        },
      },
      investigate: {
        badge: "investigation",
        title: "Understand code",
        shortDesc: "A read-only question: how, why, are we sure",
        flowTitle: "Investigation: a cited answer, no code change",
        flowDesc:
          "Use how for how things work and where they live, and why for the motivation behind a decision.",
        contextRule:
          "📌 These are read-only. If the answer leads to a change, start a new task on the bug-fix or feature route.",
        stages: {
          stage0: { group: "1. Ask", sessionScope: "Current chat" },
          stage1: { group: "2. Pick the question type", sessionScope: "Optional" },
          stage2: { group: "3. Polish the reply", sessionScope: "Same chat" },
        },
      },
      ship: {
        badge: "babysit",
        title: "Land PRs",
        shortDesc: "Drive a PR or stack to merge-ready, then land it",
        flowTitle: "Shipping: clear one PR at a time, stop where your call begins",
        flowDesc:
          "babysit clears conflicts, threads and CI. shipping verifies each PR independently and lands the verified run bottom-up. autopilot-stack builds and verifies PRs but leaves the merge to you.",
        contextRule:
          "📌 babysit never rebases or force-pushes: it reports a conflict and which branch needs the rebase.",
        stages: {
          stage0: { group: "1. Babysit", sessionScope: "Current chat" },
          stage1: { group: "2. Land", sessionScope: "Current chat" },
        },
      },
      overnight: {
        badge: "autonomous-run",
        title: "Long / unattended work",
        shortDesc: "Leave it running and trust it was done right when you're back",
        flowTitle: "Unattended runs: define done, leave a trail, stop safely",
        flowDesc:
          "autonomous-run drives to a checkable exit condition. Stop deliberately with pause-safely and take over later with session-pickup.",
        contextRule:
          "📌 Say what \"done\" means and what must not happen (for example \"merge only if CI is green\"). The mirror maps Cursor's /loop to Antigravity's schedule.",
        stages: {
          stage0: {
            group: "1. Run",
            sessionScope: "Long-running chat",
            sideLabel: "Leave a reviewable trail:",
          },
          stage1: { group: "2. Pause / resume", sessionScope: "On demand" },
        },
      },
    },
  },
} as const satisfies TranslationMap;
