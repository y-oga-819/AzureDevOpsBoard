import { AzureCliCredential } from '@azure/identity';
import { isGuid } from '../../domain/connection/guid.js';
import { organizationUrl } from '../../domain/connection/organization.js';
import { DataSourceError } from '../data-source.js';

export interface AdoClientOptions {
  /** 組織の REST の根の URL。既定は https://dev.azure.com/<組織>。テストでは偽の DevOps サーバーに向ける */
  organizationBaseUrl?: (organization: string) => string;
  /** Azure CLI の時間切れ(ミリ秒)。既定は 10 秒 */
  cliTimeoutMs?: number;
  /** トークンの再利用の期限を決める時計 */
  now?: () => Date;
}

/** Azure DevOps のリソースのスコープ(ADR-0006) */
const DEVOPS_SCOPE = '499b84ac-1321-427f-aa17-267ca6975798/.default';
export const API_VERSION = '7.1';
export const PAGE_SIZE = 100;
const REQUEST_TIMEOUT_MS = 30_000;
/** トークンは有効期限のこれだけ前まで再利用する */
const TOKEN_REUSE_MARGIN_MS = 5 * 60 * 1000;
const EMPTY_TENANT = '00000000-0000-0000-0000-000000000000';

const GUID_IN_PATH = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** ログに出す、失敗した呼び出しの説明。クエリ(WIQL の条件など)は落とし、ID は {id} にする */
export function describeCall(status: number, path: string): string {
  return `${status} ${(path.split('?')[0] ?? '').replace(GUID_IN_PATH, '{id}')}`;
}

export type TokenResult =
  { kind: 'ok'; token: string; expiresAt: number } | { kind: 'notSignedIn' } | { kind: 'cliMissing' } | { kind: 'cliFailed' };

export interface CallInit {
  method?: string;
  body?: string;
  contentType?: string;
  /** If-Match の見出し(Wiki のページの版の確かめ) */
  ifMatch?: string;
}

/**
 * DevOps の REST の呼び出しの共通部分(計画 sprint-board の D12)。接続の確認(ado-connection.ts)と DevOps 版のポート(ado-data-source.ts)が使う。
 * トークンは AzureCliCredential(ADR-0006)で、組織のテナントを指定して取り、期限の少し前まで再利用する。
 * DevOps へのリダイレクトは追わず、3xx と 203 は認証切れとして扱う(docs/design/security.md)。
 * トークンと DevOps の応答の本文は、例外の文言にも入れない。
 */
export function createAdoClient(options: AdoClientOptions = {}) {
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

  /** DevOps を呼ぶ。404・400・409・412 は呼び出し元が扱うので返す。続けられない失敗は DataSourceError を throw する */
  const call = async (organization: string, path: string, init: CallInit = {}) => {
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
          ...(init.ifMatch === undefined ? {} : { 'if-match': init.ifMatch }),
        },
        ...(init.body === undefined ? {} : { body: init.body }),
      });
    } catch {
      throw new DataSourceError('unavailable', 'Azure DevOps に届きません');
    }
    if (res.status === 203 || (res.status >= 300 && res.status < 400) || res.status === 401) {
      await res.body?.cancel();
      throw new DataSourceError('unauthorized', 'Azure DevOps がログインを求めています', undefined, describeCall(res.status, path));
    }
    if (res.status === 403) {
      await res.body?.cancel();
      throw new DataSourceError('forbidden', 'Azure DevOps の権限がありません', undefined, describeCall(res.status, path));
    }
    if (res.status === 429) {
      await res.body?.cancel();
      const retryAfter = Number(res.headers.get('retry-after'));
      throw new DataSourceError(
        'throttled',
        'Azure DevOps が混み合っています',
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
        describeCall(res.status, path),
      );
    }
    // 409 と 412 は作業項目の更新で rev が合わないとき、Wiki のページの版が合わないときに返るかもしれない(確かめていない。計画 devops-work-item-save と devops-wiki-save の D1)
    if (res.ok || res.status === 404 || res.status === 400 || res.status === 409 || res.status === 412) return res;
    await res.body?.cancel();
    throw new DataSourceError('unavailable', 'Azure DevOps が応答しません', undefined, describeCall(res.status, path));
  };

  const json = async <T>(res: Response): Promise<T> => {
    try {
      return (await res.json()) as T;
    } catch {
      throw new DataSourceError('unavailable', 'Azure DevOps の応答を読めません');
    }
  };

  return { resourceTenant, getToken, call, json };
}

export type AdoClient = ReturnType<typeof createAdoClient>;
