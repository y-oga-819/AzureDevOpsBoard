import { afterEach, describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createAdoDataSource } from '../../src/ports/ado/ado-data-source.js';
import { DataSourceError } from '../../src/ports/data-source.js';
import { createMemorySettingsStore } from '../../src/ports/mock/mock-connection.js';
import type { ConnectionSeed } from '../../src/ports/connection.js';
import type { DataSourceSeed } from '../../src/ports/seed.js';
import { Task } from '../../src/domain/work-item/task.js';
import { must } from '../support/must.js';
import type { TaskFields } from '../../src/ports/types.js';
import { FakeAz } from '../support/fake-az.js';
import type { FakeBoardOptions } from '../support/fake-devops-board.js';
import { startFakeDevOps } from '../support/fake-devops.js';
import { PROJECT, TEAM_A, connectionSeed, signedIn } from '../support/connection-seed.js';

/**
 * DevOps 版だけの振る舞い(計画 sprint-board の「DevOps 版の読み取り」の表のうち、契約テストと既存のテストで守られていないもの)。
 * 偽の DevOps サーバーと偽の az に対して流す。
 */
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const S12 = 'スクラムアプリ\\スプリント 12';
const S12_ID = '00000000-0000-4000-8000-000000000012';
const AREA = 'スクラムアプリ\\チームA';
const settingsOf = (team = TEAM_A): ConnectionSettings => ({ organization: 'my-org', project: PROJECT, team, pollIntervalSeconds: 30 });
const dev1 = { id: 'dev1', displayName: 'dev1' };

const task = (id: number, parentId: number | null, change: Partial<TaskFields> = {}) => ({
  id,
  title: `タスク ${id}`,
  state: 'todo' as const,
  assignedTo: null,
  iterationPath: S12,
  description: '',
  parentId,
  predecessorIds: [],
  tags: [],
  ...change,
});
const pbi = (id: number) => ({
  id,
  title: `PBI ${id}`,
  state: 'committed' as const,
  iterationPath: S12,
  description: '',
  acceptanceCriteria: '',
});

const data = (change: Partial<DataSourceSeed> = {}): DataSourceSeed => ({
  me: dev1,
  members: [dev1],
  rootPath: 'スクラムアプリ',
  sprints: [{ id: S12_ID, name: 'スプリント 12', path: S12, startDate: '2026-11-25', finishDate: '2026-12-08' }],
  workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
  teamDaysOff: [],
  pbis: [pbi(121)],
  tasks: [task(1, 121)],
  wikiPages: [],
  ...change,
});

async function setup(
  board: Partial<FakeBoardOptions> & { data?: DataSourceSeed } = {},
  options: { settings?: ConnectionSettings | null; pageSize?: number; connection?: ConnectionSeed } = {},
) {
  return (await setupWithFake(board, options)).ds;
}

/** DevOps 版と、偽の DevOps サーバー(受け取った更新を見るため)を作る */
async function setupWithFake(
  board: Partial<FakeBoardOptions> & { data?: DataSourceSeed } = {},
  options: { settings?: ConnectionSettings | null; pageSize?: number; connection?: ConnectionSeed } = {},
) {
  const devops = await startFakeDevOps({
    seed: options.connection ?? connectionSeed(),
    ...(options.pageSize === undefined ? {} : { pageSize: options.pageSize }),
    board: { teamId: TEAM_A.id, data: data(), ...board },
  });
  const az = new FakeAz();
  az.set('ok', [signedIn]);
  cleanups.push(
    () => devops.close(),
    () => az.restore(),
  );
  const settings = createMemorySettingsStore(options.settings === undefined ? settingsOf() : options.settings);
  return { ds: createAdoDataSource({ settings, organizationBaseUrl: devops.organizationBaseUrl }), devops };
}

const failureOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  return error instanceof DataSourceError ? error.kind : error;
};
const ids = (items: readonly { id: number }[]) => items.map((i) => i.id).sort((a, b) => a - b);

