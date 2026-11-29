import { describe, expect, it } from 'vitest';
import { mergeField } from '../../src/domain/work-item/field-merge.js';

describe('項目ごとの 3 者比較', () => {
  it('FIELD-MERGE-1 最新が元にした値のままなら、自分の値を当てる', () => {
    // why: 他の人が別の項目だけを変えたときは、自分の変えた項目だけを当て直して自動で解くため(ADR-0009)
    expect(mergeField({ base: 'A', mine: 'B', latest: 'A' })).toBe('apply');
  });

  it('FIELD-MERGE-2 最新が自分の値と同じなら、保存しない', () => {
    // why: 同じ値を書いても DevOps の履歴が増えるだけなので送らないため
    expect(mergeField({ base: 'A', mine: 'B', latest: 'B' })).toBe('unchanged');
  });

  it('FIELD-MERGE-3 他の人が同じ項目を別の値に変えていたら、競合とする', () => {
    // why: 他の人の変更を黙って上書きせず、利用者に最新を見せて選んでもらうため(ADR-0009)
    expect(mergeField({ base: 'A', mine: 'B', latest: 'C' })).toBe('conflict');
  });

  it('FIELD-MERGE-4 自分が変えていなければ、最新が変わっていても競合にしない', () => {
    // why: 自分が触っていない項目で、利用者に選ばせないため
    expect([mergeField({ base: 'A', mine: 'A', latest: 'A' }), mergeField({ base: 'A', mine: 'A', latest: 'C' })]).toEqual([
      'unchanged',
      'unchanged',
    ]);
  });
});
