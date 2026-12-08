---
id: CARD-94
title: 实测缺陷 B1：上传 mp4 等不支持的文件被静默丢弃，新建弹窗里还连累同批图片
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
priority: high
ordinal: 4000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Taskfold

<!-- SECTION:TASKFOLD:BEGIN -->
{
  "uuid": "bd1a01c8-7fc8-4c55-aedf-99b5f7ebccf7",
  "position": 4000,
  "createdAt": 1792740262143,
  "notes": "## 现象\n上传不支持的文件类型（mp4 录屏）时：\n- 卡片描述 / 评论的编辑器里出现裂图占位，保存时被静默丢弃，没有任何报错；\n- 在「新建卡片」弹窗里：卡片其实已经建出，但弹窗不关；同一批先传的 png 也没存下。\n- CLI `attach` 会明确拒绝（INVALID_ARGUMENT），界面和 CLI 行为不一致。\n\n## 复现线索\n新建卡片弹窗 → 描述里先插入一张 png → 再用插入图片入口传一个 .mp4（隐藏 input 的 accept 只列了图片，但直接 file_upload / 拖入仍可进来）→ 点「创建卡片」。另试详情页「编辑卡片」与评论框。\n\n## 期望\n不支持的类型在选择 / 拖入 / 粘贴时就明确报错，且不影响同批其他图片；建卡成功后弹窗正常关闭。是否支持视频本身见需求/27 第六节分叉 3。\n\n来源：需求/27-竞品实测-缺陷看板 第五节 P0（2026-10-23 用 vmcloud 的 10 个真实缺陷回放时撞到）。\n注意：现象来自 AI 子代理通过浏览器扩展的自动化操作，部分可能被自动化放大；修之前先人工复现，复现不了就记录后关闭。现场数据在 vmcloud 仓库 `.taskfold/`（card-4～card-13）。",
  "delivery": {
    "implementationState": "code_complete",
    "verificationState": "human_required",
    "updatedAt": 1796638409227
  },
  "startedAt": 1796616260492,
  "metadata": {
    "comments": [
      {
        "id": "7e5b7d8d-6aac-4d81-b4d3-46aa3a95626c",
        "body": "选择/拖入/粘贴不支持的文件（如 mp4）即时报错且不阻塞同批图片；建卡即使部分图片上传失败也关弹窗、保留已传图片并在外层提示。",
        "createdAt": 1796616260491
      }
    ],
    "proof": [
      {
        "id": "f6434841-5e49-4df2-8a3a-7a819de32f18",
        "status": "passed",
        "createdAt": 1796616260491,
        "label": "file ./packages/ui/src/lib/card-images.ts",
        "url": "./packages/ui/src/lib/card-images.ts"
      },
      {
        "id": "3ce259e5-9903-42bb-9f77-dde4ee2d30c9",
        "status": "passed",
        "createdAt": 1796616260491,
        "label": "file ./packages/ui/src/lib/markdown-editor.ts",
        "url": "./packages/ui/src/lib/markdown-editor.ts"
      },
      {
        "id": "f43f94d8-19cc-48a1-981c-7bc1a32eb47b",
        "status": "passed",
        "createdAt": 1796616260491,
        "label": "file ./packages/ui/src/components/markdown-editor.ts",
        "url": "./packages/ui/src/components/markdown-editor.ts"
      },
      {
        "id": "efe1d0b6-adc3-4054-b2ae-98094a6f2d6f",
        "status": "passed",
        "createdAt": 1796616260491,
        "label": "file ./packages/ui/src/project-host.ts",
        "url": "./packages/ui/src/project-host.ts"
      },
      {
        "id": "daea93d5-8eba-4047-bb82-78fae690fed9",
        "status": "passed",
        "createdAt": 1796616260491,
        "label": "file ./test/card-images-client.test.ts",
        "url": "./test/card-images-client.test.ts"
      },
      {
        "id": "344ec68c-9613-4690-b22a-99104ba33e1b",
        "status": "passed",
        "createdAt": 1796616260491,
        "label": "file ./test/markdown-editor.test.ts",
        "url": "./test/markdown-editor.test.ts"
      },
      {
        "id": "480cedd0-f03d-4fcf-961d-0322b6495e32",
        "status": "passed",
        "createdAt": 1796616260491,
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
