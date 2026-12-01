import { afterEach, describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createAdoDataSource } from '../../src/ports/ado/ado-data-source.js';
import { DataSourceError } from '../../src/ports/data-source.js';
import { createMemorySettingsStore } from '../../src/ports/mock/mock-connection.js';
import type { ConnectionSeed } from '../../src/ports/connection.js';
import type { DataSourceSeed } from '../../src/ports/seed.js';
import { Task } from '../../src/domain/work-item/task.js';
import { WikiPage } from '../../src/domain/wiki/wiki-page.js';
import { must } from '../support/must.js';
import type { TaskFields } from '../../src/ports/types.js';
import { FakeAz } from '../support/fake-az.js';
import type { FakeBoardOptions } from '../support/fake-devops-board.js';
import { startFakeDevOps } from '../support/fake-devops.js';
import { PROJECT, TEAM_A, TEAM_READ_ONLY, connectionSeed, signedIn } from '../support/connection-seed.js';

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

  it('DEVOPS-DATA-SOURCE-34 rev が合わないときの応答が 400・409・412 のどれでも、競合として最新の値を返す', async () => {
    // why: rev が合わないときの本物の状態コードは確かめられていないので、どれでも読み直した rev で競合を決めるため(計画 devops-work-item-save の D1)
    const 結果 = async (status: number) => {
      const ds = await setup({ revMismatchStatus: status });
      const 先 = must(await ds.tasks.get(1));
      const 後 = must(await ds.tasks.get(1));
      await ds.tasks.save(先.rename('先に変えた題名'));
      const result = await ds.tasks.save(後.changeState('done'));
      return result.kind === 'conflict' ? { kind: result.kind, title: result.latest.fields.title, rev: result.latest.rev } : result.kind;
    };
    const 競合 = { kind: 'conflict', title: '先に変えた題名', rev: 2 };
    expect({ 400: await 結果(400), 409: await 結果(409), 412: await 結果(412) }).toEqual({ 400: 競合, 409: 競合, 412: 競合 });
  });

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

  it('DEVOPS-DATA-SOURCE-37 書き込みの権限が無ければ、400 の TF237111 でも 403 でも、権限が無いとして失敗する', async () => {
    // why: PIM の writer が切れた人に、競合や「届きません」ではなく権限が無いことを知らせるため(#25)
    const 結果 = async (status: 400 | 403) => {
      const connection = connectionSeed({ permissions: [{ teamId: TEAM_A.id, read: true, write: status !== 400 }] });
      const { ds, devops } = await setupWithFake({}, { connection });
      if (status === 403)
        devops.respond('_apis/wit/workitems/1', { status: 403, body: JSON.stringify({ message: 'TF401019: access denied' }) });
      return failureOf(ds.tasks.save(must(await ds.tasks.get(1)).rename('題名')));
    };
    expect({ 'TF237111 の 400': await 結果(400), 403: await 結果(403) }).toEqual({ 'TF237111 の 400': 'forbidden', 403: 'forbidden' });
  });
});

describe('DevOps 版は説明・完了条件・メモを DevOps の HTML のまま読み書きする', () => {
  it('DEVOPS-DATA-SOURCE-38 説明・完了条件・メモは、DevOps の HTML を変えずに返す', async () => {
    // why: 書式(太字やリストなど)を消さないよう、アプリは HTML を直さずに扱うため(ADR-0018)
    const ds = await setup({
      data: data({
        tasks: [task(1, 121, { description: '<div>メモ 1</div><div>メモ &amp; 2</div>' })],
        pbis: [{ ...pbi(121), description: '<div>説明</div>', acceptanceCriteria: '<ul><li>条件 1</li></ul>' }],
      }),
    });
    const found = must(await ds.query.getTask(1));
    expect({
      メモ: found.task.description,
      説明: found.parent?.description,
      完了条件: (await ds.query.listBacklog()).pbis[0]?.acceptanceCriteria,
      書く側: must(await ds.pbis.get(121)).fields.acceptanceCriteria,
    }).toEqual({
      メモ: '<div>メモ 1</div><div>メモ &amp; 2</div>',
      説明: '<div>説明</div>',
      完了条件: '<ul><li>条件 1</li></ul>',
      書く側: '<ul><li>条件 1</li></ul>',
    });
  });

  it('DEVOPS-DATA-SOURCE-39 説明・完了条件・メモは、画面から受け取った値を変えずに書く', async () => {
    // why: 利用者が書いた HTML を、アプリが書き換えずにそのまま DevOps に残すため(ADR-0018)
    const { ds, devops } = await setupWithFake();
    await ds.tasks.save(must(await ds.tasks.get(1)).editMemo('<div>a &amp; <b>b</b></div>\nc'));
    await ds.pbis.save(
      must(await ds.pbis.get(121))
        .editDescription('<div>説明</div>')
        .editAcceptanceCriteria('<ul><li>条件</li></ul>'),
    );
    expect(devops.workItemPatches().map((p) => p.ops.slice(1))).toEqual([
      [{ op: 'add', path: '/fields/System.Description', value: '<div>a &amp; <b>b</b></div>\nc' }],
      [
        { op: 'add', path: '/fields/System.Description', value: '<div>説明</div>' },
        { op: 'add', path: '/fields/Microsoft.VSTS.Common.AcceptanceCriteria', value: '<ul><li>条件</li></ul>' },
      ],
    ]);
  });

  it('DEVOPS-DATA-SOURCE-42 保存しようとした作業項目の種類がタスクでなくなっていたら、見つからないを返す', async () => {
    // why: DevOps の画面で種類を変えられた作業項目を、タスクとして書き換えないため(計画 devops-work-item-save の「保存の結果」の表)
    const ds = await setup({ workItemTypes: { 1: 'Bug' } });
    const 読んでいた = Task.fromDto({ ...task(1, 121), rev: 1, changedAt: '2026-11-27T01:00:00.000Z' });
    expect((await ds.tasks.save(読んでいた.rename('題名'))).kind).toBe('notFound');
  });
});

