import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createApp } from '../../src/http/app.js';
import { createAdoDataSource } from '../../src/ports/ado/ado-data-source.js';
import type { DataSource } from '../../src/ports/data-source.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed, sprintId } from '../../src/ports/mock/sample-seed.js';
import type { DataSourceSeed } from '../../src/ports/seed.js';
import { FakeAz } from '../support/fake-az.js';
import { startFakeDevOps } from '../support/fake-devops.js';
import { must } from '../support/must.js';
import { PROJECT, TEAM_A, connectionSeed, signedIn } from '../support/connection-seed.js';

const PORT = 4870;
const TOKEN = 'test-session-token';
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}` };
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };
const ルート = 'スクラムアプリ';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const mockData = () => createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z') });

const アプリ = (data: DataSource, settings: ConnectionSettings | null = チームAの設定) =>
  createApp({
    port: PORT,
    sessionToken: TOKEN,
    staticRoot,
    dataSource: 'mock',
    data,
    connection: createMockConnection(connectionSeed()),
    settings: createMemorySettingsStore(settings),
    today: () => TODAY,
    log: () => {},
  });

/** バックログの API を呼ぶ */
async function バックログを読む(data: DataSource, settings: ConnectionSettings | null = チームAの設定) {
  const res = await アプリ(data, settings).request('/api/backlog', { headers });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

type Row = {
  id: number;
  title: string;
  rank: number;
  state: string;
  doneCount: number;
  totalCount: number;
  sprints: { label: string; name: string; isPlanning: boolean }[];
  tasks: { id: number; title: string; state: string; sprint: { name: string; isPlanning: boolean } | null }[];
  newTaskSprint: { id: string; name: string } | null;
  devOpsUrl: string;
};
/** 作業項目の DevOps の URL(計画 devops-links) */
const 作業項目のURL = (id: number) => `https://dev.azure.com/my-org/${encodeURIComponent('スクラムアプリ')}/_workitems/edit/${id}`;
const 行 = (body: Record<string, unknown>) => body.pbis as Row[];

const PBI = async (data: DataSource, id: number) => {
  const pbi = must(await data.pbis.get(id));
  return { rev: pbi.rev, state: pbi.fields.state, iterationPath: pbi.fields.iterationPath };
};
/** PBI の保存を数える */
const 保存を数える = (data: DataSource) => {
  const saved: number[] = [];
  const wrapped: DataSource = {
    ...data,
    pbis: {
      ...data.pbis,
      save: async (pbi) => {
        saved.push(pbi.id);
        return data.pbis.save(pbi);
      },
    },
  };
  return { data: wrapped, saved };
};
/** 他の人が DevOps の画面でタスクの状態を変えた(PBI は書き戻されていない) */
const 他の人が状態を変える = async (data: DataSource, id: number, state: 'todo' | 'inProgress' | 'done') => {
  await data.tasks.save(must(await data.tasks.get(id)).changeState(state));
};

/** モック版のサンプルデータのスプリント 12 の id */
const S12_ID = sprintId(12);

