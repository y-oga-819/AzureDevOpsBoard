import { describe, expect, it } from 'vitest';
import { sprintProgress } from '../../src/domain/sprint/sprint-progress.js';
import type { TaskState } from '../../src/ports/types.js';

const 計画 = (state: TaskState) => ({ parentId: 121, state });
const 計画外 = (state: TaskState) => ({ parentId: null, state });
const 件数 = <T>(n: number, make: () => T): T[] => Array.from({ length: n }, make);
const 営業日 = { elapsed: 3, total: 10 };

/** 完了 done 件、残り rest 件のタスク */
const タスク = (done: number, rest: number, make: (state: TaskState) => { parentId: number | null; state: TaskState }) => [
  ...件数(done, () => make('done')),
  ...件数(rest, () => make('inProgress')),
];

describe('進捗バーは計画タスクと計画外を同じ目盛りの件数で出す', () => {
  it('SPRINT-PROGRESS-1 親の PBI があるタスクを計画タスク、無いタスクを計画外として、完了と全体を数える', () => {
    // why: PBI に紐づかないチームタスクにどれだけ時間を取られているかを、計画したタスクと分けて見せるため
    const { planned, unplanned } = sprintProgress([...タスク(2, 6, 計画), ...タスク(1, 2, 計画外)], 営業日);
    expect({ planned: [planned.done, planned.total], unplanned: [unplanned.done, unplanned.total] }).toEqual({
      planned: [2, 8],
      unplanned: [1, 3],
    });
  });

  it('SPRINT-PROGRESS-2 2 本とも、全体の件数が多いほうを目盛りの最大にする', () => {
    // why: 2 本の長さで、計画タスクと計画外の量の違いが分かるようにするため(画面イメージの「2本とも同じ目盛り」)
    const { planned, unplanned } = sprintProgress([...タスク(2, 6, 計画), ...タスク(1, 2, 計画外)], 営業日);
    expect({ planned: [planned.doneRatio, planned.totalRatio], unplanned: [unplanned.doneRatio, unplanned.totalRatio] }).toEqual({
      planned: [0.25, 1],
      unplanned: [0.125, 0.375],
    });
  });

  it('SPRINT-PROGRESS-3 計画外のほうが多ければ、計画外を目盛りの最大にする', () => {
    // why: 計画外が計画を上回ったことが、バーの長さで一目で分かるようにするため
    const { planned, unplanned } = sprintProgress([...タスク(1, 1, 計画), ...タスク(3, 1, 計画外)], 営業日);
    expect({ planned: [planned.doneRatio, planned.totalRatio], unplanned: [unplanned.doneRatio, unplanned.totalRatio] }).toEqual({
      planned: [0.25, 0.5],
      unplanned: [0.75, 1],
    });
  });

  it('SPRINT-PROGRESS-4 タスク分解のタスクも計画タスクに数える', () => {
    // why: PBI をタスクに分けることも、スプリントで誰かがやる作業のため(計画の D3)
    const タスク分解 = { parentId: 123, state: 'todo' as const, tags: ['app-decompose'] };
    const { planned } = sprintProgress([タスク分解], 営業日);
    expect([planned.done, planned.total]).toEqual([0, 1]);
  });

  it('SPRINT-PROGRESS-5 タスクが 1 件も無ければ、件数も幅も 0', () => {
    // why: 計画したばかりでタスクの無いスプリントでも、割り算で画面を壊さないため
    expect(sprintProgress([], 営業日)).toMatchObject({
      planned: { done: 0, total: 0, doneRatio: 0, totalRatio: 0 },
      unplanned: { done: 0, total: 0, doneRatio: 0, totalRatio: 0 },
    });
  });

  it('SPRINT-PROGRESS-6 今日の線の位置は、営業日の経過を全体で割った値', () => {
    // why: 今日の線と完了の位置を比べて、遅れているかどうかを会議で話せるようにするため
    expect(sprintProgress([], { elapsed: 3, total: 10 }).todayRatio).toBe(0.3);
  });

  it('SPRINT-PROGRESS-7 営業日の全体が 0 なら、今日の線を出さない', () => {
    // why: 稼働日の無い設定では、線を引く位置が決まらないため
    expect(sprintProgress([], { elapsed: 0, total: 0 }).todayRatio).toBeNull();
  });

  it('SPRINT-PROGRESS-9 今日がスプリントの期間の外なら、今日の線を出さない', () => {
    // why: 終わったスプリントやこれからのスプリントで、そのスプリントに無い「今日」を端に出さないため(計画 sprint-navigation の D10)
    expect([
      sprintProgress([], { elapsed: 10, total: 10 }, false).todayRatio,
      sprintProgress([], { elapsed: 0, total: 10 }, false).todayRatio,
    ]).toEqual([null, null]);
  });

  it('SPRINT-PROGRESS-8 タスクが全部完了した PBI のタスクも、計画タスクに数える', () => {
    // why: カンバンでは畳む PBI も、スプリントで計画して終わった作業なので、進捗から消さないため(計画の D3)
    const 数える = (state: 'todo' | 'done', parentId: number) => ({ parentId, state, tags: [] });
    const { planned } = sprintProgress([数える('done', 120), 数える('done', 120), 数える('done', 120), 数える('todo', 121)], 営業日);
    expect([planned.done, planned.total]).toEqual([3, 4]);
  });
});
