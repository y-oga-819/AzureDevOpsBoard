import type { PbiFields } from '../../ports/types.js';

/**
 * タスク詳細でタスクの親にしてよいストーリーか(計画 task-move)。完了でも取り下げでもないもの。
 * 完了のストーリーに未完了のタスクを足すと、ストーリーの状態が黙って戻るため(計画 task-parking と同じ決まり)
 */
export function canBeParent(pbi: Pick<PbiFields, 'state'>): boolean {
  return pbi.state !== 'done' && pbi.state !== 'removed';
}
