import type { SprintDto } from '../../ports/types.js';

/** 空の状態の案内に使うスプリント。ID と Iteration のパスは画面で使わないので持たない */
export interface SprintSummary {
  name: string;
  /** YYYY-MM-DD */
  startDate: string;
  finishDate: string;
}

/** 今日を含むスプリントが無い理由(計画 sprint-empty-state の決定表) */
export type NoCurrentSprintReason =
  /** チームにスプリントが 1 つも無い */
  | { kind: 'noSprints' }
  /** 日付のあるスプリントが、どれもまだ始まっていない */
  | { kind: 'notStarted'; next: SprintSummary }
  /** 前のスプリントが終わり、次のスプリントがまだ始まっていない */
  | { kind: 'between'; next: SprintSummary }
  /** 次のスプリントが無く、日付の無いスプリントがある */
  | { kind: 'undated'; sprint: { name: string } }
  /** 全部のスプリントが終わり、次も日付の無いスプリントも無い */
  | { kind: 'ended'; last: SprintSummary };

export type SprintSituation = { kind: 'current'; sprint: SprintDto } | { kind: 'none'; reason: NoCurrentSprintReason };

/**
 * 今日を含むスプリントか、無ければその理由。today は YYYY-MM-DD。
 * 今日を含むスプリントの選び方は currentSprint のまま。
 */
export function sprintSituation(sprints: readonly SprintDto[], today: string): SprintSituation {
  void sprints;
  void today;
  throw new Error('未実装');
}
