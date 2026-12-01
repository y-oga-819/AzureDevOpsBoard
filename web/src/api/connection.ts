/**
 * 接続設定の画面が呼ぶサーバーの API(/api/connection の下)。
 * 応答の形をそのまま型にする。判断(組織の URL の検査、ログインのコマンド、名前の順)はサーバーが済ませている。
 */

export type Ref = { id: string; name: string };
export type Check = 'allowed' | 'denied' | 'unknown';
export type SettingsField = 'organization' | 'project' | 'team' | 'pollInterval' | 'epic';
/** Epic。id は DevOps の作業項目の番号 */
export type EpicRef = { id: number; name: string };

export interface Settings {
  organizationUrl: string;
  project: Ref | null;
  team: Ref | null;
  pollIntervalSeconds: number;
  /** 読んだ設定では、選んでいなければ省かれる。保存するときは選ばないなら null */
  epic?: EpicRef | null;
}

export type SettingsLoad = { kind: 'saved'; settings: Settings } | { kind: 'none' } | { kind: 'unreadable' };

export type SignIn =
  | { kind: 'signedIn'; account: string; expiresAt: string }
  | { kind: 'notSignedIn'; command: string }
  | { kind: 'cliMissing' }
  | { kind: 'cliFailed'; command: string };

export type Projects = { kind: 'found'; projects: Ref[] } | { kind: 'organizationNotFound' };
export type Teams = { kind: 'found'; teams: Ref[] } | { kind: 'projectNotFound' };
export type Permissions = { read: Check; write: Check };
/** チームの Epic の候補(終わっていないもの。バックログの順) */
export type Epics = { kind: 'found'; epics: EpicRef[] } | { kind: 'teamNotFound' };

/** API が失敗したときの理由。画面は理由ごとに案内を変える */
export type Failure =
  /** 起動ごとの値が合わない。アプリが再起動された */
  | { kind: 'sessionExpired' }
  /** DevOps の認証が切れたか、組織に参加していない */
  | { kind: 'signInRequired' }
  | { kind: 'forbidden' }
  | { kind: 'throttled'; retryAfterSeconds: number | null }
  | { kind: 'unavailable' }
  | { kind: 'invalidOrganizationUrl' }
  | { kind: 'invalidSettings'; field: SettingsField }
  /** 接続設定のプロジェクトかチームが DevOps に無いか、見る権限が無い */
  | { kind: 'targetNotFound' }
  /** DevOps 版では、まだ作っていない操作 */
  | { kind: 'notImplemented' }
  | { kind: 'failed' };

export class ApiFailure extends Error {
  constructor(readonly failure: Failure) {
    super(failure.kind);
    this.name = 'ApiFailure';
  }
}

export const failureOf = (status: number, body: unknown): Failure => {
  const error = typeof body === 'object' && body !== null && 'error' in body ? (body as { error: unknown }).error : undefined;
  if (status === 401) return error === 'signInRequired' ? { kind: 'signInRequired' } : { kind: 'sessionExpired' };
  if (status === 403) return { kind: 'forbidden' };
  if (status === 429) {
    const seconds = (body as { retryAfterSeconds?: unknown }).retryAfterSeconds;
    return { kind: 'throttled', retryAfterSeconds: typeof seconds === 'number' ? seconds : null };
  }
  if (status === 502) return { kind: 'unavailable' };
  if (status === 501) return { kind: 'notImplemented' };
  if (status === 404 && error === 'connectionTargetNotFound') return { kind: 'targetNotFound' };
  if (status === 400 && error === 'invalidOrganizationUrl') return { kind: 'invalidOrganizationUrl' };
  if (status === 400 && error === 'invalidSettings') {
    return { kind: 'invalidSettings', field: (body as { field: SettingsField }).field };
  }
  return { kind: 'failed' };
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/connection${path}`, { credentials: 'same-origin', ...init });
  } catch {
    throw new ApiFailure({ kind: 'failed' });
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiFailure(failureOf(response.status, body));
  return body as T;
}

const query = (params: Record<string, string>) => new URLSearchParams(params).toString();

export const connectionApi = {
  loadSettings: () => request<SettingsLoad>('/settings'),
  saveSettings: (settings: Settings) =>
    request<{ kind: 'saved'; settings: Settings }>('/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(settings),
    }),
  signIn: (organizationUrl: string, refresh: boolean) => {
    const params: Record<string, string> = {};
    if (organizationUrl !== '') params.organizationUrl = organizationUrl;
    if (refresh) params.refresh = 'true';
    return request<SignIn>(`/sign-in?${query(params)}`);
  },
  listProjects: (organizationUrl: string) => request<Projects>(`/projects?${query({ organizationUrl })}`),
  listTeams: (organizationUrl: string, projectId: string) => request<Teams>(`/teams?${query({ organizationUrl, projectId })}`),
  listEpics: (organizationUrl: string, projectId: string, teamId: string) =>
    request<Epics>(`/epics?${query({ organizationUrl, projectId, teamId })}`),
  checkPermissions: (organizationUrl: string, projectId: string, teamId: string) =>
    request<Permissions>(`/permissions?${query({ organizationUrl, projectId, teamId })}`),
};
