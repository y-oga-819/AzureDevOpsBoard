import { Hono } from 'hono';
import { createMeService } from '../application/me/me-service.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';

/** ヘッダーの自分の API(/api/me)。DevOps の失敗は throw され、createApp のエラーの変換で応答になる */
export function meRoutes(data: DataSource, settings: SettingsStore): Hono {
  const service = createMeService(data, settings);
  const routes = new Hono();
  routes.get('/', async (c) => c.json(await service.getMe()));
  return routes;
}
