import type { SprintDto } from '../../ports/types.js';

/**
 * 今日を含むスプリント。初日と最終日を含む。日付の無いスプリントは選ばない。
 * 期間が重なって 2 つ以上に入るなら、後に始まったほう。無ければ null。today は YYYY-MM-DD。
 */
export function currentSprint(sprints: readonly SprintDto[], today: string): SprintDto | null {
  let found: SprintDto | null = null;
  for (const sprint of sprints) {
    if (sprint.startDate === null || sprint.finishDate === null) continue;
    if (sprint.startDate > today || today > sprint.finishDate) continue;
    // YYYY-MM-DD は文字列の順が日付の順になる
    if (found === null || (found.startDate ?? '') < sprint.startDate) found = sprint;
  }
  return found;
}
