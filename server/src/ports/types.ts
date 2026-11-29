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
