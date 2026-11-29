import { Hono } from 'hono';
import { createTaskCreateService } from '../application/task/task-create-service.js';
import { createTaskDetailService } from '../application/task/task-detail-service.js';
import { isSeenAssignee } from '../domain/work-item/assignee-merge.js';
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
  const creates = createTaskCreateService(data, settings, log);
  const routes = new Hono();

  // タスクを作る(計画 task-create)。sprintId はチームのスプリントの一覧と照らしてから使う
  routes.post('/', async (c) => {
    const { title, parentId, sprintId } = await bodyOf(c.req);
    if (typeof title !== 'string' || (parentId !== null && !isId(parentId)) || (sprintId !== null && typeof sprintId !== 'string')) {
      return c.json({ error: 'invalidRequest' }, 400);
    }
    return c.json(await creates.createTask({ title, parentId, sprintId }));
  });

  routes.get('/:id', async (c) => {
    const id = idOf(c.req.param('id'));
    if (!isId(id)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await details.getDetail(id));
  });

  // rev は受け取らず、画面で見た状態(base)でサーバーが競合を決める(計画 conflict-resolution)
  routes.patch('/:id/state', async (c) => {
    const id = idOf(c.req.param('id'));
    const { base, state } = await bodyOf(c.req);
    const isState = (value: unknown): value is TaskState => TASK_STATES.includes(value as TaskState);
    if (!isId(id) || !isState(base) || !isState(state)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await states.changeState(id, base, state));
  });

  // 担当にする人は画面から受け取らず、サーバーが決める(計画 task-assignee の D5)。base は画面で見た担当(自分・未割当・他の人の表示名)
  routes.patch('/:id/assignee', async (c) => {
    const id = idOf(c.req.param('id'));
    const { base, assignee } = await bodyOf(c.req);
    if (!isId(id) || !isSeenAssignee(base) || (assignee !== 'me' && assignee !== null)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await details.changeAssignee(id, base, assignee));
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
