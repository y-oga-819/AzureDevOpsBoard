import type { DateRange, EpicDto, FeatureDto, PbiFields, PortfolioState, Person, SprintDto, TaskFields, Weekday } from './types.js';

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
  /** featureId を省くと、親の Feature が無い PBI になる */
  pbis: readonly (PbiFields & { id: number; featureId?: number | null })[];
  /**
   * Epic と Feature。配列の順番がバックログの順番。省くと無い。取り下げも入れられる(読み取りには返さない)。
   * inTeamScope を省くとチームの範囲にあるとみなす
   */
  epics?: readonly (Omit<EpicDto, 'state' | 'inTeamScope'> & { state: PortfolioState | 'removed'; inTeamScope?: boolean })[];
  features?: readonly (Omit<FeatureDto, 'state' | 'inTeamScope'> & { state: PortfolioState | 'removed'; inTeamScope?: boolean })[];
  tasks: readonly (TaskFields & { id: number })[];
  wikiPages: readonly { path: string; content: string }[];
}
