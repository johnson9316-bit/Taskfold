---
id: CARD-95
title: 实测缺陷 B2：新建弹窗的负责人不按 Enter 就提交会丢值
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
priority: high
ordinal: 5000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "8e0cfd57-bf33-4507-94e1-69d25cb26355",
  "position": 5000,
  "createdAt": 1792740262223,
  "notes": "## 现象\n新建卡片弹窗的「负责人」：输入后不按 Enter、直接点「创建卡片」，值大概率丢失（实测 4 次丢 3 次）；输入后按 Enter 再创建则 6/6 都保存成功。\n\n## 复现线索\n新建卡片 → 负责人框输入名字 → 不按 Enter / 不失焦，直接点「创建卡片」→ 打开卡片看负责人。\n\n## 期望\n提交表单时以输入框当前值为准，不依赖 Enter 或失焦。\n\n来源：需求/27-竞品实测-缺陷看板 第五节 P0（2026-10-23 用 vmcloud 的 10 个真实缺陷回放时撞到）。\n注意：现象来自 AI 子代理通过浏览器扩展的自动化操作，部分可能被自动化放大；修之前先人工复现，复现不了就记录后关闭。现场数据在 vmcloud 仓库 `.taskfold/`（card-4～card-13）。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "startedAt": 1796616260577,
  "metadata": {
    "comments": [
      {
        "id": "25b20d7c-8490-49e1-a9c6-9b822f4cf244",
        "body": "核实 readFormElement 直接读取 DOM 当前值不依赖 Enter/失焦；结合 B3 防抢焦点与 submitAfterPendingUploads 等待上传完成后读取表单，补充单测验证未复现丢值。",
        "createdAt": 1796616260576
      }
    ],
    "proof": [
      {
        "id": "5d82869d-87c9-4fd0-8a8b-66d0bba365b1",
        "status": "passed",
        "createdAt": 1796616260576,
        "label": "file ./packages/ui/src/pages/projects/project-view.ts",
        "url": "./packages/ui/src/pages/projects/project-view.ts"
      },
      {
        "id": "d511ef9b-ece2-4b06-9260-fb8ce77f4313",
        "status": "passed",
        "createdAt": 1796616260576,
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
