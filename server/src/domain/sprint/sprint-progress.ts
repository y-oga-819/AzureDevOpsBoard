import type { TaskDto } from '../../ports/types.js';
import type { BusinessDays } from './business-days.js';

export interface ProgressBar {
  done: number;
  total: number;
  /** 目盛りの最大(2 本の全体の多いほう)に対する割合。0〜1 */
  doneRatio: number;
  totalRatio: number;
}

export interface SprintProgress {
  /** 親の PBI があるタスク(タスク分解も含む) */
  planned: ProgressBar;
  /** 親の無いタスク(チームタスク) */
  unplanned: ProgressBar;
  /** 今日の線の位置。0〜1。営業日の全体が 0 か、今日がスプリントの期間の外なら null */
  todayRatio: number | null;
}

/** 進捗バー(計画の「進捗バーの計算の順序」)。件数で数え、2 本とも同じ目盛りにする */
export function sprintProgress(
  tasks: readonly Pick<TaskDto, 'parentId' | 'state'>[],
  days: BusinessDays,
  /** 今日がスプリントの期間の中か。外なら今日の線を出さない(計画 sprint-navigation の D10) */
  todayInSprint = true,
): SprintProgress {
  const count = (list: readonly Pick<TaskDto, 'state'>[]) => ({ done: list.filter((t) => t.state === 'done').length, total: list.length });
  const planned = count(tasks.filter((t) => t.parentId !== null));
  const unplanned = count(tasks.filter((t) => t.parentId === null));
  const scale = Math.max(planned.total, unplanned.total);
  const bar = (c: { done: number; total: number }): ProgressBar => ({
    ...c,
    doneRatio: scale === 0 ? 0 : c.done / scale,
    totalRatio: scale === 0 ? 0 : c.total / scale,
  });
  return {
    planned: bar(planned),
    unplanned: bar(unplanned),
    todayRatio: !todayInSprint || days.total === 0 ? null : days.elapsed / days.total,
  };
}
