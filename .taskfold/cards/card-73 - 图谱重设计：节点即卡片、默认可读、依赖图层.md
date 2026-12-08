---
id: CARD-73
title: 图谱重设计：节点即卡片、默认可读、依赖图层
status: claimed
assignee: []
created_date: '2026-10-16 06:16'
updated_date: '2026-12-05 10:36'
labels:
  - 图谱
milestone: 654a9abf-0b78-49a3-b117-25b17f55a892
dependencies: []
priority: high
ordinal: 1000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "f866d5f6-b640-4c0b-a28f-bc67d7bcda4a",
  "position": 1000,
  "createdAt": 1792131384409,
  "kind": "requirement",
  "notes": "导图 / 流程图重设计的需求卡。痛点与竞品、待定分叉点 Q1～Q5 见 需求/25-图谱重设计调研.md。分叉点定案前，子卡只做调研与 Spike，不进入实现。\n\n2026-10-16 已定：Q1=C（先做层级导图，依赖视图后置）、Q2=B（默认展开到需求层，叶子卡折叠并显示 x/y 进度）。Q3、Q4 暂缓，Q5 待 Spike。注意：现有约 69 张卡没有需求层级，Q2=B 需补一条规则（分组下无需求时直接展开卡片，超阈值显示「还有 k 张」），待用户确认，见 25 号文档 5.1。\n\n更正（2026-10-22）：Q5 已定 A（G6）（25 号文档第四节），上面「Q5 待 Spike」已过期；Q3、Q4 仍暂缓；子卡进度以各卡为准。",
  "startedAt": 1792639702790,
  "metadata": {
    "links": [
      {
        "id": "f82c92a1-8832-481b-9ab5-e58e608e280e",
        "type": "contains",
        "createdAt": 1792131384500,
        "targetCardId": "a64b8dd3-e87d-41e7-8fc7-4c5ef42a050a"
      },
      {
        "id": "68af7edb-62d2-47f6-93f0-2eec0526adff",
        "type": "contains",
        "createdAt": 1792131384595,
        "targetCardId": "2dd3c790-550c-4da2-ae83-7af23fd8c152"
      },
      {
        "id": "0832a7ce-ad8d-452f-a14b-e20c8ace6914",
        "type": "contains",
        "createdAt": 1792131384690,
        "targetCardId": "dca7176f-e860-46e3-981c-f0deb4431049"
      },
      {
        "id": "8e0f2c1b-190e-49e9-b4eb-b3cad87507e3",
        "type": "contains",
        "createdAt": 1792131384780,
        "targetCardId": "7729a88d-fb54-4896-b6ef-85c41dddf851"
      },
      {
        "id": "d37120b9-07f1-4ec5-8e80-32553779f288",
        "type": "contains",
        "createdAt": 1792131384866,
        "targetCardId": "61721e17-43fa-46bc-a287-c95c6e619b05"
      },
      {
        "id": "319713c9-a28c-4d76-a506-6d88984de7ba",
        "type": "contains",
        "createdAt": 1792134011031,
        "targetCardId": "84ccf3e2-e51b-4048-b9d5-a6ff2d44e11e"
      },
      {
        "id": "6c07b45c-1382-487e-acb6-fdd9fb89b512",
        "type": "contains",
        "createdAt": 1792134011116,
        "targetCardId": "225ed04d-4ce5-4c97-8bce-a2a9c30dffe1"
      },
      {
        "id": "b6532909-ede9-40bc-9b59-789f3ac8180b",
        "type": "contains",
        "createdAt": 1792134434831,
        "targetCardId": "8fdffd09-befb-4d0a-8a41-1e8be81508c3"
      },
      {
        "id": "403959f0-aaf7-4274-9959-73e09e763b18",
        "type": "contains",
        "createdAt": 1792149768950,
        "targetCardId": "4c1090d9-96ce-4b35-8744-7b43e9f9f769"
      },
      {
        "id": "d833b069-7388-410c-80a1-757a69790112",
        "type": "contains",
        "createdAt": 1792149769037,
        "targetCardId": "2df9997a-a2e0-4305-b38d-a6f5df98d0bc"
      },
      {
        "id": "2bb1fb77-dd03-42c6-9e33-df08a294562d",
        "type": "contains",
        "createdAt": 1792149769128,
        "targetCardId": "73f91312-2686-4e09-abd3-dccdf483e1a2"
      },
      {
        "id": "d5537e21-b6cb-48b1-86dc-4ceedd6060df",
        "type": "contains",
        "createdAt": 1792149769220,
        "targetCardId": "132f3323-5786-4fa0-8bf9-c4760bf6e4e8"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
