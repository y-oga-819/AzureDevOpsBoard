import { describe, expect, it } from 'vitest';
import { keepBoth } from '../../src/domain/work-item/keep-both.js';

describe('両方を残した内容', () => {
  it('KEEP-BOTH-1 自分の行のあとに、最新にしかない行を最新の順で足す', () => {
    // why: 「両方を残して編集」で、自分の書いた行も他の人の書いた行も消さずに 1 つにし、そこから直してもらうため(計画 conflict-resolution の Q4)
    expect(
      keepBoth({
        mine: '署名検証はpython3-samlの設定で有効化する。\n証明書はKey Vaultから読む。',
        latest: '署名検証はpython3-samlの設定で有効化する。\n時刻ずれ(NotBefore)に注意。\n許容幅は2分。',
      }),
    ).toBe('署名検証はpython3-samlの設定で有効化する。\n証明書はKey Vaultから読む。\n時刻ずれ(NotBefore)に注意。\n許容幅は2分。');
  });

  it('KEEP-BOTH-2 同じ行は数を比べ、足りない分だけ足す', () => {
    // why: 同じ行を両方が持っているときに重ねず、他の人が増やした分は残すため
    expect(keepBoth({ mine: 'A\nA', latest: 'A\nA\nA' })).toBe('A\nA\nA');
  });

  it('KEEP-BOTH-3 どちらかが空なら、もう片方をそのまま使う', () => {
    // why: 片方が全部消したときに、空の行を混ぜずに残っている内容だけにするため
    expect([keepBoth({ mine: '', latest: 'A\nB' }), keepBoth({ mine: 'A\nB', latest: '' })]).toEqual(['A\nB', 'A\nB']);
  });

  it('KEEP-BOTH-4 自分の内容が改行で終わっていても、改行を重ねない', () => {
    // why: 足した行の前に空の行が入らないようにするため。最新にしかない行が無ければ自分の内容をそのまま残す
    expect([keepBoth({ mine: 'A\n', latest: 'B' }), keepBoth({ mine: 'A', latest: 'A\n' })]).toEqual(['A\nB', 'A']);
  });
});
