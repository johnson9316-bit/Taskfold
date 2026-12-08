---
id: CARD-97
title: 实测缺陷 B4：标签连续添加会丢一个；长标签撑破详情弹窗布局
status: claimed
assignee: []
created_date: '2026-10-23 07:24'
updated_date: '2026-12-07 04:04'
labels:
  - 缺陷
  - 竞品实测
  - 看板
milestone: b412df47-25be-4d4e-b71b-2a6953f17fcf
dependencies: []
priority: normal
ordinal: 7000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "0fdb3936-2fc7-4ef6-a44d-8aaa37ba3a96",
  "position": 7000,
  "createdAt": 1792740262380,
  "notes": "## 现象\n1. 卡片详情的标签输入框：连续快速输入多个标签并回车，会丢一个（回车后输入框重渲染丢焦点）；脚本里连续两次切状态也被吞过一次，间隔约 1 秒才稳定。\n2. 长标签（如 `模块:工作台-待关注告警/供应商概览/服务器概览`）会把右侧栏撑宽，整个详情弹窗出现横向滚动，左侧内容被切掉一截。\n\n## 复现线索\n详情页标签框连续输入 `bug⏎模块:x⏎严重:一般⏎`；另加一个 30 字以上的标签观察布局。\n\n## 期望\n连续添加不丢；长标签在侧栏内折行或省略，不撑破弹窗。\n\n来源：需求/27-竞品实测-缺陷看板 第五节 P0（2026-10-23 用 vmcloud 的 10 个真实缺陷回放时撞到）。\n注意：现象来自 AI 子代理通过浏览器扩展的自动化操作，部分可能被自动化放大；修之前先人工复现，复现不了就记录后关闭。现场数据在 vmcloud 仓库 `.taskfold/`（card-4～card-13）。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "startedAt": 1796616260751,
  "metadata": {
    "comments": [
      {
        "id": "df661351-898c-45a4-9b44-220c2f117814",
        "body": "标签输入框保持可用与焦点、长标签侧栏内省略；内联状态/优先级/里程碑/需求修改改为串行队列并更新本地缓存 revision，连续快速切状态不再被 busy 吞掉。",
        "createdAt": 1796616260750
      }
    ],
    "proof": [
      {
        "id": "5c335091-c73d-4c3e-9d5d-08d371389a2c",
        "status": "passed",
        "createdAt": 1796616260750,
        "label": "file ./packages/ui/src/project-host.ts",
        "url": "./packages/ui/src/project-host.ts"
      },
      {
        "id": "f79e25ef-7a09-44b1-b2b3-37d3f4a9b442",
        "status": "passed",
        "createdAt": 1796616260750,
        "label": "file ./packages/ui/src/pages/projects/project-view.ts",
        "url": "./packages/ui/src/pages/projects/project-view.ts"
      },
      {
        "id": "e30892c9-3784-48aa-9b00-ee6e26d07918",
        "status": "passed",
        "createdAt": 1796616260750,
        "label": "file ./packages/ui/src/styles/taskfold-project.css",
        "url": "./packages/ui/src/styles/taskfold-project.css"
      },
      {
        "id": "1a71dfe5-c9d3-4c2d-959e-69bf4c19e748",
        "status": "passed",
        "createdAt": 1796616260750,
        "label": "file ./test/ui-card-detail.test.ts",
        "url": "./test/ui-card-detail.test.ts"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
