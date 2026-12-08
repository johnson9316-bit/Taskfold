---
id: CARD-81
title: 回收站：卡片归档改为回收站（列表 / 恢复 / 彻底删除）
status: resolved
assignee: []
created_date: '2026-10-16 07:07'
updated_date: '2026-12-05 10:36'
labels:
  - 图谱
  - 回收站
milestone: 654a9abf-0b78-49a3-b117-25b17f55a892
dependencies: []
priority: high
ordinal: 9000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "8fdffd09-befb-4d0a-8a41-1e8be81508c3",
  "position": 9000,
  "createdAt": 1792134434818,
  "notes": "对应 25 号文档 5.2。复用现有卡片归档（metadata.archivedAt、taskfold.cards.archive），不新增字段、不升格式版本：删除 = 移入回收站（不弹确认），新增回收站列表（恢复 / 彻底删除，后者走既有 delete + 确认），界面文案「归档」改「移入回收站」，已有归档卡（card-4）原样出现在回收站。项目归档与里程碑归档不动。待定：执行中的卡进回收站时 run 的处理（倾向与现状一致，不拦截）；docs/format.md 注明 archivedAt 即回收站标记。\n\n实现完成待评审（2026-10-16）：回收站页签 + 列表（恢复 / 彻底删除）、「归档」文案改「移入回收站」、详情 ⋯ 菜单的删除项改为移入回收站（回收站内为彻底删除）、docs/format.md 补注。已在真实 Control UI 里用临时卡验证（移入 / 恢复 / 彻底删除 / 图谱 Delete），临时卡已清理。详见 25 号文档第十二节。未做：清空 / 多选 / 数量角标、执行中卡的 run 处理、VS Code 实机、CLI delete 仍永久删除。未提交。\n\n更正（2026-10-16）：本卡已提交（b8aca9a），上面备注里的「未提交」已过期。",
  "startedAt": 1792142041249,
  "completedAt": 1792639702298,
  "metadata": {
    "links": [
      {
        "id": "62e0279c-3b69-4e2b-aaad-091b89ae807d",
        "type": "contained_by",
        "createdAt": 1792134434831,
        "targetCardId": "f866d5f6-b640-4c0b-a28f-bc67d7bcda4a"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
