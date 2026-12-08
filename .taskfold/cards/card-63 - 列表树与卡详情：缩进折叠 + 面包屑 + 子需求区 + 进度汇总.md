---
id: CARD-63
title: 列表树与卡详情：缩进折叠 + 面包屑 + 子需求区 + 进度汇总
status: resolved
assignee: []
created_date: '2026-10-14 10:38'
updated_date: '2026-10-15 02:03'
labels:
  - 子需求
milestone: 1e0b1780-39bc-4df1-b921-aba2c71b28c9
dependencies: []
priority: normal
ordinal: 3000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "0d44f299-c5af-40d8-82fe-4c1c26a882d7",
  "position": 3000,
  "createdAt": 1791974339711,
  "notes": "来源：需求/24-子需求与子看板.md §四 P3。\n\n## 范围\n\n1. 列表视图（`boardView.layout = \"list\"`）：行按子树缩进 + 折叠；折叠状态为会话级 UI 状态，不落盘、不写 `boardView`。\n2. 卡片详情：\n   - 面包屑：沿 `contained_by` 链的祖先链（可点击跳转）；\n   - 「子需求」区：直接子项列表；\n   - 进度汇总：x/y（含后代）。\n3. 子树、面包屑、进度全部前端现算（不新增存储字段）。\n\n依赖：P1（store 放开）。\n验收：见 需求/24 第五节第 5 条。\n\n完成记录（2026-10-14）：列表视图（layout=list）改为按需求子树渲染：renderCardList 内部建树、顶层行 = 无父（或父链接悬空）的卡，逐层排序（复用看板排序），行按 --tf-depth 缩进 + 折叠按钮（与看板共用会话级 state.collapsedCardIds，不落盘）。卡详情新增两块：①面包屑（buildRequirementTreeIndex().ancestorsOf 算出的祖先链，每一节可点击跳到那一张的详情，当前卡不可点；无父需求时不渲染）；②「子需求」区（直接子项列表，每项显示状态与自己的 x/y，可点进详情；标题右侧给这张卡的总进度 x/y 含全部后代不含自己），需求卡即使没有子项也渲染并给出空态文案。子树/面包屑/进度全部前端现算（不新增存储字段，不动磁盘格式）。i18n 双写新增 subRequirements / parentRequirement / noSubRequirements（requirementProgress 沿用 card-62）。CSS 新增面包屑、子需求列表、列表行缩进样式。npm run typecheck 绿；npm test 636 passed / 19 skipped；npm run build 绿。渲染细节与交互按仓库约定留收官实机验收。\n\n验收记录（2026-10-14 实机）：列表视图按子树缩进（0/1/2）+ 折叠正常；卡详情面包屑祖先链可点回跳；「子需求」区含直接子项与各项 x/y；顶层需求显示 1/3 进度汇总；需求卡详情无执行入口（回归通过，显示「请从子执行卡启动开发」）。",
  "sourceReferences": [
    {
      "id": "827afec4-9125-4f70-bc00-b5971c64f5f9",
      "label": "设计文档：需求/24-子需求与子看板",
      "target": "./.taskfold/documents/需求/24-子需求与子看板.md",
      "position": 1000,
      "createdAt": 1791974794515,
      "updatedAt": 1791974794515
    }
  ],
  "startedAt": 1791977263458,
  "completedAt": 1791977374894,
  "metadata": {
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
