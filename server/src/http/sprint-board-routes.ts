import { Hono } from 'hono';
import { createSprintBoardService } from '../application/sprint-board/sprint-board-service.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';

/** スプリント画面の API(/api/sprint-board)。DevOps の失敗は throw され、createApp のエラーの変換で応答になる */
export function sprintBoardRoutes(data: DataSource, settings: SettingsStore, today: () => string, closeReady: boolean): Hono {
  const service = createSprintBoardService(data, settings, closeReady);
  const routes = new Hono();
  // 見るスプリントの指定(?sprint=<id>)。空なら指定なし。値は応答にもログにも出さない(計画 sprint-navigation の D9)
  routes.get('/', async (c) => c.json(await service.getSprintBoard(today(), c.req.query('sprint') || undefined)));
  return routes;
}