describe('バックログの API', () => {
  it('BACKLOG-API-1 モック版で、未完了・未取り下げの PBI を優先順に、状態、件数、バッジ、タスク、説明と完了条件とともに返す', async () => {
    // why: バックログ画面の行と展開した中身を、画面が計算し直さずに出せるようにするため(状態、件数、どのスプリントか、計画するスプリントか はサーバーが決める)
    const { status, body } = await バックログを読む(mockData());
    const rows = 行(body);
    expect({
      status,
      kind: body.kind,
      一覧: rows.map((r) => [
        r.rank,
        r.id,
        r.state,
        `${r.doneCount}/${r.totalCount}`,
        r.sprints.map((b) => `${b.label}${b.isPlanning ? '*' : ''}`),
      ]),
      '#122': rows.find((r) => r.id === 122),
    }).toEqual({
      status: 200,
      kind: 'found',
      一覧: [
        [1, 121, 'committed', '2/4', ['12*']],
        [2, 122, 'committed', '0/3', ['12*']],
        [3, 123, 'new', '0/1', ['12*']],
        [4, 126, 'new', '0/0', []],
        [5, 124, 'approved', '0/3', []],
        [6, 125, 'approved', '0/2', []],
        [7, 127, 'new', '0/0', []],
        [8, 128, 'new', '0/0', []],
      ],
      '#122': {
        id: 122,
        title: '案件一覧を表示できる',
        rank: 2,
        description: '顧客デモでは、ログイン直後にこの一覧を見せる。\n営業担当が自分の案件をすぐ探せるようにしたい。',
        acceptanceCriteria:
          '・ログイン後、自分が見られる案件だけが一覧に出る\n・50件を超えるときはページで切り替えられる\n・一覧はバックログの優先順に並ぶ',
        state: 'committed',
        doneCount: 0,
        totalCount: 3,
        sprints: [{ label: '12', name: 'スプリント 12', isPlanning: true }],
        tasks: [
          { id: 135, title: '一覧APIをWIQLで実装', state: 'inProgress', sprint: { name: 'スプリント 12', isPlanning: true } },
          { id: 136, title: '一覧画面のテーブル', state: 'todo', sprint: { name: 'スプリント 12', isPlanning: true } },
          { id: 137, title: '並べ替えAPIの呼び出し', state: 'todo', sprint: { name: 'スプリント 12', isPlanning: true } },
        ],
        newTaskSprint: { id: S12_ID, name: 'スプリント 12' },
        toPlan: { tasks: 0, decompose: false },
        devOpsUrl: 作業項目のURL(122),
      },
    });
  });

  it('BACKLOG-API-9 一覧のストーリーごとに、DevOps の作業項目の URL を返す', async () => {
    // why: ストーリーの詳細の「DevOpsで開く ↗」で、そのストーリーを DevOps の作業項目の画面で開けるようにするため(計画 devops-links の D4)
    const rows = 行(await バックログを読む(mockData()).then((r) => r.body));
    expect(rows.map((r) => r.devOpsUrl)).toEqual(rows.map((r) => 作業項目のURL(r.id)));
  });

  it('BACKLOG-API-2 保存されている状態が計算した値と違っても、一覧は計算した状態を返し、DevOps には書き込まない', async () => {
    // why: DevOps の画面でタスクを動かして保存された状態がずれていても、一覧ではタスクの進み具合のとおりに見せるため。読むだけの画面からは書き込まない(2026-11-29 Yuki が決めた。計画の Q1)
    const base = mockData();
    await 他の人が状態を変える(base, 160, 'done');
    await 他の人が状態を変える(base, 161, 'done');
    const { data, saved } = 保存を数える(base);
    const { body } = await バックログを読む(data);
    expect({
      '#125 の行': 行(body).find((r) => r.id === 125)?.state,
      保存した: saved,
      '#125': await PBI(base, 125),
    }).toEqual({
      '#125 の行': 'done',
      保存した: [],
      '#125': { rev: 1, state: 'approved', iterationPath: ルート },
    });
  });

  it('BACKLOG-API-3 接続設定が無ければ、接続設定が無いと返す', async () => {
    // why: 初めて起動した人を、エラーではなく接続設定の画面へ案内するため(スプリント画面と同じ)
    const { status, body } = await バックログを読む(mockData(), null);
    expect({ status, body }).toEqual({ status: 200, body: { kind: 'notConfigured' } });
  });

  it('BACKLOG-API-4 rev と利用者の ID を応答に出さない', async () => {
    // why: この画面は何も保存しないので送り返す値が要らず、利用者に内部の仕組みを見せないため(CLAUDE.md)
    const { body } = await バックログを読む(mockData());
    const text = JSON.stringify(body);
    expect({ rev: text.includes('"rev"'), 利用者の_ID: /"dev[12]"|assignedTo/.test(text) }).toEqual({ rev: false, 利用者の_ID: false });
  });

  it('BACKLOG-API-5 DevOps 版でも、同じデータならモック版と同じ一覧を返す(ゴールは読めないと返す)', async () => {
    // why: バックログ画面はモック版で作ったので、DevOps 版に切り替えても同じ画面が出ることを、画面の API の応答で確かめるため(計画 devops-backlog-read)
    // DevOps 版はメモ用のタスクをまだ読まず、読み取りからも除かないので、偽のサーバーには入れず、ゴールは読めないとして比べる(計画 sprint-notes の D6)
    const seed = sampleSeed(TODAY);
    const devops = await startFakeDevOps({
      seed: connectionSeed(),
      board: { teamId: TEAM_A.id, data: { ...seed, tasks: seed.tasks.filter((t) => !t.tags.includes('app-sprint-notes')) } },
    });
    const az = new FakeAz();
    az.set('ok', [signedIn]);
    cleanups.push(
      () => devops.close(),
      () => az.restore(),
    );
    const data = createAdoDataSource({
      settings: createMemorySettingsStore(チームAの設定),
      organizationBaseUrl: devops.organizationBaseUrl,
    });
    const devOps版 = await バックログを読む(data);
    const モック版 = await バックログを読む(mockData());
    const body = モック版.body as { plan: Record<string, unknown> };
    expect(devOps版).toEqual({ status: 200, body: { ...body, plan: { ...body.plan, goal: null } } });
  });
});

