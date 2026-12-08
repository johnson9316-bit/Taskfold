---
id: CARD-77
title: 图谱：依赖图层与画布直接连线
status: needs-triage
assignee: []
created_date: '2026-10-16 06:16'
updated_date: '2026-12-05 10:36'
labels:
  - 图谱
milestone: 654a9abf-0b78-49a3-b117-25b17f55a892
dependencies: []
priority: low
ordinal: 5000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "7729a88d-fb54-4896-b6ef-85c41dddf851",
  "position": 5000,
  "createdAt": 1792131384768,
  "notes": "对应 25 号文档 P3/P4/P5。流程图改依赖图层：孤立卡进托盘、违规高亮、relates_to 默认关；从节点拖线建关系、点边删除；落点高亮与失败反馈。依赖 Q1、Q3 定案。\n\n后置（2026-10-16）：Q1 定为先做层级，依赖图层与画布连线不在本轮范围，待层级导图完成后再评审 Q3、Q4。\n\n追加（2026-10-16）：流程图同样要支持新增 / 删除节点（建卡 / 删卡文件），删线与删卡要分开，见 25 号文档 5.2 与 9.5。流程图选型（React Flow 的开箱程度高于 G6）留到依赖视图阶段定。",
  "metadata": {
    "links": [
      {
        "id": "f2382183-b570-4d56-ae87-6b7768b606cc",
        "type": "contained_by",
        "createdAt": 1792131384780,
        "targetCardId": "f866d5f6-b640-4c0b-a28f-bc67d7bcda4a"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
