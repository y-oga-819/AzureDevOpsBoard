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

const PORT = 4871;
const TOKEN = 'test-session-token';
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>線表</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}` };
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };

const mockData = () => createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z') });

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** 線表の API を呼ぶ */
async function 線表を読む(query = '', settings: ConnectionSettings | null = チームAの設定, data: DataSource = mockData()) {
  const app = createApp({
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
  const res = await app.request(`/api/timeline${query}`, { headers });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

type Feature = {
  id: number;
  title: string;
  column: number;
  done: boolean;
  afterCount: number;
  isBottleneck: boolean;
  external: { id: number; title: string; appTitle: string | null }[];
  stories: { id: number; state: string; sprint: { label: string } | null }[];
  storyCounts: { total: number; done: number; inProgress: number };
};

describe('線表の API', () => {
  it('TIMELINE-API-1 サンプルデータで、アプリの Feature を依存の順に並べ、ボトルネックと Story を返す', async () => {
    // why: 画面は並べて矢印を引くだけにし、列とボトルネックはサーバーが決める(業務の決まりを画面に置かない)
    const { status, body } = await 線表を読む();

    expect(status).toBe(200);
    expect(body.kind).toBe('found');
    expect(body.epics).toEqual([
      { id: 90, title: '申請フォーム', done: true },
      { id: 100, title: '案件管理アプリ', done: false },
    ]);
    expect(body.selected).toBe(100);
    const features = body.features as Feature[];
    expect(features.map((f) => [f.id, f.column, f.afterCount, f.isBottleneck])).toEqual([
      [110, 1, 4, true],
      [114, 1, 3, false],
      [111, 2, 2, false],
      [113, 2, 0, false],
      [112, 3, 0, false],
      [108, 3, 0, false],
      [109, 0, 0, false],
    ]);
    expect(features.find((f) => f.id === 113)?.external).toEqual([{ id: 305, title: '監査ログの保存先を用意する', appTitle: '共通基盤' }]);
    expect(features.find((f) => f.id === 111)?.storyCounts).toEqual({ total: 3, done: 0, inProgress: 1 });
    expect(features.find((f) => f.id === 110)?.stories.map((s) => [s.id, s.state, s.sprint?.label ?? null])).toEqual([
      [121, 'committed', '12'],
      [127, 'new', null],
    ]);
    expect(body.dependency).toBe('bottleneck');
    expect(body.cycles).toEqual([]);
  });

  it('TIMELINE-API-2 アプリを指定すると、そのアプリの Feature を返し、数字でない指定は既定のアプリにする', async () => {
    // why: 開き直しても見ていたアプリのままにする。URL を手で変えても壊れないようにする
    const 申請フォーム = await 線表を読む('?epic=90');
    const 数字でない = await 線表を読む('?epic=abc');

    expect(申請フォーム.body.selected).toBe(90);
    expect((申請フォーム.body.features as Feature[]).map((f) => [f.id, f.done])).toEqual([[91, true]]);
    expect(数字でない.body.selected).toBe(100);
  });

  it('TIMELINE-API-3 Feature の無い未完了の Story を、どのアプリを選んでも同じに返す', async () => {
    // why: どのアプリの Story か分からないので、どのアプリの線表でも表の下にまとめて見せる
    const 案件管理アプリ = await 線表を読む('?epic=100');
    const 申請フォーム = await 線表を読む('?epic=90');

    expect((案件管理アプリ.body.looseStories as { id: number }[]).map((s) => s.id)).toEqual([123]);
    expect(申請フォーム.body.looseStories).toEqual(案件管理アプリ.body.looseStories);
  });

  it('TIMELINE-API-4 接続の設定が無ければ、設定が無いと返す', async () => {
    // why: 設定が無いと読むチームが決まらない。ほかの画面と同じく接続設定へ案内する
    const { status, body } = await 線表を読む('', null);

    expect(status).toBe(200);
    expect(body).toEqual({ kind: 'notConfigured' });
  });

  it('TIMELINE-API-5 DevOps 版でも、同じデータならモック版と同じ線表を返す', async () => {
    // why: 線表はモック版で作ったので、DevOps 版に切り替えても、列・ボトルネック・別のアプリの依存・Story の状態が同じに出ることを API の応答で確かめるため(計画 devops-timeline-read)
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

    // 既定のアプリは #102 で変わるので、アプリを指定して比べる
    for (const query of ['?epic=100', '?epic=90']) {
      const devOps版 = await 線表を読む(query, チームAの設定, data);
      const モック版 = await 線表を読む(query);
      expect({ query, ...devOps版 }).toEqual({ query, status: 200, body: モック版.body });
    }
  });
});
