import { describe, expect, it } from 'vitest';
import { pbiIteration, pbiState, type ChildTask } from '../../src/domain/work-item/pbi-rollup.js';
import type { PbiState, SprintDto, TaskState } from '../../src/ports/types.js';

const ルート = 'P';
const sprint = (name: string, startDate: string | null, finishDate: string | null): SprintDto => ({
  id: name,
  name,
  path: `P\\${name}`,
  startDate,
  finishDate,
});
const S11 = sprint('S11', '2026-11-11', '2026-11-24');
const S12 = sprint('S12', '2026-11-25', '2026-12-08');
const S13 = sprint('S13', '2026-12-09', '2026-12-22');
const 未定 = sprint('未定', null, null);
const スプリント一覧 = [S11, S12, S13, 未定];

const 状態: Record<string, TaskState> = { 未着手: 'todo', 進行中: 'inProgress', 完了: 'done' };
/** 実タスク。場所はスプリントの名前か「ルート」か、チームのスプリントでない Iteration のパス */
const 実タスク = (state: keyof typeof 状態, 場所: string): ChildTask => ({
  state: 状態[state] ?? 'todo',
  iterationPath: 場所 === 'ルート' ? ルート : 場所.includes('\\') ? 場所 : `P\\${場所}`,
  tags: [],
});
const 分解 = (state: keyof typeof 状態, 場所: string): ChildTask => ({ ...実タスク(state, 場所), tags: ['app-decompose'] });

const 名前: Record<PbiState, string> = { new: '新規', approved: '未着手', committed: '進行中', done: '完了', removed: '取り下げ' };
const 判定 = (tasks: ChildTask[], current: PbiState = 'approved') => 名前[pbiState({ current, tasks, sprints: スプリント一覧 })];

describe('PBIの状態はタスクから決まる', () => {
  it.each([
    { id: 'PBI-STATE-1 実タスクが0件なら新規', タスク: [], 期待する状態: '新規' },
    { id: 'PBI-STATE-2 タスク分解が未完了なら新規', タスク: [分解('未着手', 'S12'), 実タスク('完了', 'S12')], 期待する状態: '新規' },
    { id: 'PBI-STATE-3 タスク分解が完了していても、実タスクが0件なら新規', タスク: [分解('完了', 'S12')], 期待する状態: '新規' },
    {
      id: 'PBI-STATE-4 実タスクが全部完了なら完了(スプリントの外の完了したタスクがあっても)',
      タスク: [分解('完了', 'S11'), 実タスク('完了', 'S12'), 実タスク('完了', 'ルート')],
      期待する状態: '完了',
    },
    {
      id: 'PBI-STATE-5 実タスクが1件でもスプリントに入っていれば進行中(過去のスプリントを含む)',
      タスク: [実タスク('完了', 'S11'), 実タスク('未着手', 'ルート')],
      期待する状態: '進行中',
    },
    {
      id: 'PBI-STATE-6 実タスクがどれもスプリントに入っていなければ未着手',
      タスク: [実タスク('未着手', 'ルート'), 実タスク('完了', 'ルート')],
      期待する状態: '未着手',
    },
    {
      id: 'PBI-STATE-7 チームのスプリントでない Iteration に入ったタスクは、スプリントに入っていないとみなす',
      タスク: [実タスク('進行中', 'P\\他のチーム\\S12')],
      期待する状態: '未着手',
    },
    {
      id: 'PBI-STATE-8 日付の無いスプリントに入ったタスクも、スプリントに入っているとみなす',
      タスク: [実タスク('未着手', '未定')],
      期待する状態: '進行中',
    },
  ])('$id', ({ タスク, 期待する状態 }) => {
    // why: PBI の状態を人が付け忘れないよう、タスクを動かしたときにタスクから決めるため。判定は上の行から順に当てはめるので、各行は下の行の条件にも当たるデータで書く(データ設計書の「状態の決まり方」、計画 task-state の D5)
    expect(判定(タスク)).toBe(期待する状態);
  });

  it('PBI-STATE-9 取り下げたPBIはタスクの状態に関係なく取り下げ', () => {
    // why: やらないと決めたことは、タスクからは判断できないため
    expect(判定([実タスク('完了', 'S12')], 'removed')).toBe('取り下げ');
  });
});

const 開始日だけ = sprint('開始日だけ', '2026-11-20', null);
const スプリント = (tasks: ChildTask[]) => pbiIteration({ tasks, sprints: [S13, 未定, S11, S12, 開始日だけ], rootPath: ルート });

describe('PBIのスプリントはタスクから決まる', () => {
  it('PBI-ITERATION-1 タスクが入っているスプリントのうち、並びで一番後のスプリントにする', () => {
    // why: PBI が今どのスプリントで扱われているかを、DevOps の画面や AI からも分かるようにするため(データ設計書の「PBI のスプリント」)
    expect(スプリント([実タスク('完了', 'S11'), 実タスク('進行中', 'S12'), 実タスク('未着手', 'ルート')])).toBe('P\\S12');
  });

  it('PBI-ITERATION-2 タスク分解のタスクも数える', () => {
    // why: 計画で PBI をスプリントに入れたとき、タスク分解だけがスプリントに入ることがあるため
    expect(スプリント([分解('未着手', 'S13'), 実タスク('完了', 'S11')])).toBe('P\\S13');
  });

  it('PBI-ITERATION-3 日付の無いスプリントは、日付のあるスプリントより後とみなす', () => {
    // why: スプリントの一覧が日付の無いスプリントを最後に置くのと合わせるため。片方の日付だけのものも同じ扱いにし、それどうしは一覧で後のものを新しいとする(計画 task-state の D6)
    expect([
      スプリント([実タスク('完了', 'S13'), 実タスク('未着手', '未定')]),
      スプリント([実タスク('完了', '開始日だけ'), 実タスク('未着手', '未定')]),
    ]).toEqual(['P\\未定', 'P\\開始日だけ']);
  });

  it('PBI-ITERATION-4 どのタスクもスプリントに入っていなければルートにする', () => {
    // why: スプリントで扱っていない PBI は、バックログ(ルート)にあることにするため
    expect([スプリント([実タスク('未着手', 'ルート'), 実タスク('進行中', 'P\\他のチーム\\S12')]), スプリント([])]).toEqual([
      ルート,
      ルート,
    ]);
  });
});