describe('DevOps 版は Wiki のページを読んだ版付きで保存する', () => {
  const ページ12 = '/スプリント/チームA/スプリント 12';
  const ページ13 = '/スプリント/チームA/スプリント 13';
  const ページがある = { data: data({ wikiPages: [{ path: ページ12, content: '## ゴール\nデモする\n' }] }) };

  it('DEVOPS-DATA-SOURCE-50 Wiki のページの保存は、読んだ版を If-Match に付けて本文を送り、新しいページは If-Match を付けずに送る', async () => {
    // why: 読んだ後に DevOps の画面で書き足された文章を上書きしないよう、DevOps に版を確かめさせるため(ADR-0005)
    const { ds, devops } = await setupWithFake(ページがある);
    const 更新 = await ds.wikiPages.save(must(await ds.wikiPages.get(ページ12)).replaceContent('## ゴール\n顧客デモする\n'));
    const 作成 = await ds.wikiPages.save(WikiPage.create(ページ13, '## ゴール\n'));
    expect({
      送った: devops.wikiWrites(),
      版: [更新, 作成].map((r) => (r.kind === 'saved' ? r.value.version : r.kind)),
      読み直し: must(await ds.wikiPages.get(ページ12)).content,
    }).toEqual({
      送った: [
        { path: ページ12, ifMatch: '"1"', content: '## ゴール\n顧客デモする\n' },
        { path: ページ13, ifMatch: null, content: '## ゴール\n' },
      ],
      版: ['2', '1'],
      読み直し: '## ゴール\n顧客デモする\n',
    });
  });

  it('DEVOPS-DATA-SOURCE-51 版が合わないとき・既にあるページを作ろうとしたときの応答が 400・409・412 のどれでも、競合として最新の値を返す', async () => {
    // why: 本物の状態コードは確かめられていないので、どれでも読み直した版で競合を決め、ゴールの当て直しを動かすため(計画 devops-wiki-save の D1)
    const 結果 = async (status: number) => {
      const ds = await setup({ ...ページがある, wikiMismatchStatus: status });
      const 先 = must(await ds.wikiPages.get(ページ12));
      const 後 = must(await ds.wikiPages.get(ページ12));
      await ds.wikiPages.save(先.replaceContent('先に書いた本文'));
      const 古い版 = await ds.wikiPages.save(後.replaceContent('後で書いた本文'));
      const 既にある = await ds.wikiPages.save(WikiPage.create(ページ12, '## ゴール\n'));
      return [古い版, 既にある].map((r) =>
        r.kind === 'conflict' ? { kind: r.kind, latest: r.latest.content, version: r.latest.version } : r.kind,
      );
    };
    const 競合 = { kind: 'conflict', latest: '先に書いた本文', version: '2' };
    expect({ 400: await 結果(400), 409: await 結果(409), 412: await 結果(412) }).toEqual({
      400: [競合, 競合],
      409: [競合, 競合],
      412: [競合, 競合],
    });
  });

  it('DEVOPS-DATA-SOURCE-52 版が合っているのに DevOps がページの保存を受け付けなければ、届かないときと同じ失敗(unavailable)にする', async () => {
    // why: 競合ではない断りを競合と取り違えて、当て直しを繰り返さないため(計画 devops-wiki-save の「保存の結果」の表)
    const ds = await setup({ ...ページがある, rejectWikiWrites: { status: 400, message: 'fake: the page cannot be saved' } });
    const 更新 = await failureOf(ds.wikiPages.save(must(await ds.wikiPages.get(ページ12)).replaceContent('本文')));
    const 作成 = await failureOf(ds.wikiPages.save(WikiPage.create(ページ13, '本文')));
    expect({ 更新, 作成 }).toEqual({ 更新: 'unavailable', 作成: 'unavailable' });
  });

  it('DEVOPS-DATA-SOURCE-53 新しいページの途中のページが無ければ、上から順に空のページを作ってから作り、親のページがあれば途中のページを作らない', async () => {
    // why: DevOps が途中のページを自動で作るかは確かめられていないので、チームで最初のゴールも保存できるようにするため(ADR-0013 の「結果」、計画 devops-wiki-save の D2)
    const { ds, devops } = await setupWithFake({ data: data({ wikiPages: [] }) });
    const 最初 = await ds.wikiPages.save(WikiPage.create('/スプリント/チームA/2026/スプリント 1', '## ゴール\n最初\n'));
    const 二つ目 = await ds.wikiPages.save(WikiPage.create('/スプリント/チームA/2026/スプリント 2', '## ゴール\n次\n'));
    expect({
      結果: [最初.kind, 二つ目.kind],
      送った: devops.wikiWrites().map((w) => ({ path: w.path, ifMatch: w.ifMatch, content: w.content })),
    }).toEqual({
      結果: ['saved', 'saved'],
      送った: [
        { path: '/スプリント', ifMatch: null, content: '' },
        { path: '/スプリント/チームA', ifMatch: null, content: '' },
        { path: '/スプリント/チームA/2026', ifMatch: null, content: '' },
        { path: '/スプリント/チームA/2026/スプリント 1', ifMatch: null, content: '## ゴール\n最初\n' },
        { path: '/スプリント/チームA/2026/スプリント 2', ifMatch: null, content: '## ゴール\n次\n' },
      ],
    });
  });

  it('DEVOPS-DATA-SOURCE-54 Wiki に書く権限が無ければ、403 でも TF401027 でも、権限が無いとして失敗する', async () => {
    // why: Readers のままの人や PIM の writer が切れた人に、「届きません」ではなく権限が無いことを知らせるため(#25、計画 devops-wiki-save の D4)
    const 結果 = async (status: number) => {
      const message = 'TF401027: You need the Git GenericContribute permission to perform this action.';
      const ds = await setup({ ...ページがある, rejectWikiWrites: { status, message } });
      return failureOf(ds.wikiPages.save(must(await ds.wikiPages.get(ページ12)).replaceContent('本文')));
    };
    expect({ 403: await 結果(403), 'TF401027 の 400': await 結果(400) }).toEqual({ 403: 'forbidden', 'TF401027 の 400': 'forbidden' });
  });

  it('DEVOPS-DATA-SOURCE-55 プロジェクトの Wiki が無ければ、ページを書かずに失敗する', async () => {
    // why: Wiki を作るのはページを書くのとは別の書き込みなので、アプリが黙ってプロジェクトの Wiki を作らないため(計画 devops-wiki-save の D5)
    const { ds, devops } = await setupWithFake({ hasProjectWiki: false });
    const result = await failureOf(ds.wikiPages.save(WikiPage.create(ページ13, '## ゴール\n')));
    expect({ result, 送った: devops.wikiWrites().length }).toEqual({ result: 'unavailable', 送った: 0 });
  });
});

