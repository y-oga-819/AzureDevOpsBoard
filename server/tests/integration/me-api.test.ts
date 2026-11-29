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
import { PROJECT, TEAM_A, connectionSeed, signedIn } from '../support/connection-seed.js';

const PORT = 4870;
const TOKEN = 'test-session-token';
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}` };
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function getMe(data: DataSource, settings: ConnectionSettings | null = チームAの設定, logs: string[] = []) {
  const app = createApp({
    port: PORT,
    sessionToken: TOKEN,
    staticRoot,
    dataSource: 'mock',
    data,
    connection: createMockConnection(connectionSeed()),
    settings: createMemorySettingsStore(settings),
    today: () => TODAY,
    log: (line) => logs.push(line),
  });
  const res = await app.request('/api/me', { headers });
  return { status: res.status, body: (await res.json()) as unknown };
}

const mockData = () => createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z') });

describe('自分の API', () => {
  it('ME-API-1 モック版で、ログインしている自分の表示名を返す', async () => {
    // why: どの人として DevOps に入っているかをヘッダーに出し、別のアカウントのまま操作する取り違えに気づけるようにするため。利用者の ID は内部の値なので返さない
    expect(await getMe(mockData())).toEqual({ status: 200, body: { kind: 'found', displayName: 'dev1' } });
  });

  it('ME-API-2 DevOps 版で、DevOps にログインしている自分の表示名を返す', async () => {
    // why: モック版と同じ形で、az login のトークンの持ち主を返すことを、ポートから API まで通して確かめるため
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
    expect(await getMe(data)).toEqual({ status: 200, body: { kind: 'found', displayName: 'dev1' } });
  });

  it('ME-API-3 接続設定が無ければ、設定が無いと返す', async () => {
    // why: 初めて起動して接続設定がまだ無いときに、ヘッダーの読み込みをエラーにしないため(スプリント画面の API と同じ扱い)
    const data = createAdoDataSource({ settings: createMemorySettingsStore(null) });
    expect(await getMe(data, null)).toEqual({ status: 200, body: { kind: 'notConfigured' } });
  });

  it('ME-API-4 DevOps の呼び出しに失敗したら、状態コードと API の場所をログに出し、応答の本文は出さない', async () => {
    // why: 本物の DevOps につないだとき、どの呼び出しがどの応答で失敗したかをログだけで見分けられるようにするため。
    //      種類(unavailable など)だけでは、試用環境で原因を絞れなかった。本文には利用者の情報が入りうるので出さない
    const devops = await startFakeDevOps({ seed: connectionSeed(), board: { teamId: TEAM_A.id, data: sampleSeed(TODAY) } });
    const az = new FakeAz();
    az.set('ok', [signedIn]);
    cleanups.push(
      () => devops.close(),
      () => az.restore(),
    );
    devops.respond('_apis/connectionData', { status: 400, body: 'secret-devops-body' });
    const data = createAdoDataSource({
      settings: createMemorySettingsStore(チームAの設定),
      organizationBaseUrl: devops.organizationBaseUrl,
    });
    const logs: string[] = [];
    await getMe(data, チームAの設定, logs);
    expect(logs).toEqual(['Azure DevOps の呼び出しに失敗しました(unavailable、400 _apis/connectionData)']);
  });
});
