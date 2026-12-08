---
id: CARD-74
title: 图谱：技术 Spike（G6 卡片节点 / React Flow / tldraw）
status: resolved
assignee: []
created_date: '2026-10-16 06:16'
updated_date: '2026-12-05 10:36'
labels:
  - 图谱
  - spike
milestone: 654a9abf-0b78-49a3-b117-25b17f55a892
dependencies: []
priority: high
ordinal: 2000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "a64b8dd3-e87d-41e7-8fc7-4c5ef42a050a",
  "position": 2000,
  "createdAt": 1792131384488,
  "notes": "对应 25 号文档 Q5。验证：G6 v5 能否做带 chip/进度条的复合或 HTML 节点；Lit 栈 + OpenClaw/VS Code 双宿主 + 打包体积下 React Flow、tldraw 的代价；500 节点下的性能。产出：三方案并列的代价表，供评审定案。\n\nSpike 完成（2026-10-16），结论见 25 号文档第八节：G6 的 HTML 节点和自绘 canvas 节点都能做卡片节点，511 节点下缩放不掉帧（headless 软件渲染）；tldraw 因生产许可基本排除；React Flow 需引入 React 代价最大。风险：VS Code Webview CSP 无 unsafe-inline，HTML 节点必须用 DOM API + 类名样式，未实测。81 节点全展开 fitView 仅 0.116 缩放，首屏策略需调整（见 card-75）。Q5 待用户定案。\n\n补（2026-10-16）：用户质疑「为什么自绘、为什么不用现成库」。已补 25 号文档 8.5：自绘 canvas 节点不再作候选；对照了 d3-org-chart、mind-elixir、Rete+Lit、Drawflow。d3-org-chart / mind-elixir 的截图验证没跑通（疑似测试脚本问题，未排查）。\n\n补（2026-10-16）：按「基本不要自研」原则查了各库 star 与活跃度，并用真实数据本地实跑 G6 / d3-org-chart / mind-elixir / React Flow / markmap，见 25 号文档 8.6、8.7。要点：四个卡片节点方案整图 fit 后都不可读（75 节点缩放约 0.11），问题在节点形态而非选库；markmap 单行文字节点一屏可读；倾向第一阶段 mind-elixir（备选 d3-org-chart），待真集成验证。\n\n真集成验证完成（2026-10-16），见 25 号文档第九节：mind-elixir 在 Lit light-DOM 外壳里用真实 graph-model.ts / resolveGraphDrop 跑通——CSP 0 违规、点击 / 双击 / 折叠事件、程序与真实拖拽都映射到现有方法；追加的新增 / 删除（Tab 就地建卡、Delete 走宿主确认删卡、普通卡下加子节点被否决、空标题不建卡）也验证通过，胶水约 80 行。限制：远档 fit 后仍不够可读、外框要清、v6 预发布需锁版本、折叠状态 refresh 后丢失需自记、未进真实 VS Code / Control UI、流程图的新增 / 删除未验证（只对照了 React Flow / G6 能力）。Q5 倾向 mind-elixir，待用户定案。\n\n社区对比与 G6 同功能实做（2026-10-16），见 25 号文档第十节：G6 月下载约 107 万 vs mind-elixir 约 11.4 万（约 9 倍），star 12.3k vs 3.2k，贡献者 224 vs 37（mind-elixir 单人维护）；mind-elixir 的 npm latest 为预发布 6.0.0-next.4，GitHub 稳定版是 v5.15.1，需在 5.15.1 上重验。找不到任何独立社区对比。同一套功能自写量接近，mind-elixir 内置行内编辑与键盘建树更省事，G6 的 HTML 节点拖拽不触发 drop、同级新增父节点查找有误，需补。证据倾向 G6（更普遍、不新增依赖、导图与流程图共用引擎）。Q5 待用户确认。\n\n更正（2026-10-22）：Q5 已定 A（G6），2026-10-16 用户拍板（25 号文档第四节、10.4）；导图已按 G6 落地（e209c1a）。上面「Q5 倾向 mind-elixir，待用户定案」已过期。",
  "startedAt": 1792132175422,
  "completedAt": 1792639702090,
  "metadata": {
    "links": [
      {
        "id": "5de01ba6-d443-4412-bf3e-d5e29714a2fa",
        "type": "contained_by",
        "createdAt": 1792131384500,
        "targetCardId": "f866d5f6-b640-4c0b-a28f-bc67d7bcda4a"
      }
    ],
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
