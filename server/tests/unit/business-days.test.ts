import { describe, expect, it } from 'vitest';
import { businessDays } from '../../src/domain/sprint/business-days.js';
import type { DateRange, Weekday } from '../../src/ports/types.js';

// スプリントは 2026-11-25(水)〜2026-12-08(火)。稼働日は書いていなければ月〜金
const 月から金: Weekday[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
const 数える = (今日: string, 休み: DateRange[] = [], 稼働日: Weekday[] = 月から金) =>
  businessDays({ startDate: '2026-11-25', finishDate: '2026-12-08', today: 今日, workingDays: 稼働日, daysOff: 休み });

/** 「11/26〜11/27 と 11/27〜11/30」を 2026 年の日付の範囲にする(計画の表と同じ書き方で書くため) */
const 範囲 = (text: string): DateRange[] =>
  text.split(' と ').map((r) => {
    const [start = '', end = ''] = r.split('〜').map((d) => `2026-${d.replace('/', '-')}`);
    return { start, end };
  });

describe('スプリントの営業日はチームの稼働日と休みで数える', () => {
  it.each([
    { id: 'BUSINESS-DAYS-1 期間の途中では、初日から今日までの稼働日を経過と数える', 今日: '2026-11-27', 経過: 3, 全体: 10 },
    { id: 'BUSINESS-DAYS-2 初日は 1 日経過と数える', 今日: '2026-11-25', 経過: 1, 全体: 10 },
    { id: 'BUSINESS-DAYS-3 最終日は全体と同じだけ経過と数える', 今日: '2026-12-08', 経過: 10, 全体: 10 },
    { id: 'BUSINESS-DAYS-4 今日が土曜なら、土日は経過に数えない', 今日: '2026-11-28', 経過: 3, 全体: 10 },
    { id: 'BUSINESS-DAYS-5 開始の前は 0 日経過', 今日: '2026-11-24', 経過: 0, 全体: 10 },
    { id: 'BUSINESS-DAYS-6 終了の後は全体と同じだけ経過', 今日: '2026-12-09', 経過: 10, 全体: 10 },
  ])('$id', ({ 今日, 経過, 全体 }) => {
    // why: 今日の線を、営業日でどこまで来たかの位置に引くため。今日も働く日なので経過に数える(画面イメージの 3 日目 = 3)
    expect(数える(今日)).toEqual({ elapsed: 経過, total: 全体 });
  });

  it.each([
    { id: 'BUSINESS-DAYS-8 期間の外にはみ出したチームの休みは、期間の中の分だけ除く', 休み: '12/07〜12/10', 全体: 8 },
    { id: 'BUSINESS-DAYS-11 土日に重なるチームの休みは、全体を減らさない', 休み: '11/28〜11/29', 全体: 10 },
    { id: 'BUSINESS-DAYS-12 重なったチームの休みは、同じ日を 2 回除かない', 休み: '11/26〜11/27 と 11/27〜11/30', 全体: 7 },
    { id: 'BUSINESS-DAYS-13 期間の外だけのチームの休みは、全体を減らさない', 休み: '11/01〜11/10', 全体: 10 },
  ])('$id', ({ 休み, 全体 }) => {
    // why: DevOps のチームの休みは日付の範囲で返り、期間の外や土日にかかることもあるので、働く日だけを 1 回ずつ除くため(計画の D1)
    expect(数える('2026-12-09', 範囲(休み)).total).toBe(全体);
  });

  it('BUSINESS-DAYS-7 チームの休みの日は、経過にも全体にも数えない(今日 11/27、休み 11/26 なら 2 / 9)', () => {
    // why: 祝日やチームの休みがある週に、今日の線がずれないようにするため(計画の D1)
    expect(数える('2026-11-27', [{ start: '2026-11-26', end: '2026-11-26' }])).toEqual({ elapsed: 2, total: 9 });
  });

  it('BUSINESS-DAYS-9 チームの稼働日の曜日に従う(月〜木なら金曜を数えない。今日 11/27 なら 2 / 8)', () => {
    // why: 稼働日は DevOps のチームの設定が正で、チームごとに違うことがあるため
    expect(数える('2026-11-27', [], ['monday', 'tuesday', 'wednesday', 'thursday'])).toEqual({ elapsed: 2, total: 8 });
  });

  it('BUSINESS-DAYS-10 稼働日が 1 日も無ければ、経過も全体も 0', () => {
    // why: 稼働日の設定が空でも、割り算で画面を壊さないため
    expect(数える('2026-11-27', [], [])).toEqual({ elapsed: 0, total: 0 });
  });
});
