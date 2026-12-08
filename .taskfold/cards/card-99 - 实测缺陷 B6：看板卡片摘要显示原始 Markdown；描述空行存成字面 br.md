---
id: CARD-99
title: 实测缺陷 B6：看板卡片摘要显示原始 Markdown；描述空行存成字面 <br />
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
ordinal: 9000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "2d022649-d792-4b33-81e0-f66652340c1b",
  "position": 9000,
  "createdAt": 1792740262540,
  "notes": "## 现象\n1. 看板卡片的描述摘要直接显示原始 Markdown：`## `、`<br />` 等都露出来，悬停还会弹出整段原文。\n2. 在描述编辑器里连敲两次回车留空行，存盘后的 Markdown 变成字面的 `<br />`（CLI `show` 可见）。\n\n## 复现线索\n新建卡片，描述里写一个 `## 标题`、一个有序列表，中间空一行 → 看看板卡片摘要与 `taskfold show`。\n\n## 期望\n摘要渲染成纯文本；空行存成标准 Markdown 空行，不产生 `<br />`。\n\n来源：需求/27-竞品实测-缺陷看板 第五节 P0（2026-10-23 用 vmcloud 的 10 个真实缺陷回放时撞到）。\n注意：现象来自 AI 子代理通过浏览器扩展的自动化操作，部分可能被自动化放大；修之前先人工复现，复现不了就记录后关闭。现场数据在 vmcloud 仓库 `.taskfold/`（card-4～card-13）。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "startedAt": 1796616260926,
  "metadata": {
    "comments": [
      {
        "id": "a4dfbf76-a2ac-4ee9-b2ce-0281e0a867ce",
        "body": "禁用 Milkdown remarkPreserveEmptyLinePlugin 并折叠空段落序列化，连敲回车空行存为标准 Markdown 空行且无 <br />；看板与历史摘要改用 markdownSummaryText 纯文本预览并限制悬停提示长度。",
        "createdAt": 1796616260926
      }
    ],
    "proof": [
      {
        "id": "75aa06b3-02cf-4214-b3cf-e8023140e41b",
        "status": "passed",
        "createdAt": 1796616260926,
        "label": "file ./packages/ui/src/lib/markdown-editor.ts",
        "url": "./packages/ui/src/lib/markdown-editor.ts"
      },
      {
        "id": "109b44dd-cb55-429a-8d2f-2be8ec4ee07d",
        "status": "passed",
        "createdAt": 1796616260926,
        "label": "file ./packages/ui/src/lib/markdown.ts",
        "url": "./packages/ui/src/lib/markdown.ts"
      },
      {
        "id": "6f731aee-79ae-4218-94f5-b72e28822834",
        "status": "passed",
        "createdAt": 1796616260926,
        "label": "file ./packages/ui/src/pages/projects/project-view.ts",
        "url": "./packages/ui/src/pages/projects/project-view.ts"
      },
      {
        "id": "7d8ff998-c53a-4bdd-ab7a-119bfb144eca",
        "status": "passed",
        "createdAt": 1796616260926,
        "label": "file ./test/markdown-editor.test.ts",
        "url": "./test/markdown-editor.test.ts"
      },
      {
        "id": "b11178d6-025a-4765-8376-039513ac5f48",
        "status": "passed",
        "createdAt": 1796616260926,
        "label": "file ./test/markdown-render.test.ts",
        "url": "./test/markdown-render.test.ts"
      },
      {
        "id": "03edefde-a8ec-4764-a9e3-cde30795c0d4",
        "status": "passed",
        "createdAt": 1796616260926,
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
