import { Hono } from 'hono';
import { createPbiEditService } from '../application/pbi/pbi-edit-service.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource } from '../ports/data-source.js';

const isId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
/** パスの id。数字だけで、桁が多すぎないもの */
const idOf = (text: string): number => (/^\d{1,15}$/.test(text) ? Number(text) : Number.NaN);
const bodyOf = async (req: { json: () => Promise<unknown> }): Promise<Record<string, unknown> | null> => {
  const body: unknown = await req.json().catch(() => null);
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : null;
};

/**
 * PBI を変える API(/api/pbis の下。計画 pbi-detail)。操作ごとに API を分け、集約のメソッドと 1 対 1 にする。
 * rev は受け取らず、元にした値(base)でサーバーが競合を決める。DevOps の失敗は throw され、createApp のエラーの変換で応答になる。
 * 受け取った値は応答にもログにも出さない。
 */
export function pbiRoutes(data: DataSource, settings: SettingsStore): Hono {
  const service = createPbiEditService(data, settings);
  const routes = new Hono();

  routes.post('/', async (c) => {
    const body = await bodyOf(c.req);
    if (body === null || typeof body.title !== 'string') return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await service.createPbi(body.title));
  });

  /** 文字の項目を変える API。key は本文の値の名前 */
  const text = (path: string, key: string, change: (id: number, base: string, value: string) => Promise<unknown>) => {
    routes.patch(`/:id/${path}`, async (c) => {
      const id = idOf(c.req.param('id'));
      const body = await bodyOf(c.req);
      const base = body?.base;
      const value = body?.[key];
      if (!isId(id) || typeof base !== 'string' || typeof value !== 'string') return c.json({ error: 'invalidRequest' }, 400);
      return c.json(await change(id, base, value));
    });
  };
  text('title', 'title', service.changeTitle);
  text('description', 'description', service.changeDescription);
  text('acceptance-criteria', 'acceptanceCriteria', service.changeAcceptanceCriteria);

  routes.post('/:id/remove', async (c) => {
    const id = idOf(c.req.param('id'));
    if (!isId(id)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await service.remove(id));
  });

  return routes;
}
