---
id: CARD-76
title: 图谱：展开折叠、聚焦子树与不重建画布
status: ready-for-agent
assignee: []
created_date: '2026-10-16 06:16'
updated_date: '2026-12-05 10:36'
labels:
  - 图谱
milestone: 654a9abf-0b78-49a3-b117-25b17f55a892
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
  "uuid": "dca7176f-e860-46e3-981c-f0deb4431049",
  "position": 4000,
  "createdAt": 1792131384677,
  "notes": "对应 25 号文档 P5/P7。节点 chevron + 键盘建树；折叠只隐藏并局部重排；搜索 / 过滤不销毁整图；聚焦子树与 24 号文档 P4/P5 共用 boardView.filter.requirementId；模型层复用 requirement-tree.ts、空里程碑可见。\n\n范围（2026-10-16）：以层级导图为主。可先于 Spike 做的部分：模型层复用 requirement-tree.ts、默认展开深度规则（含分组下无需求的补充规则，待确认）、搜索 / 过滤不重建整图。\n\n依据 25 号文档第九节：mind-elixir 的 refresh 会丢折叠状态，需会话级记忆；与 5.2 的新增 / 删除一起验收。",
  "metadata": {
    "links": [
      {
        "id": "3dae9e84-437a-409d-a34f-b4b80c6915ca",
        "type": "contained_by",
        "createdAt": 1792131384690,
        "targetCardId": "f866d5f6-b640-4c0b-a28f-bc67d7bcda4a"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
