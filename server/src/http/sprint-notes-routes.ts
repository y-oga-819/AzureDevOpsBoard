import { Hono } from 'hono';
import { createSprintNotesService } from '../application/sprint-notes/sprint-notes-service.js';
import { itemTextOf, type ItemChange } from '../domain/sprint-notes/sprint-notes.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';

/** まとめて送る操作の上限。画面は 3 秒ごとに送るので、これを超えることは無い */
const MAX_CHANGES = 100;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 操作の一覧の形を確かめる。項目の文字は 1 行で空でないもの。チェックは NextAction だけ */
function changesOf(body: unknown): ItemChange[] | null {
  if (typeof body !== 'object' || body === null) return null;
  const { changes } = body as { changes?: unknown };
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > MAX_CHANGES) return null;
  const result: ItemChange[] = [];
  for (const change of changes as unknown[]) {
    if (typeof change !== 'object' || change === null) return null;
    const { list, op, text, done, before } = change as Record<string, unknown>;
    if (list !== 'agenda' && list !== 'nextActions') return null;
    const item = typeof text === 'string' ? itemTextOf(text) : null;
    if (item === null) return null;
    switch (op) {
      case 'add':
      case 'remove':
        result.push({ list, op, text: item });
        break;
      case 'check':
        if (list !== 'nextActions' || typeof done !== 'boolean') return null;
        result.push({ list, op, text: item, done });
        break;
      case 'move': {
        const target = before === null ? null : typeof before === 'string' ? itemTextOf(before) : null;
        if (before !== null && target === null) return null;
        result.push({ list, op, text: item, before: target });
        break;
      }
      default:
        return null;
    }
  }
  return result;
}

/**
 * スプリント画面の朝会アジェンダ・NextAction・議事録の API(/api/sprint-notes/:sprintId の下。計画 sprint-notes)。
 * sprintId はチームのスプリントの一覧と照らしてから使う。DevOps の失敗は throw され、createApp のエラーの変換で応答になる。
 * 受け取った値は応答にもログにも出さない
 */
export function sprintNotesRoutes(data: DataSource, settings: SettingsStore, today: () => string): Hono {
  const service = createSprintNotesService(data, settings, today);
  const routes = new Hono();

  routes.post('/:sprintId/items', async (c) => {
    const changes = changesOf(await c.req.json().catch(() => null));
    if (changes === null) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await service.saveItems(c.req.param('sprintId'), changes));
  });

  // その日の議事録。base は画面が書き始めたときに元にした値
  routes.put('/:sprintId/minutes/:date', async (c) => {
    const date = c.req.param('date');
    const body: unknown = await c.req.json().catch(() => null);
    const { base, text } = typeof body === 'object' && body !== null ? (body as { base?: unknown; text?: unknown }) : {};
    if (!DATE.test(date) || typeof base !== 'string' || typeof text !== 'string') return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await service.saveMinutes(c.req.param('sprintId'), date, base, text));
  });

  return routes;
}
