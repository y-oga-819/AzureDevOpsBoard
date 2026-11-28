import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createApp, type DataSource } from './http/app.js';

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

const app = createApp({ port, sessionToken: randomBytes(32).toString('base64url'), staticRoot, dataSource });

const server = serve({ fetch: app.fetch, hostname: HOST, port }, () => {
  console.log(`起動しました: http://${HOST}:${port}`);
});
server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`ポート ${port} は使用中です。BOARD_PORT で別のポートを指定してください`);
    process.exit(1);
  }
  throw err;
});
