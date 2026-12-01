import { describe, expect, it } from 'vitest';
import { canBeParent } from '../../src/domain/work-item/task-move.js';
import type { PbiState } from '../../src/ports/types.js';

describe('タスクの親にしてよいストーリー', () => {
  it.each<{ 状態: PbiState; 期待: boolean }>([
    { 状態: 'new', 期待: true },
    { 状態: 'approved', 期待: true },
    { 状態: 'committed', 期待: true },
    { 状態: 'done', 期待: false },
    { 状態: 'removed', 期待: false },
  ])('TASK-MOVE-1 親の候補にするのは、完了でも取り下げでもないストーリーだけ', ({ 状態, 期待 }) => {
    // why: 完了のストーリーに未完了のタスクを足すと、ストーリーの状態が黙って戻るため。取り下げたストーリーは一覧に出ないため(計画 task-move)
    expect(canBeParent({ state: 状態 })).toBe(期待);
  });
});
