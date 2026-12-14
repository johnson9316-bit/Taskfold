// 手工维护的中文词条（没有生成脚本，直接改本文件），所有文案均在 `taskfoldProject.*` 下。
// 与 en.ts 保持同结构与完整对齐（由测试强制校验叶键与占位符一致）。
import type { TranslationMap } from "../lib/types.ts";
import { board } from "./zh-CN/board.ts";
import { cardDetail } from "./zh-CN/card-detail.ts";
import { documents } from "./zh-CN/documents.ts";
import { pstack } from "./zh-CN/pstack.ts";
import { shell } from "./zh-CN/shell.ts";
import { workflow } from "./zh-CN/workflow.ts";

export const zh_CN: TranslationMap = {
  taskfoldProject: {
    ...shell,
    ...board,
    ...cardDetail,
    ...documents,
    ...workflow,
    ...pstack,
  },
};
