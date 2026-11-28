import { describe, expect, it } from 'vitest';
import { currentSprint } from '../../src/domain/sprint/current-sprint.js';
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
const 未定 = sprint('未定', null, null);

describe('スプリント画面は今日を含むスプリントを開く', () => {
  it.each([
    { id: 'CURRENT-SPRINT-1 今日が期間の途中なら、そのスプリントを選ぶ', 今日: '2026-11-27', 選ぶスプリント: 'S12' },
    { id: 'CURRENT-SPRINT-2 今日が初日なら、そのスプリントを選ぶ', 今日: '2026-11-25', 選ぶスプリント: 'S12' },
    { id: 'CURRENT-SPRINT-3 今日が最終日なら、そのスプリントを選ぶ', 今日: '2026-12-08', 選ぶスプリント: 'S12' },
    { id: 'CURRENT-SPRINT-4 どのスプリントの期間にも入らなければ、選ばない', 今日: '2026-12-09', 選ぶスプリント: '(なし)' },
  ])('$id', ({ 今日, 選ぶスプリント }) => {
    // why: デイリースクラムで開いたときに、今やっているスプリントが出るようにするため。初日と最終日もそのスプリントの日
    expect(currentSprint([S11, S12, 未定], 今日)?.name ?? '(なし)').toBe(選ぶスプリント);
  });

  it('CURRENT-SPRINT-5 日付の無いスプリントは選ばない', () => {
    // why: 日付の無いスプリントは、今日を含むかどうかが分からないため(空の状態の文言で案内する)
    expect(currentSprint([未定], '2026-11-27')).toBeNull();
  });

  it('CURRENT-SPRINT-6 期間が重なるスプリントが 2 つあれば、後に始まったほうを選ぶ', () => {
    // why: 前のスプリントの終了日を次の開始日と同じにした設定の誤りでは、チームはもう次のスプリントに移っているため(計画の D2)
    const 前 = sprint('前', '2026-11-18', '2026-11-25');
    expect(currentSprint([前, S12], '2026-11-25')?.name).toBe('S12');
  });

  it('CURRENT-SPRINT-7 今日が開始の前日なら、そのスプリントを選ばない', () => {
    // why: スプリントの合間に、まだ始まっていないスプリントを今のスプリントとして出さないため
    expect(currentSprint([S12], '2026-11-24')).toBeNull();
  });
});
