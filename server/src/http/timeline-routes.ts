import { Hono } from 'hono';
import { createTimelineService } from '../application/timeline/timeline-service.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';

/** 線表の API(/api/timeline)。DevOps の失敗は throw され、createApp のエラーの変換で応答になる */
export function timelineRoutes(data: DataSource, settings: SettingsStore): Hono {
  const service = createTimelineService(data, settings);
  const routes = new Hono();
  // epic は選んだアプリ(番号か none)。候補に無ければ既定のアプリにする(計画 feature-timeline の D3)
  routes.get('/', async (c) => c.json(await service.getTimeline(c.req.query('epic') ?? null)));
  return routes;
}
