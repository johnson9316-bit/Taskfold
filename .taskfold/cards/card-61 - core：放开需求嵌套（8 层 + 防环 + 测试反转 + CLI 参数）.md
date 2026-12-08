---
id: CARD-61
title: core：放开需求嵌套（8 层 + 防环 + 测试反转 + CLI 参数）
status: resolved
assignee: []
created_date: '2026-10-14 10:38'
updated_date: '2026-10-15 02:03'
labels:
  - 子需求
milestone: 1e0b1780-39bc-4df1-b921-aba2c71b28c9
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
  "uuid": "a63baff0-fb81-49de-afaf-faad944068b3",
  "position": 1000,
  "createdAt": 1791974339571,
  "notes": "来源：需求/24-子需求与子看板.md §四 P1（评审 2026-10-14 通过，R2 = 8 层硬限）。\n\n## 范围\n\n1. `packages/core/src/store-core.ts` `setCardRequirementDirect`：移除两道闸——\"requirement cards cannot be assigned to another requirement\"（约 1661 行）与 \"nested requirements are not supported\"（约 1716 行）。\n2. 替换为：\n   - 防环校验：沿 `contained_by` 链从目标需求上行，链中不得出现被挂卡（参照同文件前置依赖防环的 \"dependency link would create a cycle.\" 写法，约 1797 行）。\n   - 深度校验：从最顶层需求到新挂卡最多 8 层，第 9 层拒绝，报错指明深度限制。\n3. 保留不变：不能挂自己、目标必须是需求卡、必须同项目、归档项目/卡拒绝、claim 守卫、`contains`/`contained_by` 成对维护、换父自动从旧父 detach、需求卡不可执行。\n4. CLI（`packages/cli`）：create/update 补 requirement 挂载参数（当前无此参数，AI 写库缺通道）。\n\n## 测试（`test/project-store.test.ts`）\n\n- 现有 \"requirement cards cannot be assigned\" 断言反转（nested 现应成功）。\n- 新增：8 层边界（第 8 层通过、第 9 层拒绝）、防环（A→B 后 B→A 拒绝）、深链换父自动 detach。\n- 全量测试绿。\n\n验收：见 需求/24 第五节第 1、2 条。\n\n完成记录（2026-10-14）：core 的 setCardRequirementDirect 去掉两道闸（子需求可挂、嵌套放开），替换为 assertRequirementMountAllowed：①防环沿 contained_by 上行、链中不得出现被挂卡（报错 requirement link would create a cycle.）；②深度按整棵被挂子树算（目标层号 + 被挂子树高度 ≤ 8，第 9 层拒绝并报错指明 8 层限制），校验在 detach 之前、失败不留半截链接。新增 store-constants.MAX_REQUIREMENT_DEPTH=8 与 store-card-helpers.cardRequirementPosition（层号 + 子树高度，带防环截断）。CLI 补通道：create 新增 --kind <task|requirement> 与 --requirement <id>（默认 board 跟随需求卡），update 新增 --requirement <id>（空串=摘回未归属；字段先写、挂载后写，--expect-revision 仍生效），guidelines/instructions 同步。测试：project-store 现有 nested 断言反转为成功，新增 8 层边界（第 8 层过、第 9 层拒、叶子任务同样占层、拒绝后无残留链接）、整棵子树计入深度、防环（直接环/深层环/自挂/任务卡当父）+ 换父 detach + 摘出；cli-contract 新增真实子进程用例（挂载/换父/摘出/字段+挂载同给/8 层链/错误码 NOT_FOUND·REJECTED·INVALID_ARGUMENT）。npm run typecheck 绿；npm test 627 passed / 19 skipped（基线 623，+4）。\n\n验收记录（2026-10-14 实机 + 自动化）：CLI --kind requirement / --requirement 建三层验收树、update --requirement 换父与摘出均正确落盘并在面板反映；8 层边界（第 9 层拒绝）与防环（A→B 后 B→A 拒绝）由 project-store / cli-contract 自动化用例覆盖。验收测试数据已清理。",
  "sourceReferences": [
    {
      "id": "3d7e89b9-7217-42d6-b53c-06eab49941b5",
      "label": "设计文档：需求/24-子需求与子看板",
      "target": "./.taskfold/documents/需求/24-子需求与子看板.md",
      "position": 1000,
      "createdAt": 1791974793589,
      "updatedAt": 1791974793589
    }
  ],
  "startedAt": 1791976698617,
  "completedAt": 1791977028144,
  "metadata": {
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
