import type { SprintDto } from '../../ports/types.js';

/**
 * 今日を含むスプリント。初日と最終日を含む。日付の無いスプリントは選ばない。
 * 期間が重なって 2 つ以上に入るなら、後に始まったほう。無ければ null。today は YYYY-MM-DD。
 */
export function currentSprint(sprints: readonly SprintDto[], today: string): SprintDto | null {
  void sprints;
  void today;
  throw new Error('未実装');
}
