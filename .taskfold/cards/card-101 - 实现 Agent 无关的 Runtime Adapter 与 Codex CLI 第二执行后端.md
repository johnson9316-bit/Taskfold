---
id: CARD-101
title: 实现 Agent 无关的 Runtime Adapter 与 Codex CLI 第二执行后端
status: needs-triage
assignee: []
created_date: '2026-11-03 08:09'
updated_date: '2026-11-03 08:10'
labels:
  - 开发执行
  - 架构
  - runtime
  - mvp
milestone: 8576fb77-fff2-4b39-bff0-9306acdd8fce
dependencies: []
priority: high
ordinal: 9000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "f2a7c0fd-a21f-4ddf-b629-f1f8bf77dc66",
  "position": 9000,
  "createdAt": 1793693340160,
  "notes": "## 目标\n\n把 Taskfold 执行控制面从 OpenClaw 宿主类型中解耦：\n\n- Host：OpenClaw、VS Code、CLI，只负责入口与交互；\n- Runtime：OpenClaw subagent/ACP、Codex CLI 等实际编码 Agent；\n- Taskfold：统一维护 Card、Run、Claim、Event、Review、Evidence。\n\n本卡不追 Multica 的团队工作区、Squad、移动端或完整基础设施，只证明同一张卡、同一套审查与证据能由两个真实后端执行；CLI/VS Code 无 OpenClaw 时仍可读取和验收。\n\n竞品结论见 ./.taskfold/documents/需求/28-竞品调研-Multica.md。\n\n## 现状\n\n`card-execution.ts` 依赖 `PluginRuntime`，`dispatcher.ts` 调用 `subagent.run()`/`worktrees.create()`；UI 只有宿主级执行开关。没有第二 Runtime，抽象仍是 OpenClaw 薄包装。\n\n## Runtime Adapter\n\n在 `packages/core` 新增宿主无关接口，禁止导入 `openclaw`：`inspect` 返回可用性/版本/模型/能力；`prepare` 生成规范化计划；`start` 返回 runtimeRunRef；`observe` 返回状态、有限事件与最后活动；`steer`、`stop`、`resume`、`collect` 返回明确的结果或 unsupported。\n\n能力差异显式声明，不能把 unsupported 伪装成超时或失败；Taskfold 只保存外部引用、有限事件、摘要与证据。\n\n### 两个真实适配器\n\n1. OpenClaw adapter：包装现有 worktree/subagent/claim/reconciler，行为兼容，不顺手改状态机。\n2. Codex CLI adapter：首个非 OpenClaw 路径。以 `codex exec --json` 启动；worktree 由 Taskfold Git 层创建。必做 inspect/start/observe/collect/stop；resume 仅在实测可用时声明；V1 steer 可为 unsupported，不得伪造。\n\nClaude、OpenCode、Cursor 不在本卡实现。Agent 独有协议留在 adapter。\n\n## 数据与运行语义\n\n- 遵守 `./docs/format.md`：人读事实在 Card Markdown，机器高频执行态在 `.taskfold/.runtime/cards/<id>.json`。\n- 不新增第二份项目任务数据库；Runtime 外部引用与能力矩阵是可重建运行态投影。\n- Run 结束不等于 Card 完成；成功最多进入 review；`submit`/`verify` 与人工完成门不变。\n- Runtime 切换产生新 attempt，不覆盖旧引用；一次失败不得破坏另一 Runtime 历史。\n\n## 实施步骤\n\n1. 先写契约、能力矩阵、双后端路由及失败测试；fake runtime 证明同一 Card 产生不同 engine/hostRef。\n2. 拆 `card-execution.ts` 的领域编排与 `PluginRuntime` 调用；OpenClaw 包装现有实现。\n3. 抽 Git/worktree 接口：准入、命名、基线、清理与结果收集由两个 adapter 共享。\n4. 接 OpenClaw adapter，保留兼容 dispatch 与原测试。\n5. 实现 Codex CLI adapter，并在临时 Git 仓库做真实进程冒烟。\n6. 统一执行契约，返回 runtimeId、能力、可选动作和状态；UI 按能力显示按钮。\n7. 记录 runtime/version、外部引用、分支/worktree、起止时间、失败类别和有限事件。\n8. 更新 README/架构文档和 Runtime 接入手册。\n\n## 验收标准\n\n- [ ] core 执行抽象不导入 `openclaw`；有架构守卫测试。\n- [ ] 现有 OpenClaw prepare/start/inspect/steer/abort/reconcile 无回归。\n- [ ] 同一普通 Card 不经 Card 专属代码分支，分别经 OpenClaw 与 Codex CLI 产生 Run，使用同一 Run/Card 契约。\n- [ ] Codex 在临时 worktree 完成一次可验证修改；失败、时间和退出码归一化记录。\n- [ ] unsupported 能力明确显示，UI 不渲染按钮，不自动换 Runtime。\n- [ ] 任一 Runtime 启动失败不会重复 claim、泄漏 worktree 或把 Card 标 done。\n- [ ] 人工仍经同一 review/evidence/submit/verify；Run 成功不等于验证、发布或完成。\n- [ ] 至少一个真实进程级 Codex 冒烟，不只 mock 子进程。\n- [ ] 文档说明新增 Runtime 的方法、能力声明、证据收集与资源清理。\n\n## 非目标\n\n不做团队工作区、成员权限、Squad、RBAC、移动端或中心数据库；不一次接所有 Agent；不把私有 CLI 协议抄进 core；不复制 transcript、模型循环、PTY/session manager 或第二套 queued-run 服务；不自动 merge/push/PR/done；本卡不改现有 owner/repo 串行语义。\n\n## 实现前待确认\n\n1. 推荐先做 in-process CLI Runtime，保持无常驻服务；CLI 暴露最小 `run start/inspect/stop`。\n2. Codex 默认 `workspace-write`，全权限显式 opt-in，worktree 外仓库默认禁止。\n3. 项目显式选择 Runtime 优先；未配置沿用 OpenClaw 兼容路径，不静默换 Agent。\n4. Runtime 提供 models，Run 只存选择结果和实际版本。\n\n## 依赖与完成信号\n\n衔接 Card-11（worktree）、Card-12（人工出口/恢复）、Card-15（Skill/并发）、Card-48（并发定案）；完整规格见 8.4/8.7 存档，不重做全部 Run 控制台。\n\n完成信号：一张 Card 可选择 OpenClaw 或 Codex 并得到一致生命周期与证据；删除 OpenClaw adapter 后 core/Codex/CLI 仍可构建运行，删除 Codex adapter 后 OpenClaw 不受影响。只有此时才能称为 Agent 无关执行控制面。\n\n## 资料\n\n- https://multica.ai/docs/zh/how-multica-works\n- https://multica.ai/docs/zh/tasks\n- https://multica.ai/docs/zh/providers\n- 本机 `codex exec --help`，2026-11-03：`codex exec --json --sandbox workspace-write -C <worktree> <prompt>`。",
  "sourceReferences": [
    {
      "id": "6541380c-bce2-4377-a000-b46de91eae0b",
      "label": "Multica 竞品调研",
      "target": "./.taskfold/documents/需求/28-竞品调研-Multica.md",
      "position": 1000,
      "createdAt": 1793693400397,
      "updatedAt": 1793693400397,
      "note": "直接竞品判断、Runtime 分层与 MVP 边界"
    },
    {
      "id": "f20ccb0d-02c2-4fc1-879f-5eec3982c4a1",
      "label": "Multica 官方工作方式",
      "target": "https://multica.ai/docs/zh/how-multica-works",
      "position": 2000,
      "createdAt": 1793693400465,
      "updatedAt": 1793693400465
    },
    {
      "id": "0b425686-7e53-4873-9727-13a1c0d1f482",
      "label": "Codex CLI 参考",
      "target": "https://developers.openai.com/codex/cli/",
      "position": 3000,
      "createdAt": 1793693400533,
      "updatedAt": 1793693400533
    }
  ],
  "metadata": {
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
