import { API_VERSION, PAGE_SIZE, createAdoClient } from './ado-client.js';
import { createAdoTeamReader } from './ado-team-reader.js';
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

/**
 * 接続の確認の DevOps 版。トークンは AzureCliCredential(ADR-0006)で、組織のテナントを指定して取る。
 * DevOps へのリダイレクトは追わず、3xx と 203 は認証切れとして扱う(docs/design/security.md)。
 * トークンと DevOps の応答の本文は、例外の文言にも入れない。
 */
export function createAdoConnection(options: AdoConnectionOptions = {}): ConnectionPort {
  const { resourceTenant, getToken, call, json } = createAdoClient(options);
  const reader = createAdoTeamReader({ call, json }, { cacheProcess: false });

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
        `${target.projectId}/${target.teamId}/_apis/work/teamsettings/teamfieldvalues?api-version=${API_VERSION}`,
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
    // チームの範囲の Epic は、データの取り口の listEpicsAndFeatures と同じ関数でたどる(計画 devops-epic-choices の D1)
    listEpics: async ({ organization, projectId, teamId }) => {
      try {
        const { epics } = await reader.epicsAndFeatures({ organization, project: { id: projectId }, team: { id: teamId } });
        return {
          kind: 'found',
          epics: epics.filter((e) => e.inTeamScope).map(({ id, title, state }) => ({ id, name: title, state })),
        };
      } catch (err) {
        // プロジェクトかチームが 404(選んだ後に消された・見られなくなった)なら、チームが見つからない(D3)
        if (err instanceof DataSourceError && err.kind === 'targetNotFound') return { kind: 'teamNotFound' };
        throw err;
      }
    },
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