describe('DevOps 版はチームの範囲の作業項目を読む', () => {
  it('DEVOPS-DATA-SOURCE-1 スプリントの作業項目は、チームのエリアのタスクだけを返し、配下を含む設定なら配下のタスクも返す', async () => {
    // why: 同じスプリントを共有する別のチームのタスクを、画面と進捗に混ぜないため(計画の D6)
    const tasks = [task(1, null), task(2, null), task(3, null), task(4, null)];
    const areaPaths = { 2: `${AREA}\\基盤`, 3: 'スクラムアプリ\\チームB', 4: 'スクラムアプリ' };
    const 配下を含む = await setup({ data: data({ tasks }), areaPaths, teamAreas: [{ value: AREA, includeChildren: true }] });
    const 配下を含まない = await setup({ data: data({ tasks }), areaPaths, teamAreas: [{ value: AREA, includeChildren: false }] });
    expect({
      配下を含む: ids((await 配下を含む.query.listSprintWorkItems(S12)).tasks),
      配下を含まない: ids((await 配下を含まない.query.listSprintWorkItems(S12)).tasks),
    }).toEqual({ 配下を含む: [1, 2], 配下を含まない: [1] });
  });

  it('DEVOPS-DATA-SOURCE-10 チームのエリアが複数あれば、どれかのエリアのタスクを返す', async () => {
    // why: チームの設定には複数のエリアを入れられるので、最初のエリアだけで絞るとタスクが黙って欠けるため(計画の D6)
    const tasks = [task(1, null), task(2, null), task(3, null)];
    const areaPaths = { 1: AREA, 2: 'スクラムアプリ\\共通', 3: 'スクラムアプリ\\チームB' };
    const ds = await setup({
      data: data({ tasks }),
      areaPaths,
      teamAreas: [
        { value: AREA, includeChildren: true },
        { value: 'スクラムアプリ\\共通', includeChildren: false },
      ],
    });
    expect(ids((await ds.query.listSprintWorkItems(S12)).tasks)).toEqual([1, 2]);
  });

  it("DEVOPS-DATA-SOURCE-11 スプリントやエリアの名前に「'」があっても、そのスプリントのタスクを返す", async () => {
    // why: 名前は利用者が決めるので、WIQL の文字列の中の「'」を重ねずに送ると、問い合わせが壊れるか別の条件になるため(security.md)
    const スプリント = "スクラムアプリ\\O'Brien のスプリント";
    const エリア = "スクラムアプリ\\チーム'A";
    const ds = await setup({
      data: data({
        sprints: [{ id: S12_ID, name: "O'Brien のスプリント", path: スプリント, startDate: '2026-11-25', finishDate: '2026-12-08' }],
        pbis: [{ ...pbi(121), iterationPath: スプリント }],
        tasks: [task(1, 121, { iterationPath: スプリント }), task(2, null, { iterationPath: スプリント })],
      }),
      areaPaths: { 1: エリア, 2: エリア },
      teamAreas: [{ value: エリア, includeChildren: true }],
    });
    expect(ids((await ds.query.listSprintWorkItems(スプリント)).tasks)).toEqual([1, 2]);
  });

  it('DEVOPS-DATA-SOURCE-2 取り下げたタスクは、スプリントの作業項目に含めない', async () => {
    // why: やらないと決めたタスクを、カードにも進捗の件数にも出さないため
    const ds = await setup({ data: data({ tasks: [task(1, 121), task(2, 121)] }), removedTaskIds: [2] });
    expect(ids((await ds.query.listSprintWorkItems(S12)).tasks)).toEqual([1]);
  });

  it('DEVOPS-DATA-SOURCE-3 タスクが 200 件を超えても、全部をタスクの順に返す', async () => {
    // why: DevOps の作業項目のまとめての取得は 1 回 200 件までなので、分けて取らないと残りのカードが黙って消えるため。分けても順番を崩さない
    const tasks = Array.from({ length: 201 }, (_, i) => task(2000 - i, null));
    const ds = await setup({ data: data({ tasks }) });
    expect((await ds.query.listSprintWorkItems(S12)).tasks.map((t) => t.id)).toEqual(tasks.map((t) => t.id));
  });

  it('DEVOPS-DATA-SOURCE-12 親の PBI が 200 件を超えても、全部返す', async () => {
    // why: 親の PBI もまとめての取得で読むので、分けて取らないとレーンの題名が黙って欠けるため
    const pbis = Array.from({ length: 201 }, (_, i) => pbi(3000 + i));
    const tasks = pbis.map((p, i) => task(5000 + i, p.id));
    const ds = await setup({ data: data({ pbis, tasks }) });
    expect((await ds.query.listSprintWorkItems(S12)).parents).toHaveLength(201);
  });

  it('DEVOPS-DATA-SOURCE-4 親の PBI は、チームのエリアの外にあっても返す', async () => {
    // why: タスクはチームのものなので、PBI が別のエリアに置かれていてもレーンの題名を出すため
    const ds = await setup({ areaPaths: { 121: 'スクラムアプリ\\企画' } });
    expect(ids((await ds.query.listSprintWorkItems(S12)).parents)).toEqual([121]);
  });

  it('DEVOPS-DATA-SOURCE-13 親の PBI の一部が読めなくても、読めた分の親とタスクを返す', async () => {
    // why: 1 件の PBI が消されたり読む権限が無かったりするだけで、スプリント画面の全体を出せなくしないため(計画の D7)
    const ds = await setup({ data: data({ pbis: [pbi(121), pbi(122)], tasks: [task(1, 121), task(2, 122)] }), unreadableIds: [122] });
    const { tasks, parents } = await ds.query.listSprintWorkItems(S12);
    expect({ tasks: ids(tasks), parents: ids(parents) }).toEqual({ tasks: [1, 2], parents: [121] });
  });

  it('DEVOPS-DATA-SOURCE-14 WIQL の後に消されたタスクは、含めずに返す', async () => {
    // why: WIQL で ID を取ってから中身を読むまでの間に、DevOps の画面でタスクが消されることがあるため
    const ds = await setup({ data: data({ tasks: [task(1, 121), task(2, 121)] }), unreadableIds: [2] });
    expect(ids((await ds.query.listSprintWorkItems(S12)).tasks)).toEqual([1]);
  });

  it('DEVOPS-DATA-SOURCE-15 優先順の値の無い親の PBI は、最後に並べる', async () => {
    // why: 優先順の値はバックログに入れたときに付くので、値の無い PBI もあり、その位置を決めておくため(計画の D7)
    const ds = await setup({
      data: data({ pbis: [pbi(121), pbi(122), pbi(123)], tasks: [task(1, 121), task(2, 122), task(3, 123)] }),
      noPriorityIds: [121],
    });
    expect((await ds.query.listSprintWorkItems(S12)).parents.map((p) => p.id)).toEqual([122, 123, 121]);
  });

  it('DEVOPS-DATA-SOURCE-8 チームのメンバーが 1 ページに収まらなくても、全部返す', async () => {
    // why: メンバーの一覧は DevOps がページに分けて返すので、続きを読まないと人のチップから人が漏れるため
    const members = [dev1, { id: 'dev2', displayName: 'dev2' }, { id: 'dev3', displayName: 'dev3' }];
    const ds = await setup({ data: data({ members }) }, { pageSize: 2 });
    expect((await ds.query.listTeamMembers()).map((m) => m.id)).toEqual(['dev1', 'dev2', 'dev3']);
  });

  it('DEVOPS-DATA-SOURCE-9 スプリントの日付は、UTC より遅れた時差の PC でも、DevOps の日付のまま返す', async () => {
    // why: DevOps は日付を 0 時の UTC の時刻で返すので、時刻として PC の時差に直すと前の日になるため(計画の D2)
    const before = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    cleanups.push(() => {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    });
    const ds = await setup();
    const { sprints } = await ds.query.listSprints();
    expect(sprints.map((s) => [s.startDate, s.finishDate])).toEqual([['2026-11-25', '2026-12-08']]);
  });
});

