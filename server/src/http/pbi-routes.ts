import { Hono } from 'hono';
import { createPbiEditService } from '../application/pbi/pbi-edit-service.js';
import type { SettingsStore } from '../ports/connection.js';
import type { DataSource, MovePosition } from '../ports/data-source.js';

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
    // 親の Feature は省くか null なら親なし。それ以外は正の整数だけ受け付ける(計画 story-feature-on-create)
    const featureId = body.featureId ?? null;
    if (featureId !== null && !isId(featureId)) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await service.createPbi(body.title, featureId));
  });

  /** ストーリーを作るときの親の Feature の候補 */
  routes.get('/feature-choices', async (c) => c.json(await service.featureChoices()));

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

  /** 並べ替え。本文は { before: 基準の PBI } か { after: 基準の PBI } のどちらか 1 つ(計画 backlog-reorder の D1) */
  routes.post('/:id/move', async (c) => {
    const id = idOf(c.req.param('id'));
    const body = await bodyOf(c.req);
    const position = body === null ? null : positionOf(body);
    if (!isId(id) || position === null) return c.json({ error: 'invalidRequest' }, 400);
    if (('before' in position ? position.before : position.after) === id) return c.json({ error: 'invalidRequest' }, 400);
    return c.json(await service.move(id, position));
  });

  return routes;
}

/** 並べ替えの位置。before と after のどちらか 1 つだけが、正の整数のとき */
function positionOf(body: Record<string, unknown>): MovePosition | null {
  const keys = Object.keys(body);
  if (keys.length !== 1) return null;
  if (keys[0] === 'before' && isId(body.before)) return { before: body.before };
  if (keys[0] === 'after' && isId(body.after)) return { after: body.after };
  return null;
}
