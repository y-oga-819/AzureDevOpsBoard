import { describe, expect, it } from 'vitest';
import { isStale, takeChanges, type ChangedVersion, type OwnSave } from '../../src/domain/sync/external-changes.js';

const ROOT = 'スクラムアプリ';
const T = '2026-11-27T01:00:00.000Z';
const 前 = '2026-11-27T00:59:00.000Z';
const 後 = '2026-11-27T01:00:10.000Z';
const もっと後 = '2026-11-27T01:00:20.000Z';
const 版 = (id: number, rev: number, changedAt: string, iterationPath = `${ROOT}\\スプリント 12`): ChangedVersion => ({
  id,
  rev,
  changedAt,
  iterationPath,
});
const 保存 = (id: number, rev: number, baseRev: number | null, baseChangedAt: string | null): OwnSave => ({
  id,
  rev,
  baseRev,
  baseChangedAt,
});
const 数える = (changed: ChangedVersion[], ownSaves: OwnSave[], seen: string[] = []) =>
  takeChanges({ cursor: { at: T, seen }, changed, ownSaves, teamRootPath: ROOT }).count;

describe('他の人の変更の数え方', () => {
  it.each([
    {
      id: 'EXTERNAL-CHANGES-1 起点の時点で見えていた版を土台に自分が保存した版は数えない',
      変わった版: [版(134, 5, 後)],
      自分の保存: [保存(134, 5, 4, 前)],
      数: 0,
    },
    {
      id: 'EXTERNAL-CHANGES-2 起点より後に他の人が変えた版を土台に自分が保存した版は数える',
      変わった版: [版(134, 7, もっと後)],
      自分の保存: [保存(134, 7, 6, 後)],
      数: 1,
    },
    {
      id: 'EXTERNAL-CHANGES-3 自分の保存が続いただけの版は数えない',
      変わった版: [版(134, 6, もっと後)],
      自分の保存: [保存(134, 5, 4, 前), 保存(134, 6, 5, 後)],
      数: 0,
    },
    {
      id: 'EXTERNAL-CHANGES-4 自分が保存したあとに他の人が変えた版は数える',
      変わった版: [版(134, 6, もっと後)],
      自分の保存: [保存(134, 5, 4, 前)],
      数: 1,
    },
    {
      id: 'EXTERNAL-CHANGES-5 自分が保存していない作業項目は、タスクも PBI も数える',
      変わった版: [版(134, 2, 後), 版(121, 2, 後)],
      自分の保存: [],
      数: 2,
    },
    {
      id: 'EXTERNAL-CHANGES-6 チームのイテレーションのルートの外の作業項目は数えない',
      変わった版: [版(134, 2, 後, 'インフラ\\スプリント 3'), 版(135, 2, 後, `${ROOT}他\\スプリント 1`), 版(136, 2, 後, ROOT)],
      自分の保存: [],
      数: 1,
    },
  ])('$id', ({ 変わった版, 自分の保存, 数 }) => {
    // why: 他の人の変更だけを知らせ、画面に出ていない変更を取りこぼさないため。他の人の変更の上に重ねた保存では、他の人の変更をまだ見ていない(計画 external-changes-sync の D2、D3)
    expect(数える(変わった版, 自分の保存)).toBe(数);
  });

  it('EXTERNAL-CHANGES-7 起点の時刻ちょうどに変わった版は、起点で見た版でなければ数え、見た版なら数えない', () => {
    // why: 同じ時刻に変わった別の版を取りこぼさず、前の回に数えた版を二重に数えないため(計画 external-changes-sync の D4)
    expect({
      見ていない: 数える([版(134, 2, T)], []),
      見た: 数える([版(134, 2, T)], [], ['134@2']),
    }).toEqual({ 見ていない: 1, 見た: 0 });
  });
});

describe('次の起点', () => {
  it('EXTERNAL-CHANGES-8 変わった作業項目が無ければ、起点は前のまま', () => {
    // why: 何も無かった回に起点を進めると、その間に索引に載った変更を取りこぼすため
    const cursor = { at: T, seen: ['133@3'] };
    expect(takeChanges({ cursor, changed: [], ownSaves: [], teamRootPath: ROOT }).cursor).toEqual(cursor);
  });

  it('EXTERNAL-CHANGES-9 次の起点は一番新しい変更時刻と、その時刻に変わった版にする', () => {
    // why: 次の回に、取り込んだ版をもう一度数えず、同じ時刻の別の版は数えるため
    const 進む = takeChanges({
      cursor: { at: T, seen: ['133@3'] },
      changed: [版(134, 2, 後), 版(135, 4, もっと後), 版(121, 2, もっと後, 'インフラ')],
      ownSaves: [],
      teamRootPath: ROOT,
    }).cursor;
    const 同じ時刻 = takeChanges({ cursor: { at: T, seen: ['133@3'] }, changed: [版(134, 2, T)], ownSaves: [], teamRootPath: ROOT }).cursor;
    expect({ 進む, 同じ時刻 }).toEqual({
      進む: { at: もっと後, seen: ['135@4', '121@2'] },
      同じ時刻: { at: T, seen: ['133@3', '134@2'] },
    });
  });

  it('EXTERNAL-CHANGES-10 起点が 30 分より古ければ、古いとみなす', () => {
    // why: タブを長く隠したあとに、何時間分もの変更を問い合わせないため(計画 external-changes-sync の D9)
    const 今 = new Date('2026-11-27T01:30:00.000Z');
    expect({
      ちょうど: isStale({ at: T, seen: [] }, 今),
      過ぎた: isStale({ at: '2026-11-27T00:59:59.000Z', seen: [] }, 今),
    }).toEqual({ ちょうど: false, 過ぎた: true });
  });
});
