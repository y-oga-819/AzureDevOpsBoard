import { describe, expect, it } from 'vitest';

describe('PBIの状態はタスクから決まる', () => {
  it.each([
    { id: 'PBI-STATE-1 実タスクが0件なら新規', タスク: [], 期待する状態: '新規' },
    { id: 'PBI-STATE-2 タスク分解が未完了なら新規', タスク: [分解('未完了')], 期待する状態: '新規' },
  ])('$id', ({ タスク, 期待する状態 }) => {
    // why: タスク分解が終わるまでは、
    // 何をやるか決まっていないため
    expect(pbiState(タスク)).toBe(期待する状態);
  });

  it('PBI-STATE-9 取り下げたPBIはタスクの状態に関係なく取り下げ', () => {
    // why: やらないと決めたことは、タスクからは判断できないため
    expect(1).toBe(1);
  });

  describe('入れ子', () => {
    it.skip('PBI-STATE-10 入れ子の describe の名前はつなぐ', () => {
      expect(1).toBe(1);
    });
  });
});

it('ID も describe も無いテスト', () => {
  expect(1).toBe(1);
});