describe('DevOps 版は作業項目の種類・状態・並び順をチームのバックログ設定から読む', () => {
  const 状態の更新 = (patches: { id: number; ops: { path: string; value?: unknown }[] }[]) =>
    patches.map((p) => ({ id: p.id, state: p.ops.find((op) => op.path === '/fields/System.State')?.value ?? null }));

  it('DEVOPS-DATA-SOURCE-60 状態を変える保存は、そのチームのプロセスの状態の名前を送る(Scrum のタスクの進行中は In Progress、Agile のタスクの進行中は Active、Agile の PBI の完了は Closed)', async () => {
    // why: 本番(Agile)と試用環境(Scrum)で、状態の名前を固定せずに、そのプロセスの状態の一覧から選んで書くため(ADR-0020)
    const 送った = async (process: 'scrum' | 'agile') => {
      const { ds, devops } = await setupWithFake({ process });
      await ds.tasks.save(must(await ds.tasks.get(1)).changeState('inProgress'));
      await ds.pbis.save(must(await ds.pbis.get(121)).applyComputed({ state: 'done', iterationPath: S12 }));
      return 状態の更新(devops.workItemPatches());
    };
    expect({ Scrum: await 送った('scrum'), Agile: await 送った('agile') }).toEqual({
      Scrum: [
        { id: 1, state: 'In Progress' },
        { id: 121, state: 'Done' },
      ],
      Agile: [
        { id: 1, state: 'Active' },
        { id: 121, state: 'Closed' },
      ],
    });
  });

  it('DEVOPS-DATA-SOURCE-61 プロセスの設定は接続設定ごとに 1 回だけ読み、接続設定を変えると読み直す', async () => {
    // why: プロセスの設定はほとんど変わらないので、30 秒ごとの取り込みのたびに読んで DevOps の混み具合の制限に近づかないため(計画 devops-process-config の D3)
    const devops = await startFakeDevOps({ seed: connectionSeed(), board: { teamId: TEAM_A.id, data: data() } });
    const az = new FakeAz();
    az.set('ok', [signedIn]);
    cleanups.push(
      () => devops.close(),
      () => az.restore(),
    );
    const settings = createMemorySettingsStore(settingsOf());
    const ds = createAdoDataSource({ settings, organizationBaseUrl: devops.organizationBaseUrl });
    const 設定を読んだ回数 = () => devops.requests().filter((p) => p.endsWith('/backlogconfiguration')).length;
    await Promise.all([ds.query.listBacklog(), ds.query.listSprintWorkItems(S12)]);
    await ds.query.getTask(1);
    const 同じ接続設定 = 設定を読んだ回数();
    await settings.save({ ...settingsOf(), pollIntervalSeconds: 60 });
    await ds.query.getTask(1);
    const 間隔だけ変えた = 設定を読んだ回数();
    await settings.save(settingsOf(TEAM_READ_ONLY));
    await ds.query.listBacklog();
    expect({ 同じ接続設定, 間隔だけ変えた, チームを変えた: 設定を読んだ回数() }).toEqual({
      同じ接続設定: 1,
      間隔だけ変えた: 1,
      チームを変えた: 2,
    });
  });

  it('DEVOPS-DATA-SOURCE-62 プロセスの設定を読めなければ、作業項目を問い合わせずに、届かないときと同じ失敗(unavailable)にし、スプリントの一覧は読め、次の要求で設定を読み直す', async () => {
    // why: 状態の一覧を返さない DevOps(確かめていない前提)で、何も出ない画面を正常に見せず、直ったら起動し直さずに読めるようにするため(計画 devops-process-config の D2、D3)
    const { ds, devops } = await setupWithFake();
    devops.respond('_apis/wit/workitemtypes', { status: 200, body: JSON.stringify({ count: 1, value: [{ name: 'Task' }] }) });
    const 失敗 = await failureOf(ds.query.listBacklog());
    const WIQL = devops.requests().some((p) => p.endsWith('/wiql'));
    const スプリント = (await ds.query.listSprints()).sprints.map((s) => s.name);
    devops.clearResponses();
    const 直った後 = (await ds.query.listBacklog()).pbis.map((p) => p.id);
    expect({ 失敗, WIQL, スプリント, 直った後 }).toEqual({
      失敗: 'unavailable',
      WIQL: false,
      スプリント: ['スプリント 12'],
      直った後: [121],
    });
  });

  it('DEVOPS-DATA-SOURCE-63 PBI を未着手に書き戻すとき、今の状態が新規と同じ分類なら状態を送らない', async () => {
    // why: 未着手と新規は DevOps では同じ分類(Proposed)なので、人が付けた New や Approved をアプリが書き換えないため(ADR-0020)
    const { ds, devops } = await setupWithFake({ data: data({ pbis: [{ ...pbi(121), state: 'new' }] }) });
    const 読んだ = must(await ds.pbis.get(121));
    const result = await ds.pbis.save(読んだ.applyComputed({ state: 'approved', iterationPath: 'スクラムアプリ' }));
    expect({ 読んだ状態: 読んだ.fields.state, 送った: 状態の更新(devops.workItemPatches()), kind: result.kind }).toEqual({
      読んだ状態: 'new',
      送った: [{ id: 121, state: null }],
      kind: 'saved',
    });
  });

  it('DEVOPS-DATA-SOURCE-64 人が Resolved にした Story は進行中として読み、進行中を書き戻しても状態を送らない', async () => {
    // why: 人が DevOps で付けた Resolved を、アプリが Active に戻さないため(ADR-0020)
    const { ds, devops } = await setupWithFake({ process: 'agile', stateNames: { 121: 'Resolved' } });
    const 読んだ = must(await ds.pbis.get(121));
    await ds.pbis.save(読んだ.applyComputed({ state: 'committed', iterationPath: S12 }).rename('題名を変えた'));
    expect({ 読んだ状態: 読んだ.fields.state, 送った: 状態の更新(devops.workItemPatches()) }).toEqual({
      読んだ状態: 'committed',
      送った: [{ id: 121, state: null }],
    });
  });

  it('DEVOPS-DATA-SOURCE-65 書きたい分類の状態が無い種類のタスクの状態を変えると、DevOps に送らずに、届かないときと同じ失敗(unavailable)にする', async () => {
    // why: 取り下げの無い種類で、別の分類の状態を書いて間違った状態にしないため(ADR-0020 の「結果」)
    const { ds, devops } = await setupWithFake({ process: 'agile' });
    devops.respond('_apis/wit/workitemtypes', {
      status: 200,
      body: JSON.stringify({
        count: 2,
        value: [
          {
            name: 'User Story',
            states: [
              { name: 'New', category: 'Proposed' },
              { name: 'Active', category: 'InProgress' },
              { name: 'Closed', category: 'Completed' },
              { name: 'Removed', category: 'Removed' },
            ],
          },
          // 取り下げの状態が無いタスク
          {
            name: 'Task',
            states: [
              { name: 'New', category: 'Proposed' },
              { name: 'Active', category: 'InProgress' },
              { name: 'Closed', category: 'Completed' },
            ],
          },
        ],
      }),
    });
    const result = await failureOf(ds.tasks.save(must(await ds.tasks.get(1)).remove()));
    expect({ result, 送った: devops.workItemPatches().length }).toEqual({ result: 'unavailable', 送った: 0 });
  });
});

