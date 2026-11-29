import { describe, expect, it } from 'vitest';
import {
  planCards,
  planChange,
  plannableSprints,
  previousLeftover,
  tasksToPlan,
  teamTaskDrop,
} from '../../src/domain/sprint/sprint-plan.js';
import type { SprintDto, TaskFields } from '../../src/ports/types.js';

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
const S14 = sprint('S14', '2026-12-23', '2027-01-05');
const 未定 = sprint('未定', null, null);
const スプリント = [S11, S12, S13, S14, 未定];
type 場所 = Pick<TaskFields, 'state' | 'iterationPath'>;
const 未着手 = (iterationPath: string): 場所 => ({ state: 'todo', iterationPath });

describe('チェックの付け外しで、タスクをどうするか', () => {
  const 進行中 = (iterationPath: string): 場所 => ({ state: 'inProgress', iterationPath });
  const 完了: 場所 = { state: 'done', iterationPath: ルート };
  const 取り下げ: 場所 = { state: 'removed', iterationPath: ルート };
  it.each([
    {
      id: 'SPRINT-PLAN-1 スプリント未設定の未完了のタスクを入れると、そのスプリントに移す',
      場合: [
        [未着手(ルート), true],
        [進行中(ルート), true],
      ],
      結果: { kind: 'move', iterationPath: S13.path },
    },
    {
      id: 'SPRINT-PLAN-2 もうそのスプリントに入っているタスクを入れても、何も変えない',
      場合: [
        [未着手(S13.path), true],
        [進行中(S13.path), true],
      ],
      結果: { kind: 'unchanged' },
    },
    {
      id: 'SPRINT-PLAN-3 そのスプリントの未着手のタスクを外すと、スプリント未設定に戻す',
      場合: [[未着手(S13.path), false]],
      結果: { kind: 'move', iterationPath: ルート },
    },
    {
      id: 'SPRINT-PLAN-4 もうスプリント未設定のタスクを外しても、何も変えない',
      場合: [
        [未着手(ルート), false],
        [進行中(ルート), false],
      ],
      結果: { kind: 'unchanged' },
    },
    {
      id: 'SPRINT-PLAN-5 別のスプリントに入っているタスクは、入れることも外すこともしない',
      場合: [
        [未着手(S12.path), true],
        [未着手(S12.path), false],
      ],
      結果: { kind: 'otherSprint' },
    },
    {
      id: 'SPRINT-PLAN-6 完了したタスクは、入れることも外すこともしない',
      場合: [
        [完了, true],
        [{ ...完了, iterationPath: S13.path }, false],
      ],
      結果: { kind: 'done' },
    },
    {
      id: 'SPRINT-PLAN-7 無いタスクと取り下げたタスクは、見つからないとする',
      場合: [
        [取り下げ, true],
        [null, true],
      ],
      結果: { kind: 'notFound' },
    },
    { id: 'SPRINT-PLAN-13 そのスプリントの進行中のタスクは外さない', 場合: [[進行中(S13.path), false]], 結果: { kind: 'inProgress' } },
  ] as { id: string; 場合: [場所 | null, boolean][]; 結果: unknown }[])('$id', ({ 場合, 結果 }) => {
    // why: 画面で見たあとに他の人が別のスプリントへ動かしたタスクや、終わったタスクを、チェックの付け外しで黙って動かさないため。前のスプリントの残りを締めずに次へ移さない(計画 sprint-planning-tab の D2)。手を付けている作業をスプリントから黙って外さない(D17)
    for (const [最新, 入れる] of 場合) expect(planChange(最新, 入れる, S13.path, ルート)).toEqual(結果);
  });
});

describe('PBI を計画に落としたときに入れるタスク', () => {
  it('SPRINT-PLAN-8 PBI を落としたときに入れるのは、未完了でスプリント未設定の子タスクだけで、タスク分解も入れる', () => {
    // why: 画面イメージの「未完了でスプリント未設定のタスクが、チェック済みで入ります」。終わったタスクと、別のスプリントで進めているタスクは動かさない。タスク分解もスプリントでやる作業なので入れる(D13)
    const 子タスク = [
      { id: 1, ...未着手(ルート) },
      { id: 2, state: 'inProgress' as const, iterationPath: ルート },
      { id: 3, state: 'done' as const, iterationPath: ルート },
      { id: 4, ...未着手(S12.path) },
      { id: 5, ...未着手(S13.path) },
      { id: 6, ...未着手(ルート), tags: ['app-decompose'] },
    ];
    expect(tasksToPlan(子タスク, ルート).map((t) => t.id)).toEqual([1, 2, 6]);
  });
});

