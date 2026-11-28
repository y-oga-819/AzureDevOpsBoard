import { describe, expect, it } from 'vitest';
import { must } from '../support/must.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed } from '../../src/ports/mock/sample-seed.js';

describe('モック版のサンプルデータは、渡した今日を含むスプリントを持つ', () => {
  it.each([
    { id: 'MOCK-DATA-1 今日が金曜なら、その週の水曜に始まる', 今日: '2026-11-27', 開始日: '2026-11-25', 終了日: '2026-12-08' },
    { id: 'MOCK-DATA-2 今日が水曜なら、今日に始まる', 今日: '2026-12-09', 開始日: '2026-12-09', 終了日: '2026-12-22' },
    { id: 'MOCK-DATA-3 今日が火曜なら、6 日前の水曜に始まる', 今日: '2026-12-08', 開始日: '2026-12-02', 終了日: '2026-12-15' },
  ])('$id', ({ 今日, 開始日, 終了日 }) => {
    // why: 日付を固定すると、日が経つと今日を含むスプリントが無くなり、開発中にスプリント画面が空になるため(計画の Q7)
    const スプリント12 = sampleSeed(今日).sprints.find((s) => s.name === 'スプリント 12');
    expect({ 開始日: スプリント12?.startDate, 終了日: スプリント12?.finishDate }).toEqual({ 開始日, 終了日 });
  });
});

describe('モック版はインスタンスごとにデータを持つ', () => {
  it('MOCK-DATA-4 別に作ったモック版どうしは、保存した変更が混ざらない', async () => {
    // why: テストどうしや、開発中の再起動の前後で、変更が残って結果が変わらないようにするため
    const seed = sampleSeed('2026-11-27');
    const now = () => new Date('2026-11-27T01:00:00.000Z');
    const a = createMockDataSource({ seed, now });
    const b = createMockDataSource({ seed, now });
    const id = must(seed.tasks[0]).id;
    await a.tasks.save(must(await a.tasks.get(id)).rename('a で変えた題名'));
    expect(must(await b.tasks.get(id)).fields.title).toBe(must(seed.tasks[0]).title);
  });
});
