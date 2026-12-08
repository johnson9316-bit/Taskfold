---
id: CARD-98
title: 实测缺陷 B5：交付事实「验证 = 部分完成」保存后不落盘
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
priority: normal
ordinal: 8000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "d2884f02-da05-42aa-885b-21dad7e0d40a",
  "position": 8000,
  "createdAt": 1792740262460,
  "notes": "## 现象\n卡片详情「交付事实」里把「验证」选成「部分完成」并点保存，运行态文件没有这个字段，刷新后看板也不显示——疑似未真正保存，或该字段只在 agent run 场景下生效。\n\n## 复现线索\n任一卡片（实测 card-8）→ 详情「交付事实」→ 验证 = 部分完成 → 保存 → 查 `.taskfold/.runtime/cards/<uuid>.json` 与刷新后的界面。\n\n## 期望\n保存成功就落盘并回显；若该字段不适用于人工卡，界面就不要允许编辑。\n\n来源：需求/27-竞品实测-缺陷看板 第五节 P0（2026-10-23 用 vmcloud 的 10 个真实缺陷回放时撞到）。\n注意：现象来自 AI 子代理通过浏览器扩展的自动化操作，部分可能被自动化放大；修之前先人工复现，复现不了就记录后关闭。现场数据在 vmcloud 仓库 `.taskfold/`（card-4～card-13）。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "startedAt": 1796616260833,
  "metadata": {
    "comments": [
      {
        "id": "18029eea-0b36-4d3e-9705-c17e3c7a82cd",
        "body": "经真实 FileStore + UI 重载测试验证：verificationState='partial' 正常落盘到卡片 .md 的 TASKFOLD 块并在刷新后于看板徽标与详情区回显（.runtime/cards 仅存运行态）；同时补齐交付表单 select 的 .value 绑定。",
        "createdAt": 1796616260833
      }
    ],
    "proof": [
      {
        "id": "2cfdb096-5b3c-460c-b9b0-349eb915cf83",
        "status": "passed",
        "createdAt": 1796616260833,
        "label": "file ./packages/ui/src/pages/projects/project-view.ts",
        "url": "./packages/ui/src/pages/projects/project-view.ts"
      },
      {
        "id": "4137cfed-9fef-491c-880d-bf0d7b54c3ca",
        "status": "passed",
        "createdAt": 1796616260833,
        "label": "file ./test/ui-card-detail.test.ts",
        "url": "./test/ui-card-detail.test.ts"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
