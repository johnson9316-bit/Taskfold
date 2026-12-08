---
id: CARD-86
title: CLI 安装 hook：拦截 agent 直写 .taskfold/，Stop 时提醒补进展
status: claimed
assignee: []
created_date: '2026-10-22 06:07'
updated_date: '2026-12-05 10:36'
labels:
  - 社区借鉴
  - CLI
milestone: d767e210-9398-4bac-b443-bccc64f50ce1
dependencies: []
priority: normal
ordinal: 1000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "7585d777-d84c-4ddd-bc1d-5ad9ee9a378a",
  "position": 1000,
  "createdAt": 1792649230102,
  "notes": "来源：需求/12「2026-10-22 增补：创意调研」第 1 条（kanbrain、gatewright、workglance）。\n\n## 背景\n「AI 只走 CLI」现在只靠 `taskfold guidelines` 往 AGENTS.md / CLAUDE.md 写一段文字约定。agent 直接 Edit/Write `.taskfold/` 下的文件，会绕过文件锁与 revision CAS，静默覆盖并发写入。\n- kanbrain：PreToolUse hook 拒绝 agent 直写看板文件并提示改用 CLI；Stop hook 提醒「开始了任务却没写进展」。\n- gatewright：第一次 Edit 前问「哪张卡对应这次改动」；另有 commit-msg hook 和 CI 里的 guard。\n\n## 做法候选\n- `taskfold guidelines` 加选项（如 `--hooks`），往项目的 Claude Code 配置写 PreToolUse（拦 `.taskfold/` 直写）与 Stop（提醒补进展）钩子；Codex / OpenCode 有对应机制再跟进。\n- 钩子逻辑放进 CLI 子命令（如 `taskfold hook pre-edit` / `taskfold hook stop`），配置里只写命令，升级 CLI 即升级钩子。\n- 可选：commit-msg hook 关联卡号。\n\n## 验收\n- 装好钩子后，agent 直写 `.taskfold/cards/*.md` 被拒绝，并收到改用 CLI 的提示。\n- 人手改文件（不经 agent）不受影响。\n- 卸载 / 重复安装幂等。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "sourceReferences": [
    {
      "id": "c29516ae-0c81-42f0-b0b7-bfd543024427",
      "label": "需求/12 · 2026-10-22 创意调研",
      "target": "./.taskfold/documents/需求/12-竞品与替代方案.md",
      "position": 1000,
      "createdAt": 1792649234799,
      "updatedAt": 1792649234799,
      "note": "文末「2026-10-22 增补：创意调研」"
    }
  ],
  "startedAt": 1792655697664,
  "metadata": {
    "comments": [
      {
        "id": "7f3d82ee-a458-4712-8996-2be1e5770ef4",
        "body": "hooks install/uninstall/status + hook pre-tool-use/session-start/stop；单测 109 条、claude -p 实机 4 场景通过。",
        "createdAt": 1792655697662
      }
    ],
    "proof": [
      {
        "id": "4753e9dd-aa13-4a9a-9588-66e6a785dc84",
        "status": "passed",
        "createdAt": 1792655697662,
        "label": "file ./packages/cli/src/hooks.ts",
        "url": "./packages/cli/src/hooks.ts"
      },
      {
        "id": "4bf9627f-ad28-40b6-83ed-784295954fdb",
        "status": "passed",
        "createdAt": 1792655697662,
        "label": "file ./test/cli-hooks.test.ts",
        "url": "./test/cli-hooks.test.ts"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
