---
id: CARD-92
title: 竞品项目：Plane
status: ready-for-agent
assignee: []
created_date: '2026-10-22 09:33'
updated_date: '2026-12-05 10:36'
labels:
  - 竞品
milestone: b412df47-25be-4d4e-b71b-2a6953f17fcf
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
  "uuid": "e70d8d83-1b91-4a13-888a-4c26ea06d4c6",
  "position": 2000,
  "createdAt": 1792661619026,
  "notes": "竞品参考：Plane（开源 Jira / Linear 替代，社区版 v1.4.2）。仅本地演示，不实际使用，开发 Taskfold 时按需启动、浏览对标。**日常保持关闭**，用时再起。\n\n## 访问（启动后）\n\n- 应用：http://plane.local（nginx 反代到 127.0.0.1:8088，不用带端口）\n- 实例管理（god-mode）：http://plane.local/god-mode/\n- 直连端口 8088 仍监听，但 plane.env 里的 WEB_URL / CORS 已改成 plane.local，**请只用 plane.local 访问**，用 localhost:8088 登录可能被跨域或 CSRF 拒绝\n- 80/443 被本机 nginx 占用，Plane 自己的 proxy 容器因此用 8088（HTTP）/ 8443（HTTPS）\n- plane.local 的 nginx 站点配置：`~/dotfiles/scripts/soft/nginx/config/sites/plane.conf`，由 `bash ~/dotfiles/scripts/soft/nginx/nginx.sh` 安装（需 sudo）并自动写 /etc/hosts；Plane 没起时访问返回 502，属正常\n\n## 演示账号（仅本地演示，非真实凭据）\n\n- 邮箱：admin@example.com\n- 密码：Plane@Demo2026\n- 实例管理员已于 2026-10-22 注册完成，同一账号登录应用\n- Workspace 已建：名称 `Taskfold Ref`，网址 `http://plane.local/taskfold-ref`；Plane 自动生成了一个教程演示项目（标识 TASKF，7 个工作项、2 个周期、3 个模块）；界面语言已切为简体中文\n- 竞品调研文档：`.taskfold/documents/需求/26-竞品调研-Plane.md`（本机实测记录与对照）\n\n## 启动 / 关闭\n\n目录：`/home/john/src/demo/plane-selfhost`（配置在 `plane-app/plane.env`，改配置前先停止）\n\n```bash\ncd /home/john/src/demo/plane-selfhost\n./setup.sh start      # 启动，约 1~2 分钟，看到 \"Plane Server started successfully\" 即可访问\n./setup.sh stop       # 关闭，数据保留（只清容器，镜像和数据卷不删）\n./setup.sh restart    # 重启\n./setup.sh logs       # 查看日志\n```\n\n- 启动后等约 1 分钟再开浏览器；刚启动时 god-mode 可能显示 \"Something went wrong\"，Ctrl+Shift+R 强制刷新即可\n- 状态检查：`docker ps --format '{{.Names}}\\t{{.Status}}' | grep plane-app`（约 12 个容器）；探活：`curl -sI http://plane.local/`\n- 数据在 Docker 命名卷（`plane-app_pgdata`、`plane-app_uploads` 等），stop 不丢数据；彻底清除才需要 `docker compose -f plane-app/docker-compose.yaml --env-file plane-app/plane.env down -v`（会删光数据，慎用）\n- 运行时占几个 G 内存，不用就关\n\n## 中文\n\n内置简体中文（zh-CN）和繁体（zh-TW），无需插件：登录后到个人设置里切换语言。\n\n## 值得对照 Taskfold 的点\n\n- 数据在 Postgres，经 Web 界面操作；Taskfold 是 Git 里的 Markdown 文件加 CLI\n- 2026 年起主打 Plane AI 与 Agents（issue 自动分诊、对话式查询）；社区版是否含这些功能待实测（`has_llm_configured` 当前为 false）\n- 周期（Cycles）、模块（Modules）、Intake 收件箱、视图、页面（Pages）等概念，可对照 Taskfold 的里程碑与需求卡",
  "metadata": {
    "automation": {
      "boardId": "flowboard"
    }
  }
}
<!-- SECTION:TASKFOLD:END -->
