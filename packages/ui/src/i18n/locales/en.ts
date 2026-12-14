// Taskfold UI English locale strings (source bundle under `taskfoldProject.*`).
import type { TranslationMap } from "../lib/types.ts";
import { board } from "./en/board.ts";
import { cardDetail } from "./en/card-detail.ts";
import { documents } from "./en/documents.ts";
import { pstack } from "./en/pstack.ts";
import { shell } from "./en/shell.ts";
import { workflow } from "./en/workflow.ts";

export const en: TranslationMap = {
  taskfoldProject: {
    ...shell,
    ...board,
    ...cardDetail,
    ...documents,
    ...workflow,
    ...pstack,
  },
};
