import type { DateRange, Weekday } from '../../ports/types.js';

export interface BusinessDaysInput {
  /** YYYY-MM-DD */
  startDate: string;
  finishDate: string;
  today: string;
  workingDays: readonly Weekday[];
  daysOff: readonly DateRange[];
}

export interface BusinessDays {
  /** 初日から今日まで(今日を含む)の稼働日の数。期間の外なら 0 か全体 */
  elapsed: number;
  /** 期間の稼働日の数。チームの休みは除く */
  total: number;
}

/** スプリントの営業日(計画の D1)。稼働日の曜日で、チームの休みでない日を数える */
export function businessDays(input: BusinessDaysInput): BusinessDays {
  void input;
  throw new Error('未実装');
}
