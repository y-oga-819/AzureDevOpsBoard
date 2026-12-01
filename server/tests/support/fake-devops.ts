import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ConnectionSeed } from '../../src/ports/connection.js';
import type { DataSourceSeed } from '../../src/ports/seed.js';
import { fakeToken } from './fake-az.js';
import {
  backlogConfigurationJson,
  createFakeBoard,
  workItemTypesJson,
  type FakeBoardOptions,
  type FakeReorder,
  type FakeWikiWrite,
  type FakeWorkItemCreate,
  type FakeWorkItemPatch,
} from './fake-devops-board.js';

/**
 * Azure DevOps の REST を真似る偽のサーバー(テスト用。ADR-0008)。テストの中で 127.0.0.1 に立てる。
 * 本物の振る舞いのうち、DevOps 版が頼るものだけを真似る。本物と違うと分かったら、ここを直してからテストを直す。
 * - 組織は URL の最初の階層(/<組織>/...)。無い組織は 404
 * - 認証は Bearer のトークン。組織のテナントの、seed でログインしている人のトークンだけを受け付ける
 * - 認証なしの connectionData は 401 と X-VSS-ResourceTenant(組織のテナント)を返す(未検証。計画の D3)
 * - 認証ありの connectionData は、api-version がプレビュー(7.1-preview など)でなければ 400(試用環境で確かめた)
 * - 一覧は pageSize 件ずつに分ける。プロジェクトは継続トークン、チームは $top/$skip
 * - 作業項目の作成は validateOnly=true なら作らない。書けないチームは 400 と TF237111(推測。計画の Q3)
 * - board を渡すと、そのチームの Boards と Wiki の読み取りを真似る(fake-devops-board.ts。計画 sprint-board)
 */
export interface FakeDevOpsOptions {
  seed: ConnectionSeed;
  /** 一覧の 1 ページの件数 */
  pageSize?: number;
  /** チームの Boards と Wiki のデータ。無ければ、スプリントや WIQL は空を返す */
  board?: FakeBoardOptions & { data: DataSourceSeed };
}

export type FakeResponse = { status: number; headers?: Record<string, string>; body?: string } | 'destroy';

export interface FakeDevOps {
  /** DevOps 版の organizationBaseUrl に渡す */
  organizationBaseUrl: (organization: string) => string;
  /** パスに pathIncludes を含む要求に、決めた応答を返す(失敗を起こすため) */
  respond(pathIncludes: string, response: FakeResponse): void;
  /** respond で決めた応答を全部取り消す */
  clearResponses(): void;
  /** 実際に作られた作業項目の数 */
  createdWorkItems(): number;
  /** 受け取った要求のパス(届いた順) */
  requests(): string[];
  /** 受け取った作業項目の更新(届いた順) */
  workItemPatches(): FakeWorkItemPatch[];
  /** board に届いた作業項目の作成(届いた順。validateOnly は含まない) */
  workItemCreates(): FakeWorkItemCreate[];
  /** 受け取ったバックログの並べ替えの本文(届いた順) */
  reorders(): FakeReorder[];
  /** 受け取った Wiki のページの PUT(届いた順) */
  wikiWrites(): FakeWikiWrite[];
  close(): Promise<void>;
}

