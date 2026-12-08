---
id: CARD-75
title: 图谱：节点卡片化与语义缩放
status: claimed
assignee: []
created_date: '2026-10-16 06:16'
updated_date: '2026-12-05 10:36'
labels:
  - 图谱
milestone: 654a9abf-0b78-49a3-b117-25b17f55a892
dependencies: []
priority: high
ordinal: 3000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "2dd3c790-550c-4da2-ae83-7af23fd8c152",
  "position": 3000,
  "createdAt": 1792131384579,
  "notes": "对应 25 号文档 P1/P2。节点复用看板卡片信息（卡号、标题、状态点、优先级、标签、负责人、需求 x/y 进度、阻塞徽标、执行状态），三档语义缩放，点击开既有详情。依赖 Q2、Q5 定案。\n\n范围收窄（2026-10-16）：只做层级导图的节点卡片化；默认展开到需求层，叶子卡折叠为需求上的 x/y 进度。渲染方式依赖 card-74 的 Spike 结论。\n\n来自 Spike 的验收补充：首屏不得对全图 fitView（81 个全展开的卡片节点会缩到 0.116）；需聚焦根与第一层并以可读缩放（≥0.6）展示，或提供紧凑档节点（拟 240×56）。HTML 节点须用 DOM API 构建 + 类名样式，以适配 VS Code Webview 的 style-src CSP。\n\n依据 25 号文档第九节：节点卡片化走 mind-elixir（待 Q5 定案）；卡片 HTML 只用类名样式（VS Code CSP 无 unsafe-inline）；远档需 compact 与间距调校，近档清掉库自带外框。\n\n实现进展（2026-10-16）：G6 html 节点卡片化已落地并在真实 Control UI 里验证（见 25 号文档第十一节）；未提交。卡片 / 折叠 / 远近两档 / 新增 / Delete(归档) / 拖拽落点命中均已实现，单测 6 条。待做：回收站列表(card-81)、VS Code 实机、主题与键盘无障碍、清理 graph-canvas.ts 的导图旧分支。\n\n更正（2026-10-16）：本卡已提交——导图 G6 卡片节点在 e209c1a，文档与卡片在 229223c；上面备注里的「未提交」「回收站未做」已过期，回收站已在 card-81（b8aca9a）做完。\n\n更正（2026-10-22）：graph-canvas.ts 的导图旧分支已清理（3e85f9e）；键盘导航已在 card-84 做完（b6f0cc0）；主题令牌与可达性的剩余部分归 card-78；VS Code Webview 里的表现仍未实机验证。上面「待做」里的这几项已过期。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "startedAt": 1792639702437,
  "metadata": {
    "links": [
      {
        "id": "f9a2c25f-32bf-4d5b-ba19-65603b43326c",
        "type": "contained_by",
        "createdAt": 1792131384595,
        "targetCardId": "f866d5f6-b640-4c0b-a28f-bc67d7bcda4a"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
