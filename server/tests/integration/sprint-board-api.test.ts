import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import type { SettingsStore } from '../../src/ports/connection.js';
import { createApp } from '../../src/http/app.js';
import { createAdoDataSource } from '../../src/ports/ado/ado-data-source.js';
import { DataSourceError, type DataSource } from '../../src/ports/data-source.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed, sprintId } from '../../src/ports/mock/sample-seed.js';
import type { DataSourceSeed } from '../../src/ports/seed.js';
import { FakeAz } from '../support/fake-az.js';
import { startFakeDevOps } from '../support/fake-devops.js';
import { PROJECT, TEAM_A, connectionSeed, signedIn } from '../support/connection-seed.js';

const PORT = 4870;
const TOKEN = 'test-session-token';
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}` };
/** 接続設定のプロジェクトの DevOps の URL(計画 devops-links) */
const プロジェクトのURL = `https://dev.azure.com/my-org/${encodeURIComponent('スクラムアプリ')}`;
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function getSprintBoard(
  data: DataSource,
  {
    settings = チームAの設定,
    settingsStore = createMemorySettingsStore(settings),
    today = TODAY,
    sprint,
  }: { settings?: ConnectionSettings | null; settingsStore?: SettingsStore; today?: string; sprint?: string } = {},
) {
  const app = createApp({
    port: PORT,
    sessionToken: TOKEN,
    staticRoot,
    dataSource: 'mock',
    data,
    connection: createMockConnection(connectionSeed()),
    settings: settingsStore,
    today: () => today,
    log: () => {},
  });
  const path = sprint === undefined ? '/api/sprint-board' : `/api/sprint-board?sprint=${encodeURIComponent(sprint)}`;
  const res = await app.request(path, { headers });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const mockData = (seed: DataSourceSeed = sampleSeed(TODAY)) =>
  createMockDataSource({ seed, now: () => new Date('2026-11-27T01:00:00.000Z') });

/** DevOps 版を、サンプルデータを入れた偽の DevOps サーバーと偽の az に向ける */
async function devOpsData(settings: ConnectionSettings = チームAの設定) {
  const devops = await startFakeDevOps({ seed: connectionSeed(), board: { teamId: TEAM_A.id, data: sampleSeed(TODAY) } });
  const az = new FakeAz();
  az.set('ok', [signedIn]);
  cleanups.push(
    () => devops.close(),
    () => az.restore(),
  );
  return createAdoDataSource({ settings: createMemorySettingsStore(settings), organizationBaseUrl: devops.organizationBaseUrl });
}

type Lane = { pbi: { id: number }; doneCount: number; totalCount: number };

describe('スプリント画面の API', () => {
  it('SPRINT-BOARD-API-1 モック版で、今日を含むスプリントの見出し、進捗、レーン、人を返し、ゴールは返さない', async () => {
    // why: スプリント画面を開くと、デイリースクラムで話すことが 1 回の読み込みで全部そろうようにするため
    const { status, body } = await getSprintBoard(mockData());
    const progress = body.progress as {
      planned: { done: number; total: number };
      unplanned: { done: number; total: number };
      todayRatio: number;
    };
    expect({
      status,
      kind: body.kind,
      sprint: body.sprint,
      goal: 'goal' in body,
      progress: [progress.planned.done, progress.planned.total, progress.unplanned.done, progress.unplanned.total, progress.todayRatio],
      lanes: (body.lanes as Lane[]).map((l) => [l.pbi.id, l.doneCount, l.totalCount]),
      teamLane: [(body.teamLane as Lane).doneCount, (body.teamLane as Lane).totalCount],
      completedPbis: body.completedPbis,
      people: body.people,
    }).toEqual({
      status: 200,
      kind: 'found',
      sprint: {
        id: sprintId(12),
        name: 'スプリント 12',
        startDate: '2026-11-25',
        finishDate: '2026-12-08',
        businessDays: { elapsed: 3, total: 10 },
      },
      goal: false,
      progress: [5, 11, 1, 3, 0.3],
      lanes: [
        [121, 2, 4],
        [122, 0, 3],
        [123, 0, 1],
      ],
      teamLane: [1, 3],
      completedPbis: [{ id: 120, title: '開発環境を用意する', doneCount: 3, totalCount: 3 }],
      people: [
        { id: 'dev1', displayName: 'dev1' },
        { id: 'dev2', displayName: 'dev2' },
      ],
    });
  });

  it('SPRINT-BOARD-API-2 DevOps 版でも、偽の DevOps サーバーのデータから同じ形で返す', async () => {
    // why: モック版で作った画面が、DevOps 版でも同じに出ることを、ポートからリードモデルまで通して確かめるため
    const モック版 = await getSprintBoard(mockData());
    const DevOps版 = await getSprintBoard(await devOpsData());
    expect(DevOps版).toEqual(モック版);
  });

  it('SPRINT-BOARD-API-3 今日を含むスプリントが無ければ、無い理由と今日と、案内に使うスプリントの名前と期間と、DevOps のチームの設定の URL を返す', async () => {
    // why: 今日を含むスプリントが無くても、画面がエラーではなく、理由ごとの案内を出せるようにするため。ID と Iteration のパスは画面で使わないので返さない。
    // 全部終わっていれば、次のスプリントを作ってもらうチームの設定を DevOps で開けるようにする(計画 devops-links の D3)
    expect(await getSprintBoard(mockData(), { today: '2027-06-01' })).toEqual({
      status: 200,
      body: {
        kind: 'noCurrentSprint',
        today: '2027-06-01',
        reason: { kind: 'ended', last: { name: 'スプリント 13', startDate: '2026-12-09', finishDate: '2026-12-22' } },
        previous: { id: sprintId(13) },
        next: null,
        planNext: null,
        devOps: { kind: 'teamSettings', url: `${プロジェクトのURL}/${encodeURIComponent('チームA')}/_settings/work-team?_a=iterations` },
      },
    });
  });

  it('SPRINT-BOARD-API-4 接続設定が無ければ、接続設定が無いと返す', async () => {
    // why: 初めて起動した人を、エラーではなく接続設定の画面へ案内するため(計画の D9)
    expect(await getSprintBoard(mockData(), { settings: null })).toEqual({ status: 200, body: { kind: 'notConfigured' } });
  });

  it('SPRINT-BOARD-API-5 接続先のチームが見つからなければ、404 で見つからないと返す', async () => {
    // why: DevOps でチームが消されたことを、画面が接続設定へ案内できるようにするため(計画の D9)
    const 消えたチーム = { ...チームAの設定, team: { id: 'ffffffff-ffff-4fff-bfff-ffffffffffff', name: '消えたチーム' } };
    expect(await getSprintBoard(await devOpsData(消えたチーム), { settings: 消えたチーム })).toEqual({
      status: 404,
      body: { error: 'connectionTargetNotFound' },
    });
  });

  it('SPRINT-BOARD-API-6 スプリント画面とバックログ画面は Wiki を読まず、Wiki の権限が無くても出せる', async () => {
    // why: Wiki のスプリントページは権限の都合で使えないと分かったので、置き場所の別案を考えるまでゴールを出さず、Wiki の権限の有無で画面が出なくならないようにするため(2026-12-01 Yuki)
    const 読めない = mockData();
    const data: DataSource = {
      ...読めない,
      query: {
        ...読めない.query,
        getWikiPage: async () => {
          throw new DataSourceError('forbidden', 'Wiki を読む権限が無い');
        },
      },
    };
    const board = await getSprintBoard(data);
    const app = createApp({
      port: PORT,
      sessionToken: TOKEN,
      staticRoot,
      dataSource: 'mock',
      data,
      connection: createMockConnection(connectionSeed()),
      settings: createMemorySettingsStore(チームAの設定),
      today: () => TODAY,
      log: () => {},
    });
    const backlog = await app.request('/api/backlog', { headers });
    const plan = ((await backlog.json()) as { plan: Record<string, unknown> }).plan;
    expect({
      画面: [board.status, board.body.kind, 'goal' in board.body],
      バックログ: [backlog.status, 'goal' in plan],
    }).toEqual({ 画面: [200, 'found', false], バックログ: [200, false] });
  });

  it('SPRINT-BOARD-API-7 接続設定のファイルが読めなければ、接続設定が無いと返す', async () => {
    // why: 壊れた設定のファイルでも、エラーの画面ではなく接続設定の画面へ案内し、保存し直してもらうため(計画の D9)
    const 読めない: SettingsStore = { load: async () => ({ kind: 'unreadable' }), save: async () => {} };
    expect(await getSprintBoard(mockData(), { settingsStore: 読めない })).toEqual({ status: 200, body: { kind: 'notConfigured' } });
  });
});

describe('スプリント画面の API で前後のスプリントへ移る', () => {
  /** スプリントの名前と、前後と、今日のスプリントか */
  const 見出しと前後 = (body: Record<string, unknown>) => ({
    kind: body.kind,
    name: (body.sprint as { name: string } | undefined)?.name,
    previous: body.previous,
    next: body.next,
    isCurrent: body.isCurrent,
  });

  it('SPRINT-BOARD-API-8 前のスプリントを指定すると、そのスプリントの中身と前後を返し、今日のスプリントではなく今日の線も無いと返す', async () => {
    // why: 終わったスプリントを振り返るときに、そのスプリントのゴールと進捗を同じ画面で見られるようにするため(計画 sprint-navigation の D8、D10)
    const { status, body } = await getSprintBoard(mockData(), { sprint: sprintId(11) });
    expect({ status, ...見出しと前後(body), todayRatio: (body.progress as { todayRatio: number | null }).todayRatio }).toEqual({
      status: 200,
      kind: 'found',
      name: 'スプリント 11',
      previous: null,
      next: { id: sprintId(12) },
      isCurrent: false,
      todayRatio: null,
    });
  });

  it('SPRINT-BOARD-API-9 指定しなければ、今日を含むスプリントの前後と、今日のスプリントだと返す', async () => {
    // why: 開いた直後の今日のスプリントからも、前後のスプリントへ移れるようにするため
    const { body } = await getSprintBoard(mockData());
    expect(見出しと前後(body)).toEqual({
      kind: 'found',
      name: 'スプリント 12',
      previous: { id: sprintId(11) },
      next: { id: sprintId(13) },
      isCurrent: true,
    });
  });

  it('SPRINT-BOARD-API-10 今日を含むスプリントを指定すると、今日のスプリントだと返す', async () => {
    // why: 前に移ってから次で今日のスプリントに戻ったときに、「今日のスプリントへ」を消せるようにするため(計画の D8)
    const { body } = await getSprintBoard(mockData(), { sprint: sprintId(12) });
    expect(見出しと前後(body)).toEqual({
      kind: 'found',
      name: 'スプリント 12',
      previous: { id: sprintId(11) },
      next: { id: sprintId(13) },
      isCurrent: true,
    });
  });

  it('SPRINT-BOARD-API-11 一覧に無いスプリントを指定すると、見つからないと返す', async () => {
    // why: 見ている間に DevOps でスプリントが消されても、エラーではなく案内を出せるようにするため(計画の D5)
    expect(await getSprintBoard(mockData(), { sprint: sprintId(99) })).toEqual({ status: 200, body: { kind: 'sprintNotFound' } });
  });

  it('SPRINT-BOARD-API-12 スプリントの指定が空なら、指定しないときと同じに返す', async () => {
    // why: 指定の無い要求と空の指定で、違う画面を出さないため(計画の D9)
    expect(await getSprintBoard(mockData(), { sprint: '' })).toEqual(await getSprintBoard(mockData()));
  });

  it('SPRINT-BOARD-API-13 見ているスプリントの id を返す', async () => {
    // why: 画面がタスクを追加するときに、見ているスプリントを id で送り返せるようにするため(計画 task-create の D2)
    const [今日, 前] = await Promise.all([getSprintBoard(mockData()), getSprintBoard(mockData(), { sprint: sprintId(11) })]);
    expect({ 今日: (今日.body.sprint as { id: string }).id, 前: (前.body.sprint as { id: string }).id }).toEqual({
      今日: sprintId(12),
      前: sprintId(11),
    });
  });
});

describe('スプリント画面から DevOps を開く', () => {
  /** そのスプリントの DevOps のタスクボードの URL */
  const タスクボード = (n: number) =>
    `${プロジェクトのURL}/_sprints/taskboard/${encodeURIComponent('チームA')}/${encodeURIComponent('スクラムアプリ')}/${encodeURIComponent(`スプリント ${n}`)}`;

  it('SPRINT-BOARD-API-15 見ているスプリントの DevOps のタスクボードの URL を返し、前のスプリントを見ればそのスプリントの URL を返す', async () => {
    // why: 見出しの「DevOpsで開く ↗」で、プロジェクト・チーム・スプリントを選び直さずに、見ているスプリントを DevOps で開けるようにするため(計画 devops-links の D1、D2)
    const [今日, 前] = await Promise.all([getSprintBoard(mockData()), getSprintBoard(mockData(), { sprint: sprintId(11) })]);
    expect({ 今日: 今日.body.devOpsUrl, 前: 前.body.devOpsUrl }).toEqual({ 今日: タスクボード(12), 前: タスクボード(11) });
  });

  it('SPRINT-BOARD-API-16 スプリントが始まる前なら、次に始まるスプリントのタスクボードの URL を返す', async () => {
    // why: 空の状態の「DevOpsでスプリントを見る ↗」で、これから始まるスプリントの中身を DevOps で確かめられるようにするため(計画 devops-links の D3)
    const { body } = await getSprintBoard(mockData(), { today: '2026-11-01' });
    expect({ reason: (body.reason as { kind: string }).kind, devOps: body.devOps }).toEqual({
      reason: 'notStarted',
      devOps: { kind: 'sprint', url: タスクボード(11) },
    });
  });
});

describe('Epic を選んだときのスプリント画面', () => {
  it('SPRINT-BOARD-API-14 Epic を選んでいても、スプリント画面は Epic で絞らない', async () => {
    // why: スプリントはチームのもので、Epic の切り替えの時期に前の Epic の残りがデイリーで見えなくなるのを防ぐため(ADR-0020)
    const [絞った, すべて] = await Promise.all([
      getSprintBoard(mockData(), { settings: { ...チームAの設定, epic: { id: 90, name: '申請フォーム' } } }),
      getSprintBoard(mockData()),
    ]);
    expect(絞った).toEqual(すべて);
  });
});

describe('カードの着手可能と依存待ち', () => {
  it('SPRINT-BOARD-API-20 カードに着手可能か依存待ちを返し、スプリントの外の依存の先は状態を読んで決める', async () => {
    // why: 別のスプリントや別のストーリーにある依存の先も、その状態で着手できるかを決めるため。スプリントの中だけで決めると、終わっていないタスクを待っているのに着手可能と出る(計画 task-dependency の D1)
    const seed = sampleSeed(TODAY);
    // #134 はスプリント 11 の完了した #118 を、#142 はスプリント未設定の未着手の #160 を待つ
    const tasks = seed.tasks.map((t) =>
      t.id === 134 ? { ...t, predecessorIds: [118] } : t.id === 142 ? { ...t, predecessorIds: [160] } : t,
    );
    const { body } = await getSprintBoard(mockData({ ...seed, tasks }));
    const view = body as {
      lanes: { tasks: { id: number; readiness: unknown }[] }[];
      teamLane: { tasks: { id: number; readiness: unknown }[] };
    };
    const readiness = Object.fromEntries([...view.lanes.flatMap((l) => l.tasks), ...view.teamLane.tasks].map((t) => [t.id, t.readiness]));
    expect(readiness).toEqual({
      131: null,
      132: null,
      133: null,
      134: { kind: 'ready' },
      135: null,
      136: { kind: 'waiting', on: [135] },
      137: { kind: 'waiting', on: [136] },
      138: null,
      140: null,
      141: null,
      142: { kind: 'waiting', on: [160] },
    });
  });
});

describe('計画のペインへの入口(スプリント画面)', () => {
  const 次に計画 = (body: Record<string, unknown>) => body.planNext;

  it('PLAN-ENTRY-API-1 スプリント画面は、今日より後に始まる最初のスプリントの id と名前を次に計画するスプリントとして返し、前のスプリントを見ても同じものを返す', async () => {
    // why: 「次のスプリントを計画」から、見ているスプリントによらず今日の次のスプリントを計画のペインで選べるようにするため。前のスプリントの次は計画できない(終わった)ことがある(計画 plan-entry の D1)
    const [今日, 前] = await Promise.all([getSprintBoard(mockData()), getSprintBoard(mockData(), { sprint: sprintId(11) })]);
    expect({ 今日: 次に計画(今日.body), 前: 次に計画(前.body) }).toEqual({
      今日: { id: sprintId(13), name: 'スプリント 13' },
      前: { id: sprintId(13), name: 'スプリント 13' },
    });
  });

  it('PLAN-ENTRY-API-2 今日を含むスプリントが無くても、次に始まるスプリントがあればそれを返し、全部終わっていれば無いと返す', async () => {
    // why: 空の状態の「スプリント N の計画を始める」を、次に始まるスプリントがあるときだけ出せるようにするため(計画 plan-entry の D2、D3)
    const [始まる前, 終わった] = await Promise.all([
      getSprintBoard(mockData(), { today: '2026-11-01' }),
      getSprintBoard(mockData(), { today: '2027-06-01' }),
    ]);
    expect({
      始まる前: [始まる前.body.kind, 次に計画(始まる前.body)],
      終わった: [終わった.body.kind, 次に計画(終わった.body)],
    }).toEqual({
      始まる前: ['noCurrentSprint', { id: sprintId(11), name: 'スプリント 11' }],
      終わった: ['noCurrentSprint', null],
    });
  });
});
