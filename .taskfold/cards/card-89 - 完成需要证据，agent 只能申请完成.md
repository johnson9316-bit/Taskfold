---
id: CARD-89
title: 完成需要证据，agent 只能申请完成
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
ordinal: 4000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "5ab90007-41f8-460d-a5b0-0883e8007a65",
  "position": 4000,
  "createdAt": 1792649230339,
  "notes": "来源：需求/12「2026-10-22 增补：创意调研」第 4 条（gatewright 退出规则、thread、dsh-personal-workbench ADR 0003/0004、tasktrooper）。\n\n## 背景\n卡片格式里已有 `## Acceptance Criteria` 和 review 角色，但只是文字，不强制：agent 可以直接把卡移到完成类状态，也不需要给出任何证据。\n\n## 待核实（调研未读源码）\n- 现在的完成流程是否强制经过 review 角色状态。\n\n## 做法候选\n- agent 只能「申请完成」：移到完成类状态时要求附证据（commit SHA、文件路径或链接），否则拒绝并打印可复制的修复命令（占位符，不代填答案）。\n- 带验收标准的卡由人批准才能进完成类状态。\n- 进度是显式值，不由子任务派生；AI 写到 100% 等同提交验收申请（dsh-personal-workbench ADR 0003/0004）。\n- 规则挂在状态类别 / role 上，不比较状态名（需求/22）。\n\n## 验收\n- agent 不带证据完成卡片时被拒绝，提示里有修复命令。\n- 人在看板上手动完成不受影响。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "sourceReferences": [
    {
      "id": "fadce4f1-c74e-490c-85a7-bf7c920bf5b3",
      "label": "需求/12 · 2026-10-22 创意调研",
      "target": "./.taskfold/documents/需求/12-竞品与替代方案.md",
      "position": 1000,
      "createdAt": 1792649235004,
      "updatedAt": 1792649235004,
      "note": "文末「2026-10-22 增补：创意调研」"
    }
  ],
  "startedAt": 1792655697910,
  "metadata": {
    "comments": [
      {
        "id": "1b04e172-c52a-4b4b-9235-fd39377e3464",
        "body": "submit 附证据进 review；CLI update/create 直接完成被拒；看板「批准完成」。浏览器验收通过。",
        "createdAt": 1792655697907
      }
    ],
    "proof": [
      {
        "id": "8360df98-8181-4438-867e-7e126ff41a51",
        "status": "passed",
        "createdAt": 1792655697907,
        "label": "file ./packages/core/src/card-evidence.ts",
        "url": "./packages/core/src/card-evidence.ts"
      },
      {
        "id": "32e9b7a3-8b61-4b1a-9bb9-3a56b030abfb",
        "status": "passed",
        "createdAt": 1792655697907,
        "label": "file ./packages/cli/src/evidence.ts",
        "url": "./packages/cli/src/evidence.ts"
      },
      {
        "id": "df2fb99f-5f55-4939-90ee-ec422dec2932",
        "status": "passed",
        "createdAt": 1792655697907,
        "label": "file ./test/cli-submit.test.ts",
        "url": "./test/cli-submit.test.ts"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
