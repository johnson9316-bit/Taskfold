---
id: CARD-87
title: taskfold brief：会话开头的看板摘要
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
ordinal: 2000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "8fad656b-5376-42e2-9080-31ebd452147e",
  "position": 2000,
  "createdAt": 1792649230184,
  "notes": "来源：需求/12「2026-10-22 增补：创意调研」第 2 条（kanbrain `kb context`、gatewright `gw brief`、dsh-taskboard-kit inbox）。\n\n## 背景\nagent 开局想知道「现在该干什么」，只能 `taskfold list --json` 拿到全部卡片，token 开销大，也没有优先次序。\n\n## 做法候选\n- 新增 `taskfold brief`（名字待定），约 25 行内列出：进行中、被阻塞、轮到我的（按 `--agent`）、下一张可开工的；每段限条数，只给标题和 id，进行中的卡附最近一条笔记的首行。\n- 支持 `--json`；可配合 SessionStart hook 在会话开头自动输出（与「hook 强制 AI 只走 CLI」那张卡一起做）。\n- 判断「进行中 / 可开工」用 `cardPhase` 与状态类别，不比较状态名（需求/22）。\n\n## 验收\n- 本仓库 80+ 张卡时输出不超过约 25 行。\n- 自定义状态名的项目输出正确。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "sourceReferences": [
    {
      "id": "95ffd06f-1d58-4901-8143-5c08401cbafc",
      "label": "需求/12 · 2026-10-22 创意调研",
      "target": "./.taskfold/documents/需求/12-竞品与替代方案.md",
      "position": 1000,
      "createdAt": 1792649234865,
      "updatedAt": 1792649234865,
      "note": "文末「2026-10-22 增补：创意调研」"
    }
  ],
  "startedAt": 1792655697745,
  "metadata": {
    "comments": [
      {
        "id": "8a65f3bf-a5ca-4082-b82f-698af38a8fdc",
        "body": "taskfold brief：五段摘要、≤25 行（先收窄各段，每段至少一条）；依赖按全部卡判断。",
        "createdAt": 1792655697742
      }
    ],
    "proof": [
      {
        "id": "cfb9174b-3ed6-4a1d-9338-1d614f3a0345",
        "status": "passed",
        "createdAt": 1792655697742,
        "label": "file ./packages/core/src/board-brief.ts",
        "url": "./packages/core/src/board-brief.ts"
      },
      {
        "id": "e14b4d3c-511f-490b-8aa0-12fb67f647a9",
        "status": "passed",
        "createdAt": 1792655697742,
        "label": "file ./packages/cli/src/brief.ts",
        "url": "./packages/cli/src/brief.ts"
      },
      {
        "id": "09777dd2-cbd1-4a2a-acdf-a50b5cd67fe4",
        "status": "passed",
        "createdAt": 1792655697742,
        "label": "file ./test/board-brief.test.ts",
        "url": "./test/board-brief.test.ts"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
