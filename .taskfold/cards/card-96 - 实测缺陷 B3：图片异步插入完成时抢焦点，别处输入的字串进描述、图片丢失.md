---
id: CARD-96
title: 实测缺陷 B3：图片异步插入完成时抢焦点，别处输入的字串进描述、图片丢失
status: claimed
assignee: []
created_date: '2026-10-23 07:24'
updated_date: '2026-12-07 04:04'
labels:
  - 缺陷
  - 竞品实测
  - 看板
milestone: b412df47-25be-4d4e-b71b-2a6953f17fcf
dependencies: []
priority: high
ordinal: 6000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "11028993-adbf-450a-8630-e7bf60f69924",
  "position": 6000,
  "createdAt": 1792740262303,
  "notes": "## 现象\n编辑器里插入图片是异步的，插入完成时会把焦点抢回编辑器：此时用户若已切到别的输入框（如负责人）打字，字会被打进描述，图片有时也会丢。实测 card-5/6/7 因此串字、丢图，只能整段重写描述、重传图片修复。上传过程中没有进度或占位提示。\n\n## 复现线索\n新建卡片 → 描述里插入 1～3 张较大的图（几百 KB）→ 立刻点负责人框开始输入 → 看描述和负责人。\n\n## 期望\n上传完成不抢焦点（或只在编辑器仍持有焦点时插入）；上传中有占位 / 进度。\n\n来源：需求/27-竞品实测-缺陷看板 第五节 P0（2026-10-23 用 vmcloud 的 10 个真实缺陷回放时撞到）。\n注意：现象来自 AI 子代理通过浏览器扩展的自动化操作，部分可能被自动化放大；修之前先人工复现，复现不了就记录后关闭。现场数据在 vmcloud 仓库 `.taskfold/`（card-4～card-13）。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "startedAt": 1796616260662,
  "metadata": {
    "comments": [
      {
        "id": "45387c11-6500-44ec-9caf-f5001a9607d4",
        "body": "异步插入图片仅在编辑器仍持有焦点时滚动、不再抢夺其他输入框焦点；上传中显示编辑器内占位与上传计数，提交表单等待进行中图片上传完成。",
        "createdAt": 1796616260662
      }
    ],
    "proof": [
      {
        "id": "2f41b56d-936d-42b5-aefa-fab3059698b5",
        "status": "passed",
        "createdAt": 1796616260662,
        "label": "file ./packages/ui/src/lib/markdown-editor.ts",
        "url": "./packages/ui/src/lib/markdown-editor.ts"
      },
      {
        "id": "6aba0e61-541b-4b4c-8ed4-eb2cf88fae42",
        "status": "passed",
        "createdAt": 1796616260662,
        "label": "file ./packages/ui/src/components/markdown-editor.ts",
        "url": "./packages/ui/src/components/markdown-editor.ts"
      },
      {
        "id": "1cb32376-a12f-458b-ac0c-82d44a78d049",
        "status": "passed",
        "createdAt": 1796616260662,
        "label": "file ./packages/ui/src/pages/projects/project-view.ts",
        "url": "./packages/ui/src/pages/projects/project-view.ts"
      },
      {
        "id": "06bb6d06-6dcb-4203-a872-4b64e4ac0491",
        "status": "passed",
        "createdAt": 1796616260662,
        "label": "file ./test/markdown-editor.test.ts",
        "url": "./test/markdown-editor.test.ts"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