describe('DevOps 版の Epic と Feature の範囲', () => {
  const OTHER = 'スクラムアプリ\\チームB';
  const feature = (id: number, epicId: number | null, predecessorIds: number[] = []) => ({
    id,
    title: `Feature ${id}`,
    state: 'new' as const,
    epicId,
    predecessorIds,
  });
  const epic = (id: number) => ({ id, title: `Epic ${id}`, state: 'inProgress' as const });

  it('DEVOPS-DATA-SOURCE-70 Feature はチームの PBI の親とチームのエリアのものと、その依存の先 1 段だけを返し、Epic はそれらの親とチームのエリアのものを返し、依存の先としてだけ読んだものはチームの範囲の外とする', async () => {
    // why: 線表に出す Feature を、チームの Story がぶら下がるものとチームが持つものに限り、別のアプリの依存は題名だけ出せるようにし、Epic の候補に別のチームの Epic を混ぜないため(ADR-0020、計画 epic-feature-read の D5)
    const ds = await setup({
      data: data({
        pbis: [
          { ...pbi(121), featureId: 411 },
          { ...pbi(122), featureId: 412 },
          { ...pbi(123), state: 'done', featureId: 413 },
        ],
        tasks: [],
        features: [
          feature(411, 501, [415]),
          feature(412, 504),
          feature(413, null),
          feature(414, 501, [413]),
          feature(415, 503, [416]),
          feature(416, 504),
        ],
        epics: [epic(501), epic(502), epic(503), epic(504)],
      }),
      // チームのエリアにあるのは、PBI 121・123、Feature 414、Epic 502 だけ
      areaPaths: { 122: OTHER, 411: OTHER, 412: OTHER, 413: OTHER, 415: OTHER, 416: OTHER, 501: OTHER, 503: OTHER, 504: OTHER },
    });
    const { epics, features } = await ds.query.listEpicsAndFeatures();
    expect({
      features: features.map((f) => ({ id: f.id, epicId: f.epicId, predecessorIds: f.predecessorIds, inTeamScope: f.inTeamScope })),
      epics: epics.map((e) => ({ id: e.id, inTeamScope: e.inTeamScope })),
    }).toEqual({
      features: [
        { id: 411, epicId: 501, predecessorIds: [415], inTeamScope: true },
        { id: 413, epicId: null, predecessorIds: [], inTeamScope: true },
        { id: 414, epicId: 501, predecessorIds: [413], inTeamScope: true },
        { id: 415, epicId: 503, predecessorIds: [416], inTeamScope: false },
      ],
      epics: [
        { id: 501, inTeamScope: true },
        { id: 502, inTeamScope: true },
        { id: 503, inTeamScope: false },
      ],
    });
  });

  it('DEVOPS-DATA-SOURCE-71 PBI の親や Feature の親が、Feature や Epic のレベルの種類でなければ、親の番号を返さない', async () => {
    // why: DevOps では Story を Epic の直下や別の Story の下にも付けられるので、Epic や Story を Feature として線表に出さないため(計画 epic-feature-read の D4)
    const ds = await setup({
      data: data({
        pbis: [pbi(121), pbi(122), { ...pbi(123), featureId: 412 }],
        tasks: [],
        features: [feature(411, null), feature(412, 501)],
        epics: [epic(501)],
      }),
      // PBI 121 は Epic の直下、PBI 122 は PBI 121 の下、Feature 411 は Feature 412 の下
      parentIds: { 121: 501, 122: 121, 411: 412 },
    });
    const { features } = await ds.query.listEpicsAndFeatures();
    expect({
      PBI: Object.fromEntries((await ds.query.listBacklog()).pbis.map((p) => [p.id, p.featureId])),
      Feature: Object.fromEntries(features.map((f) => [f.id, f.epicId])),
    }).toEqual({
      PBI: { 121: null, 122: null, 123: 412 },
      Feature: { 411: null, 412: 501 },
    });
  });
});

