import type { TaskFields } from '../../ports/types.js';

/**
 * タスク置き場の決まり(計画 task-parking)。
 * 置き場にあるのは、親の PBI が無く、スプリントにも入っていない(Iteration がルート)、未完了のタスク。
 * 完了・取り下げのタスクは、親が無くても置き場に出さない(片付いた作業が残り続けないように。計画の D11)
 */
export function isParked(task: Pick<TaskFields, 'parentId' | 'iterationPath' | 'state'>, rootPath: string): boolean {
  return task.parentId === null && task.iterationPath === rootPath && (task.state === 'todo' || task.state === 'inProgress');
}

export type AttachDecision =
  /** 親を付けてよい */
  | { kind: 'attach' }
  /** もうその PBI の子(二重に届いた。計画の D5) */
  | { kind: 'alreadyAttached' }
  /** タスクが無いか、取り下げてある */
  | { kind: 'notFound' }
  /** 置き場にもう無い(他の人が別の PBI に付けた、スプリントに入れた、完了にした) */
  | { kind: 'notParked' };

/** 最新のタスクに親を付けてよいか。取り下げ → もうその PBI の子 → 置き場にあるか、の順に見る(計画の D4、D5) */
export function attachDecision(
  latest: Pick<TaskFields, 'parentId' | 'iterationPath' | 'state'> | null,
  pbiId: number,
  rootPath: string,
): AttachDecision {
  if (latest === null || latest.state === 'removed') return { kind: 'notFound' };
  if (latest.parentId === pbiId) return { kind: 'alreadyAttached' };
  if (!isParked(latest, rootPath)) return { kind: 'notParked' };
  return { kind: 'attach' };
}

export type RemoveDecision = { kind: 'remove' } | { kind: 'alreadyRemoved' } | { kind: 'notFound' } | { kind: 'notParked' };

/** 最新のタスクを取り下げてよいか。もう取り下げてあれば、どこにあっても取り下げ済みとする(二重に届いたとき) */
export function removeDecision(latest: Pick<TaskFields, 'parentId' | 'iterationPath' | 'state'> | null, rootPath: string): RemoveDecision {
  if (latest === null) return { kind: 'notFound' };
  if (latest.state === 'removed') return { kind: 'alreadyRemoved' };
  if (!isParked(latest, rootPath)) return { kind: 'notParked' };
  return { kind: 'remove' };
}
