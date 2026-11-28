import { AzureCliCredential } from '@azure/identity';
import { isGuid } from '../../domain/connection/guid.js';
import { organizationUrl } from '../../domain/connection/organization.js';
import type { Check, ConnectionPort, Ref } from '../connection.js';
import { DataSourceError } from '../data-source.js';

export interface AdoConnectionOptions {
  /** 組織の REST の根の URL。既定は https://dev.azure.com/<組織>。テストでは偽の DevOps サーバーに向ける */
  organizationBaseUrl?: (organization: string) => string;
  /** Azure CLI の時間切れ(ミリ秒)。既定は 10 秒 */
  cliTimeoutMs?: number;
  /** 書き込みの権限を検証だけの作成で確かめるか(計画の Q3)。false なら書き込みは常に unknown */
  checkWriteByValidateOnly?: boolean;
  /** トークンの再利用の期限を決める時計 */
  now?: () => Date;
}

/** Azure DevOps のリソースのスコープ(ADR-0006) */
const DEVOPS_SCOPE = '499b84ac-1321-427f-aa17-267ca6975798/.default';
const API_VERSION = '7.1';
const PAGE_SIZE = 100;
const REQUEST_TIMEOUT_MS = 30_000;
/** トークンは有効期限のこれだけ前まで再利用する */
const TOKEN_REUSE_MARGIN_MS = 5 * 60 * 1000;
const EMPTY_TENANT = '00000000-0000-0000-0000-000000000000';

type TokenResult =
  { kind: 'ok'; token: string; expiresAt: number } | { kind: 'notSignedIn' } | { kind: 'cliMissing' } | { kind: 'cliFailed' };

/**
 * 接続の確認の DevOps 版。トークンは AzureCliCredential(ADR-0006)で、組織のテナントを指定して取る。
 * DevOps へのリダイレクトは追わず、3xx と 203 は認証切れとして扱う(docs/design/security.md)。
 * トークンと DevOps の応答の本文は、例外の文言にも入れない。
 */
