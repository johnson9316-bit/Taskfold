---
id: CARD-91
title: 缺陷管理的产品设计：标签 / 卡片类型、缺陷结构化字段、复测流程、看板信息密度
status: ready-for-agent
assignee: []
created_date: '2026-10-22 09:14'
updated_date: '2026-12-05 10:36'
labels:
  - 产品设计
milestone: b412df47-25be-4d4e-b71b-2a6953f17fcf
dependencies: []
priority: normal
ordinal: 1000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "25ca9734-34de-4fa6-8d9e-033d6c591e10",
  "position": 1000,
  "createdAt": 1792660490189,
  "kind": "requirement",
  "notes": "来源：2026-10-22 把飞书「测试问题反馈」表的 BUG099 / BUG100 / BUG103 搬到 vmcloud 看板时暴露的问题。属于产品设计，先想清楚再动手。\n\n## 要想清楚的问题\n\n### 1. 标签与卡片类型\n- 新建卡片的表单里没有标签，只能建完再去详情里加。\n- 缺陷和任务、需求混在一起，没法一键筛出「所有缺陷」。是加卡片类型（缺陷），还是统一用约定标签（如 `bug`）？\n- 模块维度（节点、系统管理、正式池……）现在只能写在标题的【…】里。用标签、泳道，还是单独字段？\n\n### 2. 缺陷需要的结构化信息\n- 外部编号（如飞书 BUG099）现在只能塞进标题，看板编号和外部编号是两套。\n- 复现步骤、环境 / 版本、期望结果和实际结果都只能写进一段备注。要不要做缺陷模板？\n\n### 3. 复测环节\n- 测试人员需要一个明确的地方去关单或打回。状态可以按项目自定义，所以重点不在加状态，而在流程：谁来复测、复测不过怎么回退、复测是否算完成证据（和 card-89 的 submit / 批准完成怎么衔接）。\n\n### 4. 看板卡片的信息密度\n- 看板卡片上不显示负责人。优先级只是一个小色块，「高」和「普通」不好区分（列表视图里两者都看得清）。\n- 新建表单里负责人输入框聚焦时是红框，看起来像校验失败。\n\n## 不在本卡范围\n- 从飞书导入：用官方 lark-cli 加 `taskfold create` / `attach` 串起来，另议。\n- 状态适配：项目自己就能新建和修改状态。\n\n\n\n## 实测结论（2026-10-23）\n四个问题都已用同一批 10 个真实缺陷在 TAPD / Plane / Taskfold 实测，对照与按优先级排的修改建议见 需求/27-竞品实测-缺陷看板（第五节逐条标注了对应本卡的第几个问题，第六节是待定分叉点）。",
  "metadata": {
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
