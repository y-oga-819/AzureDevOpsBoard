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
import { sampleSeed } from '../../src/ports/mock/sample-seed.js';
import { FakeAz } from '../support/fake-az.js';
import { startFakeDevOps } from '../support/fake-devops.js';
import { must } from '../support/must.js';
import { TEAM_A, PROJECT, connectionSeed, signedIn } from '../support/connection-seed.js';

const PORT = 4870;
const TOKEN = 'test-session-token';
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}`, 'content-type': 'application/json' };
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const mockData = () => createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z') });

const アプリ = (data: DataSource, settings: ConnectionSettings | null) =>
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

/** 並べ替えの API を呼ぶ。id はパスに入れるので文字でも渡せる */
async function 動かす(data: DataSource, id: number | string, body: unknown, settings: ConnectionSettings | null = チームAの設定) {
  const res = await アプリ(data, settings).request(`/api/pbis/${id}/move`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as unknown };
}

/** バックログの一覧に出る PBI の番号(優先順) */
const 一覧の番号 = async (data: DataSource) => (await data.query.listBacklog()).pbis.map((p) => p.id);
/** サンプルデータの一覧の順(完了の #120 は出ない) */
const はじめの順 = [121, 122, 123, 126, 124, 125, 127, 128];

describe('PBI の並べ替えの API', () => {
  it('BACKLOG-ORDER-API-1 基準の PBI の前を指定すると、その前に移り、一覧の順が変わる', async () => {
    // why: バックログ画面で PBI を別の PBI の上半分へ落としたとき、その前に入れるため(計画 backlog-reorder の D1)
    const data = mockData();
    const result = await 動かす(data, 125, { before: 122 });
    expect({ result, 順: await 一覧の番号(data) }).toEqual({
      result: { status: 200, body: { kind: 'moved' } },
      順: [121, 125, 122, 123, 126, 124, 127, 128],
    });
  });

  it('BACKLOG-ORDER-API-2 基準の PBI の後ろを指定すると、その後ろに移り、一覧の順が変わる', async () => {
    // why: バックログ画面で PBI を別の PBI の下半分へ落としたとき、その後ろに入れるため(計画 backlog-reorder の D1)
    const data = mockData();
    const result = await 動かす(data, 122, { after: 124 });
    expect({ result, 順: await 一覧の番号(data) }).toEqual({
      result: { status: 200, body: { kind: 'moved' } },
      順: [121, 123, 126, 124, 122, 125, 127, 128],
    });
  });

  it('BACKLOG-ORDER-API-3 一番上の PBI の前と、一番下の PBI の後ろにも移せる', async () => {
    // why: 一覧の端へ落としたときも、前後の基準があれば同じ API で移せるようにするため
    const data = mockData();
    await 動かす(data, 128, { before: 121 });
    await 動かす(data, 122, { after: 127 });
    expect(await 一覧の番号(data)).toEqual([128, 121, 123, 126, 124, 125, 127, 122]);
  });

  it('BACKLOG-ORDER-API-4 動かす PBI が無ければ見つからないと返し、順を変えない', async () => {
    // why: 他の人が DevOps で消した PBI を動かそうとしたとき、画面が知らせて読み直せるようにするため
    const data = mockData();
    const result = await 動かす(data, 9999, { before: 122 });
    expect({ result, 順: await 一覧の番号(data) }).toEqual({ result: { status: 200, body: { kind: 'notFound' } }, 順: はじめの順 });
  });

  it('BACKLOG-ORDER-API-5 基準の PBI が取り下げてあれば見つからないと返し、順を変えない', async () => {
    // why: 画面で見たあとに取り下げられた PBI を基準にすると、画面に出ていない位置へ入るため(計画 backlog-reorder の D2)
    const data = mockData();
    const pbi = must(await data.pbis.get(124));
    await data.pbis.save(pbi.remove());
    const result = await 動かす(data, 125, { before: 124 });
    expect({ result, 順: await 一覧の番号(data) }).toEqual({
      result: { status: 200, body: { kind: 'notFound' } },
      順: はじめの順.filter((id) => id !== 124),
    });
  });

  it('BACKLOG-ORDER-API-6 本文の形が違えば 400 を返し、順を変えない', async () => {
    // why: 画面の不具合や手で送った要求で、意図しない順番を DevOps に書かないため
    const data = mockData();
    const results = [
      await 動かす(data, 125, { before: 122, after: 123 }),
      await 動かす(data, 125, {}),
      await 動かす(data, 125, { before: '122' }),
      await 動かす(data, 125, { after: 0 }),
      await 動かす(data, 125, { before: 125 }),
      await 動かす(data, 'abc', { before: 122 }),
      await 動かす(data, 125, 'これは JSON ではない'),
    ];
    expect({ results: results.map((r) => r.status), 順: await 一覧の番号(data) }).toEqual({
      results: [400, 400, 400, 400, 400, 400, 400],
      順: はじめの順,
    });
  });

  it('BACKLOG-ORDER-API-7 接続設定が無ければ、接続設定が無いと返す', async () => {
    // why: 初めて起動した人を、ほかの操作と同じく接続設定へ案内するため
    const data = mockData();
    expect(await 動かす(data, 125, { before: 122 }, null)).toEqual({ status: 200, body: { kind: 'notConfigured' } });
  });

  it('BACKLOG-ORDER-API-8 DevOps 版では、並べ替えはまだ使えないと返す', async () => {
    // why: DevOps 版の並べ替えは、権限を確かめてから DevOps 版の書き込みのストーリーで作る。それまでは画面が「準備中」と案内できるようにするため(計画 backlog-reorder の Q1)
    const devops = await startFakeDevOps({ seed: connectionSeed(), board: { teamId: TEAM_A.id, data: sampleSeed(TODAY) } });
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
    expect(await 動かす(data, 125, { before: 122 })).toEqual({ status: 501, body: { error: 'notImplemented' } });
  });
});