describe('バックログの一覧からタスクを作る', () => {
  it('BACKLOG-TASK-ADD-API-1 モック版で、一覧が返した足す先で PBI にタスクを作ると、次に読んだ一覧でその PBI のタスクの最後に未着手で出る(計画するスプリントに入っている PBI はそのスプリント、入っていない PBI は未設定)', async () => {
    // why: 画面は一覧が返した足す先のスプリントの id を、そのままタスクを作る API に送る。その組み合わせで、計画するスプリントに入っている PBI はそのスプリントに、入っていない PBI は未設定に作られることを確かめるため
    const data = mockData();
    const app = アプリ(data);
    const 読む = async () => 行((await (await app.request('/api/backlog', { headers })).json()) as Record<string, unknown>);
    const 前 = await 読む();
    for (const id of [122, 124]) {
      const row = must(前.find((r) => r.id === id));
      const res = await app.request('/api/tasks', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ title: `#${id} に足したタスク`, parentId: id, sprintId: row.newTaskSprint?.id ?? null }),
      });
      expect(res.status).toBe(200);
    }
    const 後 = await 読む();
    const 最後 = (id: number) => {
      const t = must(後.find((r) => r.id === id)).tasks.at(-1);
      return [t?.title, t?.state, t?.sprint];
    };
    expect({
      足す先: 前.filter((r) => r.id === 122 || r.id === 124).map((r) => [r.id, r.newTaskSprint?.name ?? null]),
      '#122': 最後(122),
      '#124': 最後(124),
    }).toEqual({
      足す先: [
        [122, 'スプリント 12'],
        [124, null],
      ],
      '#122': ['#122 に足したタスク', 'todo', { name: 'スプリント 12', isPlanning: true }],
      '#124': ['#124 に足したタスク', 'todo', null],
    });
  });
});

describe('計画のペインへの入口(バックログ)', () => {
  it('PLAN-ENTRY-API-3 次に計画するスプリントの id でバックログを読むと、計画のペインはそのスプリントを選び、一覧の行は入るタスクの件数を返す', async () => {
    // why: スプリント画面の入口から渡したスプリントを計画のペインで選び、PBI の詳細の「スプリント 13 に追加(未完了タスク 2件)」の件数を画面が数えずに出せるようにするため(計画 plan-entry)
    const app = アプリ(mockData());
    const board = (await (await app.request('/api/sprint-board', { headers })).json()) as { planNext: { id: string } };
    const res = await app.request(`/api/backlog?sprint=${encodeURIComponent(board.planNext.id)}`, { headers });
    const body = (await res.json()) as { plan: { selected: { name: string } }; pbis: (Row & { toPlan: unknown })[] };
    expect({
      選んだ: body.plan.selected.name,
      '#124': body.pbis.find((r) => r.id === 124)?.toPlan,
      '#127': body.pbis.find((r) => r.id === 127)?.toPlan,
    }).toEqual({
      選んだ: 'スプリント 13',
      '#124': { tasks: 3, decompose: false },
      '#127': { tasks: 0, decompose: true },
    });
  });
});

