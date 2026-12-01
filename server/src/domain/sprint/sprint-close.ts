import type { TaskFields } from '../../ports/types.js';

/**
 * スプリントを締める決まり(計画 sprint-close)。締めると、そのスプリントの未完了のタスクをスプリント未設定(ルート)へ戻す。
 * 状態は変えない。締めた記録は、メモ用のタスクを完了にすること(ADR-0024)。
 */

type Place = Pick<TaskFields, 'state' | 'iterationPath'>;
const isOpen = (task: Pick<TaskFields, 'state'>) => task.state === 'todo' || task.state === 'inProgress';

export type ReleaseChange =
  | { kind: 'move'; iterationPath: string }
  /** もうスプリント未設定(何も保存しない) */
  | { kind: 'unchanged' }
  /** 完了している(スプリントに残す) */
  | { kind: 'done' }
  /** 別のスプリントへ移っている(動かさない) */
  | { kind: 'otherSprint' }
  /** 無いか、取り下げてある */
  | { kind: 'notFound' };

/** 締めるとき、最新のタスクをどうするか。進行中も外す(計画のペインと違う。計画 sprint-close の Q5) */
export function releaseChange(latest: Place | null, sprintPath: string, rootPath: string): ReleaseChange {
  if (latest === null || latest.state === 'removed') return { kind: 'notFound' };
  if (latest.state === 'done') return { kind: 'done' };
  if (latest.iterationPath === rootPath) return { kind: 'unchanged' };
  if (latest.iterationPath === sprintPath) return { kind: 'move', iterationPath: rootPath };
  return { kind: 'otherSprint' };
}

type Leaver = Pick<TaskFields, 'state' | 'parentId'> & { id: number };

/** 締めると外れるタスク。親があればストーリーのタスク(スプリント未設定に戻る)、無ければチームタスク(タスク置き場へ移る)。並びはそのまま */
export function closeLeavers<T extends Leaver>(tasks: readonly T[]): { storyTasks: T[]; teamTasks: T[] } {
  const open = tasks.filter(isOpen);
  return { storyTasks: open.filter((t) => t.parentId !== null), teamTasks: open.filter((t) => t.parentId === null) };
}

/** 最終日より前か(確認ダイアログに一言添える。止めない)。日付は YYYY-MM-DD */
export function beforeLastDay(sprint: { finishDate: string }, today: string): boolean {
  return today < sprint.finishDate;
}

/** 締めたか。メモ用のタスクが完了なら締めた(ADR-0024) */
export function isClosed(notes: Pick<TaskFields, 'state'> | null): boolean {
  return notes !== null && notes.state === 'done';
}

/** 締めるボタンを出すか。始まったスプリントで、締めていないか、締めた後に未完了が残っているとき(計画 sprint-close の D2、Q4) */
export function closeButton(sprint: { startDate: string }, today: string, closed: boolean, openCount: number): boolean {
  if (today < sprint.startDate) return false;
  return !closed || openCount > 0;
}
