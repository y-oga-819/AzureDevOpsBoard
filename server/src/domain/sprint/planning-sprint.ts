import type { SprintDto } from '../../ports/types.js';
import { sprintsAroundToday } from './sprint-navigation.js';
import { sprintSituation } from './sprint-situation.js';

/**
 * 計画するスプリント(画面の一覧の「スプリント計画」の既定)。今日を含むスプリント、無ければ次に始まるスプリント。
 * どちらも無ければ null。today は YYYY-MM-DD。
 */
export function planningSprint(sprints: readonly SprintDto[], today: string): SprintDto | null {
  const situation = sprintSituation(sprints, today);
  if (situation.kind === 'current') return situation.sprint;
  return sprintsAroundToday(sprints, today).after;
}
