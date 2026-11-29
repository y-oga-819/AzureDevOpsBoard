import type { TaskFields } from '../../ports/types.js';

/**
 * バックログ画面のチームタスクの決まり(計画 task-parking)。
 * チームタスクは親の PBI が無いタスク(スプリントの有無は問わない)。バックログ画面に出して動かせるのは、その中の未完了のもの。
 * 完了・取り下げのタスクは出さない(片付いた作業が残り続けないように。計画の D11)
 */
export function isOpenTeamTask(task: Pick<TaskFields, 'parentId' | 'state'>): boolean {
  return task.parentId === null && (task.state === 'todo' || task.state === 'inProgress');
}

type TaskPlace = Pick<TaskFields, 'parentId' | 'state'>;

export type AttachDecision =
  /** 親を付けてよい */
  | { kind: 'attach' }
  /** もうその PBI の子(二重に届いた。計画の D5) */
  | { kind: 'alreadyAttached' }
  /** タスクが無いか、取り下げてある */
  | { kind: 'notFound' }
  /** 未完了のチームタスクではもう無い(他の人が別の PBI に付けた、完了にした) */
  | { kind: 'notTeamTask' };

/** 最新のタスクに親を付けてよいか。取り下げ → もうその PBI の子 → 未完了のチームタスクか、の順に見る(計画の D4、D5) */
export function attachDecision(latest: TaskPlace | null, pbiId: number): AttachDecision {
  if (latest === null || latest.state === 'removed') return { kind: 'notFound' };
  if (latest.parentId === pbiId) return { kind: 'alreadyAttached' };
  if (!isOpenTeamTask(latest)) return { kind: 'notTeamTask' };
  return { kind: 'attach' };
}

export type RemoveDecision = { kind: 'remove' } | { kind: 'alreadyRemoved' } | { kind: 'notFound' } | { kind: 'notTeamTask' };

/** 最新のタスクを取り下げてよいか。もう取り下げてあれば、どこにあっても取り下げ済みとする(二重に届いたとき) */
export function removeDecision(latest: TaskPlace | null): RemoveDecision {
  if (latest === null) return { kind: 'notFound' };
  if (latest.state === 'removed') return { kind: 'alreadyRemoved' };
  if (!isOpenTeamTask(latest)) return { kind: 'notTeamTask' };
  return { kind: 'remove' };
}

/**
 * 親を付けたタスクを入れる Iteration。スプリント未設定(ルート)のタスクだけを、渡された足す先に入れる。
 * もうスプリントに入っているチームタスクは、そのスプリントのままにする(スプリントで進めている作業を動かさない。計画の D2)
 */
export function iterationAfterAttach(current: string, rootPath: string, target: string): string {
  return current === rootPath ? target : current;
}