describe('DevOps 版はタスクとストーリーを作り、タスクの親を付け替える', () => {
  const 送った項目 = (ops: readonly { op: string; path: string; value?: unknown }[]) => ops.map((o) => [o.op, o.path, o.value]);
  const 親のリンク = (id: number) => ({
    rel: 'System.LinkTypes.Hierarchy-Reverse',
    url: expect.stringMatching(new RegExp(`/_apis/wit/workItems/${id}$`)),
  });

  it('DEVOPS-DATA-SOURCE-72 タスクの作成は、タスクのレベルの既定の種類で、タイトル・スプリント・チームの既定のエリア・タグ・親のリンクだけを送る', async () => {
    // why: DevOps の画面でチームのボードから足したときと同じ種類とエリアで作り、作ったタスクがスプリント画面(チームのエリアで絞る)から消えないようにするため(計画 devops-work-item-create の D1、D2、D5)
    const { ds, devops } = await setupWithFake({ process: 'agile' });
    await ds.tasks.create({ title: 'タスク分解', parentId: 121, iterationPath: S12, tags: ['app-decompose'] });
    await ds.tasks.create({ title: 'チームタスク', parentId: null, iterationPath: 'スクラムアプリ' });
    expect(devops.workItemCreates().map((c) => ({ type: c.type, ops: 送った項目(c.ops) }))).toEqual([
      {
        type: 'Task',
        ops: [
          ['add', '/fields/System.Title', 'タスク分解'],
          ['add', '/fields/System.IterationPath', S12],
          ['add', '/fields/System.AreaPath', AREA],
          ['add', '/fields/System.Tags', 'app-decompose'],
          ['add', '/relations/-', 親のリンク(121)],
        ],
      },
      {
        type: 'Task',
        ops: [
          ['add', '/fields/System.Title', 'チームタスク'],
          ['add', '/fields/System.IterationPath', 'スクラムアプリ'],
          ['add', '/fields/System.AreaPath', AREA],
        ],
      },
    ]);
  });

  it('DEVOPS-DATA-SOURCE-73 Feature なしのストーリーの作成は、要求のレベルの既定の種類で、タイトル・バックログの一番上のパス・チームの既定のエリアだけを送り、親のリンクを付けない', async () => {
    // why: チームが決めた既定の種類(1 つ目とは限らない)で作り、Feature を選ばなければ親を付けないため(計画 devops-work-item-create の D2、D4、devops-story-feature-link)
    const { ds, devops } = await setupWithFake({ process: 'custom', defaultPbiType: 'Ticket' });
    const created = await ds.pbis.create({ title: '新しいストーリー', featureId: null });
    expect({
      送った: devops.workItemCreates().map((c) => ({ type: c.type, ops: 送った項目(c.ops) })),
      読み直し: must(await ds.pbis.get(created.id)).fields.state,
    }).toEqual({
      送った: [
        {
          type: 'Ticket',
          ops: [
            ['add', '/fields/System.Title', '新しいストーリー'],
            ['add', '/fields/System.IterationPath', 'スクラムアプリ'],
            ['add', '/fields/System.AreaPath', AREA],
          ],
        },
      ],
      読み直し: 'new',
    });
  });

  it('DEVOPS-DATA-SOURCE-74 親の付け替えは、読んだ rev の確かめと、今の親のリンクを(並びの位置で)外す操作と、新しい親のリンクを足す操作を、この順に 1 回の更新で送る', async () => {
    // why: DevOps は親を 1 つしか持てないので、外すのと足すのを 1 回の更新にし、途中で失敗して親の無いタスクが残らないようにするため(計画 devops-work-item-create の D6)
    // 依存のリンクを 2 つ持つタスクにし、親のリンクの位置が 0 でないことを確かめる
    const { ds, devops } = await setupWithFake({
      data: data({ pbis: [pbi(121), pbi(122)], tasks: [task(1, null), task(2, null), task(3, 121, { predecessorIds: [1, 2] })] }),
    });
    const 読んだ = must(await ds.tasks.get(3));
    await ds.tasks.save(読んだ.attachTo(122));
    expect(devops.workItemPatches().map((p) => ({ id: p.id, ops: 送った項目(p.ops) }))).toEqual([
      {
        id: 3,
        ops: [
          ['test', '/rev', 読んだ.rev],
          ['remove', '/relations/2', undefined],
          ['add', '/relations/-', 親のリンク(122)],
        ],
      },
    ]);
  });

  it('DEVOPS-DATA-SOURCE-91 親を外す保存は、読んだ rev の確かめと、今の親のリンクを(並びの位置で)外す操作だけを、1 回の更新で送る', async () => {
    // why: 親のリンクだけを外し、エリアやスプリントは変えずに、タスクをそのままチームタスクとして残すため(計画 devops-task-detach の D1、D2。2026-12-01 Yuki の決定)
    // 依存のリンクを 2 つ持つタスクにし、親のリンクの位置が 0 でないことを確かめる
    const { ds, devops } = await setupWithFake({
      data: data({ pbis: [pbi(121)], tasks: [task(1, null), task(2, null), task(3, 121, { predecessorIds: [1, 2] })] }),
    });
    const 読んだ = must(await ds.tasks.get(3));
    await ds.tasks.save(読んだ.detach());
    expect(devops.workItemPatches().map((p) => ({ id: p.id, ops: 送った項目(p.ops) }))).toEqual([
      {
        id: 3,
        ops: [
          ['test', '/rev', 読んだ.rev],
          ['remove', '/relations/2', undefined],
        ],
      },
    ]);
  });

  it('DEVOPS-DATA-SOURCE-92 親を外す前に他の人が親を外していたら、更新を送らずに競合として最新(親なし)を返す', async () => {
    // why: 外すリンクが無いのに版だけを上げる更新を送らず、呼び出し元が最新の親(なし)と比べて決め直せるようにするため(計画 devops-task-detach の D3)
    const { ds, devops } = await setupWithFake({ data: data({ pbis: [pbi(121)], tasks: [task(3, 121)] }) });
    const 読んだ = must(await ds.tasks.get(3));
    await ds.tasks.save(must(await ds.tasks.get(3)).detach());
    const 送った数 = devops.workItemPatches().length;
    const result = await ds.tasks.save(読んだ.detach());
    expect({
      結果: result.kind === 'conflict' ? ['conflict', result.latest.fields.parentId, result.latest.rev > 読んだ.rev] : result.kind,
      送った: devops.workItemPatches().length - 送った数,
    }).toEqual({ 結果: ['conflict', null, true], 送った: 0 });
  });

  it('DEVOPS-DATA-SOURCE-75 作成の権限が無ければ、400 の TF237111 でも 403 でも、権限が無いとして失敗する', async () => {
    // why: PIM の writer が切れた人に、「届きません」ではなく権限が無いことを知らせるため(#25)
    const 結果 = async (status: 400 | 403) => {
      const connection = connectionSeed({ permissions: [{ teamId: TEAM_A.id, read: true, write: status !== 400 }] });
      const { ds, devops } = await setupWithFake({}, { connection });
      if (status === 403)
        devops.respond('_apis/wit/workitems/$', { status: 403, body: JSON.stringify({ message: 'TF401019: access denied' }) });
      return failureOf(ds.tasks.create({ title: '題名', parentId: null, iterationPath: S12 }));
    };
    expect({ 'TF237111 の 400': await 結果(400), 403: await 結果(403) }).toEqual({ 'TF237111 の 400': 'forbidden', 403: 'forbidden' });
  });

  it('DEVOPS-DATA-SOURCE-76 DevOps が作成を受け付けないか、チームの既定のエリアが無ければ、作ったことにせず、届かないときと同じ失敗(unavailable)にする', async () => {
    // why: 無いスプリントや規則に合わない値で断られたときに、作れたように見せないため。エリアが無いと作ったものがチームの範囲に入らないため(計画 devops-work-item-create の D1)
    const 断られる = await setupWithFake();
    const エリアが無い = await setupWithFake({ teamAreas: [] });
    expect({
      無いスプリント: await failureOf(断られる.ds.tasks.create({ title: '題名', parentId: null, iterationPath: 'スクラムアプリ\\無い' })),
      エリアが無い: await failureOf(エリアが無い.ds.pbis.create({ title: '題名', featureId: null })),
      作った: (await 断られる.ds.query.listBacklog()).teamTasks.length,
      エリアが無いときに送った: エリアが無い.devops.workItemCreates().length,
    }).toEqual({ 無いスプリント: 'unavailable', エリアが無い: 'unavailable', 作った: 0, エリアが無いときに送った: 0 });
  });

  it('DEVOPS-DATA-SOURCE-77 作成の URL のパスには、プロセスの設定で読んだ種類の名前をエンコードして入れる', async () => {
    // why: URL のパスに入れる値で別の API へトークン付きで送らないよう、DevOps から読んだ種類の名前だけを、区切りにならない形で入れるため(docs/design/security.md、計画 devops-work-item-create の Q3)
    const { ds, devops } = await setupWithFake({ process: 'agile' });
    await ds.pbis.create({ title: '題名', featureId: null });
    expect(devops.requests().filter((r) => r.includes('/_apis/wit/workitems/$'))).toEqual([
      `/my-org/${PROJECT.id}/_apis/wit/workitems/$User%20Story`,
    ]);
  });

  it('DEVOPS-DATA-SOURCE-90 Feature を付けたストーリーの作成は、同じ 1 回の要求で、その Feature への親のリンクを足す', async () => {
    // why: 作ってから別の要求でリンクを足すと、途中で失敗したときに Feature の無いストーリーが残り、線表にも Epic の絞り込みにも出ないため(計画 devops-story-feature-link の D1)
    const { ds, devops } = await setupWithFake({
      data: data({
        pbis: [pbi(121)],
        tasks: [],
        features: [{ id: 411, title: 'Feature 411', state: 'new', epicId: 501, predecessorIds: [] }],
        epics: [{ id: 501, title: 'Epic 501', state: 'inProgress' }],
      }),
    });
    const created = await ds.pbis.create({ title: '新しいストーリー', featureId: 411 });
    expect({
      送った: devops.workItemCreates().map((c) => 送った項目(c.ops)),
      更新: devops.workItemPatches().length,
      featureId: created.featureId,
    }).toEqual({
      送った: [
        [
          ['add', '/fields/System.Title', '新しいストーリー'],
          ['add', '/fields/System.IterationPath', 'スクラムアプリ'],
          ['add', '/fields/System.AreaPath', AREA],
          ['add', '/relations/-', 親のリンク(411)],
        ],
      ],
      更新: 0,
      featureId: 411,
    });
  });
});

