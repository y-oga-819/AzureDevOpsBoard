import { describe, expect, it } from 'vitest';
import { sprintBacklog } from '../../src/domain/sprint/sprint-backlog.js';
import type { PbiDto, Person, TaskDto, TaskState } from '../../src/ports/types.js';
import { must } from '../support/must.js';

const S12 = 'P\\S12';
const dev1: Person = { id: 'dev1', displayName: 'dev1' };
const dev2: Person = { id: 'dev2', displayName: 'dev2' };
const 外の人: Person = { id: 'guest', displayName: 'ゲスト' };

const タスク = (id: number, parentId: number | null, state: TaskState = 'todo', change: Partial<TaskDto> = {}): TaskDto => ({
  id,
  rev: 1,
  changedAt: '2026-11-27T00:00:00.000Z',
  title: `タスク ${id}`,
  state,
  assignedTo: null,
  iterationPath: S12,
  description: '',
  parentId,
  predecessorIds: [],
  tags: [],
  ...change,
});
const PBI = (id: number): PbiDto => ({
  id,
  rev: 1,
  featureId: null,
  changedAt: '2026-11-27T00:00:00.000Z',
  title: `PBI ${id}`,
  state: 'committed',
  iterationPath: S12,
  description: '',
  acceptanceCriteria: '',
});
const 組み立てる = (tasks: TaskDto[], parents: PbiDto[], members: Person[] = [dev1, dev2]) => sprintBacklog({ tasks, parents, members });
const ids = (cards: readonly { id: number }[]) => cards.map((c) => c.id);

