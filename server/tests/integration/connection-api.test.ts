import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/http/app.js';
import { createAdoConnection } from '../../src/ports/ado/ado-connection.js';
import type { ConnectionPort, ConnectionSeed, SettingsStore } from '../../src/ports/connection.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed } from '../../src/ports/mock/sample-seed.js';
import { createFileSettingsStore } from '../../src/ports/settings/file-settings-store.js';
import { FakeAz, fakeToken } from '../support/fake-az.js';
import { startFakeDevOps, type FakeResponse } from '../support/fake-devops.js';
import { PROJECT, TEAM_A, TEAM_READ_ONLY, TENANT, connectionSeed, epicBoard, signedIn } from '../support/connection-seed.js';

const PORT = 4870;
const TOKEN = 'test-session-token';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const data = createMockDataSource({ seed: sampleSeed('2026-11-27'), now: () => new Date('2026-11-27T01:00:00.000Z') });
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}` };

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function appWith({ connection, settings, logs = [] }: { connection: ConnectionPort; settings?: SettingsStore; logs?: string[] }) {
  const app = createApp({
    port: PORT,
    sessionToken: TOKEN,
    staticRoot,
    dataSource: 'mock',
    data,
    connection,
    settings: settings ?? createMemorySettingsStore(null),
    log: (line) => logs.push(line),
  });
  const get = async (path: string) => {
    const res = await app.request(path, { headers });
    return { status: res.status, body: (await res.json()) as unknown };
  };
  const put = async (path: string, body: unknown) => {
    const res = await app.request(path, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  };
  return { app, get, put };
}

/** DevOps 版を偽の DevOps サーバーと偽の az に向けて差し込む */
async function appWithDevOps(logs: string[] = [], seed: ConnectionSeed = connectionSeed()) {
  const devops = await startFakeDevOps({ seed, ...(seed.epics === undefined ? {} : { board: epicBoard(seed.epics) }) });
  const az = new FakeAz();
  az.set('ok', [signedIn]);
  cleanups.push(
    () => devops.close(),
    () => az.restore(),
  );
  const connection = createAdoConnection({ organizationBaseUrl: devops.organizationBaseUrl, checkWriteByValidateOnly: true });
  return { devops, ...appWith({ connection, logs }) };
}

const orgUrl = encodeURIComponent('https://dev.azure.com/my-org');
const settingsInput = { organizationUrl: 'https://my-org.visualstudio.com/', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 60 };

describe('接続設定の API', () => {
  it('CONNECTION-API-1 未設定なら、未設定を返す', async () => {
    // why: 初めて起動したときに、画面が空の入力欄を出すため
    const { get } = appWith({ connection: createMockConnection(connectionSeed()) });
    expect(await get('/api/connection/settings')).toEqual({ status: 200, body: { kind: 'none' } });
  });

  it('CONNECTION-API-2 設定を保存すると、次に読んだときに組織の URL を組み立て直した値が返る', async () => {
    // why: 保存したものと同じ値を画面に出し、古い形の URL(visualstudio.com)を貼っても同じ組織として扱うため
    const { get, put } = appWith({ connection: createMockConnection(connectionSeed()) });
    const saved = await put('/api/connection/settings', settingsInput);
    const read = await get('/api/connection/settings');
    expect({ saved: saved.status, read }).toEqual({
      saved: 200,
      read: {
        status: 200,
        body: {
          kind: 'saved',
          settings: { organizationUrl: 'https://dev.azure.com/my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 60 },
        },
      },
    });
  });

  it('CONNECTION-API-3 正しくない設定は 400 と理由の欄で拒否し、保存しない', async () => {
    // why: 画面がどの欄を直せばよいかを出せるようにし、正しくない値をファイルに残さないため
    const { get, put } = appWith({ connection: createMockConnection(connectionSeed()) });
    const rejected = await put('/api/connection/settings', { ...settingsInput, pollIntervalSeconds: 10 });
    const read = await get('/api/connection/settings');
    expect({ rejected, read: read.body }).toEqual({
      rejected: { status: 400, body: { error: 'invalidSettings', field: 'pollInterval' } },
      read: { kind: 'none' },
    });
  });

  it('CONNECTION-API-4 設定ファイルが読めなければ、読めなかったを返す', async () => {
    // why: 壊れた設定ファイルで起動を止めず、画面で設定し直してもらうため(ADR-0012)
    const dir = mkdtempSync(join(tmpdir(), 'board-settings-'));
    writeFileSync(join(dir, 'settings.json'), 'not json');
    const { get } = appWith({ connection: createMockConnection(connectionSeed()), settings: createFileSettingsStore(dir) });
    expect(await get('/api/connection/settings')).toEqual({ status: 200, body: { kind: 'unreadable' } });
  });

  it('CONNECTION-API-5 未ログインなら、実行するコマンドを付けて返す', async () => {
    // why: 画面はコマンドを組み立てず、サーバーが返したものを出すだけにするため(業務ルールは画面に置かない)
    const { get } = appWith({ connection: createMockConnection(connectionSeed({ signedIn: null })) });
    expect(await get(`/api/connection/sign-in?organizationUrl=${orgUrl}`)).toEqual({
      status: 200,
      body: { kind: 'notSignedIn', command: `az login --tenant ${TENANT} --allow-no-subscriptions` },
    });
  });

  it('CONNECTION-API-6 プロジェクトとチームの一覧を名前の順で返す', async () => {
    // why: DevOps は一覧を決まった順で返さないので、利用者が目で探しやすい順にするため
    const { get } = appWith({ connection: createMockConnection(connectionSeed()) });
    const projects = await get(`/api/connection/projects?organizationUrl=${orgUrl}`);
    const teams = await get(`/api/connection/teams?organizationUrl=${orgUrl}&projectId=${PROJECT.id}`);
    const names = (body: unknown, key: 'projects' | 'teams') => (body as Record<typeof key, { name: string }[]>)[key].map((r) => r.name);
    expect({ projects: names(projects.body, 'projects'), teams: names(teams.body, 'teams') }).toEqual({
      projects: ['インフラ', 'スクラムアプリ'],
      teams: ['チームA', 'チームB', 'チームC'],
    });
  });

  it('CONNECTION-API-7 組織の URL が正しくなければ、DevOps に問い合わせずに 400 を返す', async () => {
    // why: 利用者のトークンを DevOps 以外のホストに送らないため(docs/design/security.md)
    const { get } = appWith({ connection: createMockConnection(connectionSeed()) });
    const url = encodeURIComponent('https://example.com/my-org');
    expect(await get(`/api/connection/projects?organizationUrl=${url}`)).toEqual({
      status: 400,
      body: { error: 'invalidOrganizationUrl' },
    });
  });

  it('CONNECTION-API-8 権限の確認の結果を返す', async () => {
    // why: PIM の writer が切れていることを、書き込みが失敗する前に画面で知らせるため
    const { get } = appWith({ connection: createMockConnection(connectionSeed()) });
    const path = `/api/connection/permissions?organizationUrl=${orgUrl}&projectId=${PROJECT.id}&teamId=${TEAM_READ_ONLY.id}`;
    expect(await get(path)).toEqual({ status: 200, body: { read: 'allowed', write: 'denied' } });
  });

  it('CONNECTION-API-9 プロジェクトかチームの ID が GUID の形でなければ、DevOps に問い合わせずに 400 を返す', async () => {
    // why: ID は DevOps の URL のパスに入るので、../ などで同じホストの別の組織や API にトークン付きで送らないため
    const { get } = appWith({ connection: createMockConnection(connectionSeed()) });
    const projectId = encodeURIComponent('../other-org');
    expect(await get(`/api/connection/teams?organizationUrl=${orgUrl}&projectId=${projectId}`)).toEqual({
      status: 400,
      body: { error: 'invalidProjectId' },
    });
  });
});

describe('接続設定の Epic の API', () => {
  const チームAのEpic = connectionSeed({
    epics: [
      { teamId: TEAM_A.id, id: 90, name: '申請フォーム', state: 'done' },
      { teamId: TEAM_A.id, id: 100, name: '案件管理アプリ', state: 'inProgress' },
      { teamId: TEAM_A.id, id: 140, name: '請求管理アプリ', state: 'new' },
    ],
  });
  const epicsPath = (teamId: string) =>
    `/api/connection/epics?organizationUrl=${orgUrl}&projectId=${PROJECT.id}&teamId=${encodeURIComponent(teamId)}`;

  it('CONNECTION-API-10 Epic の候補を、終わっていないものだけバックログの順で返す', async () => {
    // why: 終わった Epic を選んでもバックログにはほとんど何も出ないので、候補を増やさないため(計画 epic-select の Q4)。順は DevOps のバックログの順(優先順)のまま
    const { get } = appWith({ connection: createMockConnection(チームAのEpic) });
    expect(await get(epicsPath(TEAM_A.id))).toEqual({
      status: 200,
      body: {
        kind: 'found',
        epics: [
          { id: 100, name: '案件管理アプリ' },
          { id: 140, name: '請求管理アプリ' },
        ],
      },
    });
  });

  it('CONNECTION-API-11 Epic を選んで保存すると、次に読んだときに選んだ Epic が返る', async () => {
    // why: 接続設定の画面を開き直したときに、どの Epic で絞っているかを確かめられるようにするため
    const { get, put } = appWith({ connection: createMockConnection(チームAのEpic) });
    const epic = { id: 140, name: '請求管理アプリ' };
    const saved = await put('/api/connection/settings', { ...settingsInput, epic });
    const read = await get('/api/connection/settings');
    expect({ saved: saved.status, read: read.body }).toEqual({
      saved: 200,
      read: {
        kind: 'saved',
        settings: { organizationUrl: 'https://dev.azure.com/my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 60, epic },
      },
    });
  });

  it('CONNECTION-API-12 Epic の候補を問い合わせるとき、チームの ID が GUID の形でなければ、問い合わせずに 400 を返す', async () => {
    // why: ID は DevOps の URL のパスに入るので、../ などで同じホストの別の API にトークン付きで送らないため(docs/design/security.md)
    const { get } = appWith({ connection: createMockConnection(チームAのEpic) });
    expect(await get(epicsPath('../other'))).toEqual({ status: 400, body: { error: 'invalidTeamId' } });
  });

  it('CONNECTION-API-13 DevOps 版でも、チームの終わっていない Epic を候補として返す', async () => {
    // why: 本物の DevOps につないだときも、接続設定の画面で Epic を選んでバックログを絞れるようにするため(計画 devops-epic-choices)
    const { get } = await appWithDevOps(
      [],
      connectionSeed({
        epics: [
          { teamId: TEAM_A.id, id: 90, name: '申請フォーム', state: 'done' },
          { teamId: TEAM_READ_ONLY.id, id: 200, name: '別のチームの Epic', state: 'inProgress' },
          { teamId: TEAM_A.id, id: 100, name: '案件管理アプリ', state: 'inProgress' },
        ],
      }),
    );
    expect(await get(epicsPath(TEAM_A.id))).toEqual({ status: 200, body: { kind: 'found', epics: [{ id: 100, name: '案件管理アプリ' }] } });
  });
});

describe('DevOps の失敗を API の応答に変える', () => {
  it.each([
    {
      id: 'API-ERROR-1 DevOps の認証切れは 401 と、ログインが要るという種類の応答にする',
      応答: { status: 401 } as FakeResponse,
      期待する状態: 401,
      本文: { error: 'signInRequired' },
    },
    {
      id: 'API-ERROR-2 DevOps の権限不足は 403 にする',
      応答: { status: 403 } as FakeResponse,
      期待する状態: 403,
      本文: { error: 'forbidden' },
    },
    {
      id: 'API-ERROR-3 DevOps のスロットリングは 429 と待つ秒数にする',
      応答: { status: 429, headers: { 'retry-after': '7' } } as FakeResponse,
      期待する状態: 429,
      本文: { error: 'throttled', retryAfterSeconds: 7 },
    },
    {
      id: 'API-ERROR-4 DevOps に届かなければ 502 にする',
      応答: 'destroy' as FakeResponse,
      期待する状態: 502,
      本文: { error: 'unavailable' },
    },
  ])('$id', async ({ 応答, 期待する状態, 本文 }) => {
    // why: どの API でも同じ失敗は同じ形で返し、画面が 1 か所で案内を出せるようにするため(ADR-0011)
    const { devops, get } = await appWithDevOps();
    devops.respond('_apis/projects', 応答);
    expect(await get(`/api/connection/projects?organizationUrl=${orgUrl}`)).toEqual({ status: 期待する状態, body: 本文 });
  });

  it('API-ERROR-5 例外の文言(DevOps の応答の本文)を応答にもログにも出さない', async () => {
    // why: DevOps の応答の本文には、利用者の名前や内部の情報が入りうるため。ログは共有されることがある
    const logs: string[] = [];
    const { devops, app } = await appWithDevOps(logs);
    devops.respond('_apis/projects', { status: 403, body: 'secret-devops-body' });
    const res = await app.request(`/api/connection/projects?organizationUrl=${orgUrl}`, { headers });
    const text = await res.text();
    expect({
      inResponse: text.includes('secret-devops-body'),
      inLogs: logs.some((l) => l.includes('secret-devops-body')),
      logged: logs.length > 0,
    }).toEqual({
      inResponse: false,
      inLogs: false,
      logged: true,
    });
  });

  it('API-ERROR-6 DevOps の認証切れは、起動ごとの値が合わない 401 と本文の種類で見分けられる', async () => {
    // why: サーバーを再起動しただけなのに、画面が az login を求めないようにするため
    const { devops, app } = await appWithDevOps();
    devops.respond('_apis/projects', { status: 401 });
    const devopsRes = await app.request(`/api/connection/projects?organizationUrl=${orgUrl}`, { headers });
    const sessionRes = await app.request(`/api/connection/projects?organizationUrl=${orgUrl}`, { headers: { host: headers.host } });
    expect([await devopsRes.json(), await sessionRes.json()]).toEqual([{ error: 'signInRequired' }, { error: 'unauthorized' }]);
  });
});

describe('DevOps 版はトークンを外に出さない', () => {
  it('DEVOPS-CONNECTION-13 接続設定の API の応答とログに、トークンの文字列が出ない', async () => {
    // why: トークンは利用者の権限で DevOps を書き換えられるので、ブラウザにもログにも渡さないため(ADR-0006)
    const logs: string[] = [];
    const { devops, app } = await appWithDevOps(logs);
    const paths = [
      `/api/connection/sign-in?organizationUrl=${orgUrl}`,
      `/api/connection/projects?organizationUrl=${orgUrl}`,
      `/api/connection/teams?organizationUrl=${orgUrl}&projectId=${PROJECT.id}`,
      `/api/connection/permissions?organizationUrl=${orgUrl}&projectId=${PROJECT.id}&teamId=${TEAM_A.id}`,
    ];
    const responses = await Promise.all(paths.map((p) => app.request(p, { headers })));
    const bodies = await Promise.all(responses.map((r) => r.text()));
    devops.respond('_apis/projects', { status: 401 });
    bodies.push(await (await app.request(paths[1] ?? '', { headers })).text());
    const token = fakeToken(signedIn);
    expect({
      statuses: responses.map((r) => r.status),
      inResponses: bodies.some((b) => b.includes(token)),
      inLogs: logs.some((l) => l.includes(token)),
    }).toEqual({ statuses: [200, 200, 200, 200], inResponses: false, inLogs: false });
  });
});
