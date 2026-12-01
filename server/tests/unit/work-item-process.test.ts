import { describe, expect, it } from 'vitest';
import {
  closedStateNames,
  pbiStateOf,
  readProcess,
  stateToWrite,
  taskStateOf,
  type StateChange,
  type StateWrite,
  type WorkItemProcess,
} from '../../src/ports/ado/work-item-process.js';
import type { PbiState, TaskState } from '../../src/ports/types.js';

/** DevOps の応答の形(チームのバックログ設定と、作業項目の種類の一覧) */
const 種類 = (name: string) => ({ name, url: `https://fake/_apis/wit/workItemTypes/${name}` });
/** Story より上のレベル。既定は、Epic を先に並べ、rank で Feature が下(Story に近い)と分かる形 */
const 標準の上のレベル: { types: string[]; rank?: number }[] = [
  { types: ['Epic'], rank: 3 },
  { types: ['Feature'], rank: 2 },
];
const バックログ設定 = (
  要求: string[],
  タスク: string[],
  並び順: unknown = 'Microsoft.VSTS.Common.StackRank',
  上のレベル: { types: string[]; rank?: number }[] = 標準の上のレベル,
) => ({
  requirementBacklog: { rank: 1, workItemTypes: 要求.map(種類), defaultWorkItemType: 種類(要求[0] ?? '') },
  taskBacklog: { rank: 0, workItemTypes: タスク.map(種類), defaultWorkItemType: 種類(タスク[0] ?? '') },
  portfolioBacklogs: 上のレベル.map((l) => ({ ...(l.rank === undefined ? {} : { rank: l.rank }), workItemTypes: l.types.map(種類) })),
  bugWorkItems: { workItemTypes: [種類('Bug')] },
  backlogFields: { typeFields: 並び順 === null ? {} : { Order: 並び順 } },
});
const 状態の一覧 = (states: [string, string][]) => states.map(([name, category]) => ({ name, color: '000000', category }));
const Agileの種類 = {
  value: [
    {
      name: 'User Story',
      states: 状態の一覧([
        ['New', 'Proposed'],
        ['Active', 'InProgress'],
        ['Resolved', 'Resolved'],
        ['Closed', 'Completed'],
        ['Removed', 'Removed'],
      ]),
    },
    // 継承プロセスで状態を足し、取り下げの無い種類
    {
      name: 'Ticket',
      states: 状態の一覧([
        ['Open', 'Proposed'],
        ['Working', 'InProgress'],
        ['Shipped', 'Completed'],
      ]),
    },
    {
      name: 'Task',
      states: 状態の一覧([
        ['New', 'Proposed'],
        ['Active', 'InProgress'],
        ['Closed', 'Completed'],
        ['Removed', 'Removed'],
      ]),
    },
    {
      name: 'Bug',
      states: 状態の一覧([
        ['New', 'Proposed'],
        ['Active', 'InProgress'],
        ['Resolved', 'Resolved'],
        ['Closed', 'Completed'],
      ]),
    },
  ],
};
const Scrumの種類 = {
  value: [
    {
      name: 'Product Backlog Item',
      states: 状態の一覧([
        ['New', 'Proposed'],
        ['Approved', 'Proposed'],
        ['Committed', 'InProgress'],
        ['Done', 'Completed'],
        ['Removed', 'Removed'],
      ]),
    },
    {
      name: 'Task',
      states: 状態の一覧([
        ['To Do', 'Proposed'],
        ['In Progress', 'InProgress'],
        ['Done', 'Completed'],
        ['Removed', 'Removed'],
      ]),
    },
  ],
};

const 読めた = (process: WorkItemProcess | null): WorkItemProcess => {
  if (process === null) throw new Error('設定を読めなかった');
  return process;
};
const Agile = 読めた(readProcess(バックログ設定(['User Story', 'Ticket', 'Bug'], ['Task', 'Bug']), Agileの種類));
const Scrum = 読めた(readProcess(バックログ設定(['Product Backlog Item'], ['Task'], 'Microsoft.VSTS.Common.BacklogPriority'), Scrumの種類));

