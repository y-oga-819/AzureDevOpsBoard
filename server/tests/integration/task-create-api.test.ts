import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createApp } from '../../src/http/app.js';
import { DataSourceError, type DataSource } from '../../src/ports/data-source.js';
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
const スプリント12 = 'スクラムアプリ\\スプリント 12';
const ルート = 'スクラムアプリ';

/** 時計を進められるモック版とアプリ。モック版の保存の変更時刻と、アプリの「今」は同じ時計を使う */
function 準備({
  settings = チームAの設定,
  包む = (d: DataSource) => d,
}: { settings?: ConnectionSettings | null; 包む?: (data: DataSource) => DataSource } = {}) {
  const clock = { now: new Date('2026-11-27T01:00:00.000Z') };
  const data = createMockDataSource({ seed: sampleSeed(TODAY), now: () => clock.now });
  clock.now = new Date('2026-11-27T01:01:00.000Z');
  const app = createApp({
    port: PORT,
    sessionToken: TOKEN,
    staticRoot,
    dataSource: 'mock',
    data: 包む(data),
    connection: createMockConnection(connectionSeed()),
    settings: createMemorySettingsStore(settings),
    today: () => TODAY,
    now: () => clock.now,
    log: () => {},
  });
  /** タスクを作る API を呼ぶ。body は JSON にして送る */
  const 作る = async (body: unknown) => {
    const res = await app.request('/api/tasks', { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const 取り込む = async (cursor?: string) => {
    const res = await app.request(cursor === undefined ? '/api/sync' : `/api/sync?cursor=${encodeURIComponent(cursor)}`, { headers });
    return (await res.json()) as { cursor: string; changedCount: number | null };
  };
  const 進める = (seconds: number) => {
    clock.now = new Date(clock.now.getTime() + seconds * 1000);
  };
  return { data, 作る, 取り込む, 進める };
}

/** 作ったタスクの中身(画面に関係する項目) */
const 作ったタスク = async (data: DataSource, id: number) => {
  const { fields } = must(await data.tasks.get(id));
  return {
    title: fields.title,
    state: fields.state,
    assignedTo: fields.assignedTo,
    parentId: fields.parentId,
    iterationPath: fields.iterationPath,
  };
};
/** 作られたタスクの件数 */
const タスクの件数 = async (data: DataSource) => (await data.query.listChangedSince(new Date(0))).tasks.length;

describe('タスクを作る API', () => {
  it('TASK-CREATE-API-1 PBI の下に作ると、親をその PBI、スプリントを指定したものにして、未着手・未割当で作り、番号を返す', async () => {
    // why: デイリースクラムで気づいた作業を、その PBI のタスクとして、今のスプリントにその場で足すため(計画 task-create)
    const { data, 作る } = 準備();
    const { status, body } = await 作る({ title: 'ログインの監査ログを出す', parentId: 121, sprintId: sprintId(12) });
    const id = (body.task as { id: number }).id;
    expect({ status, kind: body.kind, タスク: await 作ったタスク(data, id) }).toEqual({
      status: 200,
      kind: 'created',
      タスク: { title: 'ログインの監査ログを出す', state: 'todo', assignedTo: null, parentId: 121, iterationPath: スプリント12 },
    });
  });

  it('TASK-CREATE-API-2 親を指定しなければ、PBI の無いチームタスクとして作る', async () => {
    // why: どの PBI にも入らない作業(計画外)を、チームタスクとしてスプリントに足すため
    const { data, 作る } = 準備();
    const { body } = await 作る({ title: '証明書の期限を確かめる', parentId: null, sprintId: sprintId(12) });
    const タスク = await 作ったタスク(data, (body.task as { id: number }).id);
    expect({ parentId: タスク.parentId, iterationPath: タスク.iterationPath }).toEqual({ parentId: null, iterationPath: スプリント12 });
  });

  it('TASK-CREATE-API-3 スプリントを指定しなければ、スプリント未設定で作る', async () => {
    // why: バックログ画面の一覧でのタスク追加(#14)が、同じ API でスプリントに入れずに作れるようにするため(計画の D2)
    const { data, 作る } = 準備();
    const { body } = await 作る({ title: '画面の文言を見直す', parentId: 124, sprintId: null });
    const タスク = await 作ったタスク(data, (body.task as { id: number }).id);
    expect({ parentId: タスク.parentId, iterationPath: タスク.iterationPath }).toEqual({ parentId: 124, iterationPath: ルート });
  });

  it('TASK-CREATE-API-4 タイトルは改行をスペースに変え、前後の空白を除いて作る', async () => {
    // why: タスク詳細のタイトルの保存と同じ形にそろえ、DevOps に改行の入ったタイトルを作らないため(計画 task-text-autosave の D1)
    const { data, 作る } = 準備();
    const { body } = await 作る({ title: '  監査ログを\n出す  ', parentId: 121, sprintId: sprintId(12) });
    expect((await 作ったタスク(data, (body.task as { id: number }).id)).title).toBe('監査ログを 出す');
  });

  it.each([
    { id: 'TASK-CREATE-API-5 タイトルが空なら作らず、空だと返す', title: ' \n ', 期待: { kind: 'invalidTitle', reason: 'empty' } },
    {
      id: 'TASK-CREATE-API-6 タイトルが 255 文字を超えたら作らず、上限を返す',
      title: 'あ'.repeat(256),
      期待: { kind: 'invalidTitle', reason: 'tooLong', maxLength: 255 },
    },
  ])('$id', async ({ title, 期待 }) => {
    // why: DevOps が受け付けないタイトルで作ろうとせず、画面で理由を知らせて直してもらうため
    const { data, 作る } = 準備();
    const before = await タスクの件数(data);
    const { status, body } = await 作る({ title, parentId: 121, sprintId: sprintId(12) });
    expect({ status, body, 作った: (await タスクの件数(data)) - before }).toEqual({ status: 200, body: 期待, 作った: 0 });
  });

  it.each([
    { id: 'TASK-CREATE-API-7 親の PBI が無ければ作らず、親が無いと返す', parentId: 999, 前もって: async () => {} },
    {
      id: 'TASK-CREATE-API-8 親の PBI が取り下げてあれば作らず、親が無いと返す',
      parentId: 122,
      前もって: async (data: DataSource) => {
        await data.pbis.save(must(await data.pbis.get(122)).remove());
      },
    },
  ])('$id', async ({ parentId, 前もって }) => {
    // why: 画面を開いている間に DevOps で消されたか取り下げられた PBI に、行き場の無いタスクを作らないため(計画の D3)
    const { data, 作る } = 準備();
    await 前もって(data);
    const before = await タスクの件数(data);
    const { status, body } = await 作る({ title: '監査ログを出す', parentId, sprintId: sprintId(12) });
    expect({ status, body, 作った: (await タスクの件数(data)) - before }).toEqual({
      status: 200,
      body: { kind: 'parentNotFound' },
      作った: 0,
    });
  });

  it('TASK-CREATE-API-9 スプリントがチームのスプリントに無ければ作らず、スプリントが無いと返す', async () => {
    // why: 画面から受け取った値をそのまま使わず、チームのスプリントの一覧と照らしたパスにだけ作るため(計画 sprint-navigation の D9)
    const { data, 作る } = 準備();
    const before = await タスクの件数(data);
    const { status, body } = await 作る({ title: '監査ログを出す', parentId: 121, sprintId: sprintId(99) });
    expect({ status, body, 作った: (await タスクの件数(data)) - before }).toEqual({
      status: 200,
      body: { kind: 'sprintNotFound' },
      作った: 0,
    });
  });

  it('TASK-CREATE-API-10 要求の形が違えば拒否する', async () => {
    // why: 画面以外から壊れた要求が来ても、DevOps に何も作らないため
    const { data, 作る } = 準備();
    const before = await タスクの件数(data);
    const 正しい = { title: '監査ログを出す', parentId: 121, sprintId: sprintId(12) };
    const 結果 = await Promise.all(
      [
        { ...正しい, title: 1 },
        { parentId: 121, sprintId: sprintId(12) },
        { ...正しい, parentId: 0 },
        { ...正しい, parentId: 1.5 },
        { ...正しい, parentId: '121' },
        { title: '監査ログを出す', sprintId: sprintId(12) },
        { ...正しい, sprintId: 12 },
        { title: '監査ログを出す', parentId: 121 },
        [正しい],
        '監査ログを出す',
      ].map(async (body) => (await 作る(body)).status),
    );
    expect({ 結果, 作った: (await タスクの件数(data)) - before }).toEqual({ 結果: Array(10).fill(400), 作った: 0 });
  });

  it('TASK-CREATE-API-11 接続設定が無ければ、設定が無いと返す', async () => {
    // why: 接続先が決まっていないうちに作らず、画面が接続設定へ案内できるようにするため
    const { 作る } = 準備({ settings: null });
    expect(await 作る({ title: '監査ログを出す', parentId: 121, sprintId: sprintId(12) })).toEqual({
      status: 200,
      body: { kind: 'notConfigured' },
    });
  });

  it('TASK-CREATE-API-12 完了した PBI の下に作ると、親の PBI を進行中に戻す', async () => {
    // why: 終わっていないタスクが増えたのに PBI が完了のままだと、バックログとスプリント画面の状態が事実と違うため(データ設計書の「状態の決まり方」、計画の D4)
    const { data, 作る } = 準備();
    await 作る({ title: '手順の抜けを直す', parentId: 120, sprintId: sprintId(12) });
    const pbi = must(await data.pbis.get(120));
    expect({ state: pbi.fields.state, iterationPath: pbi.fields.iterationPath }).toEqual({
      state: 'committed',
      iterationPath: スプリント12,
    });
  });

  it('TASK-CREATE-API-13 親の PBI の書き戻しに失敗しても、タスクは作れたと返す', async () => {
    // why: タスクは DevOps に作れているので、失敗と返すと利用者が作り直して二重になるため(計画 task-state の D4 と同じ)
    const { data, 作る } = 準備({
      包む: (d) => ({
        ...d,
        pbis: {
          ...d.pbis,
          save: async () => {
            throw new DataSourceError('unavailable', '保存できない');
          },
        },
      }),
    });
    const { status, body } = await 作る({ title: '手順の抜けを直す', parentId: 120, sprintId: sprintId(12) });
    const id = (body.task as { id: number }).id;
    expect({
      status,
      kind: body.kind,
      親: (await 作ったタスク(data, id)).parentId,
      PBI: must(await data.pbis.get(120)).fields.state,
    }).toEqual({
      status: 200,
      kind: 'created',
      親: 120,
      PBI: 'done',
    });
  });

  it('TASK-CREATE-API-14 作ったタスクは、取り込みで外の変更として数えない', async () => {
    // why: 自分で足したタスクのたびに「DevOps 側の変更を取り込みました」と出ると、知らせが信用されなくなるため(計画 external-changes-sync の D2)
    const { 作る, 取り込む, 進める } = 準備();
    const 最初 = await 取り込む();
    進める(10);
    await 作る({ title: '手順の抜けを直す', parentId: 120, sprintId: sprintId(12) });
    await 作る({ title: '証明書の期限を確かめる', parentId: null, sprintId: sprintId(12) });
    expect((await 取り込む(最初.cursor)).changedCount).toBe(0);
  });

  it('TASK-CREATE-API-15 タスクの無い新規の PBI の下にスプリント未設定で作ると、PBI を未着手にする', async () => {
    // why: バックログ画面(#14)で最初のタスクを足したとき、PBI の状態を「やることが決まった」に進めるため(データ設計書の「状態の決まり方」)
    const { data, 作る } = 準備();
    await 作る({ title: '絞り込みの API を作る', parentId: 126, sprintId: null });
    const pbi = must(await data.pbis.get(126));
    expect({ state: pbi.fields.state, iterationPath: pbi.fields.iterationPath }).toEqual({ state: 'approved', iterationPath: ルート });
  });

  it('TASK-CREATE-API-16 DevOps 版でも、PBI の下にタスクを足すと DevOps に作られ、親の PBI の状態が書き戻される', async () => {
    // why: タスクの追加と PBI の書き戻しはモック版で作ったので、DevOps 版に切り替えても同じ流れで本物の DevOps に書くことを、API で確かめるため(計画 devops-work-item-create)
    const now = new Date('2026-11-27T01:10:00.000Z');
    const { data, devops, 呼ぶ, close } = await startDevOpsApp({
      port: PORT,
      staticRoot,
      today: TODAY,
      now: () => now,
      data: sampleSeed(TODAY),
    });
    try {
      const { status, body } = await 呼ぶ('POST', '/api/tasks', {
        title: 'ログインの監査ログを出す',
        parentId: 120,
        sprintId: sprintId(12),
      });
      const id = (body.task as { id: number }).id;
      expect({
        status,
        作った: devops.workItemCreates().length,
        タスク: await 作ったタスク(data, id),
        PBIの保存された状態: must(await data.pbis.get(120)).fields.state,
      }).toEqual({
        status: 200,
        作った: 1,
        タスク: { title: 'ログインの監査ログを出す', state: 'todo', assignedTo: null, parentId: 120, iterationPath: スプリント12 },
        PBIの保存された状態: 'committed',
      });
    } finally {
      await close();
    }
  });
});