export function createAdoConnection(options: AdoConnectionOptions = {}): ConnectionPort {
  const baseUrl = options.organizationBaseUrl ?? organizationUrl;
  const cliTimeoutMs = options.cliTimeoutMs ?? 10_000;
  const now = options.now ?? (() => new Date());
  const tokens = new Map<string, { token: string; expiresAt: number }>();
  const tenants = new Map<string, string>();

  /** 組織のテナント。認証なしの要求への応答のヘッダーから取る(未検証。計画の D3) */
  const resourceTenant = async (organization: string): Promise<string | null> => {
    const key = organization.toLowerCase();
    const cached = tenants.get(key);
    if (cached !== undefined) return cached;
    try {
      const res = await fetch(`${baseUrl(organization)}/_apis/connectionData`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      await res.body?.cancel();
      const tenant = res.headers.get('x-vss-resourcetenant');
      if (tenant === null || !isGuid(tenant) || tenant === EMPTY_TENANT) return null;
      tenants.set(key, tenant);
      return tenant;
    } catch {
      return null;
    }
  };

  const getToken = async (tenantId: string | null, refresh: boolean): Promise<TokenResult> => {
    const key = tenantId ?? '';
    const cached = tokens.get(key);
    if (!refresh && cached !== undefined && cached.expiresAt - TOKEN_REUSE_MARGIN_MS > now().getTime()) return { kind: 'ok', ...cached };
    tokens.delete(key);
    try {
      const credential = new AzureCliCredential({ ...(tenantId === null ? {} : { tenantId }), processTimeoutInMs: cliTimeoutMs });
      const { token, expiresOnTimestamp } = await credential.getToken(DEVOPS_SCOPE);
      const entry = { token, expiresAt: expiresOnTimestamp };
      tokens.set(key, entry);
      return { kind: 'ok', ...entry };
    } catch (err) {
      // 見分けはライブラリの文言による(未検証。計画の判断 5)。見分けられなければ「確認に失敗した」に倒す
      const message = err instanceof Error ? err.message : '';
      if (message.includes('Azure CLI could not be found')) return { kind: 'cliMissing' };
      if (message.includes('az login')) return { kind: 'notSignedIn' };
      return { kind: 'cliFailed' };
    }
  };

  /** DevOps を呼ぶ。404 と 400 は呼び出し元が扱うので返す。続けられない失敗は DataSourceError を throw する */
  const call = async (organization: string, path: string, init: { method?: string; body?: string; contentType?: string } = {}) => {
    const token = await getToken(await resourceTenant(organization), false);
    if (token.kind !== 'ok') throw new DataSourceError('unauthorized', 'Azure CLI のトークンを取れません');
    let res: Response;
    try {
      res = await fetch(`${baseUrl(organization)}/${path}`, {
        method: init.method ?? 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          authorization: `Bearer ${token.token}`,
          accept: 'application/json',
          ...(init.contentType === undefined ? {} : { 'content-type': init.contentType }),
        },
        ...(init.body === undefined ? {} : { body: init.body }),
      });
    } catch {
      throw new DataSourceError('unavailable', 'Azure DevOps に届きません');
    }
    if (res.status === 203 || (res.status >= 300 && res.status < 400) || res.status === 401) {
      await res.body?.cancel();
      throw new DataSourceError('unauthorized', 'Azure DevOps がログインを求めています');
    }
    if (res.status === 403) {
      await res.body?.cancel();
      throw new DataSourceError('forbidden', 'Azure DevOps の権限がありません');
    }
    if (res.status === 429) {
      await res.body?.cancel();
      const retryAfter = Number(res.headers.get('retry-after'));
      throw new DataSourceError(
        'throttled',
        'Azure DevOps が混み合っています',
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
      );
    }
    if (res.ok || res.status === 404 || res.status === 400) return res;
    await res.body?.cancel();
    throw new DataSourceError('unavailable', 'Azure DevOps が応答しません');
  };

  const json = async <T>(res: Response): Promise<T> => {
    try {
      return (await res.json()) as T;
    } catch {
      throw new DataSourceError('unavailable', 'Azure DevOps の応答を読めません');
    }
  };

  const refs = (value: unknown): Ref[] =>
    Array.isArray(value)
      ? value.flatMap((v: unknown) => {
          const { id, name } = (v ?? {}) as Record<string, unknown>;
          return typeof id === 'string' && typeof name === 'string' ? [{ id, name }] : [];
        })
      : [];

  /** 403 は「できない」、ほかの確かめられない応答は「確かめられない」。認証切れなどは throw する */
  const readCheck = async (target: { organization: string; projectId: string; teamId: string }): Promise<Check> => {
    const teamBase = `${target.projectId}/${target.teamId}/_apis`;
    try {
      const iterations = await call(target.organization, `${teamBase}/work/teamsettings/iterations?api-version=${API_VERSION}`);
      await iterations.body?.cancel();
      const wiql = await call(target.organization, `${teamBase}/wit/wiql?$top=1&api-version=${API_VERSION}`, {
        method: 'POST',
        contentType: 'application/json',
        body: JSON.stringify({ query: 'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project' }),
      });
      await wiql.body?.cancel();
      return iterations.ok && wiql.ok ? 'allowed' : 'unknown';
    } catch (err) {
      if (err instanceof DataSourceError && err.kind === 'forbidden') return 'denied';
      throw err;
    }
  };

  /** タスクの作成を検証だけで送る(validateOnly。何も作らない)。権限が無い 400(TF237111)は「できない」 */
  const writeCheck = async (target: { organization: string; projectId: string; teamId: string }): Promise<Check> => {
    if (options.checkWriteByValidateOnly !== true) return 'unknown';
    try {
      const fieldValues = await call(
        target.organization,
        `${target.projectId}/${target.teamId}/_apis/work/teamfieldvalues?api-version=${API_VERSION}`,
      );
      if (!fieldValues.ok) {
        await fieldValues.body?.cancel();
        return 'unknown';
      }
      const { defaultValue } = await json<{ defaultValue?: unknown }>(fieldValues);
      if (typeof defaultValue !== 'string') return 'unknown';
      const res = await call(
        target.organization,
        `${target.projectId}/_apis/wit/workitems/$Task?validateOnly=true&api-version=${API_VERSION}`,
        {
          method: 'POST',
          contentType: 'application/json-patch+json',
          body: JSON.stringify([
            { op: 'add', path: '/fields/System.Title', value: '権限の確認(保存されません)' },
            { op: 'add', path: '/fields/System.AreaPath', value: defaultValue },
          ]),
        },
      );
      if (res.ok) {
        await res.body?.cancel();
        return 'allowed';
      }
      const text = await res.text().catch(() => '');
      return res.status === 400 && text.includes('TF237111') ? 'denied' : 'unknown';
    } catch (err) {
      if (err instanceof DataSourceError && err.kind === 'forbidden') return 'denied';
      throw err;
    }
  };

  return {
    signInStatus: async (organization, signInOptions) => {
      const tenantId = organization === null ? null : await resourceTenant(organization);
      const token = await getToken(tenantId, signInOptions?.refresh ?? false);
      if (token.kind === 'ok')
        return { kind: 'signedIn', account: accountOf(token.token), expiresAt: new Date(token.expiresAt).toISOString() };
      if (token.kind === 'notSignedIn') return { kind: 'notSignedIn', tenantId };
      return token;
    },

    listProjects: async (organization) => {
      const projects: Ref[] = [];
      let continuation: string | null = null;
      do {
        const query: string = continuation === null ? '' : `&continuationToken=${encodeURIComponent(continuation)}`;
        const res = await call(organization, `_apis/projects?api-version=${API_VERSION}&$top=${PAGE_SIZE}${query}`);
        if (res.status === 404) {
          await res.body?.cancel();
          return { kind: 'organizationNotFound' };
        }
        if (!res.ok) throw new DataSourceError('unavailable', 'Azure DevOps の応答を読めません');
        continuation = res.headers.get('x-ms-continuationtoken');
        projects.push(...refs((await json<{ value?: unknown }>(res)).value));
      } while (continuation !== null && continuation !== '');
      return { kind: 'found', projects };
    },

    listTeams: async (organization, projectId) => {
      const teams: Ref[] = [];
      for (let skip = 0; ;) {
        const res = await call(
          organization,
          `_apis/projects/${encodeURIComponent(projectId)}/teams?api-version=${API_VERSION}&$top=${PAGE_SIZE}&$skip=${skip}`,
        );
        if (res.status === 404) {
          await res.body?.cancel();
          return { kind: 'projectNotFound' };
        }
        if (!res.ok) throw new DataSourceError('unavailable', 'Azure DevOps の応答を読めません');
        const page = refs((await json<{ value?: unknown }>(res)).value);
        // 1 ページの件数は DevOps が上限を決めることがあるので、空のページが返るまで読む
        if (page.length === 0) break;
        teams.push(...page);
        skip += page.length;
      }
      return { kind: 'found', teams };
    },

    checkPermissions: async (target) => ({ read: await readCheck(target), write: await writeCheck(target) }),
  };
}

/** トークン(JWT)から、画面に出すアカウント名を読む。署名は確かめない(表示にしか使わないため。計画の D7) */
function accountOf(token: string): string {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
    const account = payload.upn ?? payload.unique_name ?? payload.preferred_username;
    return typeof account === 'string' ? account : '';
  } catch {
    return '';
  }
}