describe('プロセスの設定の読み方', () => {
  it('WORK-ITEM-PROCESS-1 バックログ設定と種類の一覧から、PBI とタスクとして扱う種類、並び順のフィールド、種類ごとの状態を読み、Bug の分類の種類は除く', () => {
    // why: 本番(Agile、継承プロセスかもしれない)と試用環境(Scrum)の両方で、名前を固定せずに読み書きするため(ADR-0020)。Bug を PBI やタスクとして扱うかは決めていないので、今までどおり扱わない
    expect({
      pbiTypes: Agile.pbiTypes,
      taskTypes: Agile.taskTypes,
      orderField: Agile.orderField,
      storyStates: Agile.states.get('User Story')?.map((s) => s.name),
    }).toEqual({
      pbiTypes: ['User Story', 'Ticket'],
      taskTypes: ['Task'],
      orderField: 'Microsoft.VSTS.Common.StackRank',
      storyStates: ['New', 'Active', 'Resolved', 'Closed', 'Removed'],
    });
  });

  it('WORK-ITEM-PROCESS-2 PBI かタスクとして扱う種類が無いか、並び順のフィールドが無いかフィールド名の形でないか、状態の一覧が無ければ、設定を読めないとする', () => {
    // why: 並び順のフィールドは WIQL に入れるので形を確かめ、読めない設定で問い合わせて何も出ない画面にしないため(docs/design/security.md)
    const 表 = [
      { id: 'PBI として扱う種類が無い', 設定: バックログ設定(['Bug'], ['Task']), 種類の一覧: Agileの種類 },
      { id: 'タスクとして扱う種類が無い', 設定: バックログ設定(['User Story'], []), 種類の一覧: Agileの種類 },
      { id: '並び順のフィールドが無い', 設定: バックログ設定(['User Story'], ['Task'], null), 種類の一覧: Agileの種類 },
      {
        id: '並び順のフィールドがフィールド名の形でない',
        設定: バックログ設定(['User Story'], ['Task'], "X] , [Y'"),
        種類の一覧: Agileの種類,
      },
      {
        id: '扱う種類の状態の一覧が無い',
        設定: バックログ設定(['User Story'], ['Task']),
        種類の一覧: { value: [{ name: 'User Story' }, { name: 'Task' }] },
      },
      { id: '応答の形が違う', 設定: null, 種類の一覧: Agileの種類 },
    ];
    expect(表.map(({ id, 設定, 種類の一覧 }) => ({ id, 読めた: readProcess(設定, 種類の一覧) !== null }))).toEqual(
      表.map(({ id }) => ({ id, 読めた: false })),
    );
  });

  it('WORK-ITEM-PROCESS-8 作るときの種類は、バックログ設定の既定の種類で、既定が無いか扱う種類に無ければ扱う種類の 1 つ目にする', () => {
    // why: アプリで足したストーリーとタスクを、DevOps の画面でバックログから足したときと同じ種類で作るため(計画 devops-work-item-create の D2)
    const 既定を変える = (要求の既定: unknown, タスクの既定: unknown) => ({
      ...バックログ設定(['User Story', 'Ticket', 'Bug'], ['Task', 'Bug']),
      requirementBacklog: {
        rank: 1,
        workItemTypes: ['User Story', 'Ticket', 'Bug'].map(種類),
        ...(要求の既定 === undefined ? {} : { defaultWorkItemType: 要求の既定 }),
      },
      taskBacklog: {
        rank: 0,
        workItemTypes: ['Task', 'Bug'].map(種類),
        ...(タスクの既定 === undefined ? {} : { defaultWorkItemType: タスクの既定 }),
      },
    });
    const 表 = [
      { id: '既定が 2 つ目の種類', 設定: 既定を変える(種類('Ticket'), 種類('Task')) },
      { id: '既定が無い', 設定: 既定を変える(undefined, undefined) },
      { id: '既定が Bug の分類', 設定: 既定を変える(種類('Bug'), 種類('Bug')) },
      { id: '既定の形が違う', 設定: 既定を変える('Ticket', { name: 42 }) },
    ];
    expect(
      表.map(({ id, 設定 }) => {
        const process = 読めた(readProcess(設定, Agileの種類));
        return { id, pbi: process.defaultPbiType, task: process.defaultTaskType };
      }),
    ).toEqual([
      { id: '既定が 2 つ目の種類', pbi: 'Ticket', task: 'Task' },
      { id: '既定が無い', pbi: 'User Story', task: 'Task' },
      { id: '既定が Bug の分類', pbi: 'User Story', task: 'Task' },
      { id: '既定の形が違う', pbi: 'User Story', task: 'Task' },
    ]);
  });

  it('WORK-ITEM-PROCESS-7 Feature と Epic のレベルの種類は、Story より上のレベルを rank の順に並べた 1 つ目と 2 つ目から読み、rank が無ければ無いとする', () => {
    // why: 継承プロセスで Feature や Epic の名前を変えても読め、上のレベルが分からない設定でも、Feature を使わないスプリント画面などは読めるようにするため(ADR-0020、計画 devops-epic-feature-read の D2)
    const 表 = [
      { id: '標準(Epic が配列の先)', 上のレベル: 標準の上のレベル },
      {
        id: '名前を変え、3 つのレベルがある',
        上のレベル: [
          { types: ['Initiative'], rank: 4 },
          { types: ['Capability', 'Enabler'], rank: 2 },
          { types: ['Theme'], rank: 3 },
        ],
      },
      { id: 'rank が無い', 上のレベル: [{ types: ['Feature'] }, { types: ['Epic'] }] },
      { id: 'レベルが 1 つだけ', 上のレベル: [{ types: ['Feature'], rank: 2 }] },
    ];
    expect(
      表.map(({ id, 上のレベル }) => {
        const process = 読めた(readProcess(バックログ設定(['User Story'], ['Task'], undefined, 上のレベル), Agileの種類));
        return { id, featureTypes: process.featureTypes, epicTypes: process.epicTypes };
      }),
    ).toEqual([
      { id: '標準(Epic が配列の先)', featureTypes: ['Feature'], epicTypes: ['Epic'] },
      { id: '名前を変え、3 つのレベルがある', featureTypes: ['Capability', 'Enabler'], epicTypes: ['Theme'] },
      { id: 'rank が無い', featureTypes: [], epicTypes: [] },
      { id: 'レベルが 1 つだけ', featureTypes: ['Feature'], epicTypes: [] },
    ]);
  });
});

