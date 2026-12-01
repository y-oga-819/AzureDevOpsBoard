import { describe, expect, it } from 'vitest';
import { reorderNeighbors } from '../../src/ports/ado/backlog-reorder.js';
import type { MovePosition } from '../../src/ports/data-source.js';

/** DevOps の今のチームのバックログの順 */
const A = 1;
const B = 2;
const C = 3;
const D = 4;
const E = 5;
const 今の順 = [A, B, C, D];

type 結果 = ReturnType<typeof reorderNeighbors>;

describe('DevOps の並べ替えの API に送る前後の作業項目', () => {
  it.each([
    {
      id: 'ADO-REORDER-1 一番上の前へ動かすと、前は無しで後ろは基準',
      動かす: D,
      位置: { before: A } as MovePosition,
      期待: { kind: 'send', previousId: 0, nextId: A } as 結果,
    },
    {
      id: 'ADO-REORDER-2 途中の前へ動かすと、前は基準のすぐ前で後ろは基準',
      動かす: D,
      位置: { before: B } as MovePosition,
      期待: { kind: 'send', previousId: A, nextId: B } as 結果,
    },
    {
      id: 'ADO-REORDER-3 途中の後ろへ動かすと、動かすものを除いた並びで、前は基準で後ろは基準のすぐ後ろ',
      動かす: A,
      位置: { after: C } as MovePosition,
      期待: { kind: 'send', previousId: C, nextId: D } as 結果,
    },
    {
      id: 'ADO-REORDER-4 一番下の後ろへ動かすと、前は基準で後ろは無し',
      動かす: A,
      位置: { after: D } as MovePosition,
      期待: { kind: 'send', previousId: D, nextId: 0 } as 結果,
    },
  ])('$id', ({ 動かす, 位置, 期待 }) => {
    // why: 並べ替えの API は前と後ろの両方を受け取る。片方だけを送ったときの DevOps の振る舞いに頼らず、DevOps の今の順で基準のすぐ前(後ろ)に入れるため(計画 devops-backlog-reorder の D1)
    expect(reorderNeighbors(今の順, 動かす, 位置)).toEqual(期待);
  });

  it.each([
    { id: 'ADO-REORDER-5 すぐ下のものの前へ動かすと、既にその位置なので送らない', 動かす: B, 位置: { before: C } as MovePosition },
    { id: 'ADO-REORDER-6 すぐ上のものの後ろへ動かすと、既にその位置なので送らない', 動かす: C, 位置: { after: B } as MovePosition },
  ])('$id', ({ 動かす, 位置 }) => {
    // why: 送ると何も変えていないのに版が上がり、変更の履歴が増えるため(計画 devops-backlog-reorder の D3)
    expect(reorderNeighbors(今の順, 動かす, 位置)).toEqual({ kind: 'unchanged' });
  });

  it.each([
    { id: 'ADO-REORDER-7 動かすものが今の一覧に無ければ見つからない', 動かす: E, 位置: { before: A } as MovePosition },
    { id: 'ADO-REORDER-8 基準が今の一覧に無ければ見つからない', 動かす: A, 位置: { before: E } as MovePosition },
    { id: 'ADO-REORDER-9 自分自身を基準にすると見つからない', 動かす: A, 位置: { before: A } as MovePosition },
  ])('$id', ({ 動かす, 位置 }) => {
    // why: チームのバックログに出ていないストーリーの並び順を変えたり、出ていない位置に入れたりしないため(計画 devops-backlog-reorder の D2)
    expect(reorderNeighbors(今の順, 動かす, 位置)).toEqual({ kind: 'notFound' });
  });
});
