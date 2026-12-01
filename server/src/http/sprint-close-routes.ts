import { Hono } from 'hono';
import { createSprintCloseService } from '../application/sprint-close/sprint-close-service.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';
import type { MovableTaskState } from '../ports/types.js';

/** 元に戻すで受け取る番号の上限。締めるで外すタスクは 1 スプリントの未完了のタスクなので、これを超えることは無い */
const MAX_IDS = 200;
const isId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** 元に戻すの本文の形を確かめる。番号は正の整数で重ならず 0〜200 件、reopenTo は未着手か進行中か null */
function undoOf(body: unknown): { ids: number[]; reopenTo: MovableTaskState | null } | null {
  if (typeof body !== 'object' || body === null) return null;
  const { ids, reopenTo } = body as { ids?: unknown; reopenTo?: unknown };
  if (!Array.isArray(ids) || ids.length > MAX_IDS) return null;
  if (!ids.every(isId) || new Set(ids).size !== ids.length) return null;
  if (reopenTo !== null && reopenTo !== 'todo' && reopenTo !== 'inProgress') return null;
  return { ids: [...(ids as number[])], reopenTo };
}

/**
 * スプリントを締める API(/api/sprint-close/:sprintId の下。計画 sprint-close)。sprintId はチームのスプリントの一覧と照らしてから使う。
 * DevOps の失敗は throw され、createApp のエラーの変換で応答になる。受け取った値は応答にもログにも出さない
 */
export function sprintCloseRoutes(
  data: DataSource,
  settings: SettingsStore,
  today: () => string,
  log: (line: string) => void,
  ready: boolean,
): Hono {
  const service = createSprintCloseService(data, settings, today, log, ready);
  const routes = new Hono();

  // 確認ダイアログの中身
  routes.get('/:sprintId', async (c) => c.json(await service.preview(c.req.param('sprintId'))));

  // 締める。外すタスクはサーバーが最新から決めるので、本文は受け取らない(D4)
  routes.post('/:sprintId', async (c) => c.json(await service.close(c.req.param('sprintId'))));

  // 締めた直後の元に戻す。ids は締めた応答の released を画面が送り返したもの(D5)
  routes.post('/:sprintId/undo', async (c) => {
    const undo = undoOf(await c.req.json().catch(() => null));
    if (undo === null) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await service.undo(c.req.param('sprintId'), undo.ids, undo.reopenTo));
  });

  return routes;
}
