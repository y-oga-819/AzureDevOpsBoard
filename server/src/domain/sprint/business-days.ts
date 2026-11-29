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
  const { startDate, finishDate, today, workingDays, daysOff } = input;
  const working = new Set(workingDays);
  // 重なった休みも、同じ日は 1 回だけ除く
  const off = new Set(daysOff.flatMap((range) => datesBetween(range.start, range.end)));
  let elapsed = 0;
  let total = 0;
  for (const date of datesBetween(startDate, finishDate)) {
    if (!working.has(weekdayOf(date)) || off.has(date)) continue;
    total += 1;
    if (date <= today) elapsed += 1;
  }
  return { elapsed, total };
}

const WEEKDAYS: readonly Weekday[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** 日付だけを扱うので、時差の影響を受けないよう UTC で計算する */
const toTime = (date: string) => Date.parse(`${date}T00:00:00Z`);
const DAY = 24 * 60 * 60 * 1000;

function weekdayOf(date: string): Weekday {
  return WEEKDAYS[new Date(toTime(date)).getUTCDay()] ?? 'sunday';
}

/** start から end まで(両端を含む)の日付。end が start より前なら空 */
function datesBetween(start: string, end: string): string[] {
  const dates: string[] = [];
  for (let t = toTime(start); t <= toTime(end); t += DAY) dates.push(new Date(t).toISOString().slice(0, 10));
  return dates;
}
