---
id: CARD-80
title: 图谱：修复拖拽语义（按里程碑分组时拖到需求改成了改里程碑）
status: resolved
assignee: []
created_date: '2026-10-16 07:00'
updated_date: '2026-12-05 10:36'
labels:
  - 图谱
  - bug
milestone: 654a9abf-0b78-49a3-b117-25b17f55a892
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
  "uuid": "225ed04d-4ce5-4c97-8bce-a2a9c30dffe1",
  "position": 8000,
  "createdAt": 1792134011104,
  "notes": "graph-model.ts:164：groupBy=milestone 时把卡拖到需求节点，resolveGraphDrop 给出 {kind: milestone}，而图上画的是归属边。与选哪个画布库无关，需单独修。见 25 号文档 9.3。\n\n更正（2026-10-16）：test/graph-model.test.ts 明确断言「按里程碑分组拖到需求 = 改里程碑」，说明是设计如此，不是 bug；是否改成「拖到需求 = 改归属」待用户定，在此之前本卡不动代码。\n\n已定并实现（2026-10-16）：用户确认「拖到需求 = 改归属」，与当前分组无关。已改 graph-model.ts 的 resolveGraphDrop 与 test/graph-model.test.ts（12 条通过），并在真实 Control UI 用临时卡验证（任务卡得到 contained_by 关联、里程碑未变），临时卡已删除。未提交——这两个文件里还有你之前的未提交改动。\n\n更正（2026-10-22）：本卡已提交（473195f），上面备注里的「未提交」已过期。",
  "startedAt": 1792145166360,
  "completedAt": 1792639702229,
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
