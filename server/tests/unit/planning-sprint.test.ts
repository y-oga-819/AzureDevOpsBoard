import { describe, expect, it } from 'vitest';
import { planningSprint } from '../../src/domain/sprint/planning-sprint.js';
import type { SprintDto } from '../../src/ports/types.js';

const sprint = (name: string, startDate: string | null, finishDate: string | null): SprintDto => ({
  id: name,
  name,
  path: `P\\${name}`,
  startDate,
  finishDate,
});
const S11 = sprint('S11', '2026-11-11', '2026-11-24');
const S12 = sprint('S12', '2026-11-25', '2026-12-08');
const S13 = sprint('S13', '2026-12-09', '2026-12-22');
const 未定 = sprint('未定', null, null);

const 計画する = (sprints: SprintDto[], today: string) => planningSprint(sprints, today)?.name ?? 'なし';

describe('計画するスプリント', () => {
  it('PLANNING-SPRINT-1 今日を含むスプリントがあれば、それを計画するスプリントにする', () => {
    // why: スプリントの途中で PBI を足すときは、今のスプリントに入れるため(画面の一覧の「スプリント計画」の既定)
    expect(計画する([S13, S11, S12], '2026-11-27')).toBe('S12');
  });

  it('PLANNING-SPRINT-2 今日を含むスプリントが無ければ、次に始まるスプリントにする', () => {
    // why: スプリントの合間や始まる前に計画するときは、次のスプリントを計画するため
    expect([計画する([S13, S11, 未定], '2026-11-27'), 計画する([S12, S13], '2026-11-01')]).toEqual(['S13', 'S12']);
  });

  it('PLANNING-SPRINT-3 今日を含むスプリントも次のスプリントも無ければ、計画するスプリントは無い', () => {
    // why: 全部終わったときや日付の無いスプリントしか無いときに、どれかを勝手に目立たせないため
    expect([計画する([S11, S12], '2026-12-25'), 計画する([未定], '2026-11-27'), 計画する([], '2026-11-27')]).toEqual([
      'なし',
      'なし',
      'なし',
    ]);
  });
});
