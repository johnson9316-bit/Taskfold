---
id: CARD-65
title: boardView 升级多命名视图（子看板正式形态）
status: resolved
assignee: []
created_date: '2026-10-14 10:38'
updated_date: '2026-10-15 02:03'
labels:
  - 子看板
milestone: 1e0b1780-39bc-4df1-b921-aba2c71b28c9
dependencies: []
priority: normal
ordinal: 5000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "95460891-aee3-425b-9cbb-aa37a79c8e42",
  "position": 5000,
  "createdAt": 1791974339856,
  "notes": "来源：需求/24-子需求与子看板.md §四 P5（R1 「子看板」的正式形态）。\n\n## 范围\n\n1. `boardView` 升级为多命名视图：`views: [{ id, name, filter, groupBy, sortBy, sortDirection, layout }]` + `activeViewId`；每视图 = 过滤（含「某需求子树」维度）+ 分组 + 排序 + 布局（board/list）。\n2. 切换器进顶部控件区（TAPD 式多命名视图）。\n3. 持久化沿用 `boardView` 通道：OpenClaw 插件级 `projects.json`；VS Code `workspaceState`。\n4. 兼容：旧数据只有单份 `boardView` → 迁移为单个默认视图；评估 `normalizeBoardView` 读旧写新与格式版本门控（只丢偏好、不坏数据）。\n5. 链路：`packages/openclaw/src/backend/src/gateway-project-methods.ts`（boardView.update 扩参）、`packages/vscode/src/methods.ts`。\n6. 依赖 P1~P4 的树模型；可独立排期。\n\n验收：见 需求/24 第五节第 6 条（多视图部分）。\n\n完成记录（2026-10-14）：boardView 升级多命名视图（需求/24 §四 P5）。core：新类型 TaskfoldBoardView（id/name?/filter?/groupBy/sortBy/sortDirection/layout?）与 TaskfoldBoardViewFilter（首版只有 requirementId）+ TaskfoldBoardViewSettings = { views, activeViewId }；实现搬到新模块 packages/core/src/board-view.ts（**无 Node 依赖**，Control UI 的 platform=browser 零 external bundle 要直接 import；store-normalizers 转出同名 API 保持 core 内部与既有测试可用）。规范化兼容两种形状：旧形状（无 views）= 先迁成默认视图 view-1，再把这几个字段当对当前视图的增量改动（其它视图原样保留）；新形状 = 逐视图规范化（id 非法/重复→沿用同位置旧 id，否则生成 view-N；activeViewId 失效→取第一个；空 views 与 >20 个视图直接拒绝；整份提交时 name/filter/layout 按绝对语义，缺省即无，所以能真的取消过滤）。UI：新模块 pages/projects/board-views.ts（createBoardView/updateBoardViewEntry/patchBoardViewEntry/switchBoardView/removeBoardView/clearBoardViewFilter/projectBoardViewSettings，纯函数、10 例单测）；顶部控件区加视图切换器（下拉 + 新建 + 视图设置），分组/排序/布局控件改为写当前视图；新模态 board-view（名字 + 只看某需求子树，含需求路径标签；只剩一个视图时不给删除）；聚焦条在会话聚焦时多一个「保存为视图」，P4 聚焦由此固化进 P5 视图；「显示全部」同时撤会话聚焦与当前视图过滤。P4/P5 优先级：会话聚焦 ?? 视图过滤（目标卡不存在一律退回不聚焦）。链路：OpenClaw 的 taskfold.projects.boardView.update 与 VS Code 的同名方法都是透传，VS Code 侧 presentBoard 现在把存量旧形状（workspaceState）就地规范化后交给前端，读旧写新。graph-model 改读活动视图。测试：project-store 重写为多视图断言 + 新增「保留全部视图/切当前视图」「旧形状增量只动当前视图」「坏值修复（id/activeViewId/空 views/上限）」；graph-model、vscode-methods 夹具与断言更新；新增 test/board-views.test.ts 10 例。npm run typecheck（含 packages/vscode）绿；npm test 649 passed / 19 skipped；check:public-names 绿；npm run build 绿（首轮构建暴露 UI 误引 Node 链，已按上面的模块拆分修掉——这条就记在 board-view.ts 的模块注释里防回退）。\n\n验收记录（2026-10-14 实机）：聚焦条「保存为视图」创建带 requirementId 过滤的命名视图；切换器切换 / 删除视图生效（删当前视图后回退到剩余视图）；刷新页面后视图列表与当前视图保持（projects.json 已是多视图形状）；旧版单份 boardView 自动迁移为 view-1（与验收前备份对照验证）。验收视图已删、本机偏好已复原为 milestone/createdAt/asc/board。",
  "sourceReferences": [
    {
      "id": "66e094d1-b0f3-4bb3-aa24-c732263e99f1",
      "label": "设计文档：需求/24-子需求与子看板",
      "target": "./.taskfold/documents/需求/24-子需求与子看板.md",
      "position": 1000,
      "createdAt": 1791974795404,
      "updatedAt": 1791974795404
    }
  ],
  "startedAt": 1791977567167,
  "completedAt": 1791978183382,
  "metadata": {
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
