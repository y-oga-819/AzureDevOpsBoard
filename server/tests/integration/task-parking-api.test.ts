import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createApp } from '../../src/http/app.js';
import type { DataSource } from '../../src/ports/data-source.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed, sprintId } from '../../src/ports/mock/sample-seed.js';
import { startDevOpsApp } from '../support/devops-app.js';
import { must } from '../support/must.js';
import { PROJECT, TEAM_A, connectionSeed } from '../support/connection-seed.js';

const PORT = 4870;
const TOKEN = 'test-session-token';
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}`, 'content-type': 'application/json' };
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };
const ルート = 'スクラムアプリ';
const スプリント12 = 'スクラムアプリ\\スプリント 12';

type Row = { id: number; tasks: { id: number; title: string; state: string; sprint: { name: string } | null }[] };
type Backlog = {
  kind: string;
  pbis: Row[];
  teamTasks: { id: number; title: string; sprint: { name: string; isPlanning: boolean } | null }[];
};

/** モック版とアプリ。包むでデータソースの呼び出しに割り込める */
function 準備({
  settings = チームAの設定,
  包む = (d: DataSource) => d,
}: { settings?: ConnectionSettings | null; 包む?: (data: DataSource) => DataSource } = {}) {
  const data = createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z') });
  const app = createApp({
    port: PORT,
    sessionToken: TOKEN,
    staticRoot,
    dataSource: 'mock',
    data: 包む(data),
    connection: createMockConnection(connectionSeed()),
    settings: createMemorySettingsStore(settings),
    today: () => TODAY,
    log: () => {},
  });
  const 呼ぶ = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, headers, body: body === undefined ? null : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return {
    data,
    読む: async () => (await 呼ぶ('GET', '/api/backlog')).body as unknown as Backlog,
    作る: (body: unknown) => 呼ぶ('POST', '/api/tasks', body),
    親を付ける: (id: number | string, body: unknown) => 呼ぶ('PATCH', `/api/tasks/${id}/parent`, body),
    取り下げる: (id: number | string) => 呼ぶ('POST', `/api/tasks/${id}/remove`),
  };
}

const タスク = async (data: DataSource, id: number) => {
  const task = must(await data.tasks.get(id));
  return { rev: task.rev, parentId: task.fields.parentId, iterationPath: task.fields.iterationPath, state: task.fields.state };
};

describe('バックログのチームタスクを読む', () => {
  it('PARKING-API-1 バックログは、親が無い未完了のタスクを、チームタスクとして id とタイトルと入っているスプリントで返す', async () => {
    // why: PBI にしないチームの作業を、スプリントに入っているものも含めてバックログ画面で見えるようにするため(プロダクトバックログに無い作業がスプリントにあることが分かるように。2026-11-29 Yuki)。完了した #140 は出さない。rev などの内部の値は画面に出さない(CLAUDE.md)
    const { 読む } = 準備();
    const backlog = await 読む();
    const s12 = { name: 'スプリント 12', isPlanning: true };
    expect(backlog.teamTasks).toEqual([
      { id: 141, title: 'PIM申請の手順をWikiに書く', sprint: s12 },
      { id: 142, title: '依存ライブラリの脆弱性対応', sprint: s12 },
      { id: 170, title: 'READMEのセットアップ手順を直す', sprint: null },
      { id: 171, title: '開発用の証明書を更新する', sprint: null },
      { id: 172, title: 'Lintのルールを見直す', sprint: null },
    ]);
  });

  it('PARKING-API-2 親もスプリントも付けずにタスクを作ると、次に読んだチームタスクの最後に出る', async () => {
    // why: チームタスクの入力欄は、タスクを作る API に親もスプリントも付けずに送る。それでチームタスクに入ることを確かめるため
    const { 作る, 読む } = 準備();
    const res = await 作る({ title: 'ログの保存期間を決める', parentId: null, sprintId: null });
    const backlog = await 読む();
    expect({ 結果: res.body.kind, 最後: backlog.teamTasks.at(-1)?.title }).toEqual({ 結果: 'created', 最後: 'ログの保存期間を決める' });
  });
});

describe('チームタスクを PBI のタスクにする', () => {
  it('PARKING-API-3 スプリント未設定のチームタスクに親を付けると、チームタスクから消えてその PBI のタスクとして未設定で出て、PBI の状態が書き戻される', async () => {
    // why: リファインメントで「この作業はこの PBI のものだ」と分かったときに、番号やメモを残したまま PBI の作業にするため。タスクが入った PBI の状態(新規 → 未着手)も DevOps の上で正しくする
    const { data, 親を付ける, 読む } = 準備();
    const res = await 親を付ける(170, { parentId: 127, sprintId: null });
    const backlog = await 読む();
    const pbi = must(backlog.pbis.find((r) => r.id === 127));
    expect({
      結果: res.body,
      チームタスク: backlog.teamTasks.map((t) => t.id),
      PBIのタスク: pbi.tasks.map((t) => [t.id, t.state, t.sprint]),
      タスク: await タスク(data, 170),
      PBIの保存された状態: must(await data.pbis.get(127)).fields.state,
    }).toEqual({
      結果: { kind: 'saved', task: { id: 170 } },
      チームタスク: [141, 142, 171, 172],
      PBIのタスク: [[170, 'todo', null]],
      タスク: { rev: 2, parentId: 127, iterationPath: ルート, state: 'todo' },
      PBIの保存された状態: 'approved',
    });
  });

  it('PARKING-API-20 DevOps 版でも、チームタスクに親を付けると DevOps で PBI の子になり、PBI の状態が書き戻される', async () => {
    // why: チームタスクを PBI に移す流れはモック版で作ったので、DevOps 版に切り替えても同じ流れで本物の DevOps の親子のリンクを書くことを、API で確かめるため(計画 devops-work-item-create)
    const now = new Date('2026-11-27T01:10:00.000Z');
    const { data, 呼ぶ, close } = await startDevOpsApp({ port: PORT, staticRoot, today: TODAY, now: () => now, data: sampleSeed(TODAY) });
    try {
      const res = await 呼ぶ('PATCH', '/api/tasks/171/parent', { parentId: 127, sprintId: sprintId(12) });
      const { teamTasks } = await data.query.listBacklog();
      expect({
        結果: res.body,
        子タスク: (await data.query.listChildTasks(127)).map((t) => [t.id, t.iterationPath]),
        チームタスク: teamTasks.some((t) => t.id === 171),
        PBIの保存された状態: must(await data.pbis.get(127)).fields.state,
      }).toEqual({
        結果: { kind: 'saved', task: { id: 171 } },
        子タスク: [[171, スプリント12]],
        チームタスク: false,
        PBIの保存された状態: 'committed',
      });
    } finally {
      await close();
    }
  });

  it('PARKING-API-4 スプリント未設定のチームタスクに、スプリントを渡して親を付けると、そのスプリントに入る', async () => {
    // why: 計画するスプリントに入っている PBI に移したタスクが、スプリントから漏れないようにするため(一覧のタスクの追加と同じ決まり)
    const { data, 親を付ける } = 準備();
    await 親を付ける(171, { parentId: 122, sprintId: sprintId(12) });
    expect(await タスク(data, 171)).toEqual({ rev: 2, parentId: 122, iterationPath: スプリント12, state: 'todo' });
  });

  it('PARKING-API-19 スプリントに入っているチームタスクに親を付けると、そのスプリントのまま PBI のタスクになる', async () => {
    // why: スプリントで進めている作業を PBI に移したときに、スプリントから黙って外さないため(2026-11-29 Yuki。計画 task-parking の D14)
    const { data, 親を付ける, 読む } = 準備();
    const res = await 親を付ける(142, { parentId: 127, sprintId: null });
    const backlog = await 読む();
    expect({
      結果: res.body.kind,
      タスク: await タスク(data, 142),
      チームタスク: backlog.teamTasks.map((t) => t.id),
    }).toEqual({
      結果: 'saved',
      タスク: { rev: 2, parentId: 127, iterationPath: スプリント12, state: 'todo' },
      チームタスク: [141, 170, 171, 172],
    });
  });

  it('PARKING-API-5 タスクが無いか取り下げてあれば、見つからないと返す', async () => {
    // why: 取り下げたタスクを PBI へ移して、黙って生き返らせないため(計画 task-parking の D4)
    const { data, 親を付ける } = 準備();
    await data.tasks.save(must(await data.tasks.get(172)).remove());
    const 前 = await タスク(data, 172);
    const res = [
      (await 親を付ける(999, { parentId: 127, sprintId: null })).body.kind,
      (await 親を付ける(172, { parentId: 127, sprintId: null })).body.kind,
    ];
    expect({ 結果: res, 後: await タスク(data, 172) }).toEqual({ 結果: ['notFound', 'notFound'], 後: 前 });
  });

  it.each([
    { id: 'PARKING-API-6 別の PBI の子になっていれば、チームタスクでないと返す', 最新のタスク: 160, 結果: 'notTeamTask' },
    { id: 'PARKING-API-7 完了したチームタスクなら、チームタスクでないと返す', 最新のタスク: 140, 結果: 'notTeamTask' },
  ])('$id', async ({ 最新のタスク, 結果 }) => {
    // why: 画面で見たあとに他の人が動かしたタスクに、黙って親を付けないため(計画 task-parking の D4)
    const { data, 親を付ける } = 準備();
    const 前 = await タスク(data, 最新のタスク);
    const res = await 親を付ける(最新のタスク, { parentId: 127, sprintId: null });
    expect({ 結果: res.body.kind, 後: await タスク(data, 最新のタスク) }).toEqual({ 結果, 後: 前 });
  });

  it('PARKING-API-8 PBI が取り下げてあるか完了していれば、PBI が見つからないと返す', async () => {
    // why: 一覧に無い PBI に親を付けないため。完了の PBI に未完了のタスクを足すと、PBI の状態が黙って戻る
    const { data, 親を付ける } = 準備();
    await data.pbis.save(must(await data.pbis.get(127)).remove());
    const res = [
      (await 親を付ける(170, { parentId: 127, sprintId: null })).body.kind,
      (await 親を付ける(170, { parentId: 120, sprintId: null })).body.kind,
    ];
    expect({ 結果: res, 後: await タスク(data, 170) }).toEqual({
      結果: ['parentNotFound', 'parentNotFound'],
      後: { rev: 1, parentId: null, iterationPath: ルート, state: 'todo' },
    });
  });

  it('PARKING-API-9 スプリントがチームのスプリントに無ければ、スプリントが見つからないと返す', async () => {
    // why: 画面から届いたスプリントの id は、チームのスプリントの一覧と照らしてから使うため(計画 sprint-navigation の D9)
    const { data, 親を付ける } = 準備();
    const res = await 親を付ける(170, { parentId: 127, sprintId: 'no-such-sprint' });
    expect({ 結果: res.body.kind, 後: await タスク(data, 170) }).toEqual({
      結果: 'sprintNotFound',
      後: { rev: 1, parentId: null, iterationPath: ルート, state: 'todo' },
    });
  });

  it('PARKING-API-10 もうその PBI の子なら、何も保存せずに付けたと返す', async () => {
    // why: 通信のやり直しなどで同じ操作が 2 回届いたときに、失敗に見せないため(計画 task-parking の D5)
    const { data, 親を付ける } = 準備();
    await 親を付ける(170, { parentId: 127, sprintId: null });
    const 一回目の後 = await タスク(data, 170);
    const res = await 親を付ける(170, { parentId: 127, sprintId: null });
    expect({ 結果: res.body, 後: await タスク(data, 170) }).toEqual({ 結果: { kind: 'saved', task: { id: 170 } }, 後: 一回目の後 });
  });

  it('PARKING-API-11 読んでから保存するまでに他の人がタイトルを変えても、親を付ける', async () => {
    // why: タイトルなど別の項目の変更で、親を付ける操作を失敗させないため。読み直して未完了のチームタスクかを確かめ直してから当て直す(計画 task-parking の D6)
    let 割り込んだ = false;
    const { data, 親を付ける } = 準備({
      包む: (d) => ({
        ...d,
        tasks: {
          ...d.tasks,
          save: async (task) => {
            if (!割り込んだ) {
              割り込んだ = true;
              await d.tasks.save(must(await d.tasks.get(task.id)).rename('他の人が変えた題名'));
            }
            return d.tasks.save(task);
          },
        },
      }),
    });
    const res = await 親を付ける(172, { parentId: 127, sprintId: null });
    const task = must(await data.tasks.get(172));
    expect({ 結果: res.body.kind, 親: task.fields.parentId, 題名: task.fields.title }).toEqual({
      結果: 'saved',
      親: 127,
      題名: '他の人が変えた題名',
    });
  });
});

describe('チームタスクを取り下げる', () => {
  it('PARKING-API-12 チームタスクを取り下げると、DevOps で取り下げになり、チームタスクから消える', async () => {
    // why: 要らなくなった作業をチームタスクから片付けるため。削除ではなく取り下げにして、DevOps の画面で戻せるようにする(計画 task-parking の Q1)
    const { data, 取り下げる, 読む } = 準備();
    const res = await 取り下げる(171);
    const backlog = await 読む();
    expect({ 結果: res.body, チームタスク: backlog.teamTasks.map((t) => t.id), 状態: (await タスク(data, 171)).state }).toEqual({
      結果: { kind: 'removed' },
      チームタスク: [141, 142, 170, 172],
      状態: 'removed',
    });
  });

  it('PARKING-API-13 タスクが無ければ、見つからないと返す', async () => {
    // why: 画面で見たあとに DevOps で消されたタスクを、取り下げたように見せないため
    const { 取り下げる } = 準備();
    expect((await 取り下げる(999)).body.kind).toBe('notFound');
  });

  it('PARKING-API-14 別の PBI の子になっていれば、取り下げずにチームタスクでないと返す', async () => {
    // why: 画面で見たあとに他の人が PBI に付けたタスクを、黙って取り下げないため(計画 task-parking の D4)
    const { data, 取り下げる } = 準備();
    const res = await 取り下げる(160);
    expect({ 結果: res.body.kind, 状態: (await タスク(data, 160)).state }).toEqual({ 結果: 'notTeamTask', 状態: 'todo' });
  });

  it('PARKING-API-15 もう取り下げてあれば、何も保存せずに取り下げたと返す', async () => {
    // why: 同じ操作が 2 回届いたときに、失敗に見せないため
    const { data, 取り下げる } = 準備();
    await 取り下げる(170);
    const 一回目の後 = await タスク(data, 170);
    const res = await 取り下げる(170);
    expect({ 結果: res.body.kind, 後: await タスク(data, 170) }).toEqual({ 結果: 'removed', 後: 一回目の後 });
  });
});

describe('チームタスクの API の入口', () => {
  it('PARKING-API-16 id や PBI やスプリントの形が誤っていれば、要求の誤りと返す', async () => {
    // why: 画面以外から届いた形の誤った値で、DevOps を読みにいかないため
    const { 親を付ける, 取り下げる } = 準備();
    const statuses = [
      (await 親を付ける('abc', { parentId: 127, sprintId: null })).status,
      (await 親を付ける(170, { parentId: '127', sprintId: null })).status,
      (await 親を付ける(170, { parentId: 127 })).status,
      (await 親を付ける(170, { parentId: 127, sprintId: 12 })).status,
      (await 取り下げる('1e3')).status,
    ];
    expect(statuses).toEqual([400, 400, 400, 400, 400]);
  });

  it('PARKING-API-17 接続設定が無ければ、接続設定が無いと返す', async () => {
    // why: 接続設定が無いときは、画面を接続設定へ案内するため(ほかの API と同じ)
    const { 親を付ける, 取り下げる } = 準備({ settings: null });
    expect([(await 親を付ける(170, { parentId: 127, sprintId: null })).body.kind, (await 取り下げる(170)).body.kind]).toEqual([
      'notConfigured',
      'notConfigured',
    ]);
  });
});

describe('取り下げたタスクは詳細からも変えない', () => {
  it('PARKING-API-18 取り下げたタスクは、詳細を読んでもタイトルを変えても見つからないと返す', async () => {
    // why: 取り下げたタスクを画面に出したり、黙って書き換えたりしないため(読み取りは取り下げたタスクを返さない約束)
    const { data, 取り下げる } = 準備();
    await 取り下げる(170);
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
    const 詳細 = await (await app.request('/api/tasks/170', { headers })).json();
    const 題名 = await (
      await app.request('/api/tasks/170/title', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ base: 'READMEのセットアップ手順を直す', title: '別の題名' }),
      })
    ).json();
    expect({ 詳細, 題名 }).toEqual({ 詳細: { kind: 'notFound' }, 題名: { kind: 'notFound' } });
  });
});
