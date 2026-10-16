---
id: CARD-80
title: 图谱：修复拖拽语义（按里程碑分组时拖到需求改成了改里程碑）
status: todo
assignee: []
created_date: '2026-10-16 07:00'
updated_date: '2026-10-16 09:05'
labels:
  - 图谱
  - bug
dependencies: []
priority: normal
ordinal: 10000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "225ed04d-4ce5-4c97-8bce-a2a9c30dffe1",
  "position": 10000,
  "createdAt": 1792134011104,
  "notes": "graph-model.ts:164：groupBy=milestone 时把卡拖到需求节点，resolveGraphDrop 给出 {kind: milestone}，而图上画的是归属边。与选哪个画布库无关，需单独修。见 25 号文档 9.3。\n\n更正（2026-10-16）：test/graph-model.test.ts 明确断言「按里程碑分组拖到需求 = 改里程碑」，说明是设计如此，不是 bug；是否改成「拖到需求 = 改归属」待用户定，在此之前本卡不动代码。",
  "metadata": {
    "links": [
      {
        "id": "b4b41137-ac95-42d1-9881-e6900aa77577",
        "type": "contained_by",
        "createdAt": 1792134011116,
        "targetCardId": "f866d5f6-b640-4c0b-a28f-bc67d7bcda4a"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
