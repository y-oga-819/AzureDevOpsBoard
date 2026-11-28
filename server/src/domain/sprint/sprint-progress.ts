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
  /** 今日の線の位置。0〜1。営業日の全体が 0 なら null */
  todayRatio: number | null;
}

/** 進捗バー(計画の「進捗バーの計算の順序」)。件数で数え、2 本とも同じ目盛りにする */
export function sprintProgress(tasks: readonly Pick<TaskDto, 'parentId' | 'state'>[], days: BusinessDays): SprintProgress {
  void tasks;
  void days;
  throw new Error('未実装');
}
