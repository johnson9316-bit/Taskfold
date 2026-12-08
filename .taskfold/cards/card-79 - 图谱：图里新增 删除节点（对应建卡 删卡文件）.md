---
id: CARD-79
title: 图谱：图里新增 / 删除节点（对应建卡 / 删卡文件）
status: ready-for-agent
assignee: []
created_date: '2026-10-16 07:00'
updated_date: '2026-12-05 10:36'
labels:
  - 图谱
milestone: 654a9abf-0b78-49a3-b117-25b17f55a892
dependencies: []
priority: high
ordinal: 7000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "84ccf3e2-e51b-4048-b9d5-a6ff2d44e11e",
  "position": 7000,
  "createdAt": 1792134011018,
  "notes": "对应 25 号文档 5.2。导图：就地输入标题回车建卡（必填只有标题，归属由落点决定），删除走既有确认 + taskfold.cards.delete；流程图：拖线落空白处建卡并连关系（relatedCardId + relation），删边≠删卡。已验证 mind-elixir 的 Tab/回车/Delete 钩子可接（见 25 号文档第九节）。待补：删除守卫（执行中 / 被 claim 的卡）、多选删除确认文案、流程图侧选型。\n\n更新（2026-10-16）：删除改为「移入回收站」（可恢复，不弹确认框），彻底删除只在回收站里做；不再单独加执行中卡的守卫。回收站的实现方式（A 复用归档 / B 新增 deletedAt 标记并升格式版本）待定，见 25 号文档 5.2。流程图里删边 ≠ 删卡。\n\n再更新（2026-10-16）：回收站定为复用现有卡片归档（不新增字段、不升格式版本），实现另见「回收站」卡。删除时不弹确认。\n\n进展（2026-10-16）：导图里的新增（Tab / 回车就地输入）与删除（Delete → 移入回收站）已随 card-75 / card-81 实现并在真实 Control UI 验证了 Delete 路径；流程图里的新增 / 删除未做。",
  "metadata": {
    "links": [
      {
        "id": "dbdf7e6b-cc84-46a4-9dac-8583567018ed",
        "type": "contained_by",
        "createdAt": 1792134011031,
        "targetCardId": "f866d5f6-b640-4c0b-a28f-bc67d7bcda4a"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
