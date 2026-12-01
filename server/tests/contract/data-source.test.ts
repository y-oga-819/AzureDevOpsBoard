import { afterEach, describe, expect, it } from 'vitest';
import { must } from '../support/must.js';
import { Task } from '../../src/domain/work-item/task.js';
import type { DataSource } from '../../src/ports/data-source.js';
import { createAdoDataSource } from '../../src/ports/ado/ado-data-source.js';
import { createMemorySettingsStore } from '../../src/ports/mock/mock-connection.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import type { DataSourceSeed } from '../../src/ports/seed.js';
import { PROJECT, TEAM_A, connectionSeed, signedIn } from '../support/connection-seed.js';
import { FakeAz } from '../support/fake-az.js';
import type { FakeProcess } from '../support/fake-devops-board.js';
import { startFakeDevOps } from '../support/fake-devops.js';

/**
 * ポートの契約テスト(ADR-0011)。同じテストを、ポートのすべての実装に流す。
 * DevOps 版は、偽の DevOps サーバーに seed を入れ、接続設定でそのチームを選んだ状態で作る。
 * DevOps 版はまだ一部のメソッドしか作っていないので、作ったメソッドのテストだけを流す(計画 sprint-board の D11)。
 * メソッドを作るストーリーで、そのテストを readers の側へ移す。
 * テストは実装の詳細に触れず、ポートのメソッドの結果だけを見る。
 */
type CreateDataSource = (seed: DataSourceSeed, now: () => Date) => Promise<DataSource>;

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const mock: { name: string; create: CreateDataSource } = {
  name: 'モック版',
  create: async (seed, now) => createMockDataSource({ seed, now }),
};
/** DevOps 版。偽の DevOps サーバーのチームのプロセスを選ぶ(計画 devops-process-config) */
const devOps = (process: FakeProcess): { name: string; create: CreateDataSource } => ({
  name: `DevOps 版(${process})`,
  create: async (seed, now) => {
    // モック版と同じく、作った時刻を全部の作業項目の変わった時刻にする
    const at = now().toISOString();
    const changedAt = Object.fromEntries([...seed.tasks, ...seed.pbis].map((item) => [item.id, at]));
    const devops = await startFakeDevOps({ seed: connectionSeed(), board: { teamId: TEAM_A.id, data: seed, changedAt, now, process } });
    const az = new FakeAz();
    az.set('ok', [signedIn]);
    cleanups.push(
      () => devops.close(),
      () => az.restore(),
    );
    const settings = createMemorySettingsStore({ organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 });
    return createAdoDataSource({ settings, organizationBaseUrl: devops.organizationBaseUrl });
  },
});
/**
 * DevOps 版を作ったメソッド。モック版と DevOps 版に流す。DevOps 版は Scrum・Agile と、種類・状態・並び順のフィールドの名前を全部変えた
 * 独自のプロセスの 3 つに流し、名前を固定で持っていないことを確かめる(ADR-0020)
 */
const readers = [mock, devOps('scrum'), devOps('agile'), devOps('custom')];

const dev1 = { id: 'dev1', displayName: 'dev1' };
const dev2 = { id: 'dev2', displayName: 'dev2' };
const task = (id: number, parentId: number | null, iterationPath: string, state: 'todo' | 'inProgress' | 'done' = 'todo') => ({
  id,
  title: `タスク ${id}`,
  state,
  assignedTo: null,
  iterationPath,
  description: '',
  parentId,
  predecessorIds: [],
  tags: [],
});
const pbi = (id: number, state: 'new' | 'approved' | 'committed' | 'done' | 'removed', iterationPath: string) => ({
  id,
  title: `PBI ${id}`,
  state,
  iterationPath,
  description: '',
  acceptanceCriteria: '',
});

const S1_ID = 'a1a1a1a1-0000-4000-8000-000000000001';
const S2_ID = 'a1a1a1a1-0000-4000-8000-000000000002';
const SX_ID = 'a1a1a1a1-0000-4000-8000-00000000000f';

// 並び順を確かめるため、スプリントはわざと開始日の順にしない
const seed: DataSourceSeed = {
  me: dev1,
  members: [dev1, dev2],
  rootPath: 'P',
  sprints: [
    { id: S2_ID, name: 'S2', path: 'P\\S2', startDate: '2026-11-25', finishDate: '2026-12-08' },
    { id: SX_ID, name: '未定', path: 'P\\未定', startDate: null, finishDate: null },
    { id: S1_ID, name: 'S1', path: 'P\\S1', startDate: '2026-11-11', finishDate: '2026-11-24' },
  ],
  workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
  teamDaysOff: [{ sprintId: S2_ID, daysOff: [{ start: '2026-11-26', end: '2026-11-26' }] }],
  pbis: [
    pbi(201, 'committed', 'P\\S2'),
    pbi(202, 'done', 'P\\S1'),
    pbi(203, 'removed', 'P'),
    pbi(204, 'new', 'P'),
    pbi(205, 'approved', 'P'),
  ],
  tasks: [
    task(301, 201, 'P\\S2'),
    task(302, 201, 'P\\S2', 'done'),
    task(303, null, 'P\\S2'),
    task(304, null, 'P'),
    task(305, 204, 'P'),
    task(306, 202, 'P\\S1', 'done'),
  ],
};

const T1 = new Date('2026-11-27T01:00:00.000Z');
const T2 = new Date('2026-11-27T02:00:00.000Z');
const ids = (items: readonly { id: number }[]) => items.map((i) => i.id).sort((a, b) => a - b);