describe('状態の名前と分類の対応', () => {
  const タスクの名前: Record<TaskState, string> = { todo: '未着手', inProgress: '進行中', done: '完了', removed: '取り下げ' };
  const PBIの名前: Record<PbiState, string> = { new: '新規', approved: '未着手', committed: '進行中', done: '完了', removed: '取り下げ' };

  it('WORK-ITEM-PROCESS-3 状態の名前は、その種類の状態の分類で、タスクと PBI の状態として読み、一覧に無い名前は未着手か新規として読む', () => {
    // why: 名前でなく分類で対応させ、人が付けた Resolved も進行中として扱うため(ADR-0020)。PBI の新規と未着手は子タスクから計算するので、読むときは区別しない
    const 表 = [
      { id: 'Agile の New', process: Agile, 種類: 'User Story', 状態の名前: 'New', タスク: '未着手', PBI: '新規' },
      { id: 'Scrum の Approved', process: Scrum, 種類: 'Product Backlog Item', 状態の名前: 'Approved', タスク: '未着手', PBI: '新規' },
      { id: 'Agile の Active', process: Agile, 種類: 'User Story', 状態の名前: 'Active', タスク: '進行中', PBI: '進行中' },
      { id: 'Agile の Resolved', process: Agile, 種類: 'User Story', 状態の名前: 'Resolved', タスク: '進行中', PBI: '進行中' },
      { id: 'Agile の Closed', process: Agile, 種類: 'User Story', 状態の名前: 'Closed', タスク: '完了', PBI: '完了' },
      { id: 'Agile の Removed', process: Agile, 種類: 'User Story', 状態の名前: 'Removed', タスク: '取り下げ', PBI: '取り下げ' },
      { id: '継承プロセスで足した Working', process: Agile, 種類: 'Ticket', 状態の名前: 'Working', タスク: '進行中', PBI: '進行中' },
      { id: '一覧に無い名前', process: Agile, 種類: 'User Story', 状態の名前: 'Unknown', タスク: '未着手', PBI: '新規' },
      { id: '一覧に無い種類', process: Agile, 種類: 'Issue', 状態の名前: 'Closed', タスク: '未着手', PBI: '新規' },
    ];
    expect(
      表.map(({ id, process, 種類: type, 状態の名前 }) => ({
        id,
        タスク: タスクの名前[taskStateOf(process, type, 状態の名前)],
        PBI: PBIの名前[pbiStateOf(process, type, 状態の名前)],
      })),
    ).toEqual(表.map(({ id, タスク, PBI }) => ({ id, タスク, PBI })));
  });

  it('WORK-ITEM-PROCESS-4 状態を変える保存で、今と同じ分類なら状態を書かず、違えばその種類の状態の一覧で、その分類の最初の状態を書く', () => {
    // why: 人が DevOps で付けた同じ分類の状態(Scrum の New と Approved)をアプリが書き換えず、プロセスごとの名前を固定せずに書くため(ADR-0020)
    const 表: { id: string; process: WorkItemProcess; 種類: string; 変更: StateChange; 書く: string | null }[] = [
      {
        id: 'PBI の新規から未着手(同じ Proposed)',
        process: Scrum,
        種類: 'Product Backlog Item',
        変更: { level: 'pbi', from: 'new', to: 'approved' },
        書く: null,
      },
      {
        id: 'PBI の未着手から新規(同じ Proposed)',
        process: Agile,
        種類: 'User Story',
        変更: { level: 'pbi', from: 'approved', to: 'new' },
        書く: null,
      },
      {
        id: 'Scrum の PBI の新規から進行中',
        process: Scrum,
        種類: 'Product Backlog Item',
        変更: { level: 'pbi', from: 'new', to: 'committed' },
        書く: 'Committed',
      },
      {
        id: 'Scrum の PBI の完了から未着手(Proposed の最初)',
        process: Scrum,
        種類: 'Product Backlog Item',
        変更: { level: 'pbi', from: 'done', to: 'approved' },
        書く: 'New',
      },
      {
        id: 'Agile の PBI の進行中から完了',
        process: Agile,
        種類: 'User Story',
        変更: { level: 'pbi', from: 'committed', to: 'done' },
        書く: 'Closed',
      },
      {
        id: 'Agile の PBI の取り下げ',
        process: Agile,
        種類: 'User Story',
        変更: { level: 'pbi', from: 'new', to: 'removed' },
        書く: 'Removed',
      },
      {
        id: 'Scrum のタスクの未着手から進行中',
        process: Scrum,
        種類: 'Task',
        変更: { level: 'task', from: 'todo', to: 'inProgress' },
        書く: 'In Progress',
      },
      {
        id: 'Agile のタスクの進行中から完了',
        process: Agile,
        種類: 'Task',
        変更: { level: 'task', from: 'inProgress', to: 'done' },
        書く: 'Closed',
      },
      {
        id: 'Agile のタスクの完了から未着手',
        process: Agile,
        種類: 'Task',
        変更: { level: 'task', from: 'done', to: 'todo' },
        書く: 'New',
      },
    ];
    const 書く名前 = (result: StateWrite) => (result.kind === 'write' ? result.name : result.kind === 'skip' ? null : result.kind);
    expect(表.map(({ id, process, 種類: type, 変更 }) => ({ id, 書く: 書く名前(stateToWrite(process, type, 変更)) }))).toEqual(
      表.map(({ id, 書く }) => ({ id, 書く })),
    );
  });

  it('WORK-ITEM-PROCESS-5 書きたい分類の状態が無い種類なら、書けないとする', () => {
    // why: 分類に状態の無い種類で、別の分類の状態を書いて間違った状態にしないため(ADR-0020 の「結果」)
    expect(stateToWrite(Agile, 'Ticket', { level: 'pbi', from: 'committed', to: 'removed' })).toEqual({ kind: 'missing' });
  });

  it('WORK-ITEM-PROCESS-6 完了か取り下げを除く状態の名前は、そのレベルのすべての種類で完了か取り下げに入る名前だけを返す', () => {
    // why: 同じ名前が種類ごとに違う分類に入るとき、WIQL で除くと別の種類の進行中のものまで消えるため。除けなかった分は読んだ後に分類で除く
    const 混ざった = 読めた(
      readProcess(バックログ設定(['User Story', 'Ticket'], ['Task']), {
        value: [
          ...Agileの種類.value.filter((t) => t.name !== 'Ticket'),
          // Ticket では Closed が進行中
          {
            name: 'Ticket',
            states: 状態の一覧([
              ['Open', 'Proposed'],
              ['Closed', 'InProgress'],
              ['Shipped', 'Completed'],
            ]),
          },
        ],
      }),
    );
    expect({
      Agile: closedStateNames(Agile, Agile.taskTypes),
      混ざった: closedStateNames(混ざった, 混ざった.pbiTypes),
    }).toEqual({ Agile: ['Closed', 'Removed'], 混ざった: ['Removed', 'Shipped'] });
  });
});
