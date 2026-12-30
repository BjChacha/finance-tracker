/**
 * 建议数据（基线 / 校准 / 规则候选）的脏标记。
 *
 * 交易写入后由 invalidateTransactionData 标记脏，而不是立刻在下次打开表单时
 * 全量扫描重建：Q 缓存里的旧基线继续可用（保持热缓存），
 * SuggestionCalibrationRunner 监听本模块并在空闲/回前台时做防抖重建。
 * 本模块不引入 db，避免把 SQLite 依赖带进 invalidate 的测试。
 */

type Listener = () => void;

let generation = 0;
const listeners = new Set<Listener>();

/** 标记建议数据需要重建；通知所有订阅者（runner 会做防抖） */
export function markSuggestionsDirty(): void {
  generation += 1;
  for (const listener of [...listeners]) listener();
}

/** 当前脏代号（runner 开始重建前记录，结束时比对） */
export function suggestionsDirtyGeneration(): number {
  return generation;
}

/** 重建完成后，若期间没有新的写入则视为已追平；返回是否还有更新 */
export function isSuggestionsDirtySince(seenGeneration: number): boolean {
  return generation > seenGeneration;
}

export function subscribeSuggestionsDirty(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 测试用：重置代号与订阅 */
export function resetSuggestionsDirtyForTests(): void {
  generation = 0;
  listeners.clear();
}
