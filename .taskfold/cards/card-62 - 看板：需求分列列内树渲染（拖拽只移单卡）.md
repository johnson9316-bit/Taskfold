---
id: CARD-62
title: 看板：需求分列列内树渲染（拖拽只移单卡）
status: resolved
assignee: []
created_date: '2026-10-14 10:38'
updated_date: '2026-10-15 02:03'
labels:
  - 子需求
milestone: 1e0b1780-39bc-4df1-b921-aba2c71b28c9
dependencies: []
priority: normal
ordinal: 2000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "3b4fde93-1ef2-4942-99e4-809c211c8386",
  "position": 2000,
  "createdAt": 1791974339641,
  "notes": "来源：需求/24-子需求与子看板.md §四 P2（R3：列内树形缩进，拖拽只移动单卡）。\n\n## 范围（`packages/ui/src/pages/projects/project-view.ts`）\n\n1. `renderBoard` 的 requirement 分支：列 = 顶层需求（无 `contained_by` 的需求卡）；列内渲染子树——子需求及其下任务按层级缩进嵌套（Quire / Task Bundle 式）。\n2. 现有实现会把挂在需求下的子需求卡从列渲染中跳过（`isRequirementCard` 过滤），放开嵌套后要改为渲染。\n3. 拖拽只移动单卡：拖入某列 = 改挂该列顶层需求；拖入「未归属」= detach。不引入整捆 / Alt 拖拽。\n4. 子需求卡（挂在需求下的）在列内正常显示、可点开详情、可勾选完成。\n\n依赖：P1（store 放开）。\n验收：见 需求/24 第五节第 4 条。\n\n完成记录（2026-10-14）：新增 packages/ui/src/pages/projects/requirement-tree.ts 纯逻辑模块（cardRequirementParentId/cardRequirementChildIds/isRequirementCard、buildRequirementTreeIndex（childrenOf/ancestorsOf/rootIdOf/descendantsOf，悬空链接与环按未归属截断）、flattenRequirementRows（深度优先、逐层排序、折叠不展开、环不重复）、requirementProgress（全部后代、不含需求卡自己、走状态注册表））。renderBoard 的 requirement 分支重写：列 = 顶层需求，列内按子树缩进嵌套渲染（子需求卡不再被跳过），列头徽标 = 子树总行数（不随折叠变化），列副标题 = x/y 进度；未归属列 = 无父需求的执行卡 + 父链接悬空的卡（归档需求下的子项维持既有不可见行为，R4 未变）。新增列菜单项「新建子需求」（openModal cardKind=requirement + requirementId）与新需求列标题下的入口。renderCard 支持列内树：--tf-depth 缩进 + tf-is-nested 引导线、有子项的卡渲染折叠按钮（会话级 state.collapsedCardIds，不落盘）、拖到某张需求卡上 = 挂到它下面（只移单卡；落点若折叠则先展开），拖到列空白 = 改挂顶层需求 / 未归属列 = detach，落在普通任务卡上冒泡给列。i18n 双写新增 newSubRequirement / requirementProgress / collapse / expand；CSS 新增缩进、引导线与折叠按钮样式。测试：新增 test/requirement-tree.test.ts 9 例（链接口径、子项/祖先/顶层/后代、悬空与环、摊平层号与折叠、进度）；全量 npm test 636 passed / 19 skipped；npm run build 与 check:public-names 绿。看板渲染细节按仓库约定留实机验收（收官统一跑面板）。\n\n验收记录（2026-10-14 实机，flowboard + chrome-devtools MCP）：需求分组列内树按 depth 0/1 缩进渲染正确；折叠只影响显示（列徽标保持子树总数不变）；真实拖拽把「对账」拖到「发票子需求」上=只移单卡并落盘（contains/contained_by 成对更新、其余卡不动）；拖到未归属列=detach 落盘。验收测试数据已清理。",
  "sourceReferences": [
    {
      "id": "3f8230ab-66fb-4b1b-aafb-37496071000c",
      "label": "设计文档：需求/24-子需求与子看板",
      "target": "./.taskfold/documents/需求/24-子需求与子看板.md",
      "position": 1000,
      "createdAt": 1791974794048,
      "updatedAt": 1791974794048
    }
  ],
  "startedAt": 1791977032745,
  "completedAt": 1791977263389,
  "metadata": {
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