describe('DevOps 版はバックログをチームの範囲で読む', () => {
  it('DEVOPS-DATA-SOURCE-23 バックログの PBI はチームのエリアのものだけを返し、その子タスクはエリアに関係なく返す', async () => {
    // why: 別のチームの PBI を混ぜず、チームの PBI の状態は別のエリアに置かれたタスクも含めて計算するため(計画 devops-backlog-read の D1、D2)
    const ds = await setup({
      data: data({ pbis: [pbi(121), pbi(122), pbi(123)], tasks: [task(1, 121), task(2, 121), task(3, 122)] }),
      areaPaths: { 122: 'スクラムアプリ\\チームB', 123: `${AREA}\\基盤`, 2: 'スクラムアプリ\\チームB' },
    });
    const { pbis, tasks } = await ds.query.listBacklog();
    expect({ pbis: pbis.map((p) => p.id), tasks: ids(tasks) }).toEqual({ pbis: [121, 123], tasks: [1, 2] });
  });

  it('DEVOPS-DATA-SOURCE-24 チームタスクは、チームのエリアのタスクだけを返す', async () => {
    // why: 同じプロジェクトの別のチームの、親の無いタスクを、チームタスクに混ぜないため(スプリント画面と同じ線引き)
    const ds = await setup({
      data: data({ tasks: [task(1, 121), task(2, null), task(3, null)] }),
      areaPaths: { 3: 'スクラムアプリ\\チームB' },
    });
    expect(ids((await ds.query.listBacklog()).teamTasks)).toEqual([2]);
  });

  it('DEVOPS-DATA-SOURCE-25 バックログの PBI と子タスクが 200 件を超えても、全部返す', async () => {
    // why: 作業項目のまとめての取得は 1 回 200 件までなので、分けて取らないと PBI やタスクが黙って欠けるため
    const pbis = Array.from({ length: 201 }, (_, i) => pbi(3000 + i));
    const tasks = pbis.map((p, i) => task(5000 + i, p.id));
    const ds = await setup({ data: data({ pbis, tasks }) });
    const backlog = await ds.query.listBacklog();
    expect({ pbis: backlog.pbis.length, tasks: backlog.tasks.length }).toEqual({ pbis: 201, tasks: 201 });
  });

  it('DEVOPS-DATA-SOURCE-26 PBI の子のうち、タスクでない作業項目は子タスクに含めない', async () => {
    // why: ポートはタスクとして返すので、バグなどを混ぜると状態の対応が合わず、PBI の状態の計算がずれるため(計画 devops-backlog-read の D3)
    const ds = await setup({ data: data({ tasks: [task(1, 121), task(2, 121)] }), workItemTypes: { 2: 'Bug' } });
    expect({ backlog: ids((await ds.query.listBacklog()).tasks), children: ids(await ds.query.listChildTasks(121)) }).toEqual({
      backlog: [1],
      children: [1],
    });
  });

  it('DEVOPS-DATA-SOURCE-27 子タスクの一部が読めなくても、読めた分を返す', async () => {
    // why: 1 件のタスクが消されたり読む権限が無かったりするだけで、バックログ画面の全体を出せなくしないため(スプリント画面と同じ)
    const ds = await setup({ data: data({ tasks: [task(1, 121), task(2, 121)] }), unreadableIds: [2] });
    expect({ backlog: ids((await ds.query.listBacklog()).tasks), children: ids(await ds.query.listChildTasks(121)) }).toEqual({
      backlog: [1],
      children: [1],
    });
  });

  it('DEVOPS-DATA-SOURCE-28 無い PBI の子タスクは、空を返す', async () => {
    // why: タスクの親の PBI が DevOps で消されていても、PBI の状態の計算を失敗させずに済ませるため
    const ds = await setup();
    expect(await ds.query.listChildTasks(9999)).toEqual([]);
  });

  it('DEVOPS-DATA-SOURCE-29 優先順の値の無い子タスクは、最後に並べる', async () => {
    // why: 優先順の値はタスクボードに出たときに付くので、値の無いタスクもあり、その位置を決めておくため(計画 devops-backlog-read の D5)
    const ds = await setup({ data: data({ tasks: [task(1, 121), task(2, 121), task(3, 121)] }), noPriorityIds: [1] });
    expect((await ds.query.listChildTasks(121)).map((t) => t.id)).toEqual([2, 3, 1]);
  });
});

