import { Hono } from 'hono';
import { createSprintPlanService } from '../application/plan/sprint-plan-service.js';
import { createSprintNotesService } from '../application/sprint-notes/sprint-notes-service.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';

/** まとめた保存の上限(計画 sprint-planning-tab の D16)。DevOps には 1 件ずつ送る(ADR-0022) */
const MAX_CHANGES = 200;
const isId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
/** パスの id。数字だけで、桁が多すぎないもの */
const idOf = (text: string): number => (/^\d{1,15}$/.test(text) ? Number(text) : Number.NaN);

/** 変更の一覧の形を確かめる。1〜200 件、id は正の整数で重ならず、planned は真偽値 */
function changesOf(body: unknown): { id: number; planned: boolean }[] | null {
  if (typeof body !== 'object' || body === null) return null;
  const { changes } = body as { changes?: unknown };
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > MAX_CHANGES) return null;
  const seen = new Set<number>();
  const result: { id: number; planned: boolean }[] = [];
  for (const change of changes as unknown[]) {
    if (typeof change !== 'object' || change === null) return null;
    const { id, planned } = change as { id?: unknown; planned?: unknown };
    if (!isId(id) || typeof planned !== 'boolean' || seen.has(id)) return null;
    seen.add(id);
    result.push({ id, planned });
  }
  return result;
}

/**
 * 計画のペインの API(/api/plan/:sprintId の下。計画 sprint-planning-tab)。sprintId は選べるスプリントの一覧と照らしてから使う。
 * DevOps の失敗は throw され、createApp のエラーの変換で応答になる。受け取った値は応答にもログにも出さない。
 */
export function planRoutes(data: DataSource, settings: SettingsStore, today: () => string, log: (line: string) => void): Hono {
  const service = createSprintPlanService(data, settings, today, log);
  const notes = createSprintNotesService(data, settings, today);
  const routes = new Hono();

  // スプリントゴール(メモ用のタスクのゴールの節)。base は画面が書き始めたときに元にした値(計画 sprint-goal、sprint-notes)
  routes.put('/:sprintId/goal', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const { base, goal } = typeof body === 'object' && body !== null ? (body as { base?: unknown; goal?: unknown }) : {};
    if (typeof base !== 'string' || typeof goal !== 'string') return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await notes.saveGoal(c.req.param('sprintId'), base, goal));
  });

  // チェックの付け外しを 1.5 秒まとめたもの。差し引きゼロは画面が除き、届いてもサーバーは何もしない(D19)
  routes.put('/:sprintId/tasks', async (c) => {
    const changes = changesOf(await c.req.json().catch(() => null));
    if (changes === null) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await service.saveChanges(c.req.param('sprintId'), changes));
  });

  routes.post('/:sprintId/pbis/:pbiId', async (c) => {
    const pbiId = idOf(c.req.param('pbiId'));
    if (!isId(pbiId)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await service.dropPbi(c.req.param('sprintId'), pbiId));
  });

  routes.post('/:sprintId/team-tasks/:taskId', async (c) => {
    const taskId = idOf(c.req.param('taskId'));
    if (!isId(taskId)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await service.dropTeamTask(c.req.param('sprintId'), taskId));
  });

  return routes;
}