describe('チームタスクを計画に落としたときにどうするか', () => {
  const チームタスク = (fields: Partial<Pick<TaskFields, 'state' | 'iterationPath' | 'parentId'>>) => ({
    state: 'todo' as const,
    iterationPath: ルート,
    parentId: null,
    ...fields,
  });
  it('SPRINT-PLAN-9 チームタスクを落としたとき、スプリント未設定なら入れ、もう入っていれば何もせず、別のスプリントなら受けず、親があるか完了していれば受けない', () => {
    // why: 親の無いままスプリントに入れられるようにするため(#15 から移した「計画へドラッグ」)。別のスプリントのチームタスクは、締めずに黙って移さない(D3)。PBI のタスクになったものや終わったものは、チームタスクとして扱わない
    expect({
      未設定: teamTaskDrop(チームタスク({}), S13.path, ルート),
      もう入っている: teamTaskDrop(チームタスク({ iterationPath: S13.path }), S13.path, ルート),
      別のスプリント: teamTaskDrop(チームタスク({ iterationPath: S12.path }), S13.path, ルート),
      親がある: teamTaskDrop(チームタスク({ parentId: 124 }), S13.path, ルート),
      完了: teamTaskDrop(チームタスク({ state: 'done' }), S13.path, ルート),
      無い: teamTaskDrop(null, S13.path, ルート),
    }).toEqual({
      未設定: { kind: 'move', iterationPath: S13.path },
      もう入っている: { kind: 'unchanged' },
      別のスプリント: { kind: 'otherSprint' },
      親がある: { kind: 'notTeamTask' },
      完了: { kind: 'notTeamTask' },
      無い: { kind: 'notFound' },
    });
  });
});

describe('計画のペインのカード', () => {
  it('SPRINT-PLAN-10 カードは選んだスプリントにタスクがある PBI だけで、タスクはこのスプリントならチェック済み、未設定ならチェック無し、別のスプリントならその名前で、進行中なら進行中でチェックできず、完了は出さずに数える', () => {
    // why: 計画では「このスプリントに何が入っているか」と「まだ入れられるもの」を PBI ごとに見て決める(画面イメージのスプリント計画タブ)。別のスプリントのタスクと進行中のタスクは動かせないので、理由を見せてチェックさせない(D2、D17)
    const t = (id: number, parentId: number | null, state: TaskFields['state'], iterationPath: string) => ({
      id,
      title: `タスク${id}`,
      parentId,
      state,
      iterationPath,
    });
    const 結果 = planCards({
      pbis: [
        { id: 122, title: '一覧' },
        { id: 124, title: '詳細' },
        { id: 125, title: 'CSV' },
      ],
      tasks: [
        t(135, 122, 'done', S13.path),
        t(136, 122, 'todo', S13.path),
        t(137, 122, 'inProgress', S13.path),
        t(138, 122, 'todo', ルート),
        t(139, 122, 'todo', S12.path),
        t(150, 124, 'todo', ルート),
        t(160, 125, 'todo', S12.path),
      ],
      teamTasks: [t(170, null, 'todo', S13.path), t(171, null, 'todo', ルート), t(172, null, 'done', S13.path)],
      sprints: スプリント,
      rootPath: ルート,
      sprintPath: S13.path,
    });
    expect(結果).toEqual({
      cards: [
        {
          pbi: { id: 122, title: '一覧' },
          doneCount: 1,
          tasks: [
            { id: 136, title: 'タスク136', planned: true, locked: null },
            { id: 137, title: 'タスク137', planned: true, locked: '進行中' },
            { id: 138, title: 'タスク138', planned: false, locked: null },
            { id: 139, title: 'タスク139', planned: false, locked: 'S12' },
          ],
        },
      ],
      teamTasks: [{ id: 170, title: 'タスク170', planned: true, locked: null }],
    });
  });
});

describe('計画のペインで選べるスプリント', () => {
  it('SPRINT-PLAN-11 選べるスプリントは実施中とこれから始まるもので、終わったものと日付の無いものは選べない', () => {
    // why: 終わったスプリントへは計画しない。日付の無いスプリントは今か先かが分からない(D5)。今日が終了日のスプリントはまだ実施中
    const 選べる = (today: string) => plannableSprints(スプリント, today).map((p) => `${p.sprint.name}:${p.timing}`);
    expect({
      途中: 選べる('2026-11-27'),
      終了日: 選べる('2026-12-08'),
      合間なし: 選べる('2026-11-24'),
      全部の前: 選べる('2026-11-01'),
      全部の後: 選べる('2027-02-01'),
    }).toEqual({
      途中: ['S12:current', 'S13:next', 'S14:later'],
      終了日: ['S12:current', 'S13:next', 'S14:later'],
      合間なし: ['S11:current', 'S12:next', 'S13:later', 'S14:later'],
      全部の前: ['S11:next', 'S12:later', 'S13:later', 'S14:later'],
      全部の後: [],
    });
  });
});

describe('前のスプリントの残り', () => {
  it('SPRINT-PLAN-12 前のスプリントが終わっていて未完了のタスクが残っていれば、その名前と件数を返し、実施中か残りが無ければ返さない', () => {
    // why: 終わったスプリントの未完了のタスクは、締めてスプリントから外す前提(画面イメージの注意書き)。残っていれば計画の前に気づけるようにする。実施中なら残っているのが当たり前なので出さない(D4)
    const タスク = [
      未着手(S12.path),
      { state: 'inProgress' as const, iterationPath: S12.path },
      { state: 'done' as const, iterationPath: S12.path },
      未着手(S13.path),
    ];
    expect({
      終わって残りあり: previousLeftover(スプリント, S13.path, タスク, '2026-12-09'),
      実施中: previousLeftover(スプリント, S13.path, タスク, '2026-12-08'),
      残りなし: previousLeftover(
        スプリント,
        S14.path,
        [未着手(S12.path), { state: 'done' as const, iterationPath: S13.path }],
        '2026-12-23',
      ),
      直前なし: previousLeftover(スプリント, S11.path, タスク, '2026-11-11'),
    }).toEqual({
      終わって残りあり: { name: 'S12', openCount: 2 },
      実施中: null,
      残りなし: null,
      直前なし: null,
    });
  });
});
