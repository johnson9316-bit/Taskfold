# Domain 文档

本文件说明工程 skills 在探索代码库时如何使用本仓库的领域文档。

## 探索前阅读

- 根目录的 **`GLOSSARY.md`**；如果存在根目录 **`GLOSSARY-MAP.md`**，则读取其中与当前主题相关的每个 context 下的 `GLOSSARY.md`
- **`docs/adr/`**：读取与即将处理区域有关的 ADR。多 context 仓库还应检查 `src/<context>/docs/adr/` 中对应 context 的决定

如果上述文件不存在，静默继续，不要报告缺失，也不要主动建议立即创建。领域模型 skill 应在术语或决定真正确定时按需创建它们。

## 文件结构

单 context 仓库（大多数仓库）：

```text
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
```

多 context 仓库（根目录存在 `GLOSSARY-MAP.md`）：

```text
/
├── GLOSSARY-MAP.md
├── docs/adr/
└── src/
    ├── ordering/
    │   ├── GLOSSARY.md
    │   └── docs/adr/
    └── billing/
        ├── GLOSSARY.md
        └── docs/adr/
```

## 使用 glossary 中的词汇

issue 标题、重构提案、假设和测试名称中命名领域概念时，使用 `GLOSSARY.md` 定义的术语，不要改用 glossary 明确避免的同义词。

如果需要的概念尚未进入 glossary，说明它可能是项目尚未采纳的新词，或者确实是需要记录的缺口，并提示用领域建模流程补齐。

## 标出 ADR 冲突

如果输出与现有 ADR 冲突，应明确标出，而不是静默覆盖：

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_