describe('DevOps 版はタスクの依存を、開いたタスクの Predecessor のリンクとして書く', () => {
  const 送った項目 = (ops: readonly { op: string; path: string; value?: unknown }[]) => ops.map((o) => [o.op, o.path, o.value]);
  const 依存のリンク = (id: number) => ({
    rel: 'System.LinkTypes.Dependency-Reverse',
    url: expect.stringMatching(new RegExp(`/_apis/wit/workItems/${id}$`)),
  });

  it('DEVOPS-DATA-SOURCE-95 依存を足す保存は、読んだ rev の確かめと、依存の先への Predecessor のリンクを足す操作を 1 回の更新で送る', async () => {
    // why: 利用者が変えているのは開いたタスクの依存なので、そのタスクの版で競合を確かめ、アプリが読む Predecessor のリンクと同じ所に書くため(計画 devops-task-dependency の D1、Q1)
    const { ds, devops } = await setupWithFake({ data: data({ pbis: [pbi(121)], tasks: [task(1, 121), task(2, 121)] }) });
    const 読んだ = must(await ds.tasks.get(2));
    const result = await ds.tasks.save(読んだ.dependOn(1));
    expect({
      送った: devops.workItemPatches().map((p) => ({ id: p.id, ops: 送った項目(p.ops) })),
      結果: result.kind === 'saved' ? result.value.fields.predecessorIds : result.kind,
    }).toEqual({
      送った: [
        {
          id: 2,
          ops: [
            ['test', '/rev', 読んだ.rev],
            ['add', '/relations/-', 依存のリンク(1)],
          ],
        },
      ],
      結果: [1],
    });
  });

  it('DEVOPS-DATA-SOURCE-96 依存を外す保存は、その依存の先への Predecessor のリンクだけを並びの位置で外し、2 つ外すときは大きい位置から外す', async () => {
    // why: 前の位置から外すと後ろの位置がずれて別のリンクを外してしまい、Successor のリンクや親のリンクを依存と取り違えないため(計画 devops-task-dependency の D2)
    // #3 のリンクは [依存 #1, 依存 #2, 依存 #4, Successor #5, 親 #121] の並び
    const { ds, devops } = await setupWithFake({
      data: data({
        pbis: [pbi(121)],
        tasks: [
          task(1, null),
          task(2, null),
          task(4, null),
          task(3, 121, { predecessorIds: [1, 2, 4] }),
          task(5, null, { predecessorIds: [3] }),
        ],
      }),
    });
    const 読んだ = must(await ds.tasks.get(3));
    await ds.tasks.save(読んだ.removeDependency(2));
    const 次に読んだ = must(await ds.tasks.get(3));
    await ds.tasks.save(次に読んだ.removeDependency(1).removeDependency(4));
    expect({
      送った: devops.workItemPatches().map((p) => 送った項目(p.ops)),
      読み直し: must(await ds.tasks.get(3)).fields,
    }).toEqual({
      送った: [
        [
          ['test', '/rev', 読んだ.rev],
          ['remove', '/relations/1', undefined],
        ],
        [
          ['test', '/rev', 次に読んだ.rev],
          ['remove', '/relations/1', undefined],
          ['remove', '/relations/0', undefined],
        ],
      ],
      読み直し: expect.objectContaining({ predecessorIds: [], parentId: 121 }),
    });
  });

  it('DEVOPS-DATA-SOURCE-97 DevOps が依存の追加を断ったら(循環など)、rev が変わっていなければ保存したことにせず、届かないときと同じ失敗にする', async () => {
    // why: 循環を断るときの応答の形は確かめていないので、形で見分けて違う知らせを出さず、保存できたようにも見せないため(計画 devops-task-dependency の D4)
    const { ds } = await setupWithFake({ data: data({ pbis: [pbi(121)], tasks: [task(1, 121, { predecessorIds: [2] }), task(2, 121)] }) });
    const 読んだ = must(await ds.tasks.get(2));
    expect({
      失敗: await failureOf(ds.tasks.save(読んだ.dependOn(1))),
      読み直し: must(await ds.tasks.get(2)).fields.predecessorIds,
    }).toEqual({ 失敗: 'unavailable', 読み直し: [] });
  });
});

