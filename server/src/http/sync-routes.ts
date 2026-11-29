import { Hono } from 'hono';
import { createSyncService } from '../application/sync/sync-service.js';
import type { OwnSaves } from '../application/sync/own-saves.js';
import type { Cursor } from '../domain/sync/external-changes.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';

/** 起点は画面から中身が見えない文字列にする(計画 external-changes-sync の D4)。中身を変えても API は変わらない */
const encode = (cursor: Cursor) => Buffer.from(JSON.stringify(cursor)).toString('base64url');

/** 画面から来た起点を読む。読めなければ null。時刻は読み取った値から作り直す(DevOps 版で WIQL に入れるため。security.md) */
function decode(text: string): Cursor | null {
  if (!/^[A-Za-z0-9_-]{1,8192}$/.test(text)) return null;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { at, seen } = value as { at?: unknown; seen?: unknown };
  if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return null;
  if (!Array.isArray(seen) || !seen.every((s) => typeof s === 'string' && /^\d{1,15}@\d{1,15}$/.test(s))) return null;
  return { at: new Date(Date.parse(at)).toISOString(), seen: seen as string[] };
}

/** 外の変更を取り込む API(GET /api/sync。計画 external-changes-sync) */
export function syncRoutes(data: DataSource, settings: SettingsStore, ownSaves: OwnSaves, now: () => Date): Hono {
  const service = createSyncService(data, settings, ownSaves, now);
  const routes = new Hono();
  routes.get('/', async (c) => {
    const text = c.req.query('cursor');
    const cursor = text === undefined ? null : decode(text);
    if (text !== undefined && cursor === null) return c.json({ error: 'invalidRequest' }, 400);
    const result = await service.sync(cursor);
    return c.json(result.kind === 'synced' ? { ...result, cursor: encode(result.cursor) } : result);
  });
  return routes;
}