describe('DevOps 版は Wiki と接続先が無いときを扱う', () => {
  it('DEVOPS-DATA-SOURCE-5 プロジェクトの Wiki が無ければ、ページは無いと返す', async () => {
    // why: Wiki を作っていないプロジェクトでも、ゴールの無いスプリント画面を出せるようにするため
    const ds = await setup({ hasProjectWiki: false });
    expect(await ds.query.getWikiPage('/スプリント/チームA/スプリント 12')).toBeNull();
  });

  it('DEVOPS-DATA-SOURCE-16 コードの Wiki があっても、プロジェクトの Wiki のページを読む', async () => {
    // why: Wiki の一覧にはリポジトリを出したコードの Wiki も並ぶので、最初の Wiki を読むと別の Wiki のページを読むため
    const path = '/スプリント/チームA/スプリント 12';
    const ds = await setup({
      data: data({ wikiPages: [{ path, content: '## ゴール\nプロジェクトの Wiki のページ' }] }),
      hasCodeWiki: true,
    });
    expect((await ds.query.getWikiPage(path))?.content).toBe('## ゴール\nプロジェクトの Wiki のページ');
  });

  it('DEVOPS-DATA-SOURCE-6 チームが見つからなければ、接続先が見つからないとして失敗する', async () => {
    // why: 接続設定の後で DevOps からチームが消されたことを、画面で案内できるようにするため(計画の D9)
    const ds = await setup({}, { settings: settingsOf({ id: 'ffffffff-ffff-4fff-bfff-ffffffffffff', name: '消えたチーム' }) });
    expect(await failureOf(ds.query.listSprints())).toBe('targetNotFound');
  });

  it('DEVOPS-DATA-SOURCE-7 接続設定が無ければ、接続設定が無いとして失敗する', async () => {
    // why: 接続先が分からないまま DevOps に問い合わせないため
    const ds = await setup({}, { settings: null });
    expect(await failureOf(ds.query.listSprints())).toBe('notConfigured');
  });

  it('DEVOPS-DATA-SOURCE-17 接続設定を保存し直すと、次の読み取りから新しいチームを読む', async () => {
    // why: 接続設定の画面で保存した後に、アプリを起動し直さずにスプリント画面へ移るため(ADR-0012)
    const settings = createMemorySettingsStore(null);
    const devops = await startFakeDevOps({ seed: connectionSeed(), board: { teamId: TEAM_A.id, data: data() } });
    const az = new FakeAz();
    az.set('ok', [signedIn]);
    cleanups.push(
      () => devops.close(),
      () => az.restore(),
    );
    const ds = createAdoDataSource({ settings, organizationBaseUrl: devops.organizationBaseUrl });
    const 保存する前 = await failureOf(ds.query.listSprints());
    await settings.save(settingsOf());
    const 保存した後 = (await ds.query.listSprints()).sprints.map((s) => s.name);
    expect({ 保存する前, 保存した後 }).toEqual({ 保存する前: 'notConfigured', 保存した後: ['スプリント 12'] });
  });

  it('DEVOPS-DATA-SOURCE-18 スプリントの ID が GUID の形でなければ、DevOps に問い合わせずに失敗する', async () => {
    // why: URL のパスに入れる値は GUID の形のときだけにし、別の API のパスを作られないようにするため(security.md)
    const devops = await startFakeDevOps({ seed: connectionSeed(), board: { teamId: TEAM_A.id, data: data() } });
    const az = new FakeAz();
    az.set('ok', [signedIn]);
    cleanups.push(
      () => devops.close(),
      () => az.restore(),
    );
    const ds = createAdoDataSource({ settings: createMemorySettingsStore(settingsOf()), organizationBaseUrl: devops.organizationBaseUrl });
    const failure = await ds.query.getTeamCalendar('../../_apis/projects').then(
      () => null,
      (e: unknown) => e,
    );
    expect({
      失敗した: failure instanceof Error,
      問い合わせ: devops.requests(),
    }).toEqual({ 失敗した: true, 問い合わせ: [] });
  });
});

