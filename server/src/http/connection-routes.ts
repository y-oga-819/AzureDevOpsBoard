import { Hono } from 'hono';
import { createConnectionService } from '../application/connection/connection-service.js';
import type { ConnectionSettingsInput } from '../domain/connection/settings.js';
import type { ConnectionPort, SettingsStore } from '../ports/connection.js';

const isInputError = (value: object): value is { error: string } => 'error' in value;

/** 接続設定の画面の API(/api/connection の下)。DevOps の失敗は throw され、createApp のエラーの変換で応答になる */
export function connectionRoutes(connection: ConnectionPort, settings: SettingsStore): Hono {
  const service = createConnectionService(connection, settings);
  const routes = new Hono();

  routes.get('/settings', async (c) => c.json(await service.loadSettings()));

  routes.put('/settings', async (c) => {
    const body = (await c.req.json().catch(() => null)) as Partial<ConnectionSettingsInput> | null;
    const input: ConnectionSettingsInput = {
      organizationUrl: typeof body?.organizationUrl === 'string' ? body.organizationUrl : '',
      project: body?.project ?? null,
      team: body?.team ?? null,
      pollIntervalSeconds: typeof body?.pollIntervalSeconds === 'number' ? body.pollIntervalSeconds : Number.NaN,
      epic: body?.epic ?? null,
    };
    const result = await service.saveSettings(input);
    return result.kind === 'saved' ? c.json(result) : c.json({ error: 'invalidSettings', field: result.field }, 400);
  });

  routes.get('/sign-in', async (c) => {
    const result = await service.signIn(c.req.query('organizationUrl') ?? null, c.req.query('refresh') === 'true');
    return isInputError(result) ? c.json(result, 400) : c.json(result);
  });

  routes.get('/projects', async (c) => {
    const result = await service.listProjects(c.req.query('organizationUrl') ?? '');
    return isInputError(result) ? c.json(result, 400) : c.json(result);
  });

  routes.get('/teams', async (c) => {
    const result = await service.listTeams(c.req.query('organizationUrl') ?? '', c.req.query('projectId') ?? '');
    return isInputError(result) ? c.json(result, 400) : c.json(result);
  });

  routes.get('/epics', async (c) => {
    const q = (name: string) => c.req.query(name) ?? '';
    const result = await service.listEpics(q('organizationUrl'), q('projectId'), q('teamId'));
    return isInputError(result) ? c.json(result, 400) : c.json(result);
  });

  routes.get('/permissions', async (c) => {
    const q = (name: string) => c.req.query(name) ?? '';
    const result = await service.checkPermissions(q('organizationUrl'), q('projectId'), q('teamId'));
    return isInputError(result) ? c.json(result, 400) : c.json(result);
  });

  return routes;
}
