import type { DateRange, PbiFields, Person, SprintDto, TaskFields, Weekday } from './types.js';

/**
 * 実装に入れておくデータ。モック版はこれをメモリに持ち、DevOps 版の契約テストは偽の DevOps サーバーにこれを入れる。
 * 配列の順番が、PBI のバックログの順番と、タスクの順番になる。
 */
export interface DataSourceSeed {
  me: Person;
  members: readonly Person[];
  rootPath: string;
  sprints: readonly SprintDto[];
  /** チームの稼働日(曜日) */
  workingDays: readonly Weekday[];
  /** チームの休み。スプリントの ID ごと */
  teamDaysOff: readonly { sprintId: string; daysOff: readonly DateRange[] }[];
  pbis: readonly (PbiFields & { id: number })[];
  tasks: readonly (TaskFields & { id: number })[];
  wikiPages: readonly { path: string; content: string }[];
}
