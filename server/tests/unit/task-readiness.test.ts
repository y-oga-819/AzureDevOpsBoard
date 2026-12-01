import { describe, expect, it } from 'vitest';
import { taskReadiness } from '../../src/domain/work-item/task-readiness.js';
import type { TaskState } from '../../src/ports/types.js';

/** 依存の先の状態。無い番号は読めなかったタスク(消された、タスクでない) */
const 依存の先 = new Map<number, TaskState>([
  [131, 'done'],
  [132, 'done'],
  [135, 'inProgress'],
  [136, 'todo'],
  [139, 'removed'],
]);
const タスク = (state: TaskState, predecessorIds: number[], tags: string[] = []) => ({ state, predecessorIds, tags });
const 判定 = (task: ReturnType<typeof タスク>) => taskReadiness(task, (id) => 依存の先.get(id));

describe('未着手のタスクに着手可能か依存待ちを出す', () => {
  it.each<{ id: string; タスク: ReturnType<typeof タスク>; 期待: ReturnType<typeof taskReadiness> }>([
    { id: 'TASK-READINESS-1 依存の無い未着手のタスクは着手可能', タスク: タスク('todo', []), 期待: { kind: 'ready' } },
    { id: 'TASK-READINESS-2 依存の先が全部完了した未着手のタスクは着手可能', タスク: タスク('todo', [131, 132]), 期待: { kind: 'ready' } },
    {
      id: 'TASK-READINESS-3 終わっていない依存の先があれば、依存待ちとその番号を依存の順に返す',
      タスク: タスク('todo', [136, 131, 135]),
      期待: { kind: 'waiting', on: [136, 135] },
    },
    { id: 'TASK-READINESS-4 取り下げたか読めない依存の先は待たない', タスク: タスク('todo', [139, 999, 131]), 期待: { kind: 'ready' } },
  ])('$id', ({ タスク: task, 期待 }) => {
    // why: デイリースクラムで手が空いた人が、次に手を付けられるタスクをその場で選べるようにするため。もう終わらない依存(取り下げ・読めない)を待ち続けないため(計画 task-dependency の Q1、Q2)
    expect(判定(task)).toEqual(期待);
  });

  it('TASK-READINESS-5 タスク分解のタスクには出さない', () => {
    // why: タスク分解は実タスクに分ける前の置き場で、着手するタスクではないため(画面イメージでは「自動生成」だけを出す)
    expect(判定(タスク('todo', [135], ['app-decompose']))).toBeNull();
  });

  it.each<{ id: string; 状態: TaskState }>([
    { id: 'TASK-READINESS-6 未着手でないタスクには出さない(進行中)', 状態: 'inProgress' },
    { id: 'TASK-READINESS-7 未着手でないタスクには出さない(完了)', 状態: 'done' },
  ])('$id', ({ 状態 }) => {
    // why: 着手可能かは、これから手を付けるタスクを選ぶための表示で、もう手を付けたタスクには要らないため
    expect(判定(タスク(状態, [135]))).toBeNull();
  });
});
