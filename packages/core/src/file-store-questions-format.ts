// Taskfold core：卡片结构化问题（card-88）的格式惰性升级。与 7 态状态模型及阻塞/派发卡片标记
// （file-store.ts 的 upgradeFormatForStatusModelWrites）同一做法：第一次写入带问题的卡之前，在全局锁内把项目升到
// 格式版本 5——在此之前其他客户端的旧版 core 照常读写，之后它们进入只读模式，不会把问题悄悄丢掉。
import type { PersistedTaskfoldCard, TaskfoldKeyedStore } from "./persistence-types.js";
import {
  assertTaskfoldFormatWritable,
  TASKFOLD_QUESTIONS_FORMAT_VERSION,
  taskfoldFormatVersionAtLeast,
  upgradeTaskfoldFormatVersion,
} from "./file-store-format.js";
import { withTaskfoldGlobalLock } from "./file-store-locks.js";

/** 这张卡带着问题记录吗？旧版 core 的 metadata 白名单不认 `questions`，写回时会丢掉。 */
export function needsQuestionsFormat(value: PersistedTaskfoldCard): boolean {
  const questions = value?.card?.metadata?.questions;
  return Array.isArray(questions) && questions.length > 0;
}

export function upgradeFormatForQuestionWrites(
  options: { configPath: string; locksDir: string },
  store: TaskfoldKeyedStore<PersistedTaskfoldCard>,
): TaskfoldKeyedStore<PersistedTaskfoldCard> {
  const { configPath, locksDir } = options;
  const ensure = async (value: PersistedTaskfoldCard) => {
    if (!needsQuestionsFormat(value) || taskfoldFormatVersionAtLeast(configPath, TASKFOLD_QUESTIONS_FORMAT_VERSION)) {
      return;
    }
    assertTaskfoldFormatWritable(configPath);
    await withTaskfoldGlobalLock(locksDir, (guard) => {
      upgradeTaskfoldFormatVersion(configPath, guard.assertHeld, TASKFOLD_QUESTIONS_FORMAT_VERSION);
    });
  };
  return {
    ...store,
    register: async (key, value) => {
      await ensure(value);
      await store.register(key, value);
    },
    compareAndSwap: async (key, expectedRevision, value, onReject) => {
      await ensure(value);
      return await store.compareAndSwap(key, expectedRevision, value, onReject);
    },
    ...(store.registerIfAbsent
      ? {
          registerIfAbsent: async (key: string, value: PersistedTaskfoldCard) => {
            await ensure(value);
            return await store.registerIfAbsent!(key, value);
          },
        }
      : {}),
  };
}
