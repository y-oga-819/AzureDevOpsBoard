import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createApp, type DataSource } from './http/app.js';
import { createAdoConnection } from './ports/ado/ado-connection.js';
import { createAdoDataSource } from './ports/ado/ado-data-source.js';
import { createMemorySettingsStore, createMockConnection } from './ports/mock/mock-connection.js';
import { sampleConnectionSeed, sampleSettings } from './ports/mock/sample-connection-seed.js';
import { createMockDataSource } from './ports/mock/mock-data-source.js';
import { sampleSeed } from './ports/mock/sample-seed.js';
import { createFileSettingsStore } from './ports/settings/file-settings-store.js';
import { settingsDirectory } from './domain/connection/settings-location.js';

// 自分の PC の中だけで待ち受ける。0.0.0.0 にしない(docs/design/security.md)
const HOST = '127.0.0.1';
const DEFAULT_PORT = 4870;

function dataSourceFromEnv(value: string | undefined): DataSource {
  if (value === undefined || value === '' || value === 'mock') return 'mock';
  if (value === 'ado') return 'ado';
  throw new Error(`BOARD_DATA_SOURCE は mock か ado を指定してください(現在: ${value})`);
}

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.BOARD_PORT ?? DEFAULT_PORT);
const staticRoot = resolve(process.env.BOARD_STATIC_ROOT ?? resolve(here, '../../web/dist'));
const dataSource = dataSourceFromEnv(process.env.BOARD_DATA_SOURCE);

// モック版のサンプルデータは、起動した日(利用者の PC の日付)を含むスプリントを持つ
const today = new Date().toLocaleDateString('sv-SE');
// モック版は利用者の PC に設定ファイルを書かない(ADR-0012)。
// DevOps 版の書き込みの確認(検証だけの作成)は、試作で確かめるまで使わない(計画の Q3)
const connection =
  dataSource === 'mock' ? createMockConnection(sampleConnectionSeed(new Date())) : createAdoConnection({ checkWriteByValidateOnly: false });
const settings =
  dataSource === 'mock'
    ? createMemorySettingsStore(sampleSettings)
    : createFileSettingsStore(settingsDirectory({ platform: process.platform, env: process.env, homeDir: homedir() }));
const data =
  dataSource === 'mock' ? createMockDataSource({ seed: sampleSeed(today), now: () => new Date() }) : createAdoDataSource({ settings });

const app = createApp({ port, sessionToken: randomBytes(32).toString('base64url'), staticRoot, dataSource, data, connection, settings });

const server = serve({ fetch: app.fetch, hostname: HOST, port }, () => {
  console.log(`起動しました: http://${HOST}:${port}`);
});
server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`ポート ${port} は使用中です。別のポートを指定してください(npm start では --port、開発では BOARD_PORT)`);
    process.exit(1);
  }
  throw err;
});