describe('DevOps 版はバックログの並べ替えを、チームの並べ替えの API で書く', () => {
  /** 並び順が 121, 122, 123, 124 のバックログ。123 は完了、125 はチームのエリアの外 */
  const 並べ替えのデータ = () =>
    data({
      pbis: [pbi(121), pbi(122), { ...pbi(123), state: 'done' }, pbi(124), pbi(125)],
      tasks: [],
    });
  const 外のエリア = { areaPaths: { 125: 'スクラムアプリ\\別のチーム' } };

  it('DEVOPS-DATA-SOURCE-85 並べ替えは、チームの並べ替えの API に、動かすストーリーと、DevOps の今の順から決めた前後の作業項目を送る', async () => {
    // why: 並び順の値は DevOps に付けさせ、完了で一覧に出ないストーリーをまたいでも、DevOps の今の順で基準のすぐ前(後ろ)に入れるため(計画 devops-backlog-reorder の D1)
    const { ds, devops } = await setupWithFake({ data: 並べ替えのデータ(), ...外のエリア });
    const 前へ = await ds.pbis.move(124, { before: 122 });
    const 後ろへ = await ds.pbis.move(121, { after: 122 });
    expect({
      結果: [前へ.kind, 後ろへ.kind],
      送った: devops.reorders(),
      経路: devops.requests().filter((r) => r.includes('workitemsorder')),
      順: (await ds.query.listBacklog()).pbis.map((p) => p.id),
    }).toEqual({
      結果: ['moved', 'moved'],
      送った: [
        { ids: [124], previousId: 121, nextId: 122, parentId: 0 },
        { ids: [121], previousId: 122, nextId: 0, parentId: 0 },
      ],
      経路: [
        `/my-org/${PROJECT.id}/${TEAM_A.id}/_apis/work/workitemsorder`,
        `/my-org/${PROJECT.id}/${TEAM_A.id}/_apis/work/workitemsorder`,
      ],
      順: [124, 122, 121],
    });
  });

  it('DEVOPS-DATA-SOURCE-86 既にその位置にあるか、基準が完了かチームのエリアの外なら、並べ替えの API を呼ばない', async () => {
    // why: 何も変えないのに版を上げない。チームのバックログに出ていないストーリーの前後に入れないため(計画 devops-backlog-reorder の D2、D3)
    const { ds, devops } = await setupWithFake({ data: 並べ替えのデータ(), ...外のエリア });
    expect({
      既にその位置: (await ds.pbis.move(121, { before: 122 })).kind,
      完了が基準: (await ds.pbis.move(121, { before: 123 })).kind,
      外のエリアが基準: (await ds.pbis.move(121, { after: 125 })).kind,
      外のエリアを動かす: (await ds.pbis.move(125, { before: 121 })).kind,
      送った: devops.reorders().length,
      版: must(await ds.pbis.get(121)).rev,
    }).toEqual({
      既にその位置: 'moved',
      完了が基準: 'notFound',
      外のエリアが基準: 'notFound',
      外のエリアを動かす: 'notFound',
      送った: 0,
      版: 1,
    });
  });

  it('DEVOPS-DATA-SOURCE-87 並べ替えの権限が無ければ、403 でも 400 の TF237111 でも、権限が無いとして失敗する', async () => {
    // why: Readers の人(#25 で確かめた)や PIM の writer が切れた人に、「届きません」ではなく権限が無いことを知らせるため
    const 結果 = async (status: 400 | 403) => {
      const connection = connectionSeed({ permissions: [{ teamId: TEAM_A.id, read: true, write: status !== 400 }] });
      const { ds, devops } = await setupWithFake({ data: 並べ替えのデータ() }, { connection });
      if (status === 403)
        devops.respond('_apis/work/workitemsorder', { status: 403, body: JSON.stringify({ message: 'TF401019: access denied' }) });
      return failureOf(ds.pbis.move(124, { before: 121 }));
    };
    expect({ 'TF237111 の 400': await 結果(400), 403: await 結果(403) }).toEqual({ 'TF237111 の 400': 'forbidden', 403: 'forbidden' });
  });

  it('DEVOPS-DATA-SOURCE-88 DevOps が並べ替えを受け付けなければ、届かないときと同じ失敗(unavailable)にする', async () => {
    // why: 並べ替えられたように見せず、画面が知らせを出して DevOps の今の順に読み直すため(計画 backlog-reorder)
    const { ds, devops } = await setupWithFake({ data: 並べ替えのデータ() });
    devops.respond('_apis/work/workitemsorder', { status: 400, body: JSON.stringify({ message: 'VS403000: invalid reorder' }) });
    expect({
      失敗: await failureOf(ds.pbis.move(124, { before: 121 })),
      順: (await ds.query.listBacklog()).pbis.map((p) => p.id),
    }).toEqual({ 失敗: 'unavailable', 順: [121, 122, 124, 125] });
  });
});