describe('DevOps 版はタスク 1 件を読む', () => {
  it('DEVOPS-DATA-SOURCE-19 読めないタスクは無いとして null を返し、読めない親の PBI は親を null で返す', async () => {
    // why: DevOps は、消された作業項目と読む権限の無い作業項目を同じ応答で返すので、どちらも無いとして詳細を出し分けるため(計画 devops-task-read)
    const ds = await setup({ data: data({ pbis: [pbi(121)], tasks: [task(1, 121), task(2, null)] }), unreadableIds: [121, 2] });
    const found = await ds.query.getTask(1);
    expect({
      読めないタスク: await ds.query.getTask(2),
      書く側: await ds.tasks.get(2),
      読めない親: found?.parent,
      親の番号: found?.task.parentId,
    }).toEqual({ 読めないタスク: null, 書く側: null, 読めない親: null, 親の番号: 121 });
  });

  it('DEVOPS-DATA-SOURCE-20 タスク 1 件の最後に変えた人は、DevOps の最後に変えた人を返し、記録が無ければ null を返す', async () => {
    // why: タスク詳細の「外部で更新」で、DevOps の画面や AI で誰が変えたかを出すため(計画 external-change-notice)
    const dev2 = { id: 'dev2', displayName: '開発 二郎' };
    const ds = await setup({ data: data({ tasks: [task(1, 121), task(2, 121)] }), changedBy: { 1: dev2 } });
    expect({ 記録あり: (await ds.query.getTask(1))?.changedBy, 記録なし: (await ds.query.getTask(2))?.changedBy }).toEqual({
      記録あり: dev2,
      記録なし: null,
    });
  });

  it('DEVOPS-DATA-SOURCE-21 タスクの親がタスクのときは、親を null で返す', async () => {
    // why: DevOps ではタスクの下にタスクを置けるので、親をそのまま PBI として出すと、タスクの題名を PBI の題名として出すため(計画 devops-task-read)
    const ds = await setup({ data: data({ tasks: [task(1, 121), task(2, 1)] }) });
    const found = await ds.query.getTask(2);
    expect({ 親: found?.parent, 親の番号: found?.task.parentId }).toEqual({ 親: null, 親の番号: 1 });
  });
});

