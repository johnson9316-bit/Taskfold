---
id: CARD-85
title: 导图 P3：拖拽落点高亮、新建后聚焦、小地图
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
ordinal: 13000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "132f3323-5786-4fa0-8bf9-c4760bf6e4e8",
  "position": 13000,
  "createdAt": 1792149769208,
  "notes": "对应 25 号文档 13.3。拖拽时高亮目标节点；新建卡片后自动选中并滚入视野；G6 minimap 插件（可选）。\n\n部分完成：拖拽落点高亮、新建后自动选中并滚入视野已实现并验证；小地图未做（G6 minimap 不画 HTML 节点）。未提交。\n\n更正（2026-10-22）：本卡已提交（b6f0cc0），上面备注里的「未提交」已过期。\n\n说明（2026-10-22）：小地图放弃——G6 的 minimap 不画 HTML 节点，概览已由工具条「展开到 N 级」解决；以后需要再另开卡。其余（拖拽落点高亮、新建后聚焦）已完成，待验收。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "startedAt": 1792639702510,
  "metadata": {
    "links": [
      {
        "id": "5539ebd5-4772-496b-b800-ad2f6fed0cf1",
        "type": "contained_by",
        "createdAt": 1792149769220,
        "targetCardId": "f866d5f6-b640-4c0b-a28f-bc67d7bcda4a"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
