import { Hono } from 'hono';
import { createTaskStateService } from '../application/task/task-state-service.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';
import type { TaskState } from '../ports/types.js';

const TASK_STATES: readonly TaskState[] = ['todo', 'inProgress', 'done'];
const isId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/**
 * タスクを変える API(/api/tasks の下。計画 task-state)。操作ごとに API を分け、集約のメソッドと 1 対 1 にする。
 * DevOps の失敗は throw され、createApp のエラーの変換で応答になる。受け取った値は応答にもログにも出さない。
 */
export function taskRoutes(data: DataSource, settings: SettingsStore, log: (line: string) => void): Hono {
  const states = createTaskStateService(data, settings, log);
  const routes = new Hono();

  routes.patch('/:id/state', async (c) => {
    const idText = c.req.param('id');
    const id = /^\d{1,15}$/.test(idText) ? Number(idText) : Number.NaN;
    const body: unknown = await c.req.json().catch(() => null);
    const { rev, state } = (typeof body === 'object' && body !== null ? body : {}) as { rev?: unknown; state?: unknown };
    if (!isId(id) || !isId(rev) || !TASK_STATES.includes(state as TaskState)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await states.changeState(id, rev, state as TaskState));
  });

  return routes;
}