// 仕様一覧で describe の名前が読めるよう、名前は文字列のまま書く。実装の名前は mock と devOps の name で区別する
for (const { create } of readers) {
  describe('ポートの読み取り', () => {
    it('PORT-CONTRACT-1 スプリントの一覧は開始日の順で、日付の無いスプリントも含む', async () => {
      // why: 今日を含むスプリントと次のスプリントを選ぶには開始日の順が要り、日付の無いスプリントは空の状態の文言を出すのに要るため
      const ds = await create(seed, () => T1);
      const { rootPath, sprints } = await ds.query.listSprints();
      expect({ rootPath, names: sprints.map((s) => s.name) }).toEqual({ rootPath: 'P', names: ['S1', 'S2', '未定'] });
    });

    it('PORT-CONTRACT-2 スプリントの作業項目は、そのスプリントのタスクと親の PBI を返し、親の無いタスクも含む', async () => {
      // why: スプリント画面は PBI ごとのレーンと、親の無いチームタスクのレーンを出すため
      const ds = await create(seed, () => T1);
      const { tasks, parents } = await ds.query.listSprintWorkItems('P\\S2');
      expect({ tasks: ids(tasks), parents: ids(parents) }).toEqual({ tasks: [301, 302, 303], parents: [201] });
    });

    it('PORT-CONTRACT-6 自分とチームのメンバーを返す', async () => {
      // why: 担当を自分にする操作と、人で絞り込むチップに要るため
      const ds = await create(seed, () => T1);
      expect({ me: await ds.query.whoAmI(), members: await ds.query.listTeamMembers() }).toEqual({ me: dev1, members: [dev1, dev2] });
    });
    it('PORT-CONTRACT-17 スプリントの作業項目は、親の PBI をバックログの順に、タスクをタスクの順に返す', async () => {
      // why: スプリント画面は、レーンをバックログの優先順に、カードをチームが並べたタスクの順に出すため
      const 順番 = {
        ...seed,
        pbis: [pbi(212, 'committed', 'P\\S9'), pbi(211, 'committed', 'P\\S9')],
        tasks: [task(402, 211, 'P\\S9'), task(401, 212, 'P\\S9'), task(403, 211, 'P\\S9')],
      };
      const ds = await create(順番, () => T1);
      const { tasks, parents } = await ds.query.listSprintWorkItems('P\\S9');
      expect({ tasks: tasks.map((t) => t.id), parents: parents.map((p) => p.id) }).toEqual({ tasks: [402, 401, 403], parents: [212, 211] });
    });

    it('PORT-CONTRACT-18 チームの稼働日と、そのスプリントの期間のチームの休みを返す', async () => {
      // why: スプリントの営業日を、DevOps のチームの設定と同じに数えるため(計画 sprint-board の D1)
      const ds = await create(seed, () => T1);
      expect({ s2: await ds.query.getTeamCalendar(S2_ID), s1: await ds.query.getTeamCalendar(S1_ID) }).toEqual({
        s2: {
          workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
          daysOff: [{ start: '2026-11-26', end: '2026-11-26' }],
        },
        s1: { workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'], daysOff: [] },
      });
    });

    it('PORT-CONTRACT-3 バックログは、完了と取り下げを除いた PBI を優先順に、子タスクと一緒に返す', async () => {
      // why: バックログ画面は、これからやる PBI だけを優先順に並べ、展開するとタスクを出すため
      const ds = await create(seed, () => T1);
      const { pbis, tasks } = await ds.query.listBacklog();
      expect({ pbis: pbis.map((p) => p.id), tasks: ids(tasks) }).toEqual({ pbis: [201, 204, 205], tasks: [301, 302, 305] });
    });

    it('PORT-CONTRACT-4 バックログは、親が無い未完了のタスクを、スプリントの有無を問わずチームタスクとして返す', async () => {
      // why: プロダクトバックログに無い作業がスプリントにあることを、バックログ画面で見えるようにするため(2026-11-29 Yuki)
      const ds = await create(seed, () => T1);
      const { teamTasks } = await ds.query.listBacklog();
      expect(ids(teamTasks)).toEqual([303, 304]);
    });

    it('PORT-CONTRACT-20 PBI の子タスクを、スプリントの内と外の両方から返す', async () => {
      // why: PBI の状態は、スプリントの外(バックログ)に残った子タスクも見て決めるため(計画 task-state)
      const 内と外 = { ...seed, tasks: [...seed.tasks, task(307, 201, 'P')] };
      const ds = await create(内と外, () => T1);
      expect({ 201: ids(await ds.query.listChildTasks(201)), 205: ids(await ds.query.listChildTasks(205)) }).toEqual({
        201: [301, 302, 307],
        205: [],
      });
    });

    it('PORT-CONTRACT-30 取り下げたタスクは、バックログの子タスクにも、チームタスクにも、PBI の子タスクにも含めない', async () => {
      // why: やらないと決めたタスクを、一覧にも PBI の状態の計算にも入れないため(計画 backlog-list)
      const 取り下げ = {
        ...seed,
        tasks: [
          ...seed.tasks,
          { ...task(308, 201, 'P'), state: 'removed' as const },
          { ...task(309, null, 'P'), state: 'removed' as const },
        ],
      };
      const ds = await create(取り下げ, () => T1);
      const { tasks, teamTasks } = await ds.query.listBacklog();
      expect({ tasks: ids(tasks), teamTasks: ids(teamTasks), children: ids(await ds.query.listChildTasks(201)) }).toEqual({
        tasks: [301, 302, 305],
        teamTasks: [303, 304],
        children: [301, 302],
      });
    });

    it('PORT-CONTRACT-31 バックログの子タスクと PBI の子タスクは、タスクの順に返す', async () => {
      // why: 開いた中のタスクを、チームがタスクボードで並べた順に出すため(計画 devops-backlog-read の D5)
      const 順番 = { ...seed, pbis: [pbi(211, 'new', 'P')], tasks: [task(402, 211, 'P'), task(401, 211, 'P\\S2'), task(403, 211, 'P')] };
      const ds = await create(順番, () => T1);
      const { tasks } = await ds.query.listBacklog();
      expect({ backlog: tasks.map((t) => t.id), children: (await ds.query.listChildTasks(211)).map((t) => t.id) }).toEqual({
        backlog: [402, 401, 403],
        children: [402, 401, 403],
      });
    });

    it('PORT-CONTRACT-32 変わった作業項目は、変わった時刻ちょうどを指定すると返さず、その 1 ミリ秒前を指定するとタスクと PBI を返す', async () => {
      // why: 取り込みは起点の 1 ミリ秒前より後を問い合わせ、起点の時刻ちょうどの変更を取りこぼさないことに頼るため(計画 external-changes-sync の D4、devops-changed-since の D2)
      const 一件ずつ = { ...seed, pbis: [pbi(201, 'committed', 'P\\S2')], tasks: [task(301, 201, 'P\\S2')] };
      const ds = await create(一件ずつ, () => T1);
      const ちょうど = await ds.query.listChangedSince(T1);
      const 前 = await ds.query.listChangedSince(new Date(T1.getTime() - 1));
      expect({
        ちょうど: { tasks: ids(ちょうど.tasks), pbis: ids(ちょうど.pbis) },
        前: { tasks: ids(前.tasks), pbis: ids(前.pbis) },
      }).toEqual({ ちょうど: { tasks: [], pbis: [] }, 前: { tasks: [301], pbis: [201] } });
    });

    it('PORT-CONTRACT-33 取り下げたタスクも、変わった作業項目に返す', async () => {
      // why: 他の人がタスクを取り下げたら、画面から消すために読み直す必要があるため(計画 devops-changed-since の D4)
      const 取り下げ = { ...seed, pbis: [], tasks: [{ ...task(307, null, 'P'), state: 'removed' as const }] };
      const ds = await create(取り下げ, () => T1);
      const changed = await ds.query.listChangedSince(new Date(T1.getTime() - 1));
      expect(changed.tasks.map((t) => [t.id, t.state])).toEqual([[307, 'removed']]);
    });
  });
}

for (const { create } of readers) {
  describe('タスクと PBI の 1 件の読み取り', () => {
    it('PORT-CONTRACT-21 タスク 1 件と、その親の PBI を返す', async () => {
      // why: タスク詳細は、タスクと親 PBI の題名だけを出すので、スプリント全体を読まずに済ませるため(計画 task-assignee)
      const ds = await create(seed, () => T1);
      const found = await ds.query.getTask(301);
      expect({ task: found?.task.id, title: found?.task.title, parent: found?.parent?.id }).toEqual({
        task: 301,
        title: 'タスク 301',
        parent: 201,
      });
    });

    it('PORT-CONTRACT-22 親の無いタスクと、親の PBI が無いタスクは、親を null で返す', async () => {
      // why: チームタスクと、親の PBI が DevOps で消されたタスクも、詳細を開けるようにするため(計画 task-assignee)
      const ds = await create({ ...seed, tasks: [...seed.tasks, task(307, 999, 'P')] }, () => T1);
      const 親なし = await ds.query.getTask(304);
      const 消えた = await ds.query.getTask(307);
      expect({ 親なし: 親なし?.parent, 消えた: 消えた?.parent, 親の番号: 消えた?.task.parentId }).toEqual({
        親なし: null,
        消えた: null,
        親の番号: 999,
      });
    });

    it('PORT-CONTRACT-23 タスクが無ければ null を返す', async () => {
      // why: DevOps で消されたタスクの詳細を開いたときに、無いと知らせるため
      const ds = await create(seed, () => T1);
      expect(await ds.query.getTask(9999)).toBeNull();
    });

    it('PORT-CONTRACT-26 書く側でタスクを読むと、取り下げたタスクも返し、タスク 1 件の読み取りは取り下げたタスクに null を返す', async () => {
      // why: 取り下げたタスクは詳細に出さないが、保存の前に取り下げたかを確かめるには書く側で読める必要があるため(計画 task-parking)
      const 取り下げた = { ...task(308, 201, 'P\\S2'), state: 'removed' as const };
      const ds = await create({ ...seed, tasks: [...seed.tasks, 取り下げた] }, () => T1);
      expect({ 書く側: (await ds.tasks.get(308))?.fields.state, 読み取り: await ds.query.getTask(308) }).toEqual({
        書く側: 'removed',
        読み取り: null,
      });
    });

    it('PORT-CONTRACT-27 書く側でタスクと PBI を読むと、rev と項目を返し、無ければ null を返す', async () => {
      // why: 保存は読んだときの rev と項目の差分で送り、競合のときは読み直した最新の値と比べるため(ADR-0009)
      const ds = await create(seed, () => T1);
      const t301 = await ds.tasks.get(301);
      const p201 = await ds.pbis.get(201);
      expect({
        タスク: { rev: typeof t301?.rev === 'number' && t301.rev > 0, title: t301?.fields.title, parentId: t301?.fields.parentId },
        PBI: { rev: typeof p201?.rev === 'number' && p201.rev > 0, title: p201?.fields.title, state: p201?.fields.state },
        無いタスク: await ds.tasks.get(9999),
        無いPBI: await ds.pbis.get(9999),
      }).toEqual({
        タスク: { rev: true, title: 'タスク 301', parentId: 201 },
        PBI: { rev: true, title: 'PBI 201', state: 'committed' },
        無いタスク: null,
        無いPBI: null,
      });
    });

    it('PORT-CONTRACT-28 タスクの番号で PBI を、PBI の番号でタスクを読むと、null を返す', async () => {
      // why: 番号を取り違えたまま集約を作ると、PBI にタスクの項目を保存して壊すため
      const ds = await create(seed, () => T1);
      expect({ PBIとして: await ds.pbis.get(301), タスクとして: await ds.tasks.get(201), 詳細: await ds.query.getTask(201) }).toEqual({
        PBIとして: null,
        タスクとして: null,
        詳細: null,
      });
    });

    it('PORT-CONTRACT-70 番号で指したタスクを指定の順に返し、無い・取り下げ・タスクでない番号は飛ばす', async () => {
      // why: 着手可能か依存待ちかを、スプリントの外や別のストーリーにある依存の先の状態からも決めるため。もう終わらない依存の先は待たない(計画 task-dependency の D1、Q2)
      const 取り下げた = { ...task(308, 201, 'P\\S2'), state: 'removed' as const };
      const ds = await create({ ...seed, tasks: [...seed.tasks, 取り下げた] }, () => T1);
      const tasks = await ds.query.listTasks([306, 9999, 304, 308, 201, 301]);
      expect(tasks.map((t) => ({ id: t.id, title: t.title, state: t.state, predecessorIds: t.predecessorIds }))).toEqual([
        { id: 306, title: 'タスク 306', state: 'done', predecessorIds: [] },
        { id: 304, title: 'タスク 304', state: 'todo', predecessorIds: [] },
        { id: 301, title: 'タスク 301', state: 'todo', predecessorIds: [] },
      ]);
    });
  });
}

for (const { create } of readers) {
  describe('ポートの読み取り', () => {
    it('PORT-CONTRACT-25 保存したタスクを読むと、最後に変えた人として自分を返す', async () => {
      // why: タスク詳細の「外部で更新」で、誰が変えたかを出し、自分の変更では知らせないようにするため(計画 external-change-notice)
      const ds = await create(seed, () => T1);
      await ds.tasks.save(must(await ds.tasks.get(301)).changeState('inProgress'));
      const found = await ds.query.getTask(301);
      expect(found?.changedBy).toEqual(await ds.query.whoAmI());
    });

    it('PORT-CONTRACT-5 変わった作業項目は、指定した時刻より後に変わったものだけを返し、同じ時刻のものは含めない', async () => {
      // why: 30 秒ごとの取り込みで、前回取り込んだ時刻のものをもう一度取り込まないため
      let now = T1;
      const ds = await create(seed, () => now);
      now = T2;
      const t301 = must(await ds.tasks.get(301));
      await ds.tasks.save(t301.changeState('inProgress'));
      const T1より後 = await ds.query.listChangedSince(T1);
      const T2より後 = await ds.query.listChangedSince(T2);
      expect({ T1より後: ids(T1より後.tasks), T2より後: ids(T2より後.tasks) }).toEqual({ T1より後: [301], T2より後: [] });
    });
  });

  describe('ポートの書き込み', () => {
    it('PORT-CONTRACT-7 読んだ rev で保存すると、変えた項目だけが変わり rev が増える', async () => {
      // why: 変えた項目だけを rev 付きで送るのが、他人の変更を上書きしない前提のため(ADR-0009)
      const ds = await create(seed, () => T1);
      const 読んだ = must(await ds.tasks.get(301));
      const result = await ds.tasks.save(読んだ.changeState('inProgress'));
      const 最新 = must(await ds.tasks.get(301));
      expect({ kind: result.kind, 増えた: 最新.rev > 読んだ.rev, state: 最新.fields.state, title: 最新.fields.title }).toEqual({
        kind: 'saved',
        増えた: true,
        state: 'inProgress',
        title: 'タスク 301',
      });
    });

    it('PORT-CONTRACT-8 古い rev で保存すると、競合と最新の値を返し、何も変えない', async () => {
      // why: 読んでから書くまでに DevOps の画面や AI が変えていたら、黙って上書きせずに読み直すため(ADR-0009)
      const ds = await create(seed, () => T1);
      const 先 = must(await ds.tasks.get(301));
      const 後 = must(await ds.tasks.get(301));
      await ds.tasks.save(先.rename('先に変えた題名'));
      const result = await ds.tasks.save(後.changeState('done'));
      const 最新 = must(await ds.tasks.get(301));
      expect({
        kind: result.kind,
        latestTitle: result.kind === 'conflict' ? result.latest.fields.title : null,
        state: 最新.fields.state,
      }).toEqual({ kind: 'conflict', latestTitle: '先に変えた題名', state: 'todo' });
    });

    it('PORT-CONTRACT-9 無い作業項目を保存すると、見つからないを返す', async () => {
      // why: DevOps の画面で消された作業項目を保存しようとしたことを、利用者に伝えるため
      const ds = await create(seed, () => T1);
      const 無い = Task.fromDto({ ...task(999, null, 'P'), rev: 1, changedAt: T1.toISOString() });
      expect((await ds.tasks.save(無い.rename('題名'))).kind).toBe('notFound');
    });

    it('PORT-CONTRACT-34 PBI を読んだ rev で保存すると、変えた項目だけが変わり、古い rev で保存すると競合と最新の値を返す', async () => {
      // why: PBI の詳細の保存と、タスクから計算した状態の書き戻しで、DevOps の画面や AI の変更を黙って上書きしないため(ADR-0009)
      const ds = await create(seed, () => T1);
      const 読んだ = must(await ds.pbis.get(205));
      const 古い = must(await ds.pbis.get(205));
      const saved = await ds.pbis.save(読んだ.rename('新しい題名').remove());
      const conflict = await ds.pbis.save(古い.editDescription('古い説明'));
      const 最新 = must(await ds.pbis.get(205));
      expect({
        saved: saved.kind,
        増えた: 最新.rev > 読んだ.rev,
        fields: 最新.fields,
        conflict: conflict.kind === 'conflict' ? conflict.latest.fields.title : conflict.kind,
      }).toEqual({
        saved: 'saved',
        増えた: true,
        fields: { title: '新しい題名', state: 'removed', iterationPath: 'P', description: '', acceptanceCriteria: '' },
        conflict: '新しい題名',
      });
    });

    it('PORT-CONTRACT-35 担当を自分にして保存すると自分が担当になり、外して保存すると担当がいなくなる', async () => {
      // why: デイリースクラムで「自分がやる」「手放す」を DevOps の担当に残すため。担当は自分にするか外すかだけ(ADR-0011)
      const ds = await create(seed, () => T1);
      const me = await ds.query.whoAmI();
      const 自分に = await ds.tasks.save(must(await ds.tasks.get(301)).assignToMe(me));
      const 自分が担当 = must(await ds.tasks.get(301)).fields.assignedTo?.id;
      const 外す = await ds.tasks.save(must(await ds.tasks.get(301)).unassign());
      expect({ 自分に: 自分に.kind, 自分が担当, 外す: 外す.kind, 外した後: must(await ds.tasks.get(301)).fields.assignedTo }).toEqual({
        自分に: 'saved',
        自分が担当: me.id,
        外す: 'saved',
        外した後: null,
      });
    });

    it('PORT-CONTRACT-36 タスクのタイトル・状態・スプリント・改行のあるメモと、取り下げを保存すると、読み直したときに同じ値を返す', async () => {
      // why: 保存した値を読み直して同じに見えないと、次の保存の 3 者比較で自分の変更を他の人の変更と取り違えるため(ADR-0009)
      const ds = await create(seed, () => T1);
      const メモ = '1行目\n\n<3行目> & "4行目"\n  字下げ';
      const 変えた = must(await ds.tasks.get(301))
        .rename('新しい題名')
        .changeState('inProgress')
        .moveToIteration('P\\S1')
        .editMemo(メモ);
      await ds.tasks.save(変えた);
      await ds.tasks.save(must(await ds.tasks.get(304)).remove());
      const t301 = must(await ds.tasks.get(301)).fields;
      expect({
        title: t301.title,
        state: t301.state,
        iterationPath: t301.iterationPath,
        description: t301.description,
        取り下げ: must(await ds.tasks.get(304)).fields.state,
      }).toEqual({ title: '新しい題名', state: 'inProgress', iterationPath: 'P\\S1', description: メモ, 取り下げ: 'removed' });
    });

    it('PORT-CONTRACT-37 保存したタスクは、保存の結果と同じ rev で、変わった作業項目に出る', async () => {
      // why: 取り込みで自分の変更を見分けるのに、保存の結果の rev と、変わった作業項目に出る rev が同じであることを使うため(計画 external-changes-sync の D2)
      let now = T1;
      const ds = await create(seed, () => now);
      now = T2;
      const saved = await ds.tasks.save(must(await ds.tasks.get(301)).changeState('inProgress'));
      const changed = await ds.query.listChangedSince(T1);
      expect(changed.tasks.find((t) => t.id === 301)?.rev).toBe(saved.kind === 'saved' ? saved.value.rev : null);
    });

    it('PORT-CONTRACT-38 PBI の改行のある説明と完了条件、状態とスプリントを保存すると、読み直したときに同じ値を返す', async () => {
      // why: PBI の詳細で書いた説明と完了条件を、読み直しても同じ値で見せ、3 者比較で取り違えないため(ADR-0009)
      // 状態は、DevOps 版では新規と未着手を同じ分類として読む(ADR-0020)ので、読み直して区別できる進行中で確かめる
      const ds = await create(seed, () => T1);
      const 変えた = must(await ds.pbis.get(204))
        .editDescription('説明の1行目\n説明の2行目')
        .editAcceptanceCriteria('- 条件 1\n- 条件 2 & <注意>')
        .applyComputed({ state: 'committed', iterationPath: 'P\\S2' });
      await ds.pbis.save(変えた);
      expect(must(await ds.pbis.get(204)).fields).toEqual({
        title: 'PBI 204',
        state: 'committed',
        iterationPath: 'P\\S2',
        description: '説明の1行目\n説明の2行目',
        acceptanceCriteria: '- 条件 1\n- 条件 2 & <注意>',
      });
    });

    it('PORT-CONTRACT-75 依存の先を足して保存すると、読み直したときにその依存の先があり、外して保存すると無くなる', async () => {
      // why: タスク詳細で足した依存がカンバンの「依存待ち」に効き、外した依存が効かなくなるよう、DevOps でも同じ依存が残るようにするため(計画 task-dependency、devops-task-dependency)
      const ds = await create(seed, () => T1);
      const 足した = await ds.tasks.save(must(await ds.tasks.get(301)).dependOn(303));
      const 足した後 = must(await ds.tasks.get(301)).fields.predecessorIds;
      const 外した = await ds.tasks.save(must(await ds.tasks.get(301)).removeDependency(303));
      expect({
        足した: 足した.kind,
        足した後,
        外した: 外した.kind,
        外した後: must(await ds.tasks.get(301)).fields.predecessorIds,
        依存の先の一覧: (await ds.query.listTasks([301])).map((t) => t.predecessorIds),
      }).toEqual({ 足した: 'saved', 足した後: [303], 外した: 'saved', 外した後: [], 依存の先の一覧: [[]] });
    });
  });

  describe('作業項目の作成と親の付け替え', () => {
    it('PORT-CONTRACT-24 保存した作業項目と作った作業項目は、保存の結果と同じ rev で、変わった作業項目に出る', async () => {
      // why: 取り込みで自分の変更を見分けるのに、保存の結果の rev と、変わった作業項目に出る rev が同じであることを使うため(計画 external-changes-sync の D2)
      let now = T1;
      const ds = await create(seed, () => now);
      now = T2;
      const saved = await ds.tasks.save(must(await ds.tasks.get(301)).changeState('inProgress'));
      const created = await ds.tasks.create({ title: '新しいタスク', parentId: null, iterationPath: 'P' });
      const changed = await ds.query.listChangedSince(T1);
      const revOf = (id: number) => changed.tasks.find((t) => t.id === id)?.rev;
      expect({ 保存: revOf(301), 作成: revOf(created.id) }).toEqual({
        保存: saved.kind === 'saved' ? saved.value.rev : null,
        作成: created.rev,
      });
    });

    it('PORT-CONTRACT-11 タスクを作ると新しい ID で作られ、指定した親とスプリントの一覧に出る', async () => {
      // why: 一覧で足したタスクが、そのままスプリント画面とバックログに出るようにするため
      const ds = await create(seed, () => T1);
      const created = await ds.tasks.create({ title: '新しいタスク', parentId: 201, iterationPath: 'P\\S2' });
      const { tasks } = await ds.query.listSprintWorkItems('P\\S2');
      expect({
        新しい: !seed.tasks.some((t) => t.id === created.id),
        一覧にある: ids(tasks).includes(created.id),
        parentId: created.fields.parentId,
      }).toEqual({
        新しい: true,
        一覧にある: true,
        parentId: 201,
      });
    });

    it('PORT-CONTRACT-55 ストーリーを作ると、新規の状態で親もスプリントも無いまま、バックログの最後に出る(Feature なしを明示して作る)', async () => {
      // why: バックログで足したストーリーを、まだ計画していないストーリーとして一覧の最後に出し、そこから並べ替えや計画に進めるため(計画 pbi-detail の Q3)
      const ds = await create(seed, () => T1);
      const created = await ds.pbis.create({ title: '新しいストーリー', featureId: null });
      const { pbis } = await ds.query.listBacklog();
      expect({
        新しい: !seed.pbis.some((p) => p.id === created.id),
        fields: created.fields,
        featureId: created.featureId,
        読み直し: must(await ds.pbis.get(created.id)).fields,
        バックログの最後: pbis.at(-1)?.id === created.id,
      }).toEqual({
        新しい: true,
        fields: { title: '新しいストーリー', state: 'new', iterationPath: 'P', description: '', acceptanceCriteria: '' },
        featureId: null,
        読み直し: { title: '新しいストーリー', state: 'new', iterationPath: 'P', description: '', acceptanceCriteria: '' },
        バックログの最後: true,
      });
    });

    it('PORT-CONTRACT-56 タグを付けてタスクを作ると、読み直したときに同じタグと、未着手・未割当を返す', async () => {
      // why: 「タスク分解」の自動作成はタグで見分けるので、作ったタスクのタグが読み直しても残っている必要があるため(計画 decompose-task)
      const ds = await create(seed, () => T1);
      const created = await ds.tasks.create({ title: 'タスク分解', parentId: 204, iterationPath: 'P\\S2', tags: ['app-decompose'] });
      const 読み直し = must(await ds.tasks.get(created.id)).fields;
      expect({ tags: 読み直し.tags, state: 読み直し.state, assignedTo: 読み直し.assignedTo, parentId: 読み直し.parentId }).toEqual({
        tags: ['app-decompose'],
        state: 'todo',
        assignedTo: null,
        parentId: 204,
      });
    });

    it('PORT-CONTRACT-57 チームタスクに親を付けて保存すると、その PBI の子タスクとして読め、チームタスクから消える', async () => {
      // why: バックログでチームタスクをストーリーに移したら、DevOps でもそのストーリーの子になり、ストーリーの状態の計算に入るようにするため(計画 task-parking)
      const ds = await create(seed, () => T1);
      const 読んだ = must(await ds.tasks.get(304));
      const result = await ds.tasks.save(読んだ.attachTo(204));
      const { teamTasks } = await ds.query.listBacklog();
      expect({
        // 保存の結果の rev は、自分の保存を数えないために使う(計画 external-changes-sync の D2)
        result: result.kind === 'saved' ? [result.value.fields.parentId, result.value.rev > 読んだ.rev] : result.kind,
        子タスク: ids(await ds.query.listChildTasks(204)),
        親: (await ds.query.getTask(304))?.parent?.id,
        チームタスク: ids(teamTasks).includes(304),
      }).toEqual({ result: [204, true], 子タスク: [304, 305], 親: 204, チームタスク: false });
    });

    it('PORT-CONTRACT-58 親のあるタスクを別の PBI に付け替えると、新しい PBI の子タスクにだけ出て、前の PBI の子タスクから消える', async () => {
      // why: DevOps は親を 1 つしか持てないので、付け替えで前の親のリンクが残ると、2 つのストーリーの状態の計算に同じタスクが入るか、保存できなくなるため
      const ds = await create(seed, () => T1);
      const result = await ds.tasks.save(must(await ds.tasks.get(305)).attachTo(201));
      expect({
        result: result.kind,
        新しい親: ids(await ds.query.listChildTasks(201)),
        前の親: ids(await ds.query.listChildTasks(204)),
        親: must(await ds.tasks.get(305)).fields.parentId,
      }).toEqual({ result: 'saved', 新しい親: [301, 302, 305], 前の親: [], 親: 201 });
    });

    it('PORT-CONTRACT-71 親のあるタスクの親を外して保存すると、どの PBI の子タスクにも出ず、チームタスクに出る', async () => {
      // why: ストーリーの作業ではなかったタスクの親を外したら、DevOps でも親のリンクが外れ、前のストーリーの状態の計算から抜けてチームタスクとして残るようにするため(計画 task-move、devops-task-detach)
      const ds = await create(seed, () => T1);
      const result = await ds.tasks.save(must(await ds.tasks.get(305)).detach());
      const { teamTasks } = await ds.query.listBacklog();
      expect({
        result: result.kind === 'saved' ? result.value.fields.parentId : result.kind,
        前の親: ids(await ds.query.listChildTasks(204)),
        親: must(await ds.tasks.get(305)).fields.parentId,
        チームタスク: ids(teamTasks).includes(305),
      }).toEqual({ result: null, 前の親: [], 親: null, チームタスク: true });
    });

    it('PORT-CONTRACT-59 Feature を付けてストーリーを作ると、読み直したときにその Feature の下にあり、その Feature のストーリーに出る', async () => {
      // why: バックログで足したストーリーを、その場で選んだ Feature(Epic)に属させ、線表にも出すため(ADR-0020、計画 story-feature-on-create、devops-story-feature-link)
      const ds = await create(階層, () => T1);
      const created = await ds.pbis.create({ title: '新しいストーリー', featureId: 401 });
      expect({
        featureId: created.featureId,
        読み直し: must(await ds.pbis.get(created.id)).featureId,
        Featureのストーリー: ids(await ds.query.listPbisOfFeatures([401])).includes(created.id),
        バックログの最後: (await ds.query.listBacklog()).pbis.at(-1)?.featureId,
      }).toEqual({ featureId: 401, 読み直し: 401, Featureのストーリー: true, バックログの最後: 401 });
    });
  });
}

/**
 * メモ用のタスク(ADR-0024)。読み取りはモック版と DevOps 版に流す(計画 devops-sprint-notes-read)。
 * 説明欄を付けた作成は DevOps 版でまだ準備中なので、モック版だけに流す(#157 で readers へ移す)
 */
const メモ = (id: number, iterationPath: string, state: 'todo' | 'done' | 'removed' = 'todo') => ({
  ...task(id, null, iterationPath),
  state,
  title: `メモ ${id}`,
  tags: ['app-sprint-notes'],
  description: `<h2>ゴール</h2><div>${id}</div>`,
});
for (const { create } of readers) {
  describe('メモ用のタスクの読み取り', () => {
    it('PORT-CONTRACT-76 メモ用のタスクは、そのスプリントのタグ付きのタスクのうち番号の小さい方を返し、取り下げたものと別のスプリントのものは返さない', async () => {
      // why: 2 人が同時に初めて書いてメモ用のタスクが 2 件できても、全員が同じ方を読み書きし、締めたスプリントのメモも読めるようにするため(ADR-0024)
      const ds = await create(
        {
          ...seed,
          tasks: [...seed.tasks, メモ(312, 'P\\S2'), メモ(311, 'P\\S2', 'removed'), メモ(313, 'P\\S2'), メモ(314, 'P\\S1', 'done')],
        },
        () => T1,
      );
      expect({
        S2: (await ds.query.findSprintNotes('P\\S2'))?.id,
        締めたS1: (await ds.query.findSprintNotes('P\\S1'))?.id,
        無い: await ds.query.findSprintNotes('P\\未定'),
      }).toEqual({ S2: 312, 締めたS1: 314, 無い: null });
    });

    it('PORT-CONTRACT-77 メモ用のタスクは、スプリントのタスク・バックログ・PBI の子タスク・タスク 1 件・番号で指したタスク・変わった作業項目の読み取りに出ない', async () => {
      // why: メモ用のタスクはアプリが使う置き場所なので、カンバン・チームタスク・依存の候補・PBI の状態の計算・取り込みに混ぜないため(ADR-0024、計画 sprint-notes の D5)
      const 親付き = { ...メモ(315, 'P\\S2'), parentId: 201 };
      const ds = await create({ ...seed, tasks: [...seed.tasks, メモ(312, 'P\\S2'), 親付き] }, () => T1);
      const backlog = await ds.query.listBacklog();
      const メモの番号 = (items: readonly { id: number }[]) => ids(items).filter((id) => id === 312 || id === 315);
      expect({
        スプリント: メモの番号((await ds.query.listSprintWorkItems('P\\S2')).tasks),
        バックログ: メモの番号([...backlog.tasks, ...backlog.teamTasks]),
        子タスク: メモの番号(await ds.query.listChildTasks(201)),
        一件: await ds.query.getTask(312),
        番号で指した: メモの番号(await ds.query.listTasks([312, 315])),
        変わった: メモの番号((await ds.query.listChangedSince(new Date(T1.getTime() - 1))).tasks),
      }).toEqual({ スプリント: [], バックログ: [], 子タスク: [], 一件: null, 番号で指した: [], 変わった: [] });
    });

    it('PORT-CONTRACT-78 書く側はメモ用のタスクも読める', async () => {
      // why: メモの保存は、メモ用のタスクを書く側で読み、rev 付きで説明欄を保存するため(計画 sprint-notes の D4)
      const ds = await create({ ...seed, tasks: [...seed.tasks, メモ(312, 'P\\S2')] }, () => T1);
      expect(must(await ds.tasks.get(312)).fields.description).toBe('<h2>ゴール</h2><div>312</div>');
    });
  });
}

for (const { create } of [mock]) {
  describe('メモ用のタスクの作成', () => {

    it('PORT-CONTRACT-79 説明欄とタグを付けてタスクを作ると、その説明欄とタグで読める', async () => {
      // why: メモ用のタスクを、最初の保存の 1 回で、タグと説明欄の付いた形で作るため(計画 sprint-notes の D4)
      const ds = await create(seed, () => T1);
      const created = await ds.tasks.create({
        title: 'S2 のメモ',
        parentId: null,
        iterationPath: 'P\\S2',
        tags: ['app-sprint-notes'],
        description: '<h2>ゴール</h2>',
      });
      const found = must(await ds.query.findSprintNotes('P\\S2'));
      expect({ id: found.id === created.id, title: found.title, tags: found.tags, description: found.description }).toEqual({
        id: true,
        title: 'S2 のメモ',
        tags: ['app-sprint-notes'],
        description: '<h2>ゴール</h2>',
      });
    });
  });
}

for (const { create } of readers) {
  describe('ポートの並べ替え', () => {
    it('PORT-CONTRACT-12 PBI を別の PBI の前に移すと、バックログの順番が変わる', async () => {
      // why: 優先順の数値を直接書かずに、並べ替えの操作で順番を変えるため(データの置き場所)
      const ds = await create(seed, () => T1);
      await ds.pbis.move(205, { before: 201 });
      const { pbis } = await ds.query.listBacklog();
      expect(pbis.map((p) => p.id)).toEqual([205, 201, 204]);
    });

    it('PORT-CONTRACT-65 PBI を別の PBI の後ろに移すと、バックログの順番が変わる', async () => {
      // why: 画面で行の下半分に落としたとき、その PBI のすぐ後ろに入れるため(計画 backlog-reorder)
      const ds = await create(seed, () => T1);
      const result = await ds.pbis.move(201, { after: 204 });
      const { pbis } = await ds.query.listBacklog();
      expect({ kind: result.kind, 順: pbis.map((p) => p.id) }).toEqual({ kind: 'moved', 順: [204, 201, 205] });
    });

    it('PORT-CONTRACT-66 無い PBI を動かそうとすると、見つからないを返し、順番を変えない', async () => {
      // why: 画面で見たあとに消された PBI を、黙って動かしたことにしないため(計画 backlog-reorder の D2)
      const ds = await create(seed, () => T1);
      const result = await ds.pbis.move(999, { before: 201 });
      const { pbis } = await ds.query.listBacklog();
      expect({ kind: result.kind, 順: pbis.map((p) => p.id) }).toEqual({ kind: 'notFound', 順: [201, 204, 205] });
    });
  });
}

/**
 * Epic → Feature → PBI の階層(ADR-0020)。PBI の親の Feature の番号と、Epic と Feature の一覧。
 * DevOps 版は、inTeamScope が false の Epic と Feature を別のチームのエリアに置き、残りをチームのエリアに置く(計画 devops-epic-feature-read の D6)。
 * 並び順を確かめるため、Epic と Feature は番号の順にしない。
 */
const 階層: DataSourceSeed = {
  ...seed,
  pbis: seed.pbis.map((p) => ({ ...p, featureId: ({ 201: 401, 202: 401, 204: 402, 203: 403 } as Record<number, number>)[p.id] ?? null })),
  epics: [
    { id: 502, title: '終わったアプリ', state: 'done' },
    { id: 501, title: '今のアプリ', state: 'inProgress' },
    { id: 503, title: '取り下げたアプリ', state: 'removed' },
    { id: 504, title: '別のチームのアプリ', state: 'inProgress', inTeamScope: false },
  ],
  features: [
    { id: 402, title: '後の機能', state: 'inProgress', epicId: 501, predecessorIds: [401, 404, 407] },
    { id: 401, title: '先の機能', state: 'new', epicId: 501, predecessorIds: [] },
    { id: 403, title: '取り下げた機能', state: 'removed', epicId: 501, predecessorIds: [] },
    { id: 404, title: '終わった機能', state: 'done', epicId: 502, predecessorIds: [] },
    { id: 405, title: 'Epic の無い機能', state: 'new', epicId: null, predecessorIds: [] },
    { id: 406, title: '取り下げたものを指す機能', state: 'new', epicId: 503, predecessorIds: [403] },
    { id: 407, title: '別のチームの機能', state: 'new', epicId: 504, predecessorIds: [], inTeamScope: false },
  ],
};

for (const { create } of readers) {
  describe('Epic と Feature の読み取り', () => {
    it('PORT-CONTRACT-50 PBI を返す読み取りはどれも、親の Feature の番号を返し、親の無い PBI には null を返す', async () => {
      // why: 線表で Story を Feature ごとに並べ、Epic で Story を絞り込むには、どの画面の読み取りでも PBI の親の Feature が分かる必要があるため(ADR-0020)
      const ds = await create(階層, () => T1);
      const featureOf = (pbis: readonly { id: number; featureId: number | null }[]) =>
        Object.fromEntries(pbis.map((p) => [p.id, p.featureId]));
      const changed = await ds.query.listChangedSince(new Date(T1.getTime() - 1));
      expect({
        バックログ: featureOf((await ds.query.listBacklog()).pbis),
        スプリントの親: featureOf((await ds.query.listSprintWorkItems('P\\S2')).parents),
        タスク詳細の親: (await ds.query.getTask(305))?.parent?.featureId,
        変わった作業項目: featureOf(changed.pbis.filter((p) => p.id === 202 || p.id === 205)),
        書く側: [(await ds.pbis.get(201))?.featureId, (await ds.pbis.get(205))?.featureId],
      }).toEqual({
        バックログ: { 201: 401, 204: 402, 205: null },
        スプリントの親: { 201: 401 },
        タスク詳細の親: 402,
        変わった作業項目: { 202: 401, 205: null },
        書く側: [401, null],
      });
    });

    it('PORT-CONTRACT-51 PBI を保存しても、保存の結果と読み直した PBI は親の Feature の番号を保つ', async () => {
      // why: 親の Feature は保存で変えない読み取り専用の値なので、題名などを保存したあとに Feature なしに見えると、線表から Story が消えるため(計画 epic-feature-read)
      const ds = await create(階層, () => T1);
      const saved = await ds.pbis.save(must(await ds.pbis.get(201)).rename('新しい題名'));
      expect({
        保存の結果: saved.kind === 'saved' ? saved.value.featureId : saved.kind,
        読み直し: (await ds.pbis.get(201))?.featureId,
        バックログ: (await ds.query.listBacklog()).pbis.find((p) => p.id === 201)?.featureId,
      }).toEqual({ 保存の結果: 401, 読み直し: 401, バックログ: 401 });
    });

    it('PORT-CONTRACT-52 Epic と Feature をそれぞれバックログの順に返し、Feature には親の Epic の番号と依存の先の Feature の番号を添え、別のチームのものはチームの範囲の外と示す', async () => {
      // why: 線表は Feature を依存の順の列に並べ、同じ列の中はバックログの順にし、Epic ごとに Feature を選ぶ。別のアプリの依存は題名を出すが、Epic の候補や既定には入れないため(#103、#102)
      const ds = await create(階層, () => T1);
      expect(await ds.query.listEpicsAndFeatures()).toEqual({
        epics: [
          { id: 502, title: '終わったアプリ', state: 'done', inTeamScope: true },
          { id: 501, title: '今のアプリ', state: 'inProgress', inTeamScope: true },
          { id: 504, title: '別のチームのアプリ', state: 'inProgress', inTeamScope: false },
        ],
        features: [
          { id: 402, title: '後の機能', state: 'inProgress', epicId: 501, predecessorIds: [401, 404, 407], inTeamScope: true },
          { id: 401, title: '先の機能', state: 'new', epicId: 501, predecessorIds: [], inTeamScope: true },
          { id: 404, title: '終わった機能', state: 'done', epicId: 502, predecessorIds: [], inTeamScope: true },
          { id: 405, title: 'Epic の無い機能', state: 'new', epicId: null, predecessorIds: [], inTeamScope: true },
          { id: 406, title: '取り下げたものを指す機能', state: 'new', epicId: 503, predecessorIds: [403], inTeamScope: true },
          { id: 407, title: '別のチームの機能', state: 'new', epicId: 504, predecessorIds: [], inTeamScope: false },
        ],
      });
    });

    it('PORT-CONTRACT-53 取り下げた Epic と Feature は返さず、それを指す PBI の親や Feature の親と依存の先は番号をそのまま返す', async () => {
      // why: 取り下げたものを線表や Epic の候補に出さないため。PBI 側の親の番号は DevOps のリンクのままにし、一覧に無い番号を「Feature なし」とするかは使う側が決める(計画 epic-feature-read)
      const ds = await create(階層, () => T1);
      const { epics, features } = await ds.query.listEpicsAndFeatures();
      expect({
        Epic: ids(epics).includes(503),
        Feature: ids(features).includes(403),
        取り下げたFeatureの下のPBI: (await ds.pbis.get(203))?.featureId,
        指すFeature: features.find((f) => f.id === 406),
      }).toEqual({
        Epic: false,
        Feature: false,
        取り下げたFeatureの下のPBI: 403,
        指すFeature: expect.objectContaining({ epicId: 503, predecessorIds: [403] }),
      });
    });

    it('PORT-CONTRACT-54 Feature の下の PBI を、完了も含めてバックログの順に返し、取り下げた PBI と他の Feature の PBI は含めない', async () => {
      // why: 線表は Feature ごとに Story の完了と進行中の件数と一覧を出すので、バックログに出ない完了した Story も要るため(#103)
      const ds = await create(
        { ...階層, pbis: [...階層.pbis, { ...pbi(206, 'done', 'P\\S1'), featureId: 402 }, { ...pbi(207, 'new', 'P'), featureId: 405 }] },
        () => T1,
      );
      const pbis = await ds.query.listPbisOfFeatures([401, 402, 403]);
      expect(pbis.map((p) => [p.id, p.featureId])).toEqual([
        [201, 401],
        [202, 401],
        [204, 402],
        [206, 402],
      ]);
    });
  });
}
