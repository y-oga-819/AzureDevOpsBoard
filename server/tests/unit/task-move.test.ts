import { describe, expect, it } from 'vitest';
import { canBeParent } from '../../src/domain/work-item/task-move.js';
import type { PbiState } from '../../src/ports/types.js';

describe('タスクの親にしてよいストーリー', () => {
  it.each<{ id: string; 状態: PbiState; 期待: boolean }>([
    { id: 'TASK-MOVE-1 親の候補にする(新規のストーリー)', 状態: 'new', 期待: true },
    { id: 'TASK-MOVE-2 親の候補にする(承認済みのストーリー)', 状態: 'approved', 期待: true },
    { id: 'TASK-MOVE-3 親の候補にする(着手済みのストーリー)', 状態: 'committed', 期待: true },
    { id: 'TASK-MOVE-4 親の候補にしない(完了のストーリー)', 状態: 'done', 期待: false },
    { id: 'TASK-MOVE-5 親の候補にしない(取り下げのストーリー)', 状態: 'removed', 期待: false },
  ])('$id', ({ 状態, 期待 }) => {
    // why: 完了のストーリーに未完了のタスクを足すと、ストーリーの状態が黙って戻るため。取り下げたストーリーは一覧に出ないため(計画 task-move)
    expect(canBeParent({ state: 状態 })).toBe(期待);
  });
});
