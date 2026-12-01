import { describe, expect, it } from 'vitest';
import { createsCycle } from '../../src/domain/work-item/task-dependency.js';

/** タスクの番号 → 依存の先の番号。#3 は #2 を、#2 は #1 を待つ */
const 依存 = new Map<number, readonly number[]>([
  [1, []],
  [2, [1]],
  [3, [2]],
  [4, [3, 5]],
]);

describe('依存を足すと循環になるか', () => {
  it('TASK-DEPENDENCY-1 自分を依存の先にすると循環になる', () => {
    // why: 自分を待つタスクは永遠に着手可能にならないため。DevOps も循環するリンクを断る(推測)ので、送る前に止める
    expect(createsCycle(1, 1, 依存)).toBe(true);
  });

  it('TASK-DEPENDENCY-2 依存の先からたどって自分に戻るなら循環になる', () => {
    // why: #1 が #3 を待つと、#3 → #2 → #1 → #3 と互いに待ち合い、どれも着手可能にならないため
    expect(createsCycle(1, 3, 依存)).toBe(true);
  });

  it('TASK-DEPENDENCY-3 たどっても自分に戻らなければ循環にならない', () => {
    // why: 同じタスクを複数の経路で待つだけ(#4 が #3 と #1 を待つ)は循環ではなく、足してよいため
    expect(createsCycle(4, 1, 依存)).toBe(false);
  });
});
