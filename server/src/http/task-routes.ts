import { Hono } from 'hono';
import { createTaskDetailService } from '../application/task/task-detail-service.js';
import { createTaskStateService } from '../application/task/task-state-service.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';
import type { TaskState } from '../ports/types.js';

const TASK_STATES: readonly TaskState[] = ['todo', 'inProgress', 'done'];
const isId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
/** パスの id。数字だけで、桁が多すぎないもの */
const idOf = (text: string): number => (/^\d{1,15}$/.test(text) ? Number(text) : Number.NaN);
const bodyOf = async (req: { json: () => Promise<unknown> }): Promise<Record<string, unknown>> => {
  const body: unknown = await req.json().catch(() => null);
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
};

/**
 * タスクを変える API(/api/tasks の下。計画 task-state)。操作ごとに API を分け、集約のメソッドと 1 対 1 にする。
 * DevOps の失敗は throw され、createApp のエラーの変換で応答になる。受け取った値は応答にもログにも出さない。
 */
export function taskRoutes(data: DataSource, settings: SettingsStore, log: (line: string) => void): Hono {
  const states = createTaskStateService(data, settings, log);
  const details = createTaskDetailService(data, settings);
  const routes = new Hono();

  routes.get('/:id', async (c) => {
    const id = idOf(c.req.param('id'));
    if (!isId(id)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await details.getDetail(id));
  });

  routes.patch('/:id/state', async (c) => {
    const id = idOf(c.req.param('id'));
    const { rev, state } = await bodyOf(c.req);
    if (!isId(id) || !isId(rev) || !TASK_STATES.includes(state as TaskState)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await states.changeState(id, rev, state as TaskState));
  });

  // 担当にする人は画面から受け取らず、サーバーが決める(計画 task-assignee の D5)
  routes.patch('/:id/assignee', async (c) => {
    const id = idOf(c.req.param('id'));
    const { rev, assignee } = await bodyOf(c.req);
    if (!isId(id) || !isId(rev) || (assignee !== 'me' && assignee !== null)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await details.changeAssignee(id, rev, assignee));
  });

  // rev は受け取らず、元にした値(base)でサーバーが競合を決める(計画 task-text-autosave の D9)
  routes.patch('/:id/title', async (c) => {
    const id = idOf(c.req.param('id'));
    const { base, title } = await bodyOf(c.req);
    if (!isId(id) || typeof base !== 'string' || typeof title !== 'string') return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await details.changeTitle(id, base, title));
  });

  routes.patch('/:id/memo', async (c) => {
    const id = idOf(c.req.param('id'));
    const { base, memo } = await bodyOf(c.req);
    if (!isId(id) || typeof base !== 'string' || typeof memo !== 'string') return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await details.changeMemo(id, base, memo));
  });

  return routes;
}
