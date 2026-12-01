import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { setCookie } from 'hono/cookie';
import type { ConnectionPort, SettingsStore } from '../ports/connection.js';
import type { DataSource as DataSourcePort } from '../ports/data-source.js';
import { backlogRoutes } from './backlog-routes.js';
import { connectionRoutes } from './connection-routes.js';
import { errorResponse } from './errors.js';
import { meRoutes } from './me-routes.js';
import { recordOwnSaves } from '../application/sync/own-saves.js';
import { sprintBoardRoutes } from './sprint-board-routes.js';
import { sprintCloseRoutes } from './sprint-close-routes.js';
import { sprintNotesRoutes } from './sprint-notes-routes.js';
import { syncRoutes } from './sync-routes.js';
import { pbiRoutes } from './pbi-routes.js';
import { planRoutes } from './plan-routes.js';
import { taskRoutes } from './task-routes.js';
import { timelineRoutes } from './timeline-routes.js';
import { hostOriginGuard, SESSION_COOKIE, sessionGuard, type GuardOptions } from './guard.js';

export type DataSource = 'mock' | 'ado';

/** 画面の応答に付ける Content-Security-Policy(docs/design/security.md、ADR-0023) */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export interface AppOptions extends GuardOptions {
  /** ビルドした画面(web/dist)の場所 */
  staticRoot: string;
  dataSource: DataSource;
  /** BOARD_DATA_SOURCE で選んだポートの実装。API のハンドラーはこれだけを使う(ADR-0011) */
  data: DataSourcePort;
  /** 接続設定の画面が使う、接続の確認(BOARD_DATA_SOURCE で選んだ実装) */
  connection: ConnectionPort;
  /** 接続設定の保存先。モック版はメモリ、DevOps 版は利用者の設定フォルダのファイル(ADR-0012) */
  settings: SettingsStore;
  /** 今日の日付(YYYY-MM-DD)。既定は利用者の PC の日付。テストで固定できるよう引数で受け取る */
  today?: () => string;
  /** 今の時刻。既定は利用者の PC の時刻。外の変更の取り込みの起点に使う。テストで決められるよう引数で受け取る */
  now?: () => Date;
  /** ログの出力先。既定は標準エラー。トークンや DevOps の応答の本文を渡さない(docs/design/security.md) */
  log?: (line: string) => void;
}

/**
 * サーバーの全体。/api の下が API、それ以外は画面の静的ファイル。
 * 未知のパスは index.html を返し、/api の下の未知のパスは API の 404 を返す。
 */
export function createApp(options: AppOptions): Hono {
  const app = new Hono();
  app.use('*', async (c, next) => {
    await next();
    // ページの中に書いたスクリプト、外のサイトのスクリプト・画像・通信、他のサイトの枠に入れることを止める。
    // 説明・メモの HTML の表示(ADR-0023)に抜けがあったときの二重の守り。拒否した応答も含め、全部の応答に付ける
    c.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  });
  app.use('*', hostOriginGuard(options.port));

  const api = new Hono();
  api.use('*', async (c, next) => {
    await next();
    // API の応答は保存させない(他の人向けの応答や古い状態を見せないため)
    c.header('Cache-Control', 'no-store');
  });
  api.use('*', sessionGuard(options.sessionToken));
  api.get('/health', (c) => c.json({ status: 'ok', dataSource: options.dataSource }));
  api.route('/connection', connectionRoutes(options.connection, options.settings));
  const log = options.log ?? ((line: string) => console.error(line));
  const today = options.today ?? (() => new Date().toLocaleDateString('sv-SE'));
  // どの API から保存しても、このアプリで保存した版を覚える(計画 external-changes-sync の D2)
  const { data, ownSaves } = recordOwnSaves(options.data);
  // スプリントを締めるは、DevOps 版では試用環境で確かめるまで使わない(計画 sprint-close の D7)
  const closeReady = options.dataSource === 'mock';
  api.route('/sprint-board', sprintBoardRoutes(data, options.settings, today, closeReady));
  api.route('/sprint-close', sprintCloseRoutes(data, options.settings, today, log, closeReady));
  api.route('/sprint-notes', sprintNotesRoutes(data, options.settings, today));
  api.route('/backlog', backlogRoutes(data, options.settings, today));
  api.route('/timeline', timelineRoutes(data, options.settings));
  api.route('/me', meRoutes(data, options.settings));
  api.route('/tasks', taskRoutes(data, options.settings, today, log));
  api.route('/pbis', pbiRoutes(data, options.settings));
  api.route('/plan', planRoutes(data, options.settings, today, log));
  api.route('/sync', syncRoutes(data, options.settings, ownSaves, options.now ?? (() => new Date())));
  api.onError((err, c) => errorResponse(err, c, log));
  api.all('*', (c) => c.json({ error: 'not_found' }, 404));
  app.route('/api', api);

  app.use(
    '/assets/*',
    serveStatic({
      root: options.staticRoot,
      onFound: (_path, c) => {
        // ファイル名にハッシュが付くので、長く保存してよい
        c.header('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }),
  );
  const indexHtml = async (c: Context) => {
    const html = await readFile(join(options.staticRoot, 'index.html'), 'utf8').catch(() => null);
    if (html === null) {
      return c.text('画面がビルドされていません。npm start で起動してください', 500);
    }
    setCookie(c, SESSION_COOKIE, options.sessionToken, { httpOnly: true, sameSite: 'Strict', path: '/' });
    // 更新の直後に古い index.html から消えたファイルを読みに行かないよう、毎回確かめさせる
    c.header('Cache-Control', 'no-cache');
    return c.html(html);
  };
  // index.html は必ず indexHtml から返す(起動ごとの値の Cookie を付けるため)。静的ファイルの配信に任せない
  app.get('/', indexHtml);
  app.get('/index.html', indexHtml);
  app.get('*', serveStatic({ root: options.staticRoot }));
  app.get('*', indexHtml);
  return app;
}
