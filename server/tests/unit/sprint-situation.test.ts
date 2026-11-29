import { describe, expect, it } from 'vitest';
import { sprintSituation } from '../../src/domain/sprint/sprint-situation.js';
import type { SprintDto } from '../../src/ports/types.js';

const sprint = (name: string, startDate: string | null, finishDate: string | null): SprintDto => ({
  id: name,
  name,
  path: `P\\${name}`,
  startDate,
  finishDate,
});
const S11 = sprint('S11', '2026-11-11', '2026-11-24');
const S12 = sprint('S12', '2026-11-26', '2026-12-09');
const S13 = sprint('S13', '2026-12-10', '2026-12-23');
const 未定 = sprint('未定', null, null);
const 未定2 = sprint('未定2', null, null);

/** 理由と、案内に使うスプリントの名前(無ければ「なし」) */
const 結果 = (sprints: SprintDto[], today: string) => {
  const s = sprintSituation(sprints, today);
  if (s.kind === 'current') return { 理由: 'current', スプリント: s.sprint.name };
  const r = s.reason;
  switch (r.kind) {
    case 'noSprints':
      return { 理由: r.kind, スプリント: 'なし' };
    case 'notStarted':
    case 'between':
      return { 理由: r.kind, スプリント: r.next.name };
    case 'undated':
      return { 理由: r.kind, スプリント: r.sprint.name };
    case 'ended':
      return { 理由: r.kind, スプリント: r.last.name };
  }
};

describe('今日を含むスプリントが無い理由', () => {
  it('SPRINT-EMPTY-1 今日を含むスプリントがあれば、そのスプリントとする', () => {
    // why: 今日を含むスプリントがあるときは、今までどおりスプリント画面を出すため(選び方は CURRENT-SPRINT のまま)
    expect(sprintSituation([S11, S12, 未定], '2026-11-27')).toEqual({ kind: 'current', sprint: S12 });
  });

  it('SPRINT-EMPTY-2 スプリントが 1 つも無ければ、スプリントが無いとする', () => {
    // why: チーム管理者にスプリントを作ってもらう(チームのスプリントとして選んでもらう)よう案内するため(計画の D10)
    expect(sprintSituation([], '2026-11-27')).toEqual({ kind: 'none', reason: { kind: 'noSprints' } });
  });

  it('SPRINT-EMPTY-3 今日が最初のスプリントの開始の前日なら、始まる前とし、最初のスプリントを返す', () => {
    // why: 初めてのスプリントの前に開いた人に、いつ始まるかを伝えるため
    expect(sprintSituation([S12, S13], '2026-11-25')).toEqual({
      kind: 'none',
      reason: { kind: 'notStarted', next: { name: 'S12', startDate: '2026-11-26', finishDate: '2026-12-09' } },
    });
  });

  it('SPRINT-EMPTY-4 日付の無いスプリントがあっても、次のスプリントがあれば、始まる前とする', () => {
    // why: 日付のある次のスプリントがあれば、待てば始まると分かり、チームの次の行動が決まるため(計画の D2)
    expect(結果([未定, S12], '2026-11-25')).toEqual({ 理由: 'notStarted', スプリント: 'S12' });
  });

  it('SPRINT-EMPTY-5 前のスプリントが終わり、次が始まる前なら、合間とし、次のスプリントを返す', () => {
    // why: スプリントの合間に開いた人に、次のスプリントがいつ始まるかを伝えるため
    expect(sprintSituation([S11, S12], '2026-11-25')).toEqual({
      kind: 'none',
      reason: { kind: 'between', next: { name: 'S12', startDate: '2026-11-26', finishDate: '2026-12-09' } },
    });
  });

  it('SPRINT-EMPTY-6 合間に日付の無いスプリントがあっても、次のスプリントを返す', () => {
    // why: 日付のある次のスプリントがあれば、日付の無いスプリントより先に案内するため(計画の D2)
    expect(結果([S11, S12, 未定], '2026-11-25')).toEqual({ 理由: 'between', スプリント: 'S12' });
  });

  it('SPRINT-EMPTY-7 次のスプリントが 2 つ以上あれば、一番早く始まるものを返す', () => {
    // why: 次に始まるスプリントを案内するため。一覧の順に頼らない(計画の D3)
    expect(結果([S11, S13, S12], '2026-11-25')).toEqual({ 理由: 'between', スプリント: 'S12' });
  });

  it('SPRINT-EMPTY-8 どのスプリントにも日付が無ければ、日付が無いとし、一覧で最初のスプリントを返す', () => {
    // why: 日付が無いと今のスプリントを判断できないので、どのスプリントに日付を入れればよいかを伝えるため(計画の D3)
    expect(sprintSituation([未定, 未定2], '2026-11-25')).toEqual({ kind: 'none', reason: { kind: 'undated', sprint: { name: '未定' } } });
  });

  it('SPRINT-EMPTY-9 終わったスプリントと日付の無いスプリントだけなら、日付が無いとする', () => {
    // why: 日付を入れながら使うチームでは、日付の無いスプリントが次に日付を入れるべきものになるため(計画の D2)
    expect(結果([S11, 未定], '2026-11-25')).toEqual({ 理由: 'undated', スプリント: '未定' });
  });

  it('SPRINT-EMPTY-10 開始日か終了日の片方だけ、または開始日が終了日より後のスプリントは、日付が無いとする', () => {
    // why: 正しい期間が無いスプリントは、今日を含むかも、次かどうかも判断できないため(計画の D11)
    const 開始日だけ = sprint('開始日だけ', '2026-11-26', null);
    const 終了日だけ = sprint('終了日だけ', null, '2026-12-09');
    const 逆 = sprint('逆', '2026-12-09', '2026-11-26');
    expect([開始日だけ, 終了日だけ, 逆].map((s) => 結果([S11, s], '2026-11-30'))).toEqual([
      { 理由: 'undated', スプリント: '開始日だけ' },
      { 理由: 'undated', スプリント: '終了日だけ' },
      { 理由: 'undated', スプリント: '逆' },
    ]);
  });

  it('SPRINT-EMPTY-11 全部のスプリントが終わっていれば、終わったとし、スプリントの並びで最後のものを返す', () => {
    // why: スプリントの作り足し忘れに気づいてもらい、どこまで作ってあったかを伝えるため(Q2)。「前のスプリント」で移る先と同じにする(計画 sprint-navigation の D7)
    const 長い前 = sprint('長い前', '2026-11-01', '2026-12-20');
    const 短い後 = sprint('短い後', '2026-11-25', '2026-12-08');
    expect(sprintSituation([短い後, 長い前], '2026-12-25')).toEqual({
      kind: 'none',
      reason: { kind: 'ended', last: { name: '短い後', startDate: '2026-11-25', finishDate: '2026-12-08' } },
    });
  });
});
