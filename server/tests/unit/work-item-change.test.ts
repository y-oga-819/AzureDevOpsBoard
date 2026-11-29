import { describe, expect, it } from 'vitest';
import { Task } from '../../src/domain/work-item/task.js';
import type { TaskDto } from '../../src/ports/types.js';

const 読んだタスク: TaskDto = {
  id: 133,
  rev: 8,
  title: 'ACSでアサーションを検証する',
  state: 'inProgress',
  assignedTo: { id: 'dev1', displayName: 'dev1' },
  iterationPath: 'スクラムアプリ\\スプリント 12',
  description: '署名検証はライブラリの設定で有効化する。',
  parentId: 121,
  predecessorIds: [132],
  tags: [],
  changedAt: '2026-11-27T01:00:00.000Z',
};

describe('保存するのは変えた項目だけ', () => {
  it('WORK-ITEM-CHANGE-1 何も変えていなければ変えた項目は無い', () => {
    // why: 変えていない項目まで送ると、その間に DevOps の画面や AI が変えた値を上書きするため(ADR-0009)
    const task = Task.fromDto(読んだタスク);
    expect(task.changedFields()).toEqual({});
  });

  it('WORK-ITEM-CHANGE-2 状態だけを変えたら状態だけが変えた項目になる', () => {
    // why: 違う項目どうしの同時更新を自動で解けるよう、送るのは変えた項目だけにするため(ADR-0009)
    const task = Task.fromDto(読んだタスク).changeState('done');
    expect(task.changedFields()).toEqual({ state: 'done' });
  });

  it('WORK-ITEM-CHANGE-3 変えて元の値に戻したら変えた項目は無い', () => {
    // why: 付けて外しただけの操作は、差し引きゼロとして送らないため(ADR-0009)
    const task = Task.fromDto(読んだタスク).changeState('done').changeState('inProgress');
    expect(task.changedFields()).toEqual({});
  });

  it('WORK-ITEM-CHANGE-4 項目を変えても読んだときの値は変わらない', () => {
    // why: 読んだときの値は、競合したときの 3 者比較(読んだ値・自分の値・最新の値)に使うため(ADR-0011)
    const 読んだまま = Task.fromDto(読んだタスク);
    const 変えた後 = 読んだまま.rename('ACSの署名を検証する');
    expect({ 読んだまま: 読んだまま.fields.title, 読んだ値: 変えた後.original.title, 今の値: 変えた後.fields.title }).toEqual({
      読んだまま: 'ACSでアサーションを検証する',
      読んだ値: 'ACSでアサーションを検証する',
      今の値: 'ACSの署名を検証する',
    });
  });

  it('WORK-ITEM-CHANGE-5 親を付けてスプリントに入れたら、親とスプリントだけが変えた項目になる', () => {
    // why: タスク置き場のタスクを PBI へ移すときに、他の人が変えたかもしれないタイトルや担当を上書きしないため(計画 task-parking)
    const 置き場のタスク = Task.fromDto({ ...読んだタスク, parentId: null, iterationPath: 'スクラムアプリ' });
    const task = 置き場のタスク.attachTo(125).moveToIteration('スクラムアプリ\\スプリント 12');
    expect(task.changedFields()).toEqual({ parentId: 125, iterationPath: 'スクラムアプリ\\スプリント 12' });
  });

  it('WORK-ITEM-CHANGE-6 取り下げたら、状態だけが変えた項目になる', () => {
    // why: 取り下げは DevOps の状態(Removed)だけを書き、他の項目は残して DevOps の画面で戻せるようにするため(計画 task-parking)
    const task = Task.fromDto(読んだタスク).remove();
    expect(task.changedFields()).toEqual({ state: 'removed' });
  });
});

describe('担当が自分か', () => {
  it('TASK-ASSIGNEE-1 担当の id が自分の id と同じなら自分の担当とみなし、表示名では比べない', () => {
    // why: DevOps では表示名が変わったり同姓同名がいたりするので、利用者を一意に表す値で比べるため(計画 task-assignee)
    const task = (assignedTo: TaskDto['assignedTo']) => Task.fromDto({ ...読んだタスク, assignedTo });
    const 自分 = { id: 'dev1', displayName: '開発 一郎' };
    expect({
      担当なし: task(null).isAssignedTo(自分),
      表示名が違う: task({ id: 'dev1', displayName: 'dev1' }).isAssignedTo(自分),
      idが違う: task({ id: 'dev9', displayName: '開発 一郎' }).isAssignedTo(自分),
    }).toEqual({ 担当なし: false, 表示名が違う: true, idが違う: false });
  });

  it('TASK-ASSIGNEE-2 担当が既に自分なら、自分にしても変えた項目は無い', () => {
    // why: 表示名の違いだけで担当を書き直し、DevOps に余計な保存をしないため(計画 task-assignee)
    const task = Task.fromDto(読んだタスク).assignToMe({ id: 'dev1', displayName: '開発 一郎' });
    expect(task.changedFields()).toEqual({});
  });
});
