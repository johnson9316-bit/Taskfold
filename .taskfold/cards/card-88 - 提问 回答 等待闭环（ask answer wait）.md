---
id: CARD-88
title: 提问 / 回答 / 等待闭环（ask / answer / wait）
status: claimed
assignee: []
created_date: '2026-10-22 06:07'
updated_date: '2026-12-05 10:36'
labels:
  - 社区借鉴
  - CLI
  - 存储格式
milestone: d767e210-9398-4bac-b443-bccc64f50ce1
dependencies: []
priority: normal
ordinal: 3000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "a6f2fe37-0ada-45e1-b16f-953f97ceef01",
  "position": 3000,
  "createdAt": 1792649230263,
  "notes": "来源：需求/12「2026-10-22 增补：创意调研」第 3 条（kanbrain ask/wait/propose、thread Waiting 视图、mdpm Questions 段、Pinrail submit --wait）。\n\n## 背景\nAI 卡在需要人决定的地方时，Taskfold 只有 blocked 标记和自由文本笔记：问题没有结构，人也没有一个「等你回答」的集中入口。\n\n## 做法候选\n- core：卡片上记结构化问题（问题、回答、提问方、时间）；若改卡片 md 格式，按格式版本门控 +1 并惰性升级。\n- CLI：`ask <card> \"问题\"`、`answer`、`wait <card> --timeout`（轮询文件，不需要常驻服务；kanbrain 默认最多 8 分钟）。\n- VS Code / OpenClaw：「等你回答」筛选或视图，回答可以攒着一次提交（thread 的做法）。\n- 有未答问题的卡不应被 claim。\n\n## 相关\n与 backlog 卡「实现 awaiting_human、接管、恢复和复盘档案」有重叠，开工前先对齐两者范围。\n\n## 验收\n- agent 用 CLI 提问后，人在看板里能看到并回答，`wait` 拿到回答后返回。\n- 旧版 core 打开新格式时只读、不写坏。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "sourceReferences": [
    {
      "id": "a19db850-22bd-4a70-b0db-b7e9fa696776",
      "label": "需求/12 · 2026-10-22 创意调研",
      "target": "./.taskfold/documents/需求/12-竞品与替代方案.md",
      "position": 1000,
      "createdAt": 1792649234934,
      "updatedAt": 1792649234934,
      "note": "文末「2026-10-22 增补：创意调研」"
    }
  ],
  "startedAt": 1792655697830,
  "metadata": {
    "comments": [
      {
        "id": "5daa3ce6-3a38-457f-a607-96c52222f666",
        "body": "ask/answer/wait/questions + 看板问题区与「等你回答」筛选；格式版本惰性升到 5；有未答问题不可 claim/派发。浏览器验收通过。",
        "createdAt": 1792655697828
      }
    ],
    "proof": [
      {
        "id": "4da60d2b-4149-48fc-b191-6925f048ffd3",
        "status": "passed",
        "createdAt": 1792655697828,
        "label": "file ./packages/core/src/card-questions.ts",
        "url": "./packages/core/src/card-questions.ts"
      },
      {
        "id": "c7a1cbb0-2925-4033-ab06-ac1491e90f2e",
        "status": "passed",
        "createdAt": 1792655697828,
        "label": "file ./packages/cli/src/questions.ts",
        "url": "./packages/cli/src/questions.ts"
      },
      {
        "id": "b648e312-998d-4926-be55-cf16d2d01527",
        "status": "passed",
        "createdAt": 1792655697828,
        "label": "file ./packages/ui/src/pages/projects/card-questions-section.ts",
        "url": "./packages/ui/src/pages/projects/card-questions-section.ts"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
