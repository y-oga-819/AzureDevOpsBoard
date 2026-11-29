import { describe, expect, it } from 'vitest';
import { adjacentSprints, selectSprint } from '../../src/domain/sprint/sprint-navigation.js';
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

/** 前後の id(無ければ「なし」) */
const 前後 = (sprints: SprintDto[], anchor: Parameters<typeof adjacentSprints>[1]) => {
  const { previous, next } = adjacentSprints(sprints, anchor);
  return { 前: previous?.id ?? 'なし', 次: next?.id ?? 'なし' };
};
const 見ている = (id: string) => ({ kind: 'sprint', id }) as const;

describe('前後のスプリント', () => {
  it('SPRINT-NAV-1 前後は、開始日の順で隣のスプリントにし、一覧の順に頼らない', () => {
    // why: 前のスプリントを振り返り、次のスプリントを確かめるには、日付の順に隣へ移れる必要があるため(計画 sprint-navigation の D7)
    expect(前後([S13, S11, S12], 見ている('S12'))).toEqual({ 前: 'S11', 次: 'S13' });
  });

  it('SPRINT-NAV-2 最初のスプリントには前が無く、最後のスプリントには次が無い', () => {
    // why: 端のスプリントで、無いスプリントへ移れるように見せないため(計画の D2)
    expect([前後([S11, S12, S13], 見ている('S11')), 前後([S11, S12, S13], 見ている('S13'))]).toEqual([
      { 前: 'なし', 次: 'S12' },
      { 前: 'S12', 次: 'なし' },
    ]);
  });

  it('SPRINT-NAV-3 日付の無いもの、片方だけのもの、開始日が終了日より後のものは前後に入れない', () => {
    // why: 正しい期間が無いスプリントは並べる位置が無く、営業日も進捗も出せないため(計画の D3)
    const 開始日だけ = sprint('開始日だけ', '2026-11-20', null);
    const 逆 = sprint('逆', '2026-12-01', '2026-11-28');
    expect(前後([S11, 未定, 開始日だけ, 逆, S12], 見ている('S12'))).toEqual({ 前: 'S11', 次: 'なし' });
  });

  it('SPRINT-NAV-4 今日を含むスプリントが無いときは、今日より前に終わったものの最後を前、今日より後に始まるものの最初を次にする', () => {
    // why: スプリントの合間や、全部終わったあとにも、前後のスプリントへ移れるようにするため
    const S14 = sprint('S14', '2027-01-06', '2027-01-19');
    expect(前後([S11, S12, S14], { kind: 'today', today: '2026-12-15' })).toEqual({ 前: 'S12', 次: 'S14' });
  });

  it('SPRINT-NAV-5 開始日が同じスプリントがあっても、終了日と一覧の順で並べ、全部を前後でたどれる', () => {
    // why: 開始日だけで比べると、同じ日に始まるスプリントの片方へ移れなくなるため(計画の D7)
    const 長い = sprint('長い', '2026-11-25', '2026-12-22');
    const 同じ1 = sprint('同じ1', '2026-11-25', '2026-12-08');
    const 同じ2 = sprint('同じ2', '2026-11-25', '2026-12-08');
    const sprints = [長い, 同じ2, S11, 同じ1];
    const たどる: string[] = ['S11'];
    for (let id: string | undefined = 'S11'; id !== undefined;) {
      id = adjacentSprints(sprints, 見ている(id)).next?.id;
      if (id !== undefined) たどる.push(id);
    }
    expect(たどる).toEqual(['S11', '同じ2', '同じ1', '長い']);
  });
});

describe('指定したスプリント', () => {
  it('SPRINT-NAV-6 指定した ID のスプリントを選び、今日のスプリントかどうかを返す', () => {
    // why: 前後に移った先のスプリントを出し、今日のスプリントでなければ今日へ戻れるようにするため(計画の D8)
    const 今日 = '2026-11-27';
    expect([selectSprint([S11, S12], 'S11', 今日), selectSprint([S11, S12], 'S12', 今日)]).toEqual([
      { sprint: S11, isCurrent: false },
      { sprint: S12, isCurrent: true },
    ]);
  });

  it('SPRINT-NAV-7 期間が重なって今日を含んでいても、今日のスプリントに選ばれない前のスプリントは、今日のスプリントではないとする', () => {
    // why: 重なったときの今日のスプリントは後に始まったほう(CURRENT-SPRINT-6)。前のほうを見ているときに「今日のスプリントへ」で戻れるようにするため
    const 前 = sprint('前', '2026-11-18', '2026-11-30');
    expect(selectSprint([前, S12], '前', '2026-11-27')?.isCurrent).toBe(false);
  });

  it('SPRINT-NAV-8 一覧に無い ID や、正しい期間の無いスプリントの ID なら選ばない', () => {
    // why: 見ている間に DevOps で消されたか日付を外されたスプリントを、出せないと案内するため(計画の D3、D5)
    const 開始日だけ = sprint('開始日だけ', '2026-11-20', null);
    const 逆 = sprint('逆', '2026-12-01', '2026-11-28');
    const sprints = [S11, 未定, 開始日だけ, 逆];
    expect(['無い', '未定', '開始日だけ', '逆'].map((id) => selectSprint(sprints, id, '2026-11-27'))).toEqual([null, null, null, null]);
  });
});
