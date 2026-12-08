---
id: CARD-64
title: 按需求聚焦过滤（子看板轻形态）
status: resolved
assignee: []
created_date: '2026-10-14 10:38'
updated_date: '2026-10-15 02:03'
labels:
  - 子看板
milestone: 1e0b1780-39bc-4df1-b921-aba2c71b28c9
dependencies: []
priority: normal
ordinal: 4000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "86448a96-bc9a-4ef2-aaab-8ae3d7d0c37c",
  "position": 4000,
  "createdAt": 1791974339781,
  "notes": "来源：需求/24-子需求与子看板.md §四 P4（R1 「子看板」的轻形态）。\n\n## 范围\n\n1. 看板 / 列表支持「聚焦某需求子树」：只渲染该子树 + 面包屑返回。\n2. 即用即走，不保存为视图；这是「子看板」（项目内多命名视图，R1）的最小可用过渡形态。\n3. 入口：需求卡详情与列菜单（如「聚焦此需求」）。\n\n依赖：P1（store 放开）、P2/P3（树渲染）。\n验收：见 需求/24 第五节第 6 条（聚焦部分）。\n\n完成记录（2026-10-14）：新会话态 state.focusRequirementId（不落盘、不写 boardView；切项目自动清空）。project-host 新增 focusRequirement(id?)：关掉弹窗、置状态、聚焦时切到看板。renderBoard 统一在卡片集合处过滤：resolveRequirementFocus（目标被删/归档/不是需求卡→退回不聚焦，不甩空板）+ applyRequirementFocus（只留目标子树：自己 + 全部后代），看板列内树与列表视图共用；聚焦条渲染在板体上方（祖先链可点着往回退层 + 当前需求 + x/y + 「显示全部」退出）。入口两处：卡详情（需求卡的「聚焦此需求」按钮，data-taskfold-action=focus-requirement）与需求列 ⋮ 菜单。顶层判定修正为 isRequirementScopeRoot：父需求在项目里但被聚焦滤出时，子需求成为范围内顶层并各自成列，列表视图的顶层行同样按「父是否在本次渲染里」判定，聚焦不藏卡；归档需求下子项仍不可见（R4 边界未动）。i18n 双写新增 focusRequirement / focusedRequirement / exitFocus。测试：browser-project-view-state 新增 1 例（子树过滤、无聚焦原样、目标不存在/非需求卡退回）隔离验证纯函数，共 4 passed。npm run typecheck 绿；npm test 637 passed / 19 skipped；npm run build 绿。面板交互（按钮、聚焦条、列切换）留收官实机验收。\n\n验收记录（2026-10-14 实机）：详情「聚焦此需求」后看板只渲染该子树并出现聚焦条（已聚焦 + 祖先链 + x/y + 显示全部）；「显示全部」退出后恢复完整板；目标失效自动退回不聚焦由单测覆盖。",
  "sourceReferences": [
    {
      "id": "a7b48505-79e0-4fd9-b41a-106d01d5662f",
      "label": "设计文档：需求/24-子需求与子看板",
      "target": "./.taskfold/documents/需求/24-子需求与子看板.md",
      "position": 1000,
      "createdAt": 1791974794954,
      "updatedAt": 1791974794954
    }
  ],
  "startedAt": 1791977374962,
  "completedAt": 1791977567092,
  "metadata": {
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
