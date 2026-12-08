---
id: CARD-100
title: 实测缺陷 B7：面板发的评论 CLI 读不到（show --json 无 comments）
status: claimed
assignee: []
created_date: '2026-10-23 07:24'
updated_date: '2026-12-07 04:04'
labels:
  - 缺陷
  - 竞品实测
  - CLI
milestone: b412df47-25be-4d4e-b71b-2a6953f17fcf
dependencies: []
priority: high
ordinal: 10000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "14cff5fc-8309-4742-9217-2c7dba2624ef",
  "position": 10000,
  "createdAt": 1792740262620,
  "notes": "## 现象\n在面板里发的卡片评论，CLI 读不到：`taskfold show --json` 里没有 comments（评论只存在卡片文件的 metadata.comments 里），CLI 也没有发评论的命令。结果是 AI（只走 CLI）无法参与「复测打回 + 截图」这条缺陷主线。\n\n## 复现线索\n面板里给任一卡片发一条评论 → `taskfold show <card> --json`。\n\n## 期望\n`show` 输出评论；补 `comment add / list`（可带图）。后者属于需求/27 建议 4 的范围，本卡至少修「读得到」。\n\n来源：需求/27-竞品实测-缺陷看板 第五节 P0（2026-10-23 用 vmcloud 的 10 个真实缺陷回放时撞到）。\n注意：现象来自 AI 子代理通过浏览器扩展的自动化操作，部分可能被自动化放大；修之前先人工复现，复现不了就记录后关闭。现场数据在 vmcloud 仓库 `.taskfold/`（card-4～card-13）。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "startedAt": 1796616260394,
  "metadata": {
    "comments": [
      {
        "id": "2c3650d9-6c48-4043-8c12-f28f4e4b9f8e",
        "body": "taskfold show（--json 与纯文本）已输出 metadata.comments，补齐单测并重建 CLI dist。",
        "createdAt": 1796616260393
      }
    ],
    "proof": [
      {
        "id": "0586ee06-662a-4c48-9145-d8b6ab3df6fb",
        "status": "passed",
        "createdAt": 1796616260393,
        "label": "file ./packages/cli/src/cards.ts",
        "url": "./packages/cli/src/cards.ts"
      },
      {
        "id": "54ac4768-8fb4-460c-b8c6-a1154214a9a8",
        "status": "passed",
        "createdAt": 1796616260393,
        "label": "file ./packages/cli/src/commands/shared.ts",
        "url": "./packages/cli/src/commands/shared.ts"
      },
      {
        "id": "3a19f871-258b-4022-a236-11831613369a",
        "status": "passed",
        "createdAt": 1796616260393,
        "label": "file ./test/cli-contract.test.ts",
        "url": "./test/cli-contract.test.ts"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