describe('DevOps 版は変わった作業項目を読む', () => {
  it('DEVOPS-DATA-SOURCE-30 DevOps が時刻を秒までしか比べなくても、指定した時刻よりミリ秒だけ後に変わった作業項目を取りこぼさず、同じ秒の前のものは返さない', async () => {
    // why: WIQL がミリ秒まで比べるか確かめられていないので、どちらでも取りこぼさないようにするため(計画 devops-changed-since の D2)
    const ds = await setup({
      data: data({ pbis: [pbi(121)], tasks: [task(1, 121), task(2, 121), task(3, 121)] }),
      changedAt: {
        121: '2026-11-30T07:00:00.000Z',
        1: '2026-11-30T07:00:00.100Z',
        2: '2026-11-30T07:00:00.200Z',
        3: '2026-11-30T07:00:01.000Z',
      },
    });
    const changed = await ds.query.listChangedSince(new Date('2026-11-30T07:00:00.100Z'));
    expect({ tasks: changed.tasks.map((t) => t.id).sort(), pbis: changed.pbis.map((p) => p.id) }).toEqual({ tasks: [2, 3], pbis: [] });
  });

  it('DEVOPS-DATA-SOURCE-31 変わった作業項目は、チームのエリアのタスクと PBI だけを返す', async () => {
    // why: 別のチームの変更やバグの変更で「取り込みました」を出して読み直さないため(計画 devops-changed-since の D1、D3)
    const ds = await setup({
      data: data({ pbis: [pbi(121), pbi(122)], tasks: [task(1, 121), task(2, 121), task(3, 121)] }),
      areaPaths: { 122: 'スクラムアプリ\\チームB', 2: 'スクラムアプリ\\チームB' },
      workItemTypes: { 3: 'Bug' },
    });
    const changed = await ds.query.listChangedSince(new Date('2026-11-01T00:00:00.000Z'));
    expect({ tasks: changed.tasks.map((t) => t.id), pbis: changed.pbis.map((p) => p.id) }).toEqual({ tasks: [1], pbis: [121] });
  });

  it('DEVOPS-DATA-SOURCE-32 チームのエリアが無ければ、作業項目を問い合わせずに空を返す', async () => {
    // why: チームの範囲が決まらないまま、プロジェクト全体の変更を読まないため(スプリント画面とバックログ画面と同じ線引き)
    const devops = await startFakeDevOps({ seed: connectionSeed(), board: { teamId: TEAM_A.id, data: data(), teamAreas: [] } });
    const az = new FakeAz();
    az.set('ok', [signedIn]);
    cleanups.push(
      () => devops.close(),
      () => az.restore(),
    );
    const ds = createAdoDataSource({ settings: createMemorySettingsStore(settingsOf()), organizationBaseUrl: devops.organizationBaseUrl });
    const changed = await ds.query.listChangedSince(new Date('2026-11-01T00:00:00.000Z'));
    expect({ changed, WIQL: devops.requests().some((p) => p.endsWith('/wiql')) }).toEqual({
      changed: { tasks: [], pbis: [] },
      WIQL: false,
    });
  });
});

