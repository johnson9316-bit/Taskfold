# Issue tracker：本地 Markdown

本仓库的 issue 和 spec 以 Markdown 文件保存在 `.scratch/` 下。读写均直接使用这些文件。

## 约定

- 每个 feature 使用独立目录：`.scratch/<feature-slug>/`
- spec 文件为 `.scratch/<feature-slug>/spec.md`
- 每个实施 issue 单独放在 `.scratch/<feature-slug>/issues/<NN>-<slug>.md`，从 `01` 开始编号；不得合并成一个 tickets 文件
- triage 状态写在每个 issue 文件顶部的 `Status:` 行中，取值见 `triage-labels.md`
- 评论和对话历史追加到文件底部 `## Comments` 标题下

## skill 要求“publish to the issue tracker”时

在 `.scratch/<feature-slug>/` 下创建新文件；目录不存在时一并创建。

## skill 要求“fetch the relevant ticket”时

读取指定路径的文件。用户通常会直接提供路径或 issue 编号。

## Wayfinding operations

供 `/wayfinder` 使用。map 是一个文件，每个 ticket 是独立子文件。

- **Map**：`.scratch/<effort>/map.md`，正文包含 Notes、Decisions-so-far 和 Fog
- **Child ticket**：`.scratch/<effort>/issues/NN-<slug>.md`，文件名从 `01` 开始，正文写明要回答的问题；`Type:` 行记录 ticket 类型（`research` / `prototype` / `grilling` / `task`），`Status:` 行记录 `claimed` / `resolved`
- **Blocking**：在文件顶部附近写 `Blocked by: NN, NN`；所列文件全部为 `resolved` 后才解除阻塞
- **Frontier**：扫描 `.scratch/<effort>/issues/`，按编号顺序选择第一个未关闭、未阻塞且未认领的 ticket
- **Claim**：修改文件前先写 `Status: claimed` 并保存
- **Resolve**：在 `## Answer` 标题下追加答案，将 `Status:` 改为 `resolved`，再把上下文指针（要点和链接）追加到 `map.md` 的 Decisions-so-far 中
