---
id: CARD-69
title: CLI：资料库命令组（list/register/update/hide/delete）
status: resolved
assignee: []
created_date: '2026-10-14 10:46'
updated_date: '2026-10-22 03:14'
labels:
  - CLI
milestone: 1d106956-b3ac-453e-bedb-0e495a8af4c7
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
  "uuid": "f370e11d-58c5-42a2-a26c-c2932b1a7ba5",
  "position": 4000,
  "createdAt": 1791974777154,
  "notes": "来源：需求/24 批次执行中的实测缺口（2026-10-14）：登记 24 号文档进资料库用的是一次性 `openclaw gateway call taskfold.projects.documents.create`；node CLI 无资料库命令。\n\n## 范围（对齐网关 taskfold.projects.documents.*）\n- `taskfold docs list <board> [--hidden] [--json]`\n- `taskfold docs register <board> --key <k> --section <project|codebase|environment|knowledge> --title <t> --type <path|markdown|json|link|secret_ref> --target <path> [--summary <s>] [--json]`（只登记路径，不写文件）\n- `taskfold docs update <id> …`、`docs hide | restore <id>`、`docs delete <id>`\n- 校验与 store 一致：key 冲突拒绝、file./ai. 前缀保留、section/type 枚举\n\n## 验收\n- test/cli-contract.test.ts：register 后 `projects.get` 可见文档；key 冲突与保留前缀报错码\n- 纯 CLI 层：不改 store / 网关\n\n设计参考：packages/core/src/store-projects.ts 的 createProjectDocument / updateProjectDocument / hideProjectDocument / deleteProjectDocument。\n\n完成记录（2026-10-22）：node CLI 新增 docs 命令组——list <board> [--hidden]、register <board> --key --section --title --type [--target | --content | --content-file] [--summary]、update <id>、hide / restore <id>、delete <id>；id 支持唯一前缀（含已隐藏的文档）。校验沿用 store：key 冲突、file. / ai. 保留前缀、json 内容不合法、path 类型缺 target 都返回 REJECTED；section / type 枚举在 CLI 层先拦，返回 INVALID_ARGUMENT。只登记不建文件：登记文件是 .taskfold/documents/<key>.json，目标文件或 URL 不会被创建或改动；path 文档的 ./x 目标与来源资料一样还原输出。docs list 在 CLI 里不会触发宿主的自动发现（那需要项目的 defaultWorkspace，只有 OpenClaw 宿主有），所以是只读的。与卡片原文的差别：增加 --content / --content-file——store 对 markdown / json 文档只存内联内容、会静默丢掉 --target（只给 --target 会登记出一条空文档），所以补了内联内容参数，并在目标 / 内容与类型不匹配时直接报 INVALID_ARGUMENT。JSON 新增 kind：document-list、document、document-deleted。测试：cli-contract 新增 docs 用例（register 后 list 可见、磁盘登记文件里是 ./x、markdown 内联内容与 stdin、key 冲突与保留前缀、枚举、类型与参数不匹配、hide / restore / delete 与 --hidden）；cli-contract 24 passed，全量 661 passed / 19 skipped，各项检查均绿。",
  "completedAt": 1792637096981,
  "metadata": {
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