describe('DevOps 版はタスクと PBI の変えた項目だけを rev 付きで保存する', () => {
  it('DEVOPS-DATA-SOURCE-33 保存は、読んだ rev の確かめと、変えた項目だけを DevOps に送る', async () => {
    // why: 自分が変えていない項目を送ると、DevOps の画面や AI の変更を上書きするため(ADR-0009)
    const { ds, devops } = await setupWithFake();
    await ds.tasks.save(
      must(await ds.tasks.get(1))
        .changeState('inProgress')
        .rename('新しい題名'),
    );
    await ds.pbis.save(must(await ds.pbis.get(121)).applyComputed({ state: 'done', iterationPath: S12 }));
    expect(devops.workItemPatches()).toEqual([
      {
        id: 1,
        ops: [
          { op: 'test', path: '/rev', value: 1 },
          { op: 'add', path: '/fields/System.Title', value: '新しい題名' },
          { op: 'add', path: '/fields/System.State', value: 'In Progress' },
        ],
      },
      {
        id: 121,
        ops: [
          { op: 'test', path: '/rev', value: 1 },
          { op: 'add', path: '/fields/System.State', value: 'Done' },
        ],
      },
    ]);
  });

  it.each([{ status: 400 }, { status: 409 }, { status: 412 }])(
    'DEVOPS-DATA-SOURCE-34 rev が合わないときの応答が 400・409・412 のどれでも、競合として最新の値を返す',
    async ({ status }) => {
      // why: rev が合わないときの本物の状態コードは確かめられていないので、どれでも読み直した rev で競合を決めるため(計画 devops-work-item-save の D1)
      const ds = await setup({ revMismatchStatus: status });
      const 先 = must(await ds.tasks.get(1));
      const 後 = must(await ds.tasks.get(1));
      await ds.tasks.save(先.rename('先に変えた題名'));
      const result = await ds.tasks.save(後.changeState('done'));
      expect(
        result.kind === 'conflict' ? { kind: result.kind, title: result.latest.fields.title, rev: result.latest.rev } : result.kind,
      ).toEqual({
        kind: 'conflict',
        title: '先に変えた題名',
        rev: 2,
      });
    },
  );

  it('DEVOPS-DATA-SOURCE-35 rev が合っているのに DevOps が保存を受け付けなければ、届かないときと同じ失敗(unavailable)にする', async () => {
    // why: 継承したプロセスの規則などで断られたのを、競合と取り違えて当て直しを繰り返さないため(計画 devops-work-item-save の Q4)
    const { ds, devops } = await setupWithFake();
    devops.respond('_apis/wit/workitems/1', {
      status: 400,
      body: JSON.stringify({ message: 'TF401320: Rule Error for field Remaining Work' }),
    });
    expect(await failureOf(ds.tasks.save(must(await ds.tasks.get(1)).rename('題名')))).toBe('unavailable');
  });

  it('DEVOPS-DATA-SOURCE-36 担当を自分にするときは自分のサインインの名前を、外すときは空の文字を書き、自分以外の人を担当にする保存は DevOps に送らずに失敗する', async () => {
    // why: 表示名では同じ名前の別人が担当になりうるので、サインインの名前で書く。担当は自分にするか外すかだけ(ADR-0011、計画 devops-work-item-save の D3)
    const dev2 = { id: 'dev2', displayName: 'dev2' };
    const { ds, devops } = await setupWithFake({ data: data({ members: [dev1, dev2] }) });
    const me = await ds.query.whoAmI();
    await ds.tasks.save(must(await ds.tasks.get(1)).assignToMe(me));
    await ds.tasks.save(must(await ds.tasks.get(1)).unassign());
    const 他の人 = await ds.tasks.save(must(await ds.tasks.get(1)).assignToMe(dev2)).then(
      () => '保存した',
      () => '失敗した',
    );
    const assigned = devops.workItemPatches().map((p) => p.ops.find((op) => op.path === '/fields/System.AssignedTo')?.value);
    expect({ assigned, 他の人 }).toEqual({ assigned: ['dev1@contoso.com', ''], 他の人: '失敗した' });
  });

  it.each([
    { 場合: '400 の TF237111', status: 400 },
    { 場合: '403', status: 403 },
  ])('DEVOPS-DATA-SOURCE-37 書き込みの権限が無ければ、400 の TF237111 でも 403 でも、権限が無いとして失敗する', async ({ status }) => {
    // why: PIM の writer が切れた人に、競合や「届きません」ではなく権限が無いことを知らせるため(#25)
    const connection = connectionSeed({ permissions: [{ teamId: TEAM_A.id, read: true, write: status !== 400 }] });
    const { ds, devops } = await setupWithFake({}, { connection });
    if (status === 403)
      devops.respond('_apis/wit/workitems/1', { status: 403, body: JSON.stringify({ message: 'TF401019: access denied' }) });
    expect(await failureOf(ds.tasks.save(must(await ds.tasks.get(1)).rename('題名')))).toBe('forbidden');
  });
});

