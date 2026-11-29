import type { SprintDto } from '../../ports/types.js';
import { currentSprint } from './current-sprint.js';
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

/** 正しい期間(開始日と終了日があり、開始日が終了日より後でない)のあるスプリント */
const isDated = (sprint: SprintDto): sprint is DatedSprint =>
  sprint.startDate !== null && sprint.finishDate !== null && sprint.startDate <= sprint.finishDate;

/** YYYY-MM-DD は文字列の順が日付の順になる */
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * スプリントの並び(計画 sprint-navigation の D7)。正しい期間のあるスプリントだけを、
 * 開始日 → 終了日 → 一覧での位置の順に並べる。
 */
export function sprintOrder(sprints: readonly SprintDto[]): DatedSprint[] {
  return sprints
    .map((sprint, index) => ({ sprint, index }))
    .filter((x): x is { sprint: DatedSprint; index: number } => isDated(x.sprint))
    .sort(
      (a, b) => compare(a.sprint.startDate, b.sprint.startDate) || compare(a.sprint.finishDate, b.sprint.finishDate) || a.index - b.index,
    )
    .map((x) => x.sprint);
}

/** 今日より前に終わったもののうち並びで最後のものと、今日より後に始まるもののうち並びで最初のもの */
export function sprintsAroundToday(
  sprints: readonly SprintDto[],
  today: string,
): { before: DatedSprint | null; after: DatedSprint | null } {
  const order = sprintOrder(sprints);
  return {
    before: order.filter((s) => s.finishDate < today).at(-1) ?? null,
    after: order.find((s) => s.startDate > today) ?? null,
  };
}

const refOf = (sprint: DatedSprint | null | undefined): SprintRef | null => (sprint == null ? null : { id: sprint.id });

/** 並びで隣のスプリント */
export function adjacentSprints(sprints: readonly SprintDto[], anchor: NavigationAnchor): AdjacentSprints {
  if (anchor.kind === 'today') {
    const { before, after } = sprintsAroundToday(sprints, anchor.today);
    return { previous: refOf(before), next: refOf(after) };
  }
  const order = sprintOrder(sprints);
  const index = order.findIndex((s) => s.id === anchor.id);
  if (index < 0) return { previous: null, next: null };
  return { previous: refOf(order[index - 1]), next: refOf(order[index + 1]) };
}

/**
 * 指定した id のスプリントと、それが今日のスプリント(currentSprint が選ぶもの)か。
 * 一覧に無いか、正しい期間が無ければ null。today は YYYY-MM-DD。
 */
export function selectSprint(sprints: readonly SprintDto[], id: string, today: string): { sprint: DatedSprint; isCurrent: boolean } | null {
  const sprint = sprints.find((s) => s.id === id);
  if (sprint === undefined || !isDated(sprint)) return null;
  // 期間が重なると、今日を含んでいても今日のスプリントでないことがある(計画の D8)
  return { sprint, isCurrent: currentSprint(sprints, today)?.id === id };
}
