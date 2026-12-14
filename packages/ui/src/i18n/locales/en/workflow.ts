import type { TranslationMap } from "../../lib/types.ts";

export const workflow = {
  agentBridge: {
    runNextFrontier: "Run next Frontier",
    runWithSkill: "Run ({skill})",
    dispatchToCurrentChat: "Run in current chat",
    dispatchToNewChat: "New background chat",
    copyWorkerPrompt: "Copy worker prompt",
    attachToChatContext: "Attach to chat context",
    requirementHint:
      "Requirement cards organize work. Dispatch execution from a child task.",
    working: "Communicating with Antigravity...",
    dispatchedCurrent: "Sent directly to the current running agent.",
    dispatched: "Dispatched to a new Antigravity conversation.",
    dispatchedWithId: "Dispatched to conversation {id}.",
    promptCopied: "Worker prompt copied to clipboard.",
    contextAttached: "Card context attached to the current chat.",
    sessionsTitle: "Dispatched conversations",
    noSessions: "No dispatched conversations yet.",
    copyLink: "Copy link",
    conversationLinkLabel: "Conversation",
    linkCopied: "Copied conversation link: {link}",
    linkCopyFailed: "Could not copy automatically. Link: {link}",
  },
  workflowView: {
    overviewCta: "Open Matt guide",
    overviewTitle: "Matt guide",
    overviewDescription:
      "Pick a workflow route by repo state, scope, or issue type and dispatch /skills directly.",
    openGuide: "Open Matt guide",
    loading: "Inspecting workspace and skill environment...",
    refresh: "Refresh checks",
    loadError: "Workflow environment check failed: {message}",
    envCheckTitle: "Environment & initialization check",
    envReadyCount: "{ready} / {total} ready",
    setupShortcut: "Run /setup-matt-pocock-skills",
    stagePrompt:
      "Where are you starting from? Pick a scenario to inspect its workflow:",
    flowHint: "Follow arrows left to right · click any node to inspect and run",
    clickPillHint: "Click a pill for details & prompt",
    supportingTitle:
      "Supporting & underlying skills (click to inspect or run)",
    supportingDetail: "Details →",
    or: "or",
    skillDescription: "Skill description (from SKILL.md)",
    whenToUse: "When to use",
    contextAdvice: "Context window",
    filesScope: "Files / reads",
    repoChecks: "Repository checks",
    promptLabel: "Prompt to dispatch",
    targetCurrentHint: "To current chat",
    copyPrompt: "Copy command prompt",
    copyPromptFailed:
      "Could not copy command prompt. Please copy it from the box above.",
    hostNoBridgeHint:
      "Direct agent dispatch and workspace inspection require Antigravity IDE (MCP App). Copy the command prompt below to run it in your chat.",
    statusDone: "Done",
    statusActive: "Suggested",
    statusPending: "Pending",
    inspectNode: "Inspect {cmd}",
    closeInspector: "Close node details",
    routes: {
      init: "Repository setup",
      clear_goal: "Clear goal",
      small_change: "Small change",
      foggy_goal: "Foggy / large goal",
      triage: "Incoming issue triage",
      bug_diagnosis: "Bug diagnosis",
      arch_health: "Architecture review",
      ask_matt: "Not sure which route?",
    },
  },
  workflowCatalog: {
    nodes: {
      setup: {
        tagline:
          "Configure repo issue tracker, triage label vocabulary, and domain docs",
        phase: "0 · Precondition",
        desc: "Configure this repo for the engineering skills: explore repo state (git remote, CLAUDE.md / AGENTS.md, GLOSSARY.md, docs/adr/, .scratch/), confirm the issue tracker, triage label vocabulary, and domain doc layout, then write docs/agents/*.md.",
        when: "Run once per repo before first use of the engineering skills",
        contextAdvice: "Confirm directly in the current conversation",
        files:
          "docs/agents/{issue-tracker,triage-labels,domain}.md, CLAUDE.md / AGENTS.md",
        defaultPrompt: "/setup-matt-pocock-skills",
        primaryLabel: "▶ Run /setup-matt-pocock-skills in current chat",
        secondaryActionLabel: "Run in new chat",
      },
      "grill-with-docs": {
        tagline:
          "Relentless interview to sharpen a plan or design while writing GLOSSARY.md and ADRs",
        phase: "1 · Main Flow Entry",
        desc: "A relentless interview to sharpen a plan or design, which also creates docs (ADRs and glossary) as we go. Runs both /grilling and /domain-modeling; prefer it over stateless /grill-me whenever working inside a repo.",
        when: "Well-scoped idea that fits in one session and needs design and terminology alignment",
        contextAdvice:
          "Keep in one unbroken context window through /to-spec and /to-tickets",
        files: "GLOSSARY.md, docs/adr/NNNN-*.md",
        defaultPrompt:
          "/grill-with-docs\nI want to build a new feature—interview me relentlessly to align all boundaries and record GLOSSARY.md and ADRs as we go.",
        primaryLabel: "▶ Run /grill-with-docs in current chat",
        secondaryActionLabel: "Run in new chat",
      },
      wayfinder: {
        tagline:
          "Chart a shared map of decision tickets for huge, foggy work",
        phase: "1 · Foggy Work Entry",
        desc: "Plan a huge chunk of work (more than one agent session can hold) as a shared map of decision tickets on your issue tracker, resolving them one at a time until the route is clear. Produces decisions, not deliverables, then hands off to /to-spec.",
        when: "Greenfield project or huge, foggy effort too big for one agent session",
        contextAdvice:
          "map.md persists decisions; each decision ticket can run in its own 100K-token session",
        files: ".scratch/<effort>/map.md & child decision tickets",
        defaultPrompt:
          "/wayfinder\nThis effort is too big and foggy for one session—chart a shared map and draft the first decision tickets.",
        primaryLabel: "▶ Run /wayfinder in current chat",
        secondaryActionLabel: "Resolve a decision ticket in a new chat",
      },
      "diagnosing-bugs": {
        tagline:
          "Diagnosis loop for hard bugs: tight red feedback loop first, then fix",
        phase: "1 · Bug On-Ramp",
        desc: "Diagnosis loop for hard bugs and performance regressions: build a tight feedback loop (one command that goes red on this bug), minimize, hypothesize, instrument/verify, and fix with a regression test. Follow up with /retro.",
        when: "Hard bugs, intermittent flakes, or regressions resisting a first glance",
        contextAdvice:
          "Diagnose and fix in the current session, then run /retro before clearing",
        files: "Minimal repro script / failing regression test",
        defaultPrompt:
          "/diagnosing-bugs\nBuild a tight feedback loop that reliably goes red on this bug before theorizing.",
        primaryLabel: "▶ Run /diagnosing-bugs in current chat",
        secondaryActionLabel: "Debug in new chat",
      },
      triage: {
        tagline:
          "Move issues and external PRs through triage roles to write agent-ready briefs",
        phase: "1 · Triage On-Ramp",
        desc: "Move issues and external PRs through a state machine of triage roles (needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix), categorise, verify, grill if needed, and write agent-ready briefs. Do NOT triage tickets produced by /to-tickets.",
        when: "Incoming bug reports, feature requests, or external PR backlog",
        contextAdvice: "Once labeled ready-for-agent, pick it up with /implement",
        files: ".scratch/<feature>/issues/*.md or GitHub/GitLab Issues",
        defaultPrompt:
          "/triage\nShow issues needing triage or more info so we can categorise, verify, and write agent-ready briefs.",
        primaryLabel: "▶ Run /triage in current chat",
        secondaryActionLabel: "Triage in a new chat",
      },
      prototype: {
        tagline:
          "Build a throwaway prototype to check a state model, logic, or UI",
        phase: "Optional Detour",
        desc: 'Build a throwaway prototype to answer a design question ("Does this logic/state model feel right?" or "What should this look like?"). Commit the throwaway code to a prototype/<name> branch as a primary source, fold validated decisions back, and bridge sessions with /handoff.',
        when: "When a state model, logic rule, or UI interaction cannot be settled on paper",
        contextAdvice:
          "Optionally detour with /handoff out and /handoff back into the main thread",
        files: "prototype/<name> branch (throwaway primary source)",
        defaultPrompt:
          "/prototype\nBuild a minimal throwaway prototype to answer our open state-model or UI design question.",
        primaryLabel: "▶ Run /prototype in current chat",
        secondaryActionLabel: "Prototype in new chat",
        tertiaryActionLabel: "Back to /grill-with-docs",
      },
      research: {
        tagline:
          "Spin up a background agent to investigate primary sources into cited Markdown",
        phase: "Supporting Exploration",
        desc: "Investigate a question against high-trust primary sources (official docs, source code, specs, first-party APIs) with a fresh-context background agent, and capture the cited findings as a Markdown file in the repo.",
        when: "When docs, API constraints, or codebase facts need primary-source verification",
        contextAdvice:
          "Runs in a background subagent with a fresh context window without blocking the main thread",
        files: "Cited Markdown research notes in the repo",
        defaultPrompt:
          "/research\nSpin up a background agent to investigate this against primary sources and save cited findings in Markdown.",
        primaryLabel: "▶ Run /research in background",
        secondaryActionLabel: "Research in new chat",
      },
      grilling: {
        tagline:
          "Core interview primitive working a design tree frontier round by round",
        phase: "Interview Primitive",
        desc: "Interview the user relentlessly about a plan, decision, or idea as a design tree worked in rounds along the frontier. Facts are looked up by the agent; decisions are put to the user until the frontier is empty.",
        when: "When you want the pure structured interview primitive without /grill-with-docs wrappers",
        contextAdvice: "Runs directly in the current conversation",
        files: "Conversational alignment (persisted by caller flows)",
        defaultPrompt:
          "/grilling\nInterview me round by round along the design tree frontier until no silent assumptions remain.",
        primaryLabel: "▶ Run /grilling in current chat",
        secondaryActionLabel: "Use /grill-with-docs instead",
        tertiaryActionLabel: "Run in new chat",
      },
      "to-spec": {
        tagline:
          "Synthesize the current conversation into a spec with testing seams (no interview)",
        phase: "2 · Specification",
        desc: "Turn the current conversation into a spec and publish it to the project issue tracker: no interview, just synthesis of what you've already discussed, including User Stories, Implementation Decisions, and minimal Testing Decisions (seams).",
        when: "After the plan is clear and the build spans multiple sessions",
        contextAdvice:
          "Must stay in the same unbroken context window as step 1",
        files: ".scratch/<feature>/spec.md or tracker issue",
        defaultPrompt:
          "/to-spec\nSynthesize our conversation into a spec with testing seams and publish it to the issue tracker (no interview).",
        primaryLabel: "▶ Run /to-spec in current chat",
        secondaryActionLabel: "Next: /to-tickets",
      },
      "to-tickets": {
        tagline:
          "Break spec into vertical tracer-bullet tickets with Blocked by edges",
        phase: "2 · Task Graph Split",
        desc: "Break a plan, spec, or conversation into tracer-bullet tickets (narrow vertical slices sized for one fresh context window), each declaring its blocking edges (Blocked by), published to .scratch/ or native tracker links.",
        when: "Once spec.md is confirmed and before starting implementation",
        contextAdvice:
          "Finish splitting in the current session; /clear between each ticket afterward",
        files:
          ".scratch/<feature>/issues/<NN>-<slug>.md or native tracker issues",
        defaultPrompt:
          "/to-tickets\nBreak the spec into tracer-bullet tickets with Blocked by edges, quiz me on granularity, then publish.",
        primaryLabel: "▶ Run /to-tickets in current chat",
        secondaryActionLabel: "Go to /implement per ticket",
        tertiaryActionLabel: "Use /implement-spec for the whole spec",
      },
      implement: {
        tagline:
          "Implement spec or ticket slice via /tdd and close with /code-review",
        phase: "3 · Ticket Execution",
        desc: "Implement work based on a spec or tickets: drive /tdd (red-green slices) at pre-agreed seams, run typechecking and tests, commit to the branch, and run /code-review (Standards + Spec review). Small changes can skip /to-spec and /to-tickets and come straight here.",
        when: "Working one ticket per fresh session, or implementing a small scoped change directly",
        contextAdvice:
          "Use a fresh context window (/clear) for each ticket in a multi-session build",
        files: "Source/test edits, git commits, and resolved ticket status",
        defaultPrompt:
          "/implement\nImplement this ticket against its spec.md using /tdd, verify checks, and run /code-review.",
        primaryLabel: "▶ Run /implement in current chat",
        secondaryActionLabel: "Run in new chat (recommended)",
      },
      "implement-spec": {
        tagline:
          "Orchestrate parallel worktree subagents across the ticket task graph frontier",
        phase: "3 · Spec-Wide Orchestration",
        desc: "Implement the result of /to-spec and /to-tickets on one integration branch: reads tickets as a task graph, dispatches fresh implementer subagents in parallel worktrees across the ready frontier (each driving /tdd), merges them in, and runs /code-review.",
        when: "When spec and tickets are ready and you want automated parallel execution",
        contextAdvice:
          "Current session acts as orchestrator; each ticket runs in an isolated subagent",
        files: "Integration branch + temporary worktrees + resolved tickets",
        defaultPrompt:
          "/implement-spec\nRead the spec and ticket task graph, orchestrate parallel implementer subagents across the ready frontier, and close with /code-review.",
        primaryLabel: "▶ Run /implement-spec in current chat",
        secondaryActionLabel: "Orchestrate the spec in a new chat",
      },
      "code-review": {
        tagline:
          "Two-axis parallel review: Standards + Spec review since a fixed point",
        phase: "3.5 · Quality Review",
        desc: "Review changes since a fixed point (commit, branch, tag, or merge-base) along two axes in parallel fresh-context subagents: Standards (repo coding standards + smell baseline) and Spec (faithful match to originating issue/spec).",
        when: "Reviewing a branch, PR, or work-in-progress diff against a fixed point",
        contextAdvice:
          "Runs directly in the current session (also invoked automatically by /implement)",
        files: "Read-only diff review + side-by-side Standards & Spec report",
        defaultPrompt:
          "/code-review\nRun a parallel Standards + Spec review of the changes on this branch since the merge-base.",
        primaryLabel: "▶ Run /code-review in current chat",
        secondaryActionLabel: "Draft PR with /pr",
      },
      pr: {
        tagline:
          "Write a concise PR body: Summary visual, Before/After Evidence, Merge Danger",
        phase: "3.5 · Pull Request",
        desc: "Use when writing a PR body: pick the smallest visual that makes the key point clear (pseudocode, call tree, diff, Mermaid), attach before/after Evidence, and assess Merge Danger (one-way vs two-way door and Blast Radius) using GLOSSARY.md terminology.",
        when: "When opening or updating a Pull Request",
        contextAdvice: "Model-invoked or explicitly run in the current session",
        files: "Structured PR body (Summary / Evidence / Merge Danger)",
        defaultPrompt:
          "/pr\nWrite the PR body for this branch with a minimal Summary visual, Before/After Evidence, and Merge Danger.",
        primaryLabel: "▶ Run /pr in current chat",
        secondaryActionLabel: "Run /code-review first",
      },
      retro: {
        tagline:
          "Session retrospective to upgrade agent environment, checks, and standards",
        phase: "4 · Close the Loop",
        desc: "Conduct a retrospective on a coding session: inspect navigation pointers, automated checks, coding standards (for review), steering files, and tool economy so the next build starts from a better agent environment.",
        when: "After finishing a feature build or bug fix—especially if the session hit friction",
        contextAdvice:
          "Run in the same session before /clear (or point it at a past session log)",
        files: "CLAUDE.md / AGENTS.md, CODING_STANDARDS.md, automated checks",
        defaultPrompt:
          "/retro\nRun a retrospective on this session: what checks, navigation pointers, or coding standards should we upgrade?",
        primaryLabel: "▶ Run /retro in current chat",
        secondaryActionLabel: "Start the next /grill-with-docs",
      },
      "ask-matt": {
        tagline:
          "Skill router: ask which flow, skill, or phase boundary fits your situation",
        phase: "Router",
        desc: "Ask which skill or flow fits your situation. A router over the main flow, on-ramps, standalone skills, vocabulary layers, and phase-boundary choices (Continue, /clear, /handoff, Subagent, /compact).",
        when: "Whenever unsure which skill to run next or how to manage context boundaries",
        contextAdvice: "Ask directly in the current conversation",
        files: "Read-only routing advice",
        defaultPrompt:
          "/ask-matt\nHere is my current situation: ... Which skill and phase-boundary choice fits best?",
        primaryLabel: "▶ Run /ask-matt in current chat",
        secondaryActionLabel: "Ask in new chat",
        tertiaryActionLabel: "Check repo setup",
      },
      "domain-modeling": {
        tagline:
          "Actively build and sharpen GLOSSARY.md and ADRs as domain decisions crystallise",
        phase: "Vocabulary Underneath",
        desc: "Actively build and sharpen the project's domain model: challenge terms against GLOSSARY.md, sharpen overloaded language, probe edge-case scenarios, and record architecture decisions in docs/adr/NNNN-*.md.",
        when: "When discussing codebase terminology, writing or editing GLOSSARY.md, or recording an ADR",
        contextAdvice:
          "Engaged automatically during /grill-with-docs or invoked directly anytime",
        files: "GLOSSARY.md (or GLOSSARY-MAP.md), docs/adr/NNNN-*.md",
        defaultPrompt:
          "/domain-modeling\nReview our domain terminology against GLOSSARY.md, test boundaries with concrete scenarios, and record any ADRs.",
        primaryLabel: "▶ Run /domain-modeling in current chat",
        secondaryActionLabel: "Pair with /grill-with-docs",
      },
      "codebase-design": {
        tagline:
          "Shared vocabulary for deep modules, interfaces, and test seams",
        phase: "Vocabulary Underneath",
        desc: "Shared vocabulary for designing deep modules (lots of behaviour behind a small interface at a clean seam): module, interface, implementation, depth, seam, adapter, leverage, locality.",
        when: "When designing or improving a module's interface, deciding where a seam goes, or reviewing depth",
        contextAdvice:
          "Shared vocabulary referenced by /tdd and /improve-codebase-architecture",
        files: "Architecture design vocabulary",
        defaultPrompt:
          "/codebase-design\nEvaluate this module design using deep-module, interface, and seam principles.",
        primaryLabel: "▶ Run /codebase-design in current chat",
        secondaryActionLabel: "Scan architecture",
      },
      "improve-arch": {
        tagline:
          "Scan codebase for deepening opportunities as a visual HTML report",
        phase: "Codebase Health",
        desc: "Scan a codebase (prioritising recent hot spots) for deepening opportunities that turn shallow modules into deep ones using /codebase-design vocabulary and GLOSSARY.md, present a visual HTML report, then grill through whichever candidate you pick.",
        when: "Periodic codebase health upkeep or before refactoring tangled shallow modules",
        contextAdvice:
          "Run in a standalone session; feed a picked candidate into /grill-with-docs",
        files: "Self-contained HTML report in $TMPDIR/architecture-review-*.html",
        defaultPrompt:
          "/improve-codebase-architecture\nScan recent hot spots in this codebase for deepening opportunities and build an HTML report.",
        primaryLabel: "▶ Run /improve-codebase-architecture in current chat",
        secondaryActionLabel: "See /codebase-design",
        tertiaryActionLabel: "Take candidate to /grill-with-docs",
      },
    },
    routes: {
      init: {
        badge: "/setup-matt-pocock-skills",
        title: "Repository Setup",
        shortDesc: "Repo has not configured its issue tracker or domain docs yet",
        flowTitle: "First-Time Repository Setup Route",
        flowDesc:
          "Run /setup-matt-pocock-skills once per repo; afterward, enter one of the other routes.",
        contextRule:
          "📌 Complete this step in the current conversation: the agent inspects your repo and confirms tracker, labels, and domain doc layout.",
        stages: {
          stage0: {
            group: "0. Setup (Required once)",
            sessionScope: "Same session",
          },
          stage1: {
            group: "1. Then pick 1 entry",
            sessionScope: "Entry selection",
          },
          stage2: {
            group: "2. Spec & Tickets",
            sessionScope: "Main Flow same session",
          },
          stage3: {
            group: "3. Build & Close",
            sessionScope: "New session per ticket",
          },
        },
      },
      clear_goal: {
        badge: "/grill-with-docs",
        title: "Clear, Scoped Goal",
        shortDesc:
          "Well-scoped feature idea ready for interview, spec, and tickets",
        flowTitle:
          "Main Flow: one planning session, fresh execution sessions per ticket",
        flowDesc:
          "Align details and docs via /grill-with-docs, then synthesize the spec and tracer-bullet tickets in the same session; small edits can skip tickets and go straight to /implement.",
        contextRule:
          "✂ Keep /grill-with-docs → /to-spec → /to-tickets in one unbroken session with no clear or compact; start a fresh session only when you begin building with /implement.",
        stages: {
          stage0: {
            group: "1. Plan and split tickets in one session",
            sessionScope: "Same session · no clear/compact",
            breaks: {
              break0: "Clear goal",
            },
            sideLabel: "Optional detour: /handoff out, then bring the answer back",
          },
          stage1: {
            group: "2. Build",
            sessionScope: "New execution session · per ticket or full spec",
          },
          stage2: {
            group: "3. Review & Retro",
            sessionScope: "Delivery close-out session",
          },
        },
      },
      small_change: {
        badge: "/implement",
        title: "Small change",
        shortDesc: "A few to a few dozen lines: no tickets, no full flow",
        flowTitle: "Small change: no tickets, no Main flow, just /implement",
        flowDesc:
          "/implement takes a spec or tickets, and falls back to your own description when neither exists — tickets are optional, and ticketing a tiny change is an anti-pattern. A noun with two readings → /grill-with-docs first; splits into ≥3 independently demoable units → Main flow tickets; scope undefined → /wayfinder.",
        contextRule:
          "📌 Tell the agent what to change: read the code (grep every caller first) → edit → run verification → ask about /code-review before wrapping up; confirm before committing.",
        stages: {
          stage0: {
            group: "1. Describe the change and implement it",
            sessionScope: "Current session",
          },
          stage1: {
            group: "2. Wrap up (optional)",
            sessionScope: "Same session",
          },
          stage2: {
            group: "3. Not small enough? Use these entries",
            sessionScope: "Entry selection",
          },
        },
      },
      foggy_goal: {
        badge: "/wayfinder",
        title: "Huge & Foggy Goal",
        shortDesc: "Greenfield or multi-session effort shrouded in fog",
        flowTitle:
          "Exploration Route: /wayfinder → [Tools] → Clear Goal → /to-spec → /to-tickets → Ship",
        flowDesc:
          "Chart a shared map of decision tickets with /wayfinder, use prototype/research/grilling/domain-modeling to clear the fog, then collapse into /to-spec and tickets.",
        contextRule:
          "✂ Context boundary: resolve each decision ticket in its own window; once the map clears, merge at /to-spec and /to-tickets before Frontier dispatch.",
        stages: {
          stage0: {
            group: "1. Chart Shared Map",
            sessionScope: "Multi-session",
          },
          stage1: {
            group: "Exploration Tools (as needed)",
            sessionScope: "Per decision ticket / subagent",
          },
          stage2: {
            group: "2. Same session: Clear Goal → Spec → Tickets",
            sessionScope: "Same session · no clear/compact",
            milestone: "Clear goal",
          },
          stage3: {
            group: "3. Build",
            sessionScope: "New execution session · per ticket or full spec",
          },
          stage4: {
            group: "4. Review & Retro",
            sessionScope: "Delivery close-out session",
          },
        },
      },
      triage: {
        badge: "/triage",
        title: "Incoming Issue Triage",
        shortDesc: "Issues, PRs, or requests filed by others that need triaging into ready tickets",
        flowTitle: "Triage Route: /triage → /implement → Review",
        flowDesc:
          "/triage moves raw external issues through triage roles into ready-for-agent briefs; /implement then picks them up.",
        contextRule:
          "📌 Only triage issues you did NOT create; tickets produced by /to-tickets are already agent-ready, so do not run /triage on them.",
        stages: {
          stage0: {
            group: "1. Triage incoming issues",
            sessionScope: "Current session",
          },
          stage1: {
            group: "2. Pick up & Implement",
            sessionScope: "New session per ticket",
          },
          stage2: {
            group: "3. Review & Retro",
            sessionScope: "Delivery close-out session",
          },
        },
      },
      bug_diagnosis: {
        badge: "/diagnosing-bugs",
        title: "Bug Diagnosis",
        shortDesc: "A hard bug, flaky test, or regression you hit yourself: reproduce first, then fix",
        flowTitle: "Diagnosis Route: /diagnosing-bugs → /retro → (optional) Architecture Review",
        flowDesc:
          "Build a tight red feedback loop, fix with a regression test, then run /retro in the same session; if the real finding is a missing seam, hand off to /improve-codebase-architecture.",
        contextRule:
          "📌 Keep diagnosis, fix, and /retro in one session; if /retro finds there is no good seam to lock the bug down, go to the architecture review instead of forcing a test.",
        stages: {
          stage0: {
            group: "1. Build the feedback loop & fix",
            sessionScope: "Current session",
          },
          stage1: {
            group: "2. Retro in the same session",
            sessionScope: "Same session · do not clear yet",
            sideLabel: "Optional: no seam to lock it down → architecture review",
          },
          stage2: {
            group: "3. Review & Ship",
            sessionScope: "Delivery close-out session",
          },
        },
      },
      arch_health: {
        badge: "/improve-codebase-architecture",
        title: "Architecture Review",
        shortDesc: "No concrete request; spend spare time making the codebase friendlier to agents",
        flowTitle:
          "Health Route: /improve-codebase-architecture → /grill-with-docs → /to-spec → /to-tickets → Ship",
        flowDesc:
          "Surface deepening opportunities, then take a chosen candidate into the Main Flow at /grill-with-docs; /codebase-design is the bench for designing the module's shape.",
        contextRule:
          "✂ Run the scan in its own session; once a candidate is picked, start a fresh session at /grill-with-docs and keep planning through ticket splitting in one session.",
        stages: {
          stage0: {
            group: "1. Scan for deepening candidates",
            sessionScope: "Standalone session",
            sideLabel: "Reference when designing the chosen module",
          },
          stage1: {
            group: "2. Merge into Main Flow: plan & split",
            sessionScope: "Same session · no clear/compact",
          },
          stage2: {
            group: "3. Build",
            sessionScope: "New execution session · per ticket or full spec",
          },
          stage3: {
            group: "4. Review & Retro",
            sessionScope: "Delivery close-out session",
          },
        },
      },
      ask_matt: {
        badge: "/ask-matt",
        title: "Not sure which route?",
        shortDesc: "Can't tell which situation you are in; let /ask-matt route you",
        flowTitle: "Router: /ask-matt → pick the matching route",
        flowDesc:
          "/ask-matt only routes: it produces no code or docs, recommends the flow for your situation, and advises on continue / clear / handoff / subagent / compact.",
        contextRule:
          "📌 This step only asks for directions and changes nothing in the repo; afterwards switch to the recommended route above.",
        stages: {
          stage0: {
            group: "1. Describe your situation",
            sessionScope: "Current session",
          },
          stage1: {
            group: "2. Enter the recommended route (as needed)",
            sessionScope: "Entry selection",
          },
        },
      },
    },
    trackerKind: {
      local: "Local .scratch/",
      github: "GitHub Issues",
      gitlab: "GitLab Issues",
      custom: "Custom tracker",
      unspecified: "Unspecified",
    },
    text: {
      noEnv: "Workspace environment check has not run yet (click Refresh).",
      skillReady: "Global skill {cmd} is installed",
      skillMissing: "Skill {cmd} not found in {agentsDirPath}",
      trackerReady: "Found docs/agents/issue-tracker.md ({kind})",
      trackerMissing:
        "Missing docs/agents/issue-tracker.md; run /setup-matt-pocock-skills first",
    },
    checks: {
      setupGlobalOk:
        "Global {agentsDirPath} has {installedCount}/{totalExpected} mattpocock/skills installed",
      setupGlobalMissing:
        "Missing {missingCount} global skills ({installedCount}/{totalExpected} installed)",
      setupTrackerMissing: "Missing docs/agents/issue-tracker.md",
      setupDomainOk: "Found docs/agents/domain.md and GLOSSARY.md",
      setupDomainIncomplete:
        "Domain docs incomplete (domain.md: {domainStatus}, GLOSSARY.md: {glossaryStatus})",
      statusOk: "ok",
      statusMissing: "missing",
      setupTriageLabelsOk: "Configured docs/agents/triage-labels.md",
      grillTrackerReady: "Repo setup ready ({tracker}); ready for interview",
      glossaryPresent:
        "GLOSSARY.md present; terms will be checked and updated during interview",
      glossaryMissing:
        "GLOSSARY.md not yet created; will be created lazily on first settled term",
      scratchFeaturesActive:
        "{count} .scratch/ feature(s) active; safe to start another feature",
      wayfinderMapsPresent: "Existing shared map(s): {list}",
      wayfinderNoMaps:
        "No map.md yet; ready to chart a shared map for large foggy work",
      diagnoseWorkspaceReady:
        "Ready to build a tight red feedback loop in {workspacePath}",
      diagnoseWorkspaceMissing:
        "No local workspace path bound; open a repository workspace first",
      diagnoseGlossaryOk:
        "GLOSSARY.md available for module mental model alignment",
      triageConfigReady: "Triage config ready ({tracker} + triage-labels.md)",
      triageConfigMissing:
        "Missing triage-labels.md or tracker setup; run /setup-matt-pocock-skills first",
      triageLocalTickets:
        "{totalIssues} local .scratch/ ticket(s) ({frontierCount} frontier; do not triage /to-tickets output)",
      triageNoLocalTickets:
        "No local .scratch/ issues queued; ready to triage external issues or PRs",
      toSpecExisting: "Existing spec.md: {list}",
      toSpecReady:
        "Ready to synthesize spec.md once the current interview converges",
      toSpecNeedTracker:
        "Configure issue tracker first so /to-spec knows where to publish",
      toTicketsSplit:
        "{totalIssues} tickets split (Frontier ready: {frontierCount})",
      toTicketsSpecDetected:
        "Detected spec.md ({list}); ready to split into tracer-bullet tickets",
      toTicketsMissing: "No spec.md or tickets found yet; run /to-spec first",
      implementReady:
        "{frontierCount} unblocked Frontier ticket(s) ready to implement",
      implementNoFrontier:
        "No eligible Frontier tickets (blocked: {blockedCount}, done: {completedCount}/{totalIssues})",
      implementSmallDirect:
        "Small scoped changes can run /implement directly without splitting tickets",
      implementSpecReady:
        "{frontierCount} unblocked ticket(s) ready for parallel task-graph dispatch",
      implementSpecNone:
        "{totalIssues} ticket(s) present, but 0 unblocked Frontier tickets remain",
      implementSpecMissing:
        "Requires spec.md and .scratch/*/issues/*.md tickets first",
      codeReviewWithTickets:
        "{completedCount}/{totalIssues} tickets done; ready for Standards + Spec review",
      codeReviewAnytime:
        "Ready anytime to run Standards + Spec review since a fixed point",
      prWithGlossary:
        "GLOSSARY.md found; PR Summary and Merge Danger will use domain terminology",
      prWithoutGlossary:
        "Ready to draft PR body with Summary / Evidence / Merge Danger",
      retroInitialized:
        "Repo initialized; retrospective improvements can update CLAUDE.md / AGENTS.md and checks",
      retroUninitialized:
        "Run /retro after completing a build or hard bug fix",
      domainGlossaryFound: "GLOSSARY.md detected",
      domainGlossaryMissing:
        "GLOSSARY.md not yet created (created lazily on first term)",
      domainAdrFound: "docs/adr/ directory detected",
      domainAdrMissing:
        "docs/adr/ not yet created (created lazily on first ADR)",
      archWithGlossary:
        "GLOSSARY.md present; architecture analysis will align seams with domain language",
      archDefault: "Ready to inspect module depth and seams across the repo",
      readyAnytime: "Ready anytime",
    },
    envItems: {
      pendingGlobalSkillsTitle: "Global mattpocock/skills pending",
      pendingRepoTrackerTitle: "Workspace initialization pending",
      pendingScratchFeaturesTitle: ".scratch/ features pending",
      pendingDomainDocsTitle: "Domain glossary pending",
      globalSkillsOkTitle: "Global mattpocock/skills installed",
      globalSkillsIncompleteTitle: "Global mattpocock/skills incomplete",
      repoInitializedTitle: "Workspace initialized",
      repoNotInitializedTitle: "Workspace not initialized",
      missingTrackerDetail: "Missing docs/agents/issue-tracker.md",
      scratchActiveTitle: "Active .scratch/ features ({count})",
      scratchDirPresentTitle: ".scratch/ directory present",
      scratchNoneTitle: "No .scratch/ features yet",
      scratchCountsDetail:
        "{totalIssues} tickets · {frontierCount} Frontier · {completedCount} done",
      scratchEmptyDetail: "Created when running /to-tickets or /wayfinder",
      domainReadyTitle: "Domain glossary ready",
      domainMissingTitle: "GLOSSARY.md not found",
      domainMissingDetail: "Created during setup or /grill-with-docs",
      summaryAllReady: "{ready} / {total} all ready",
      summaryPartial: "{ready} / {total} ready",
    },
  },
} as const satisfies TranslationMap;
