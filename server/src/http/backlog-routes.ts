import { Hono } from 'hono';
import { createBacklogService } from '../application/backlog/backlog-service.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';

/** バックログ画面の API(/api/backlog)。DevOps の失敗は throw され、createApp のエラーの変換で応答になる */
export function backlogRoutes(data: DataSource, settings: SettingsStore, today: () => string, log: (line: string) => void): Hono {
  const service = createBacklogService(data, settings, log);
  const routes = new Hono();
  // sprint は計画のペインで選んだスプリント。選べるスプリントに無ければ既定で返す(計画 sprint-planning-tab)
  routes.get('/', async (c) => c.json(await service.getBacklog(today(), c.req.query('sprint') ?? null)));
  return routes;
}
