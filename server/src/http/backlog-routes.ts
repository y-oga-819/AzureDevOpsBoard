import { Hono } from 'hono';
import { createBacklogService } from '../application/backlog/backlog-service.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';

/** バックログ画面の API(/api/backlog)。DevOps の失敗は throw され、createApp のエラーの変換で応答になる */
export function backlogRoutes(data: DataSource, settings: SettingsStore, today: () => string): Hono {
  const service = createBacklogService(data, settings);
  const routes = new Hono();
  routes.get('/', async (c) => c.json(await service.getBacklog(today())));
  return routes;
}
