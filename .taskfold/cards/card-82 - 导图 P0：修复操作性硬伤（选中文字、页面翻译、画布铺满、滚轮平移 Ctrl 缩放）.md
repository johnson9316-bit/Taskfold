---
id: CARD-82
title: 导图 P0：修复操作性硬伤（选中文字、页面翻译、画布铺满、滚轮平移 / Ctrl 缩放）
status: claimed
assignee: []
created_date: '2026-10-16 11:22'
updated_date: '2026-12-05 10:36'
labels:
  - 图谱
  - 导图
milestone: 654a9abf-0b78-49a3-b117-25b17f55a892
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
  "uuid": "4c1090d9-96ce-4b35-8744-7b43e9f9f769",
  "position": 10000,
  "createdAt": 1792149768941,
  "notes": "对应 25 号文档 13.1 / 13.3。user-select 与 translate=no；导图模式去掉右侧信息栏、画布铺满；滚轮平移、Ctrl/⌘+滚轮与捏合缩放、Ctrl+0 复位。\n\n已实现并在真实 Chrome 验证（见 25 号文档第十四节）：user-select 禁用、translate=no、画布铺满去掉右侧信息栏、滚轮平移 / Ctrl·⌘ 缩放。真实滚轮事件工具未能触发，仅用合成事件验证。未提交。\n\n更正（2026-10-22）：本卡已提交（b6f0cc0），上面备注里的「未提交」已过期。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "startedAt": 1792150702681,
  "metadata": {
    "links": [
      {
        "id": "e229cc2e-9058-4a4f-beef-890c159ead0f",
        "type": "contained_by",
        "createdAt": 1792149768950,
        "targetCardId": "f866d5f6-b640-4c0b-a28f-bc67d7bcda4a"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
