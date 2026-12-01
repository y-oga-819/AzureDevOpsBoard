import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createApp } from '../../src/http/app.js';
import { createAdoDataSource } from '../../src/ports/ado/ado-data-source.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import type { DataSourceSeed } from '../../src/ports/seed.js';
import { PROJECT, TEAM_A, connectionSeed, signedIn } from './connection-seed.js';
import { FakeAz } from './fake-az.js';
import type { FakeBoardOptions } from './fake-devops-board.js';
import { startFakeDevOps } from './fake-devops.js';

const TOKEN = 'test-session-token';

/**
 * DevOps 版のアプリ(偽の DevOps サーバーのチーム A につなぐ)。API を DevOps 版で 1 本ずつ通すテストに使う(計画 devops-work-item-create)。
 * close を後片付けで呼ぶ
 */
export async function startDevOpsApp(options: {
  port: number;
  staticRoot: string;
  today: string;
  now: () => Date;
  data: DataSourceSeed;
  board?: Partial<FakeBoardOptions>;
}) {
  const devops = await startFakeDevOps({
    seed: connectionSeed(),
    board: { teamId: TEAM_A.id, data: options.data, now: options.now, ...options.board },
  });
  const az = new FakeAz();
  az.set('ok', [signedIn]);
  const settings: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };
  const data = createAdoDataSource({ settings: createMemorySettingsStore(settings), organizationBaseUrl: devops.organizationBaseUrl });
  const app = createApp({
    port: options.port,
    sessionToken: TOKEN,
    staticRoot: options.staticRoot,
    dataSource: 'ado',
    data,
    connection: createMockConnection(connectionSeed()),
    settings: createMemorySettingsStore(settings),
    today: () => options.today,
    now: options.now,
    log: () => {},
  });
  const headers = { host: `127.0.0.1:${options.port}`, cookie: `board_session=${TOKEN}`, 'content-type': 'application/json' };
  const 呼ぶ = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, headers, body: body === undefined ? null : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return {
    data,
    devops,
    呼ぶ,
    close: async () => {
      await devops.close();
      az.restore();
    },
  };
}
