import type { SprintDto } from '../../ports/types.js';
import type { DatedSprint } from './sprint-situation.js';

/** 画面がサーバーに送り返すためのスプリントの指し先。画面には出さない */
export interface SprintRef {
  id: string;
}

export interface AdjacentSprints {
  previous: SprintRef | null;
  next: SprintRef | null;
}

/** 前後を決める基準。見ているスプリントか、今日(今日を含むスプリントが無いとき) */
export type NavigationAnchor = { kind: 'sprint'; id: string } | { kind: 'today'; today: string };

/**
 * スプリントの並び(計画 sprint-navigation の D7)。正しい期間のあるスプリントだけを、
 * 開始日 → 終了日 → 一覧での位置の順に並べる。
 */
export function sprintOrder(sprints: readonly SprintDto[]): DatedSprint[] {
  void sprints;
  throw new Error('未実装');
}

/** 並びで隣のスプリント */
export function adjacentSprints(sprints: readonly SprintDto[], anchor: NavigationAnchor): AdjacentSprints {
  void sprints;
  void anchor;
  throw new Error('未実装');
}

/**
 * 指定した id のスプリントと、それが今日のスプリント(currentSprint が選ぶもの)か。
 * 一覧に無いか、正しい期間が無ければ null。today は YYYY-MM-DD。
 */
export function selectSprint(sprints: readonly SprintDto[], id: string, today: string): { sprint: DatedSprint; isCurrent: boolean } | null {
  void sprints;
  void id;
  void today;
  throw new Error('未実装');
}
