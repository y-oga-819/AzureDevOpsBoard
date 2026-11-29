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
type Backlog = { kind: string; pbis: Row[]; parked: { id: number; title: string }[] };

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
    const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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

describe('タスク置き場を読む', () => {
  it('PARKING-API-1 バックログは、親が無くスプリントにも入っていないタスクを、置き場として id とタイトルだけで返す', async () => {
    // why: PBI にしないが忘れたくない作業を、バックログ画面で見えるようにするため。rev などの内部の値は画面に出さない(CLAUDE.md)
    const { 読む } = 準備();
    const backlog = await 読む();
    expect(backlog.parked).toEqual([
      { id: 170, title: 'READMEのセットアップ手順を直す' },
      { id: 171, title: '開発用の証明書を更新する' },
      { id: 172, title: 'Lintのルールを見直す' },
    ]);
  });

  it('PARKING-API-2 親もスプリントも付けずにタスクを作ると、次に読んだ置き場の最後に出る', async () => {
    // why: 置き場の入力欄は、タスクを作る API に親もスプリントも付けずに送る。それで置き場に入ることを確かめるため
    const { 作る, 読む } = 準備();
    const res = await 作る({ title: 'ログの保存期間を決める', parentId: null, sprintId: null });
    const backlog = await 読む();
    expect({ 結果: res.body.kind, 最後: backlog.parked.at(-1)?.title }).toEqual({ 結果: 'created', 最後: 'ログの保存期間を決める' });
  });
});

describe('置き場のタスクを PBI のタスクにする', () => {
  it('PARKING-API-3 置き場のタスクに親を付けると、置き場から消えてその PBI のタスクの最後に未設定で出て、PBI の状態が書き戻される', async () => {
    // why: リファインメントで「この作業はこの PBI のものだ」と分かったときに、番号やメモを残したまま PBI の作業にするため。タスクが入った PBI の状態(新規 → 未着手)も DevOps の上で正しくする
    const { data, 親を付ける, 読む } = 準備();
    const res = await 親を付ける(170, { parentId: 127, sprintId: null });
    const backlog = await 読む();
    const pbi = must(backlog.pbis.find((r) => r.id === 127));
    expect({
      結果: res.body,
      置き場: backlog.parked.map((t) => t.id),
      PBIのタスク: pbi.tasks.map((t) => [t.id, t.state, t.sprint]),
      タスク: await タスク(data, 170),
      PBIの保存された状態: must(await data.pbis.get(127)).fields.state,
    }).toEqual({
      結果: { kind: 'saved', task: { id: 170 } },
      置き場: [171, 172],
      PBIのタスク: [[170, 'todo', null]],
      タスク: { rev: 2, parentId: 127, iterationPath: ルート, state: 'todo' },
      PBIの保存された状態: 'approved',
    });
  });

  it('PARKING-API-4 親を付けるときにスプリントを渡すと、そのスプリントに入る', async () => {
    // why: 計画するスプリントに入っている PBI に移したタスクが、スプリントから漏れないようにするため(一覧のタスクの追加と同じ決まり)
    const { data, 親を付ける } = 準備();
    await 親を付ける(171, { parentId: 122, sprintId: sprintId(12) });
    expect(await タスク(data, 171)).toEqual({ rev: 2, parentId: 122, iterationPath: スプリント12, state: 'todo' });
  });

  it.each([
    { id: 'PARKING-API-5 タスクが無ければ、見つからないと返す', タスク: 999, 前に: 'なし', PBI: 127, スプリント: null, 期待: 'notFound' },
    { id: 'PARKING-API-6 別の PBI の子になっていれば、置き場に無いと返す', タスク: 160, 前に: 'なし', PBI: 127, スプリント: null, 期待: 'notParked' },
    { id: 'PARKING-API-7 チームタスクとしてスプリントに入っていれば、置き場に無いと返す', タスク: 142, 前に: 'なし', PBI: 127, スプリント: null, 期待: 'notParked' },
    { id: 'PARKING-API-8 PBI が取り下げてあれば、PBI が見つからないと返す', タスク: 170, 前に: 'PBIを取り下げる', PBI: 127, スプリント: null, 期待: 'parentNotFound' },
    { id: 'PARKING-API-9 スプリントがチームのスプリントに無ければ、スプリントが見つからないと返す', タスク: 170, 前に: 'なし', PBI: 127, スプリント: 'no-such-sprint', 期待: 'sprintNotFound' },
  ])('$id', async ({ タスク: id, 前に, PBI, スプリント, 期待 }) => {
    // why: 画面で見たあとに他の人が動かしたり消したりしたタスクや PBI に、黙って親を付けないため(計画 task-parking の D4)
    const { data, 親を付ける } = 準備();
    if (前に === 'PBIを取り下げる') await data.pbis.save(must(await data.pbis.get(127)).remove());
    const 前 = id === 999 ? null : await タスク(data, id);
    const res = await 親を付ける(id, { parentId: PBI, sprintId: スプリント });
    expect({ 結果: res.body.kind, 後: id === 999 ? null : await タスク(data, id) }).toEqual({ 結果: 期待, 後: 前 });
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
    // why: タイトルなど別の項目の変更で、親を付ける操作を失敗させないため。読み直して置き場にあるかを確かめ直してから当て直す(計画 task-parking の D6)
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

describe('置き場のタスクを取り下げる', () => {
  it('PARKING-API-12 置き場のタスクを取り下げると、DevOps で取り下げになり、置き場から消える', async () => {
    // why: 要らなくなった作業を置き場から片付けるため。削除ではなく取り下げにして、DevOps の画面で戻せるようにする(計画 task-parking の Q1)
    const { data, 取り下げる, 読む } = 準備();
    const res = await 取り下げる(171);
    const backlog = await 読む();
    expect({ 結果: res.body, 置き場: backlog.parked.map((t) => t.id), 状態: (await タスク(data, 171)).state }).toEqual({
      結果: { kind: 'removed' },
      置き場: [170, 172],
      状態: 'removed',
    });
  });

  it.each([
    { id: 'PARKING-API-13 タスクが無ければ、見つからないと返す', タスク: 999, 期待: 'notFound', 期待する状態: null },
    { id: 'PARKING-API-14 別の PBI の子になっていれば、取り下げずに置き場に無いと返す', タスク: 160, 期待: 'notParked', 期待する状態: 'todo' },
  ])('$id', async ({ タスク: id, 期待, 期待する状態 }) => {
    // why: 画面で見たあとに他の人が PBI に付けたタスクを、黙って取り下げないため(計画 task-parking の D4)
    const { data, 取り下げる } = 準備();
    const res = await 取り下げる(id);
    expect({ 結果: res.body.kind, 状態: id === 999 ? null : (await タスク(data, id)).state }).toEqual({ 結果: 期待, 状態: 期待する状態 });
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

describe('タスク置き場の API の入口', () => {
  it.each([
    { id: 'PARKING-API-16 id や PBI やスプリントの形が誤っていれば、要求の誤りと返す', 呼び方: 'すべて' },
  ])('$id', async () => {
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