describe('Epic で絞ったバックログ', () => {
  /**
   * サンプルデータに、次に始める Epic(請求管理アプリ #400)と、その Feature(#401)とストーリー(#402)を足す。
   * #402 は前倒しでタスク(#403)をスプリント 12 に入れてある。サンプルデータに足すと既存のテストの期待値が変わるので、ここでだけ足す(計画 epic-select)
   */
  const 次のEpicも入れたデータ = () => {
    const seed = sampleSeed(TODAY);
    const withNextEpic: DataSourceSeed = {
      ...seed,
      epics: [...(seed.epics ?? []), { id: 400, title: '請求管理アプリ', state: 'new' }],
      features: [...(seed.features ?? []), { id: 401, title: '請求書の発行', state: 'new', epicId: 400, predecessorIds: [] }],
      pbis: [
        ...seed.pbis,
        {
          id: 402,
          featureId: 401,
          title: '請求書をPDFで出す',
          state: 'new',
          iterationPath: ルート,
          description: '',
          acceptanceCriteria: '',
        },
      ],
      tasks: [
        ...seed.tasks,
        {
          id: 403,
          title: 'PDFの雛形を作る',
          state: 'todo',
          assignedTo: null,
          description: '',
          predecessorIds: [],
          tags: [],
          parentId: 402,
          iterationPath: `${ルート}\\スプリント 12`,
        },
      ],
    };
    return createMockDataSource({ seed: withNextEpic, now: () => new Date('2026-11-27T01:00:00.000Z') });
  };
  const Epicを選んだ設定 = (id: number, name: string): ConnectionSettings => ({ ...チームAの設定, epic: { id, name } });
  const カードのストーリー = (body: Record<string, unknown>) =>
    (body.plan as { cards: { pbi: { id: number } }[] }).cards.map((c) => c.pbi.id);

  it('BACKLOG-API-6 Epic を選ぶと、一覧はその Epic のストーリーと Feature の無いストーリーだけになり、絞っている Epic を DevOps の今の名前で返す', async () => {
    // why: 次の Epic のリファインメントや計画で、前の Epic の残りが混ざらないようにするため(ADR-0020)。Feature の無いストーリーはアプリで足したばかりのものもあるので残す(計画 epic-select の Q1)。
    // 名前は設定に保存したときのものより DevOps の今の名前を出す(DevOps で名前を変えても追いつく)
    const [請求, 案件] = await Promise.all([
      バックログを読む(次のEpicも入れたデータ(), Epicを選んだ設定(400, '保存したときの名前')),
      バックログを読む(次のEpicも入れたデータ(), Epicを選んだ設定(100, '案件管理アプリ')),
    ]);
    expect({
      請求: 行(請求.body).map((r) => [r.rank, r.id]),
      請求のEpic: 請求.body.epic,
      案件: 行(案件.body).map((r) => r.id),
    }).toEqual({
      請求: [
        [1, 123],
        [2, 402],
      ],
      請求のEpic: { id: 400, name: '請求管理アプリ' },
      案件: [121, 122, 123, 126, 124, 125, 127, 128],
    });
  });

  it('BACKLOG-API-7 Epic を選んでいても、チームタスクと計画のペインは絞らない', async () => {
    // why: チームタスクはどの Epic にも属さず(ADR-0020)、計画のペインはスプリントの中身を見て量を決める場所なので、前の Epic から持ち越した分も見えるようにするため(計画 epic-select の Q2)
    const [絞った, すべて] = await Promise.all([
      バックログを読む(次のEpicも入れたデータ(), Epicを選んだ設定(100, '案件管理アプリ')),
      バックログを読む(次のEpicも入れたデータ()),
    ]);
    expect({
      チームタスク: 絞った.body.teamTasks,
      ペイン: 絞った.body.plan,
      カードのストーリー: カードのストーリー(絞った.body),
    }).toEqual({
      チームタスク: すべて.body.teamTasks,
      ペイン: すべて.body.plan,
      カードのストーリー: [121, 122, 123, 402],
    });
  });

  it('BACKLOG-API-8 Epic を選んでいなければ、Epic と Feature を読まずに一覧を返す', async () => {
    // why: DevOps 版は Epic と Feature の読み取りがまだ準備中(#99)なので、Epic を選んでいない人のバックログまで読めなくならないようにするため
    const base = mockData();
    const data: DataSource = {
      ...base,
      query: {
        ...base.query,
        listEpicsAndFeatures: async () => {
          throw new Error('Epic を選んでいないのに Epic と Feature を読んだ');
        },
      },
    };
    const { status, body } = await バックログを読む(data);
    expect({ status, 件数: 行(body).length, epic: body.epic }).toEqual({ status: 200, 件数: 8, epic: null });
  });
});