describe('DevOps 版は説明・完了条件・メモを文字にして読み書きする', () => {
  it('DEVOPS-DATA-SOURCE-38 説明・完了条件・メモの HTML は、文字に直して返す', async () => {
    // why: DevOps の画面で書いた説明やメモを、タグを見せずに文字で出すため(ADR-0018)
    const ds = await setup({
      data: data({
        tasks: [task(1, 121, { description: '<div>メモ 1</div><div>メモ &amp; 2</div>' })],
        pbis: [{ ...pbi(121), description: '<div>説明</div>', acceptanceCriteria: '<ul><li>条件 1</li><li>条件 2</li></ul>' }],
      }),
    });
    const found = must(await ds.query.getTask(1));
    const backlog = await ds.query.listBacklog();
    expect({
      メモ: found.task.description,
      説明: found.parent?.description,
      完了条件: backlog.pbis[0]?.acceptanceCriteria,
      書く側: must(await ds.pbis.get(121)).fields.acceptanceCriteria,
    }).toEqual({ メモ: 'メモ 1\nメモ & 2', 説明: '説明', 完了条件: '- 条件 1\n- 条件 2', 書く側: '- 条件 1\n- 条件 2' });
  });

  it('DEVOPS-DATA-SOURCE-39 改行のあるメモは、行ごとの HTML にし、特殊な文字を文字参照にして書く', async () => {
    // why: アプリで書いた改行を DevOps の画面でも改行に見せ、利用者の入力を HTML として解釈させないため(ADR-0018)
    const { ds, devops } = await setupWithFake();
    await ds.tasks.save(must(await ds.tasks.get(1)).editMemo('a & <b>\nc'));
    expect(devops.workItemPatches()[0]?.ops[1]).toEqual({
      op: 'add',
      path: '/fields/System.Description',
      value: '<div>a &amp; &lt;b&gt;</div><div>c</div>',
    });
  });

  it('DEVOPS-DATA-SOURCE-40 親を付け替える保存は、DevOps に送らずに準備中として失敗する', async () => {
    // why: 親子のリンクの付け替えはまだ作っていないので、移したように見えて DevOps では移っていない状態を作らないため(#83)
    const { ds, devops } = await setupWithFake({ data: data({ tasks: [task(1, 121), task(2, null)] }) });
    const result = await failureOf(ds.tasks.save(must(await ds.tasks.get(2)).attachTo(121)));
    expect({ result, 送った: devops.workItemPatches().length }).toEqual({ result: 'notImplemented', 送った: 0 });
  });

  it('DEVOPS-DATA-SOURCE-41 Markdown の形式の説明は変換せずに返し、それを変えた保存は DevOps に送らずに準備中として失敗する', async () => {
    // why: Markdown の項目に HTML を書くとタグが文字のまま入るかもしれないので、書き方を確かめるまで保存しないため(ADR-0018)
    const { ds, devops } = await setupWithFake({
      data: data({ tasks: [task(1, 121, { description: '**太字** と <div>' })] }),
      markdownFields: { 1: ['System.Description'] },
    });
    const 読んだ = must(await ds.tasks.get(1));
    const 題名だけ = await ds.tasks.save(読んだ.rename('題名'));
    const メモ = await failureOf(ds.tasks.save(must(await ds.tasks.get(1)).editMemo('書き換え')));
    expect({ メモ: 読んだ.fields.description, 題名だけ: 題名だけ.kind, メモの保存: メモ, 送った: devops.workItemPatches().length }).toEqual(
      {
        メモ: '**太字** と <div>',
        題名だけ: 'saved',
        メモの保存: 'notImplemented',
        送った: 1,
      },
    );
  });

  it('DEVOPS-DATA-SOURCE-42 保存しようとした作業項目の種類がタスクでなくなっていたら、見つからないを返す', async () => {
    // why: DevOps の画面で種類を変えられた作業項目を、タスクとして書き換えないため(計画 devops-work-item-save の「保存の結果」の表)
    const ds = await setup({ workItemTypes: { 1: 'Bug' } });
    const 読んでいた = Task.fromDto({ ...task(1, 121), rev: 1, changedAt: '2026-11-27T01:00:00.000Z' });
    expect((await ds.tasks.save(読んでいた.rename('題名'))).kind).toBe('notFound');
  });
});
