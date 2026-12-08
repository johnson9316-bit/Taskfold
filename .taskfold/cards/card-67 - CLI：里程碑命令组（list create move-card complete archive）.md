---
id: CARD-67
title: CLI：里程碑命令组（list/create/move-card/complete/archive）
status: resolved
assignee: []
created_date: '2026-10-14 10:46'
updated_date: '2026-10-22 03:14'
labels:
  - CLI
milestone: 1d106956-b3ac-453e-bedb-0e495a8af4c7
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
  "uuid": "1442b502-3cb9-4b5a-878c-c35266423f39",
  "position": 2000,
  "createdAt": 1791974777009,
  "notes": "来源：需求/24 批次执行中的实测缺口（2026-10-14）：建里程碑与挂卡只能借 `openclaw taskfold project milestone …`，node CLI（AI 写卡通道）没有里程碑命令；AI 在 VS Code 宿主（无网关、无 openclaw CLI）无法完成这两步。\n\n## 现状\nnode CLI 命令面：init / list / show / create / update / delete / attach / boards / statuses / migrate / instructions / guidelines —— 无里程碑；create / update 也无 --milestone。\n\n## 范围（对齐 store / 网关已有能力）\n- `taskfold milestone list [--board <id>] [--json]`\n- `taskfold milestone create <board> <title> [--json]`\n- `taskfold milestone move-card <card> --milestone <id|unassigned> [--json]`（对齐插件 CLI 同名命令）\n- `taskfold milestone complete | archive | restore <id> [--json]`（网关有 milestones.complete/archive/restore；插件 CLI 也缺，node CLI 一并补）\n- `taskfold create / update` 增加可选 `--milestone <id>`\n\n## 验收\n- test/cli-contract.test.ts 补用例：list / create / move-card / complete 的 --json 输出与退出码、错误码\n- `taskfold instructions` 用法文本同步\n- 纯 CLI 层：不改 store / 网关；与插件 CLI 行为一致\n\n设计参考：packages/openclaw/src/backend/src/cli.ts（project milestone 实现）、packages/openclaw/src/backend/src/gateway-project-methods.ts（milestones.* 方法）。\n\n完成记录（2026-10-22）：node CLI 新增 milestone 命令组——list [--board]、create <board> <title…>、move-card <card> --milestone <id|unassigned>、complete / archive / restore <id>；create / update 增加 --milestone（unassigned 表示移出所有里程碑）。里程碑 id 支持唯一前缀（带 board 的场景只在那个 board 里找；只给 id 的命令在有卡片的 board 加 default 里找）。create --milestone 在 CLI 层校验里程碑存在、同 board 且为 active（store.create 本身不校验）；update 与 move-card 走 store.moveMilestone，卡已经在目标里程碑里时不写，免得白白把它挤到该里程碑的末尾；update 里字段先写、里程碑后写，--expect-revision 照常生效。complete 在里程碑里还有没办完的卡时返回 REJECTED。JSON 新增 kind：milestone-list、milestone（move-card 输出 card）。纯 CLI 层，没动 store / 网关；instructions、--help、CLI README 同步。测试：test/cli-contract.test.ts 新增 milestone 两条用例（create / list / move-card / complete / archive / restore、create 与 update 的 --milestone、REJECTED / NOT_FOUND / INVALID_ARGUMENT / AMBIGUOUS），与卡 68、69 一并验证：cli-contract 24 passed，全量 661 passed / 19 skipped（基线 656，+5），typecheck（含 packages/vscode）、check:public-names、build、pack:check 均绿，packages/openclaw/dist 未变。已知限制：没有任何卡片的 board，其里程碑要先给它建一张卡，才能用只给 id 的 complete / archive / restore（list --board 与 create 不受影响，README 已写明）。",
  "completedAt": 1792637096847,
  "metadata": {
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
