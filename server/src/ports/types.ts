/**
 * ポートが受け渡す DTO。Azure DevOps から取ったデータを、アプリの言葉で運ぶ。
 * 計算した値(PBI の状態の判定、進捗、着手可能かどうか)は持たない。それはアプリケーション層でリードモデルを組み立てるときに計算する(ADR-0011)。
 * DevOps のフィールド名(System.Title など)は DevOps 版の中に閉じ、ここには出さない。
 */

/** 人。担当者、チームのメンバー、自分 */
export interface Person {
  /** DevOps の利用者を一意に表す値 */
  id: string;
  displayName: string;
}

/** スプリント(DevOps の Iteration)。アプリからは変えない */
export interface SprintDto {
  id: string;
  name: string;
  /** Iteration Path。作業項目の iterationPath と同じ形 */
  path: string;
  /** YYYY-MM-DD。日付の無いスプリントは null */
  startDate: string | null;
  finishDate: string | null;
}

/** タスクの状態。取り下げ(removed)は読み取りでは返さず、チームタスクを取り下げるときに書くだけ(計画 task-parking) */
export type TaskState = MovableTaskState | 'removed';

/** 人がカンバンや詳細で動かせる状態。取り下げはチームタスクからだけ行う */
export type MovableTaskState = 'todo' | 'inProgress' | 'done';

/** PBI に保存されている状態。新規・未着手・進行中・完了・取り下げ */
export type PbiState = 'new' | 'approved' | 'committed' | 'done' | 'removed';

export interface TaskFields {
  title: string;
  state: TaskState;
  assignedTo: Person | null;
  iterationPath: string;
  /** メモ */
  description: string;
  parentId: number | null;
  predecessorIds: readonly number[];
  tags: readonly string[];
}

export interface TaskDto extends TaskFields {
  id: number;
  rev: number;
  /** 最後に変わった時刻(ISO 8601) */
  changedAt: string;
}

export interface PbiFields {
  title: string;
  state: PbiState;
  iterationPath: string;
  description: string;
  acceptanceCriteria: string;
}

export interface PbiDto extends PbiFields {
  id: number;
  rev: number;
  changedAt: string;
  /** 親の Feature の番号。親が無いか、親が Feature でなければ null。取り下げた Feature のこともある。読み取り専用で、保存では変えない(ADR-0020、計画 epic-feature-read) */
  featureId: number | null;
}

/**
 * Epic と Feature の状態。Azure DevOps が Story より上のレベル(Feature、Epic)のバックログを呼ぶ名前(portfolio backlog)から取った。
 * DevOps の状態の分類で、Proposed は新規、InProgress と Resolved は進行中、Completed は完了。取り下げ(Removed)は読み取りに返さない(ADR-0020)
 */
export type PortfolioState = 'new' | 'inProgress' | 'done';

/** Epic(アプリの開発ごとのまとまり)。読み取り専用の値で、集約にしない(ADR-0020) */
export interface EpicDto {
  id: number;
  title: string;
  state: PortfolioState;
  /** チームの範囲の Epic か。false は、依存の先の Feature の親として読んだだけの、別のチームの Epic */
  inTeamScope: boolean;
}

/** Feature。読み取り専用の値で、集約にしない(ADR-0020) */
export interface FeatureDto {
  id: number;
  title: string;
  state: PortfolioState;
  /** 親の Epic の番号。親が無いか、親が Epic でなければ null。取り下げた Epic のこともある */
  epicId: number | null;
  /** 依存の先(先に終わるべき)Feature の番号。DevOps の Predecessor のリンク。別の Epic の Feature や、取り下げた Feature のこともある */
  predecessorIds: readonly number[];
  /** チームの範囲の Feature か。false は、依存の先として読んだだけの、別のチームの Feature */
  inTeamScope: boolean;
}

export interface WikiPageDto {
  path: string;
  /** Markdown の本文。見出しで区切るのはドメイン */
  content: string;
  /** 競合を検出するための版(DevOps では ETag) */
  version: string;
}

export type Weekday = 'sunday' | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday';

/** 日付の範囲(YYYY-MM-DD。両端を含む) */
export interface DateRange {
  start: string;
  end: string;
}

/** チームの稼働日(曜日)と、スプリントの期間のチームの休み。営業日を数えるのに使う */
export interface TeamCalendarDto {
  workingDays: readonly Weekday[];
  daysOff: readonly DateRange[];
}
