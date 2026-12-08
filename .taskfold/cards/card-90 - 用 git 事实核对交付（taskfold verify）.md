---
id: CARD-90
title: 用 git 事实核对交付（taskfold verify）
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
ordinal: 5000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "4aa49d8f-c9dc-4e49-9437-ae7e874609a5",
  "position": 5000,
  "createdAt": 1792649230413,
  "notes": "来源：需求/12「2026-10-22 增补：创意调研」第 5 条（workglance、yuiboard「Evidence over claims」、epic-board refresh）。\n\n## 背景\n卡片标了完成，不代表活真的交付了：commit 可能还没进 main，分支可能没推送，PR / CI 可能没过。现在 Taskfold 只有卡片里的 delivery records，靠 agent 自述。\n\n## 做法候选\n- core 读时派生，不落盘：按卡片关联的 commit / 分支，用 git（和可选的 `gh`）判断是否已进主分支、领先 / 落后、未推送、PR 与 CI 状态。\n- CLI：`taskfold verify [card]`，列出「标了完成但 commit 没进 main」的卡。\n- VS Code / OpenClaw：卡片上显示交付徽标。\n- 需要先确定卡片与 commit 的关联方式（commit message 带卡号，或 delivery records）。\n\n## 验收\n- 构造一张完成卡、其 commit 只在未合并分支上，`verify` 给出警告。\n- 没装 `gh` 时降级为只看 git，不报错。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "sourceReferences": [
    {
      "id": "021eac28-fa30-4064-9a29-c59490e4fdad",
      "label": "需求/12 · 2026-10-22 创意调研",
      "target": "./.taskfold/documents/需求/12-竞品与替代方案.md",
      "position": 1000,
      "createdAt": 1792649235080,
      "updatedAt": 1792649235080,
      "note": "文末「2026-10-22 增补：创意调研」"
    }
  ],
  "startedAt": 1792655697992,
  "metadata": {
    "comments": [
      {
        "id": "7e2afe7f-a24f-480b-9320-09d3eb65eef6",
        "body": "taskfold verify + 两个宿主的 delivery.verify + 卡片交付徽标；只认提交标题里的 card-N。浏览器验收通过。",
        "createdAt": 1792655697990
      }
    ],
    "proof": [
      {
        "id": "a0f70ca3-7156-4816-b127-1d08c79c83ba",
        "status": "passed",
        "createdAt": 1792655697990,
        "label": "file ./packages/core/src/delivery-verify.ts",
        "url": "./packages/core/src/delivery-verify.ts"
      },
      {
        "id": "d636961a-971c-4436-aa34-b58023220779",
        "status": "passed",
        "createdAt": 1792655697990,
        "label": "file ./test/delivery-verify.test.ts",
        "url": "./test/delivery-verify.test.ts"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
