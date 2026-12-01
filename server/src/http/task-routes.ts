import { Hono } from 'hono';
import { createTaskCreateService } from '../application/task/task-create-service.js';
import { createTaskDependencyService } from '../application/task/task-dependency-service.js';
import { createTaskDetailService } from '../application/task/task-detail-service.js';
import { createTaskMoveService } from '../application/task/task-move-service.js';
import { createTaskParkingService } from '../application/task/task-parking-service.js';
import { isSeenAssignee } from '../domain/work-item/assignee-merge.js';
import { createTaskStateService } from '../application/task/task-state-service.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';
import type { MovableTaskState } from '../ports/types.js';

/** 画面から動かせる状態。取り下げは入れない(チームタスクの取り下げの API だけで行う。計画 task-parking) */
const TASK_STATES: readonly MovableTaskState[] = ['todo', 'inProgress', 'done'];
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
export function taskRoutes(data: DataSource, settings: SettingsStore, today: () => string, log: (line: string) => void): Hono {
  const states = createTaskStateService(data, settings, log);
  const details = createTaskDetailService(data, settings);
  const creates = createTaskCreateService(data, settings, log);
  const parking = createTaskParkingService(data, settings, log);
  const moves = createTaskMoveService(data, settings, today, log);
  const dependencies = createTaskDependencyService(data, settings);
  const routes = new Hono();

  // タスク詳細のスプリントと親ストーリーの候補(計画 task-move)。/:id より先に置く
  routes.get('/choices', async (c) => c.json(await moves.getChoices()));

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
    const isState = (value: unknown): value is MovableTaskState => TASK_STATES.includes(value as MovableTaskState);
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

  // タスク詳細でスプリントを変える(計画 task-move)。base は画面で見たスプリントの id。sprintId はチームのスプリントの一覧と照らしてから使う
  routes.patch('/:id/sprint', async (c) => {
    const id = idOf(c.req.param('id'));
    const body = await bodyOf(c.req);
    const isSprint = (value: unknown): value is string | null => value === null || typeof value === 'string';
    if (!isId(id) || !('base' in body) || !isSprint(body.base) || !isSprint(body.sprintId)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await moves.changeSprint(id, body.base, body.sprintId));
  });

  // タスク詳細で親ストーリーを変える(計画 task-move の D3)。null はなし(チームタスクにする)
  routes.patch('/:id/parent-story', async (c) => {
    const id = idOf(c.req.param('id'));
    const { base, parentId } = await bodyOf(c.req);
    if (!isId(id) || (base !== null && !isId(base)) || (parentId !== null && !isId(parentId)))
      return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await moves.changeParent(id, base, parentId));
  });

  // 依存するタスクの候補・足す・外す(計画 task-dependency)。番号は数字だけを受け付ける
  routes.get('/:id/predecessor-choices', async (c) => {
    const id = idOf(c.req.param('id'));
    if (!isId(id)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await dependencies.getChoices(id));
  });

  routes.post('/:id/predecessors', async (c) => {
    const id = idOf(c.req.param('id'));
    const { predecessorId } = await bodyOf(c.req);
    if (!isId(id) || !isId(predecessorId)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await dependencies.addPredecessor(id, predecessorId));
  });

  routes.delete('/:id/predecessors/:predecessorId', async (c) => {
    const id = idOf(c.req.param('id'));
    const predecessorId = idOf(c.req.param('predecessorId'));
    if (!isId(id) || !isId(predecessorId)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await dependencies.removePredecessor(id, predecessorId));
  });

  // チームタスクを PBI の作業にする(計画 task-parking)。sprintId はチームのスプリントの一覧と照らしてから使う
  routes.patch('/:id/parent', async (c) => {
    const id = idOf(c.req.param('id'));
    const { parentId, sprintId } = await bodyOf(c.req);
    if (!isId(id) || !isId(parentId) || (sprintId !== null && typeof sprintId !== 'string'))
      return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await parking.attach(id, parentId, sprintId));
  });

  // チームタスクを取り下げる(計画 task-parking の Q1)
  routes.post('/:id/remove', async (c) => {
    const id = idOf(c.req.param('id'));
    if (!isId(id)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await parking.remove(id));
  });

  return routes;
}
