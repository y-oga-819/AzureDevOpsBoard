import { vi } from 'vitest';

/**
 * 画面の単体テストで、サーバーの API の応答を決める。画面から見て、サーバーは管理外の境界なので、fetch の一番外側だけを差し替える。
 * routes のキーはパス(クエリを除く)。値は応答か、URL から応答を決める関数(応答を遅らせるときは Promise を返す)。
 */
export type ApiResponse = { status: number; body: unknown };
export type Route = ApiResponse | ((url: URL, init?: RequestInit) => ApiResponse | Promise<ApiResponse>);

export function stubApi(routes: Record<string, Route>): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(raw, 'http://127.0.0.1:4870');
      const key = `${init?.method ?? 'GET'} ${url.pathname}`;
      const route = routes[key] ?? routes[url.pathname];
      const { status, body } =
        route === undefined ? { status: 404, body: { error: 'not_found' } } : typeof route === 'function' ? await route(url, init) : route;
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    }),
  );
}

export const PROJECT = { id: '6ce954b1-ce1f-45d1-b94d-e6bf2464ba2c', name: 'スクラムアプリ' };
export const OTHER_PROJECT = { id: '0d6e8a1c-3b5f-4f7a-9c2e-1a3b5c7d9e0f', name: 'インフラ' };
export const TEAM_A = { id: '9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', name: 'チームA' };
export const EPIC_CASE = { id: 100, name: '案件管理アプリ' };
export const EPIC_BILLING = { id: 140, name: '請求管理アプリ' };
export const TEAM_B = { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', name: 'チームB' };

/** 設定済みで、ログイン済みで、読み書きできるときの応答 */
export const signedInRoutes = (): Record<string, Route> => ({
  'GET /api/connection/settings': {
    status: 200,
    body: {
      kind: 'saved',
      settings: { organizationUrl: 'https://dev.azure.com/my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 60 },
    },
  },
  'GET /api/connection/sign-in': {
    status: 200,
    // 日本時間の 13:02
    body: { kind: 'signedIn', account: 'dev1@contoso.onmicrosoft.com', expiresAt: '2026-11-28T04:02:00.000Z' },
  },
  'GET /api/connection/projects': { status: 200, body: { kind: 'found', projects: [OTHER_PROJECT, PROJECT] } },
  'GET /api/connection/teams': { status: 200, body: { kind: 'found', teams: [TEAM_A, TEAM_B] } },
  'GET /api/connection/permissions': { status: 200, body: { read: 'allowed', write: 'allowed' } },
  // チームの Epic の候補(終わっていないもの。計画 epic-select)
  'GET /api/connection/epics': { status: 200, body: { kind: 'found', epics: [EPIC_CASE, EPIC_BILLING] } },
  'GET /api/me': { status: 200, body: { kind: 'found', displayName: 'dev1' } },
  // 外の変更の取り込み。既定は変更なし(計画 external-changes-sync)
  'GET /api/sync': { status: 200, body: { kind: 'synced', cursor: 'c0', changedCount: 0, intervalSeconds: 30 } },
});
