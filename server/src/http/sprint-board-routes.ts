import { Hono } from 'hono';
import { createSprintBoardService } from '../application/sprint-board/sprint-board-service.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';

/** スプリント画面の API(/api/sprint-board)。DevOps の失敗は throw され、createApp のエラーの変換で応答になる */
export function sprintBoardRoutes(data: DataSource, settings: SettingsStore, today: () => string): Hono {
  const service = createSprintBoardService(data, settings);
  const routes = new Hono();
  routes.get('/', async (c) => c.json(await service.getSprintBoard(today())));
  return routes;
}
