import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { recordOwnSaves } from '../../src/application/sync/own-saves.js';
import { createApp } from '../../src/http/app.js';
import { createAdoDataSource } from '../../src/ports/ado/ado-data-source.js';
import { DataSourceError, type DataSource } from '../../src/ports/data-source.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed } from '../../src/ports/mock/sample-seed.js';
import { FakeAz } from '../support/fake-az.js';
import { startFakeDevOps } from '../support/fake-devops.js';
import { startDevOpsApp } from '../support/devops-app.js';
import { must } from '../support/must.js';
import { PROJECT, TEAM_A, connectionSeed, signedIn } from '../support/connection-seed.js';

const PORT = 4870;
const TOKEN = 'test-session-token';
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}`, 'content-type': 'application/json' };
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 60 };

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/**
 * 時計を進められるモック版とアプリ。モック版の保存の変更時刻と、アプリの「今」は同じ時計を使う。
 * DevOps の画面で他の人が変えたことは、データソースを直接変えて表す(アプリを通らない変更)
 */
function 準備(settings: ConnectionSettings | null = チームAの設定, 包む: (data: DataSource) => DataSource = (d) => d) {
  const clock = { now: new Date('2026-11-27T01:00:00.000Z') };
  const 進める = (seconds: number) => {
    clock.now = new Date(clock.now.getTime() + seconds * 1000);
  };
  const data = createMockDataSource({ seed: sampleSeed(TODAY), now: () => clock.now });
  // サンプルデータを作った時刻より後に画面を開いたことにする
  進める(60);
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
  const 取り込む = async (cursor?: string) => {
    const res = await app.request(cursor === undefined ? '/api/sync' : `/api/sync?cursor=${encodeURIComponent(cursor)}`, { headers });
    return {
      status: res.status,
      body: (await res.json()) as { kind: string; cursor: string; changedCount: number | null; intervalSeconds: number },
    };
  };
  const 画面から = (path: string, body: unknown) => app.request(path, { method: 'PATCH', headers, body: JSON.stringify(body) });
  const 他の人が = {
    タスクの状態を変える: async (id: number) => {
      await data.tasks.save(must(await data.tasks.get(id)).changeState('done'));
    },
    タスクのタイトルを変える: async (id: number, title: string) => {
      await data.tasks.save(must(await data.tasks.get(id)).rename(title));
    },
    PBIの説明を変える: async (id: number) => {
      const pbi = must(await data.pbis.get(id));
      await data.pbis.save(pbi.editDescription('他の人が書いた説明'));
    },
  };
  return { 取り込む, 進める, 画面から, 他の人が, data };
}

describe('外の変更を取り込む API', () => {
  it('EXTERNAL-CHANGES-API-1 起点なしで呼ぶと、起点と接続設定の間隔を返す', async () => {
    // why: 画面を開いたときと接続設定を保存したときに、そこから先の変更を数え始めるため(計画 external-changes-sync の D4、D5)
    const { 取り込む } = 準備();
    const { status, body } = await 取り込む();
    expect({ status, kind: body.kind, 件数: body.changedCount, 間隔: body.intervalSeconds, 起点: typeof body.cursor }).toEqual({
      status: 200,
      kind: 'synced',
      件数: 0,
      間隔: 60,
      起点: 'string',
    });
  });

  it('EXTERNAL-CHANGES-API-2 起点より後に他の人が変えたタスクと PBI を数える', async () => {
    // why: デイリースクラムの最中に DevOps の画面や AI で変えられたものを、開き直さずに画面へ出すため
    const { 取り込む, 進める, 他の人が } = 準備();
    const 最初 = await 取り込む();
    進める(10);
    await 他の人が.タスクの状態を変える(134);
    await 他の人が.PBIの説明を変える(121);
    const 次 = await 取り込む(最初.body.cursor);
    const その次 = await 取り込む(次.body.cursor);
    expect({ 次: 次.body.changedCount, その次: その次.body.changedCount }).toEqual({ 次: 2, その次: 0 });
  });

  it('EXTERNAL-CHANGES-API-3 このアプリで保存した変更は数えず、次の回にも数えない', async () => {
    // why: 自分の保存のたびに「取り込みました」と出ると、知らせが信用されなくなるため(計画 external-changes-sync の D2)
    const { 取り込む, 進める, 画面から } = 準備();
    const 最初 = await 取り込む();
    進める(10);
    await 画面から('/api/tasks/134/state', { rev: 1, state: 'inProgress' });
    const 次 = await 取り込む(最初.body.cursor);
    const その次 = await 取り込む(次.body.cursor);
    expect({ 次: 次.body.changedCount, その次: その次.body.changedCount }).toEqual({ 次: 0, その次: 0 });
  });

  it('EXTERNAL-CHANGES-API-4 他の人の変更の上に重ねて保存した作業項目は数える', async () => {
    // why: メモの保存は、他の人が変えたタイトルの上に当たる。自分の保存として除くと、他の人のタイトルが画面に出ないまま残るため
    const { 取り込む, 進める, 画面から, 他の人が } = 準備();
    const 最初 = await 取り込む();
    進める(10);
    await 他の人が.タスクのタイトルを変える(134, '他の人のタイトル');
    進める(10);
    await 画面から('/api/tasks/134/memo', { base: '', memo: '自分のメモ' });
    const 次 = await 取り込む(最初.body.cursor);
    expect(次.body.changedCount).toBe(1);
  });

  it('EXTERNAL-CHANGES-API-5 起点が 30 分より古ければ、DevOps に問い合わせず、数えずに全部読み直すよう返す', async () => {
    // why: タブを長く隠したあとに、何時間分もの変更を DevOps に問い合わせないため(計画 external-changes-sync の D9)
    let 問い合わせ = 0;
    const { 取り込む, 進める } = 準備(チームAの設定, (data) => ({
      ...data,
      query: {
        ...data.query,
        listChangedSince: (since) => {
          問い合わせ += 1;
          return data.query.listChangedSince(since);
        },
      },
    }));
    const 最初 = await 取り込む();
    問い合わせ = 0;
    進める(31 * 60);
    const 次 = await 取り込む(最初.body.cursor);
    expect({ 件数: 次.body.changedCount, 問い合わせ, 起点が変わった: 次.body.cursor !== 最初.body.cursor }).toEqual({
      件数: null,
      問い合わせ: 0,
      起点が変わった: true,
    });
  });

  it('EXTERNAL-CHANGES-API-6 起点が読めなければ拒否する', async () => {
    // why: 起点は画面から来る値なので、壊れた値で DevOps に問い合わせないため(docs/design/security.md)
    const { 取り込む } = 準備();
    const results = await Promise.all([取り込む('abc'), 取り込む(''), 取り込む(Buffer.from('{"at":"x","seen":[]}').toString('base64url'))]);
    expect(results).toEqual(Array(3).fill({ status: 400, body: { error: 'invalidRequest' } }));
  });

  it('EXTERNAL-CHANGES-API-7 接続設定が無ければ、設定が無いと返す', async () => {
    // why: 接続先が決まる前に DevOps に問い合わせないため。画面は取り込みを止める
    const { 取り込む } = 準備(null);
    expect(await 取り込む()).toEqual({ status: 200, body: { kind: 'notConfigured' } });
  });

  it('EXTERNAL-CHANGES-API-8 DevOps が混み合っていれば、待つ秒数と一緒に混み合っていると返す', async () => {
    // why: 画面が言われた秒数だけ待ち、混み合いを悪くしないため(計画 external-changes-sync の D7)
    const { 取り込む } = 準備(チームAの設定, (data) => ({
      ...data,
      query: {
        ...data.query,
        listChangedSince: async () => {
          throw new DataSourceError('throttled', '混み合っています', 90);
        },
      },
    }));
    expect(await 取り込む()).toEqual({ status: 429, body: { error: 'throttled', retryAfterSeconds: 90 } });
  });

  it('EXTERNAL-CHANGES-API-9 DevOps 版でも、起点より後に DevOps で変えられたタスクと PBI を数える', async () => {
    // why: 取り込みはモック版で作ったので、DevOps 版に切り替えても DevOps の画面や AI で変えた分が数えられることを、API の応答で確かめるため(計画 devops-changed-since)
    const devops = await startFakeDevOps({
      seed: connectionSeed(),
      board: {
        teamId: TEAM_A.id,
        data: sampleSeed(TODAY),
        // ほかの作業項目は 2026-11-27T01:00:00.000Z に変わったことになっている
        changedAt: { 115: '2026-11-27T01:09:50.123Z', 121: '2026-11-27T01:09:55.000Z' },
      },
    });
    const az = new FakeAz();
    az.set('ok', [signedIn]);
    cleanups.push(
      () => devops.close(),
      () => az.restore(),
    );
    const app = createApp({
      port: PORT,
      sessionToken: TOKEN,
      staticRoot,
      dataSource: 'ado',
      data: createAdoDataSource({ settings: createMemorySettingsStore(チームAの設定), organizationBaseUrl: devops.organizationBaseUrl }),
      connection: createMockConnection(connectionSeed()),
      settings: createMemorySettingsStore(チームAの設定),
      today: () => TODAY,
      now: () => new Date('2026-11-27T01:10:00.000Z'),
      log: () => {},
    });
    const 取り込む = async (cursor?: string) => {
      const res = await app.request(cursor === undefined ? '/api/sync' : `/api/sync?cursor=${encodeURIComponent(cursor)}`, { headers });
      return (await res.json()) as { kind: string; cursor: string; changedCount: number | null };
    };
    const 開いたとき = await 取り込む();
    const 次の回 = await 取り込む(開いたとき.cursor);
    expect({ 開いたとき: 開いたとき.changedCount, 次の回: 次の回.changedCount }).toEqual({ 開いたとき: 2, 次の回: 0 });
  });
});

describe('このアプリの保存の記録', () => {
  it('EXTERNAL-CHANGES-API-10 何も書かなかった保存は、このアプリの保存として覚えない', async () => {
    // why: DevOps 版は、PBI を新規と同じ分類の未着手に書き戻すとき何も送らず、読んだ版をそのまま返す。それを覚えると、同じ版を元に同じ版を保存した記録が書き戻しのたびに増え続けるため(計画 devops-process-config の D7)
    const data = createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z') });
    const { data: 包んだ, ownSaves } = recordOwnSaves(data);
    const タスク = must(await 包んだ.tasks.get(134));
    await 包んだ.tasks.save(タスク);
    await 包んだ.pbis.save(must(await 包んだ.pbis.get(121)));
    const 何も書かなかった = ownSaves.list().length;
    await 包んだ.tasks.save(タスク.rename('変えた題名'));
    expect({ 何も書かなかった, 書いた: ownSaves.list().map((s) => s.id) }).toEqual({ 何も書かなかった: 0, 書いた: [134] });
  });

  it('EXTERNAL-CHANGES-API-11 DevOps 版で、ストーリーの下にタスクを作っても、チームタスクを付けても、親のストーリーを他の人の変更として数えない', async () => {
    // why: DevOps では親子のリンクを付けると親のストーリーにも版が付くので、自分の操作のたびに「他の人の変更」と知らせないため(計画 devops-work-item-create の D8)
    let now = new Date('2026-11-27T01:10:00.000Z');
    const { 呼ぶ, close } = await startDevOpsApp({ port: PORT, staticRoot, today: TODAY, now: () => now, data: sampleSeed(TODAY) });
    try {
      const 取り込む = async (cursor?: string) =>
        (await 呼ぶ('GET', cursor === undefined ? '/api/sync' : `/api/sync?cursor=${encodeURIComponent(cursor)}`)).body as {
          cursor: string;
          changedCount: number | null;
        };
      const 開いたとき = await 取り込む();
      now = new Date('2026-11-27T01:11:00.000Z');
      await 呼ぶ('POST', '/api/tasks', { title: '画面の文言を見直す', parentId: 124, sprintId: null });
      await 呼ぶ('PATCH', '/api/tasks/170/parent', { parentId: 125, sprintId: null });
      now = new Date('2026-11-27T01:12:00.000Z');
      expect((await 取り込む(開いたとき.cursor)).changedCount).toBe(0);
    } finally {
      await close();
    }
  });

  it('EXTERNAL-CHANGES-API-21 DevOps 版でタスクの親を外しても、前の親のストーリーを他の人の変更として数えない', async () => {
    // why: DevOps では親子のリンクを外すと前の親のストーリーにも版が付くので、自分で親を外すたびに「他の人の変更」と知らせないため(計画 devops-task-detach の D4)
    let now = new Date('2026-11-27T01:10:00.000Z');
    const { 呼ぶ, close } = await startDevOpsApp({ port: PORT, staticRoot, today: TODAY, now: () => now, data: sampleSeed(TODAY) });
    try {
      const 取り込む = async (cursor?: string) =>
        (await 呼ぶ('GET', cursor === undefined ? '/api/sync' : `/api/sync?cursor=${encodeURIComponent(cursor)}`)).body as {
          cursor: string;
          changedCount: number | null;
        };
      const 開いたとき = await 取り込む();
      now = new Date('2026-11-27T01:11:00.000Z');
      const 外した = await 呼ぶ('PATCH', '/api/tasks/138/parent-story', { base: 123, parentId: null });
      now = new Date('2026-11-27T01:12:00.000Z');
      expect({ 外した: (外した.body as { kind: string }).kind, 数: (await 取り込む(開いたとき.cursor)).changedCount }).toEqual({
        外した: 'saved',
        数: 0,
      });
    } finally {
      await close();
    }
  });

  it('EXTERNAL-CHANGES-API-20 DevOps 版で Feature を付けてストーリーを作っても、作ったストーリーも親の Feature も他の人の変更として数えない', async () => {
    // why: 取り込みが見るのはタスクとストーリーだけなので、リンクで Feature の版が上がっても知らせず、作ったストーリーは自分の作成として覚えるため(計画 devops-story-feature-link の D3)
    let now = new Date('2026-11-27T01:10:00.000Z');
    const { 呼ぶ, close } = await startDevOpsApp({ port: PORT, staticRoot, today: TODAY, now: () => now, data: sampleSeed(TODAY) });
    try {
      const 取り込む = async (cursor?: string) =>
        (await 呼ぶ('GET', cursor === undefined ? '/api/sync' : `/api/sync?cursor=${encodeURIComponent(cursor)}`)).body as {
          cursor: string;
          changedCount: number | null;
        };
      const 開いたとき = await 取り込む();
      now = new Date('2026-11-27T01:11:00.000Z');
      const 作った = await 呼ぶ('POST', '/api/pbis', { title: 'CSV を書き出す', featureId: 111 });
      now = new Date('2026-11-27T01:12:00.000Z');
      expect({ 作った: (作った.body as { kind: string }).kind, 数: (await 取り込む(開いたとき.cursor)).changedCount }).toEqual({
        作った: 'created',
        数: 0,
      });
    } finally {
      await close();
    }
  });

  it('EXTERNAL-CHANGES-API-25 DevOps 版で依存を足しても外しても、開いたタスクも依存の先のタスクも他の人の変更として数えない', async () => {
    // why: DevOps では依存のリンクを付け外しすると依存の先のタスクにも版が付くので、自分の操作のたびに「他の人の変更」と知らせないため(計画 devops-task-dependency の D3)
    let now = new Date('2026-11-27T01:10:00.000Z');
    const { 呼ぶ, close } = await startDevOpsApp({ port: PORT, staticRoot, today: TODAY, now: () => now, data: sampleSeed(TODAY) });
    try {
      const 取り込む = async (cursor?: string) =>
        (await 呼ぶ('GET', cursor === undefined ? '/api/sync' : `/api/sync?cursor=${encodeURIComponent(cursor)}`)).body as {
          cursor: string;
          changedCount: number | null;
        };
      const 開いたとき = await 取り込む();
      now = new Date('2026-11-27T01:11:00.000Z');
      const 足した = await 呼ぶ('POST', '/api/tasks/134/predecessors', { predecessorId: 135 });
      const 外した = await 呼ぶ('DELETE', '/api/tasks/133/predecessors/132');
      now = new Date('2026-11-27T01:12:00.000Z');
      expect({ 足した: 足した.body.kind, 外した: 外した.body.kind, 数: (await 取り込む(開いたとき.cursor)).changedCount }).toEqual({
        足した: 'saved',
        外した: 'saved',
        数: 0,
      });
    } finally {
      await close();
    }
  });

  it('EXTERNAL-CHANGES-API-15 DevOps 版で自分が並べ替えたストーリーは、他の人の変更として数えない', async () => {
    // why: DevOps では並べ替えで動かしたストーリーの版が上がるので、並べ替えるたびに「他の人の変更」と知らせないため(計画 devops-backlog-reorder の D4)
    let now = new Date('2026-11-27T01:10:00.000Z');
    const { 呼ぶ, close } = await startDevOpsApp({ port: PORT, staticRoot, today: TODAY, now: () => now, data: sampleSeed(TODAY) });
    try {
      const 取り込む = async (cursor?: string) =>
        (await 呼ぶ('GET', cursor === undefined ? '/api/sync' : `/api/sync?cursor=${encodeURIComponent(cursor)}`)).body as {
          cursor: string;
          changedCount: number | null;
        };
      const 開いたとき = await 取り込む();
      now = new Date('2026-11-27T01:11:00.000Z');
      const 並べ替え = await 呼ぶ('POST', '/api/pbis/125/move', { before: 122 });
      now = new Date('2026-11-27T01:12:00.000Z');
      expect({ 並べ替え: 並べ替え.body, 数: (await 取り込む(開いたとき.cursor)).changedCount }).toEqual({
        並べ替え: { kind: 'moved' },
        数: 0,
      });
    } finally {
      await close();
    }
  });

  it('EXTERNAL-CHANGES-API-12 リンクを付ける間に他の人が親のストーリーを変えていたら、親のストーリーを自分の保存として覚えない', async () => {
    // why: 版が 2 つ以上上がっていたら他の人の変更が混ざっているので、取りこぼすより二重に数えるほうを選ぶため(計画 external-changes-sync の D4、devops-work-item-create の D8)
    const data = createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z') });
    const 親の版を上げる = async (id: number, times: number) => {
      for (let i = 0; i < times; i++) await data.pbis.save(must(await data.pbis.get(id)).rename(`親 ${i}`));
    };
    // DevOps のように、リンクを付けると親の版が 1 つ上がるデータソース。2 つ目の作成では、間に他の人の変更も入る
    let 他の人も変える = false;
    const { data: 包んだ, ownSaves } = recordOwnSaves({
      ...data,
      tasks: {
        ...data.tasks,
        create: async (input) => {
          const created = await data.tasks.create(input);
          if (input.parentId !== null) await 親の版を上げる(input.parentId, 他の人も変える ? 2 : 1);
          return created;
        },
      },
    });
    await 包んだ.tasks.create({ title: 'リンクだけ', parentId: 124, iterationPath: 'スクラムアプリ' });
    他の人も変える = true;
    await 包んだ.tasks.create({ title: '他の人の変更も入った', parentId: 125, iterationPath: 'スクラムアプリ' });
    expect(
      ownSaves
        .list()
        .filter((s) => s.id === 124 || s.id === 125)
        .map((s) => s.id),
    ).toEqual([124]);
  });
});