export async function startFakeDevOps({ seed, pageSize = 100, board: boardOptions }: FakeDevOpsOptions): Promise<FakeDevOps> {
  const overrides: { pathIncludes: string; response: FakeResponse }[] = [];
  const boardTeam = seed.organizations
    .flatMap((o) => o.projects.flatMap((p) => p.teams.map((t) => ({ project: p.name, team: t }))))
    .find((x) => x.team.id === boardOptions?.teamId);
  /** エリアパスからチームを引き、そのチームの書き込みの権限を返す(作業項目の作成と同じ決め方) */
  const canWrite = (areaPath: string) => {
    const project = seed.organizations.flatMap((o) => o.projects).find((p) => p.name === boardTeam?.project);
    const team = project?.teams.find(
      (t) => areaPath === `${project.name}\\${t.name}` || areaPath.startsWith(`${project.name}\\${t.name}\\`),
    );
    return seed.permissions.find((p) => p.teamId === team?.id)?.write ?? true;
  };
  const board =
    boardOptions === undefined || boardTeam === undefined
      ? null
      : createFakeBoard(boardOptions, boardTeam.project, boardTeam.team.name, canWrite);
  let created = 0;
  const received: string[] = [];
  const acceptedToken = seed.signedIn === null ? null : fakeToken(seed.signedIn);

  const send = (res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };

  const readBody = (req: IncomingMessage) =>
    new Promise<string>((ok) => {
      let data = '';
      req.on('data', (chunk: Buffer) => (data += chunk.toString()));
      req.on('end', () => ok(data));
    });

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://fake');
    received.push(url.pathname);
    const override = overrides.find((o) => url.pathname.includes(o.pathIncludes));
    if (override !== undefined) {
      if (override.response === 'destroy') {
        req.socket.destroy();
        return;
      }
      res.writeHead(override.response.status, override.response.headers ?? {});
      res.end(override.response.body);
      return;
    }

    const [orgName, ...rest] = url.pathname
      .split('/')
      .filter((s) => s !== '')
      .map(decodeURIComponent);
    const org = seed.organizations.find((o) => o.name.toLowerCase() === (orgName ?? '').toLowerCase());
    if (org === undefined) return send(res, 404, { message: 'TF400813: organization not found' });

    const auth = req.headers.authorization;
    const authorized = acceptedToken !== null && seed.signedIn?.tenantId === org.tenantId && auth === `Bearer ${acceptedToken}`;
    if (!authorized) {
      return send(res, 401, undefined, { 'x-vss-resourcetenant': org.tenantId });
    }

    const path = rest.join('/');
    if (path === '_apis/connectionData') {
      // 本物の DevOps は connectionData をプレビューの版でしか受け付けず、7.1 には 400 を返す(試用環境で確かめた)
      const version = url.searchParams.get('api-version');
      if (version !== null && !version.endsWith('-preview')) {
        return send(res, 400, { typeKey: 'VssInvalidPreviewVersionException', message: 'The -preview flag must be supplied' });
      }
      const user = board === null ? { providerDisplayName: seed.signedIn?.account } : board.authenticatedUser();
      return send(res, 200, { authenticatedUser: user });
    }

    if (path === '_apis/projects') {
      const start = Number(url.searchParams.get('continuationToken') ?? '0');
      const page = org.projects.slice(start, start + pageSize);
      const next = start + pageSize < org.projects.length ? { 'x-ms-continuationtoken': String(start + pageSize) } : {};
      return send(res, 200, { count: page.length, value: page.map(({ id, name }) => ({ id, name })) }, next);
    }

    const membersMatch = /^_apis\/projects\/([^/]+)\/teams\/([^/]+)\/members$/.exec(path);
    if (membersMatch) {
      const project = org.projects.find((p) => p.id === membersMatch[1]);
      const team = project?.teams.find((t) => t.id === membersMatch[2]);
      if (team === undefined) return send(res, 404, { message: 'team not found' });
      const top = Math.min(Number(url.searchParams.get('$top') ?? '100'), pageSize);
      const skip = Number(url.searchParams.get('$skip') ?? '0');
      const members = board !== null && board.teamId === team.id ? board.members() : [];
      const page = members.slice(skip, skip + top);
      return send(res, 200, { count: page.length, value: page });
    }

    const teamsMatch = /^_apis\/projects\/([^/]+)\/teams$/.exec(path);
    if (teamsMatch) {
      const project = org.projects.find((p) => p.id === teamsMatch[1]);
      if (project === undefined) return send(res, 404, { message: 'TF200016: project not found' });
      const top = Math.min(Number(url.searchParams.get('$top') ?? '100'), pageSize);
      const skip = Number(url.searchParams.get('$skip') ?? '0');
      const page = project.teams.slice(skip, skip + top);
      return send(res, 200, { count: page.length, value: page });
    }

    // /<組織>/<プロジェクト>/<チーム>/_apis/... と /<組織>/<プロジェクト>/_apis/...
    const [projectId, second, ...tail] = rest;
    const project = org.projects.find((p) => p.id === projectId);
    if (project === undefined) return send(res, 404, { message: 'TF200016: project not found' });

    if (second === '_apis' && board !== null) {
      const handled = await board.handleProject(
        tail.join('/'),
        url,
        req.method ?? 'GET',
        () => readBody(req),
        req.headers['content-type'] ?? '',
        req.headers['if-match'] ?? null,
      );
      if (handled !== null) return send(res, handled.status, handled.body, handled.headers);
    }

    if (second === '_apis' && tail.join('/') === 'wit/workitemtypes' && req.method === 'GET') {
      return send(res, 200, workItemTypesJson('scrum'));
    }
    if (second === '_apis' && tail.join('/') === 'wit/workitems/$Task' && req.method === 'POST') {
      // 作業項目の作成ではエリアパスで書き込みの権限が決まる。エリアパスからチームを引く
      const patch = JSON.parse(await readBody(req)) as { path: string; value: unknown }[];
      const areaPath = patch.find((op) => op.path === '/fields/System.AreaPath')?.value;
      const areaTeam = project.teams.find((t) => `${project.name}\\${t.name}` === areaPath);
      const permission = seed.permissions.find((p) => p.teamId === areaTeam?.id);
      if (permission !== undefined && !permission.write) {
        return send(res, 400, {
          message: 'TF237111: The current user does not have permissions to save work items under the specified area path.',
          typeKey: 'WorkItemTrackingAreaPathPermissionException',
        });
      }
      if (url.searchParams.get('validateOnly') !== 'true') created += 1;
      return send(res, 200, { id: url.searchParams.get('validateOnly') === 'true' ? -1 : 1000 + created, fields: {} });
    }

    const team = project.teams.find((t) => t.id === second);
    if (team === undefined) return send(res, 404, { message: 'team not found' });
    const permission = seed.permissions.find((p) => p.teamId === team.id);
    const canRead = permission?.read ?? true;
    const teamPath = tail.join('/');
    if (board !== null && board.teamId === team.id && canRead) {
      const handled = await board.handleTeam(teamPath, url, req.method ?? 'GET', () => readBody(req));
      if (handled !== null) return send(res, handled.status, handled.body, handled.headers);
    }
    if (teamPath === '_apis/work/teamsettings/iterations' || teamPath === '_apis/wit/wiql') {
      if (req.method === 'POST') await readBody(req);
      if (!canRead) return send(res, 403, { message: 'TF401019: access denied' });
      return send(res, 200, teamPath.endsWith('wiql') ? { workItems: [] } : { count: 0, value: [] });
    }
    if (teamPath === '_apis/work/teamsettings/teamfieldvalues') {
      return send(res, 200, { defaultValue: `${project.name}\\${team.name}`, values: [{ value: `${project.name}\\${team.name}` }] });
    }
    if (teamPath === '_apis/work/backlogconfiguration') {
      return send(res, 200, backlogConfigurationJson('scrum'));
    }
    if (teamPath === '_apis/work/teamsettings') {
      return send(res, 200, { backlogIteration: { path: '', name: project.name } });
    }
    return send(res, 404, { message: `fake: unknown path ${url.pathname}` });
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => send(res, 500, { message: String(err) }));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address() as AddressInfo;

  return {
    organizationBaseUrl: (organization) => `http://127.0.0.1:${port}/${encodeURIComponent(organization)}`,
    respond: (pathIncludes, response) => overrides.push({ pathIncludes, response }),
    clearResponses: () => overrides.splice(0),
    createdWorkItems: () => created,
    requests: () => [...received],
    workItemPatches: () => board?.patches() ?? [],
    workItemCreates: () => board?.creates() ?? [],
    wikiWrites: () => board?.wikiWrites() ?? [],
    reorders: () => board?.reorders() ?? [],
    close: () =>
      new Promise<void>((ok) => {
        server.closeAllConnections();
        server.close(() => ok());
      }),
  };
}