describe('スプリントバックログは PBI ごとのレーンとチームタスクのレーンに分ける', () => {
  it('SPRINT-BOARD-1 PBI ごとのレーンを、受け取った親の PBI の順に並べる', () => {
    // why: スプリントでの話す順を、プロダクトバックログの優先順にそろえるため(PBI の順番はバックログ画面だけで変える)
    const { lanes } = 組み立てる([タスク(1, 122), タスク(2, 121), タスク(3, 123)], [PBI(121), PBI(123), PBI(122)]);
    expect(lanes.map((l) => l.pbi.id)).toEqual([121, 123, 122]);
  });

  it('SPRINT-BOARD-2 レーンのタスクを未着手・進行中・完了の列に分け、列の中はタスクの順を保つ', () => {
    // why: カンバンの列がタスクの状態そのもので、列の中の順はチームが並べたタスクの順のため
    const { lanes } = 組み立てる(
      [タスク(5, 121, 'done'), タスク(3, 121, 'todo'), タスク(4, 121, 'inProgress'), タスク(1, 121, 'todo'), タスク(2, 121, 'done')],
      [PBI(121)],
    );
    const { todo, inProgress, done } = must(lanes[0]).columns;
    expect({ todo: ids(todo), inProgress: ids(inProgress), done: ids(done) }).toEqual({ todo: [3, 1], inProgress: [4], done: [5, 2] });
  });

  it('SPRINT-BOARD-12 レーンに、リストで出すための、タスクの順のままのタスクを付ける', () => {
    // why: リストでは状態の列に分けずに、チームが並べた順のまま状態と担当を出すため
    const { lanes, teamLane } = 組み立てる(
      [タスク(5, 121, 'done'), タスク(3, 121, 'todo'), タスク(4, 121, 'inProgress'), タスク(6, null, 'done'), タスク(7, null, 'todo')],
      [PBI(121)],
    );
    expect({
      lane: must(lanes[0]).tasks.map((t) => [t.id, t.state]),
      team: teamLane.tasks.map((t) => [t.id, t.state]),
    }).toEqual({
      lane: [
        [5, 'done'],
        [3, 'todo'],
        [4, 'inProgress'],
      ],
      team: [
        [6, 'done'],
        [7, 'todo'],
      ],
    });
  });

  it('SPRINT-BOARD-3 レーンに、そのスプリントの完了したタスクの数と全体の数と割合を付ける', () => {
    // why: レーンの見出しで、その PBI がどこまで進んだかを話せるようにするため
    const { lanes } = 組み立てる(
      [タスク(1, 121, 'done'), タスク(2, 121, 'done'), タスク(3, 121, 'inProgress'), タスク(4, 121, 'todo')],
      [PBI(121)],
    );
    const { doneCount, totalCount, doneRatio } = must(lanes[0]);
    expect({ doneCount, totalCount, doneRatio }).toEqual({ doneCount: 2, totalCount: 4, doneRatio: 0.5 });
  });

  it('SPRINT-BOARD-4 親の無いタスクは、チームタスクのレーンの状態の列に入れる', () => {
    // why: PBI に紐づかないチームタスクは計画外として、点線のレーンに分けて見せるため
    const { lanes, teamLane } = 組み立てる([タスク(1, null, 'inProgress'), タスク(2, 121), タスク(3, null, 'done')], [PBI(121)]);
    expect({
      lanes: lanes.map((l) => l.pbi.id),
      inProgress: ids(teamLane.columns.inProgress),
      done: ids(teamLane.columns.done),
      count: [teamLane.doneCount, teamLane.totalCount],
    }).toEqual({ lanes: [121], inProgress: [1], done: [3], count: [1, 2] });
  });

  it('SPRINT-BOARD-5 チームタスクが無くても、チームタスクのレーンを出す', () => {
    // why: レーンの位置が日によって変わらないようにするため
    const { teamLane } = 組み立てる([タスク(1, 121)], [PBI(121)]);
    expect(teamLane).toEqual({ doneCount: 0, totalCount: 0, doneRatio: 0, tasks: [], columns: { todo: [], inProgress: [], done: [] } });
  });

  it('SPRINT-BOARD-6 スプリントのタスクが全部完了した PBI はレーンから外して完了した PBI にまとめ、一部だけ完了した PBI はレーンに残す', () => {
    // why: もう話すことの無い PBI で、会議の画面を埋めないため。判定はこのスプリントのタスクだけで行う(計画の D4)
    const { lanes, completedPbis } = 組み立てる(
      [タスク(1, 120, 'done'), タスク(2, 120, 'done'), タスク(3, 121, 'done'), タスク(4, 121, 'todo')],
      [PBI(120), PBI(121)],
    );
    expect({ lanes: lanes.map((l) => l.pbi.id), completedPbis }).toEqual({
      lanes: [121],
      completedPbis: [{ id: 120, title: 'PBI 120', doneCount: 2, totalCount: 2 }],
    });
  });

  it('SPRINT-BOARD-7 親の PBI が読めなかったタスクは、PBI の番号だけのレーンに入れ、読めた親のレーンの後ろに並べる', () => {
    // why: 親が消された、または読む権限が無くても、スプリントのタスクを画面から落とさないため。バックログの順が分からないので後ろに置く
    const { lanes } = 組み立てる([タスク(1, 999), タスク(2, 121), タスク(3, 998)], [PBI(121)]);
    expect(lanes.map((l) => l.pbi)).toEqual([
      { id: 121, title: 'PBI 121' },
      { id: 999, title: null },
      { id: 998, title: null },
    ]);
  });

  it('SPRINT-BOARD-11 親の PBI が読めず、タスクが全部完了していれば、番号だけで完了した PBI にまとめる', () => {
    // why: 親が読めなくても、読めた PBI と同じ決まりで畳み、話すことの無いレーンを出さないため(計画の D4)
    const { lanes, completedPbis } = 組み立てる([タスク(1, 999, 'done'), タスク(2, 121)], [PBI(121)]);
    expect({ lanes: lanes.map((l) => l.pbi.id), completedPbis }).toEqual({
      lanes: [121],
      completedPbis: [{ id: 999, title: null, doneCount: 1, totalCount: 1 }],
    });
  });

  it('SPRINT-BOARD-8 タスク分解のタスクに、自動で作られた印を付ける', () => {
    // why: アプリが自動で作ったタスクだと分かるようにし、PBI をタスクに分ける作業が残っていると気づけるようにするため
    const { lanes } = 組み立てる([タスク(1, 123, 'todo', { title: 'タスク分解', tags: ['app-decompose'] }), タスク(2, 123)], [PBI(123)]);
    expect(must(lanes[0]).columns.todo.map((c) => [c.id, c.isDecompose])).toEqual([
      [1, true],
      [2, false],
    ]);
  });

  it('SPRINT-BOARD-9 カードに担当者を付け、担当の無いタスクは担当なしにする', () => {
    // why: カードに誰がやっているかを出し、担当の無いタスクを未割当で絞り込めるようにするため
    const { lanes } = 組み立てる([タスク(1, 121, 'todo', { assignedTo: dev1 }), タスク(2, 121)], [PBI(121)]);
    expect(must(lanes[0]).columns.todo.map((c) => c.assignee)).toEqual([dev1, null]);
  });

  it('SPRINT-BOARD-10 絞り込みの人は、チームのメンバーの順に並べ、メンバーでない担当者を後ろに足す', () => {
    // why: チームの外の人が担当のタスクも、絞り込みから漏らさないため
    const { people } = 組み立てる(
      [
        タスク(1, 121, 'todo', { assignedTo: 外の人 }),
        タスク(2, 121, 'todo', { assignedTo: dev2 }),
        タスク(3, null, 'todo', { assignedTo: 外の人 }),
      ],
      [PBI(121)],
      [dev1, dev2],
    );
    expect(people).toEqual([dev1, dev2, 外の人]);
  });
});
