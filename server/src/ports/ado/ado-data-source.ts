import { isGuid } from '../../domain/connection/guid.js';
import { organizationUrl } from '../../domain/connection/organization.js';
import type { ConnectionSettings } from '../../domain/connection/settings.js';
import { WikiPage } from '../../domain/wiki/wiki-page.js';
import { Pbi } from '../../domain/work-item/pbi.js';
import { Task } from '../../domain/work-item/task.js';
import type { SettingsStore } from '../connection.js';
import { DataSourceError, type DataSource, type MovePosition, type SaveResult } from '../data-source.js';
import type { EpicDto, FeatureDto, PbiDto, Person, SprintDto, TaskDto, TeamCalendarDto, Weekday, WikiPageDto } from '../types.js';
import { API_VERSION, PAGE_SIZE, createAdoClient, describeCall } from './ado-client.js';
import { reorderNeighbors } from './backlog-reorder.js';
import {
  closedStateNames,
  isClosed,
  isRemoved,
  pbiStateOf,
  portfolioStateOf,
  readProcess,
  sameCategory,
  stateToWrite,
  taskStateOf,
  type StateCategory,
  type StateChange,
  type WorkItemProcess,
} from './work-item-process.js';

export interface AdoDataSourceOptions {
  /** 接続設定。要求のたびに読む(ADR-0012) */
  settings: SettingsStore;
  /** 組織の REST の根の URL。既定は https://dev.azure.com/<組織>。テストでは偽の DevOps サーバーに向ける */
  organizationBaseUrl?: (organization: string) => string;
  /** Azure CLI の時間切れ(ミリ秒) */
  cliTimeoutMs?: number;
}

/** 作業項目のまとめての取得の 1 回の上限 */
const BATCH_SIZE = 200;
const DESCRIPTION = 'System.Description';
const ACCEPTANCE_CRITERIA = 'Microsoft.VSTS.Common.AcceptanceCriteria';
const WEEKDAYS: readonly Weekday[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** 親の PBI をリンクなしで読むときのフィールド。並び順のフィールドはプロセスの設定から足す */
const parentFields = (process: WorkItemProcess) => [
  'System.WorkItemType',
  'System.Title',
  'System.State',
  'System.IterationPath',
  'System.Description',
  'System.ChangedDate',
  'Microsoft.VSTS.Common.AcceptanceCriteria',
  // リンクを読まないので、親の番号はフィールドから読む(計画 devops-epic-feature-read の D3)
  'System.Parent',
  process.orderField,
];

type Fields = Record<string, unknown>;
type Relation = { rel?: unknown; url?: unknown };
type WorkItem = { id: number; rev: number; fields: Fields; relations?: Relation[] };
/** 作業項目へのリンクの値 */
type LinkValue = { rel: string; url: string };
/** 作業項目の作成と更新の JSON Patch の 1 つの操作 */
type PatchOp = { op: 'add'; path: string; value: string | LinkValue } | { op: 'remove'; path: string };
/** 書き込みの権限が無いときの、400 の応答の本文の印 */
const PERMISSION_DENIED = /TF237111|PermissionException/;

/** 作業項目の更新の結果。集約にする前の形 */
type WriteResult = { kind: 'saved'; item: WorkItem } | { kind: 'conflict'; item: WorkItem } | { kind: 'notFound' };

/**
 * DevOps 版(ADR-0008)。スプリント画面に要る読み取り(計画 sprint-board の「DevOps 版の読み取り」)、バックログ画面の読み取り(計画 devops-backlog-read)、
 * タスク詳細とタスク・PBI 1 件の読み取り(計画 devops-task-read)、変わった作業項目の読み取り(計画 devops-changed-since)、
 * タスクと PBI の保存(計画 devops-work-item-save)、Wiki のページの保存(計画 devops-wiki-save)、
 * PBI の親の Feature と、Epic と Feature の一覧の読み取り(計画 devops-epic-feature-read)、
 * タスクとストーリーの作成とタスクの親の付け替え(計画 devops-work-item-create)、バックログの並べ替え(計画 devops-backlog-reorder)を作った。
 * 作ったメソッドは、契約テスト(tests/contract/)の readers に流す。残りは各ストーリーで足す。
 * - 接続設定は要求のたびに読む。無いか読めなければ notConfigured、プロジェクトかチームが 404 なら targetNotFound を throw する(計画の D9)
 * - URL のパスに入れる値は GUID の形のときだけにし、WIQL の文字列の「'」は重ねる(docs/design/security.md)
 * - 作業項目の種類・状態・並び順のフィールドの名前は固定で持たず、チームのプロセスの設定から読む(ADR-0020、計画 devops-process-config)。
 *   設定は作業項目を読み書きするメソッドだけが読み、接続設定ごとに覚えておく
 */
export function createAdoDataSource(options: AdoDataSourceOptions): DataSource {
  const { call, json } = createAdoClient(options);
  const notYet = async (): Promise<never> => {
    throw new DataSourceError('notImplemented', 'DevOps 版はまだ使えません。BOARD_DATA_SOURCE=mock で起動してください');
  };

  const target = async (): Promise<ConnectionSettings> => {
    const load = await options.settings.load();
    if (load.kind !== 'saved') throw new DataSourceError('notConfigured', '接続設定がありません');
    const { settings } = load;
    if (!isGuid(settings.project.id) || !isGuid(settings.team.id)) throw new DataSourceError('notConfigured', '接続設定が正しくありません');
    return settings;
  };

  /** 呼んで JSON を読む。404 は接続先(プロジェクトかチーム)が無いとして扱う */
  const get = async <T>(settings: ConnectionSettings, path: string, init?: Parameters<typeof call>[2]): Promise<T> => {
    const res = await call(settings.organization, path, init);
    if (res.status === 404) {
      await res.body?.cancel();
      throw new DataSourceError('targetNotFound', '接続設定のプロジェクトかチームが見つかりません', undefined, describeCall(404, path));
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new DataSourceError('unavailable', 'Azure DevOps の応答を読めません', undefined, describeCall(res.status, path));
    }
    return json<T>(res);
  };
  const teamApi = (s: ConnectionSettings, path: string) => `${s.project.id}/${s.team.id}/_apis/${path}`;
  const projectApi = (s: ConnectionSettings, path: string) => `${s.project.id}/_apis/${path}`;
  const withVersion = (path: string) => `${path}${path.includes('?') ? '&' : '?'}api-version=${API_VERSION}`;

  /** 接続設定(組織・プロジェクト・チーム)ごとの、プロセスの設定。読めなかったときは覚えない(計画 devops-process-config の D3) */
  const processes = new Map<string, Promise<WorkItemProcess>>();
  const processOf = (s: ConnectionSettings): Promise<WorkItemProcess> => {
    const key = `${s.organization}|${s.project.id}|${s.team.id}`;
    const known = processes.get(key);
    if (known !== undefined) return known;
    const reading = (async () => {
      // 種類ごとの状態の API は種類の名前を URL のパスに入れるので、パスに値を入れない種類の一覧から読む(計画の D2)
      const [config, types] = await Promise.all([
        get<unknown>(s, withVersion(teamApi(s, 'work/backlogconfiguration'))),
        get<unknown>(s, withVersion(projectApi(s, 'wit/workitemtypes'))),
      ]);
      const process = readProcess(config, types);
      if (process === null) throw new DataSourceError('unavailable', 'Azure DevOps のプロセスの設定を読めません');
      return process;
    })();
    processes.set(key, reading);
    reading.catch(() => {
      if (processes.get(key) === reading) processes.delete(key);
    });
    return reading;
  };

  const teamSettings = (s: ConnectionSettings) =>
    get<{ backlogIteration?: { name?: unknown }; workingDays?: unknown }>(s, withVersion(teamApi(s, 'work/teamsettings')));

  /** 作業項目をまとめて取る。読めない ID は飛ばす(計画の D7)。返す順は ids の順 */
  const batch = async (s: ConnectionSettings, ids: readonly number[], request: { $expand: 'Relations' } | { fields: string[] }) => {
    const chunks: number[][] = [];
    for (let i = 0; i < ids.length; i += BATCH_SIZE) chunks.push(ids.slice(i, i + BATCH_SIZE));
    const pages = await Promise.all(
      chunks.map((chunk) =>
        get<{ value?: unknown }>(s, withVersion(projectApi(s, 'wit/workitemsbatch')), {
          method: 'POST',
          contentType: 'application/json',
          body: JSON.stringify({ ids: chunk, ...request, errorPolicy: 'Omit' }),
        }),
      ),
    );
    const byId = new Map<number, WorkItem>();
    for (const page of pages) {
      // 読めない ID は null で返るか、結果から除かれる(どちらか確かめていない。計画の「確かめられていないこと」)
      for (const item of Array.isArray(page.value) ? (page.value as unknown[]) : []) {
        const workItem = asWorkItem(item);
        if (workItem !== null) byId.set(workItem.id, workItem);
      }
    }
    return ids.flatMap((id) => byId.get(id) ?? []);
  };

  const teamFieldValues = (s: ConnectionSettings) =>
    get<{ defaultValue?: unknown; values?: unknown }>(s, withVersion(teamApi(s, 'work/teamsettings/teamfieldvalues')));

  /** チームの範囲の WIQL の条件。チームの設定のエリアの全部の値の「または」で使う(計画 sprint-board の D6) */
  const teamAreaConditions = async (s: ConnectionSettings) => {
    const areas = await teamFieldValues(s);
    return (Array.isArray(areas.values) ? (areas.values as Fields[]) : []).flatMap((v) =>
      typeof v.value === 'string' ? [`[System.AreaPath] ${v.includeChildren === true ? 'UNDER' : '='} ${wiqlString(v.value)}`] : [],
    );
  };

  /** 作る作業項目のエリア。チームの既定のエリア(計画 devops-work-item-create の D1)。無ければ作らずに失敗する */
  const teamDefaultArea = async (s: ConnectionSettings) => {
    const { defaultValue } = await teamFieldValues(s);
    if (typeof defaultValue !== 'string' || defaultValue === '')
      throw new DataSourceError('unavailable', 'チームの既定のエリアがありません');
    return defaultValue;
  };

  /** バックログの一番上のパス。アプリはこれを「スプリント未設定」として扱う(計画 task-create)。名前を使うのは今までの読み取りと同じ(計画 devops-work-item-create の D4) */
  const backlogRootPath = (s: ConnectionSettings, settings: Awaited<ReturnType<typeof teamSettings>>) => {
    const name = settings.backlogIteration?.name;
    return typeof name === 'string' ? name : s.project.name;
  };

  /** 作業項目のリンクの先の URL。組織の根の URL から組み立てる */
  const workItemUrl = (s: ConnectionSettings, id: number) =>
    `${(options.organizationBaseUrl ?? organizationUrl)(s.organization)}/_apis/wit/workItems/${id}`;
  /** 親へのリンクを足す操作 */
  const parentLinkOp = (s: ConnectionSettings, parentId: number): PatchOp => {
    if (!Number.isSafeInteger(parentId) || parentId <= 0) throw new RangeError('親の番号が正しくありません');
    return { op: 'add', path: '/relations/-', value: { rel: PARENT_LINK, url: workItemUrl(s, parentId) } };
  };

  /**
   * 作業項目を作る(計画 devops-work-item-create)。種類はプロセスの設定で読んだ名前だけを渡し、エンコードして `$` の後ろに入れる(Q3、docs/design/security.md)。
   * 結果は作成の応答から作る(D3)。権限が無ければ forbidden、それ以外で断られたら作ったことにせず unavailable
   */
  const createWorkItem = async (s: ConnectionSettings, type: string, ops: readonly PatchOp[]): Promise<WorkItem> => {
    const path = withVersion(projectApi(s, `wit/workitems/$${encodeURIComponent(type)}?$expand=Relations`));
    const res = await call(s.organization, path, {
      method: 'POST',
      contentType: 'application/json-patch+json',
      body: JSON.stringify(ops),
    });
    if (res.ok) {
      const item = asWorkItem(await json<unknown>(res));
      if (item === null)
        throw new DataSourceError('unavailable', 'Azure DevOps の応答を読めません', undefined, describeCall(res.status, path));
      return item;
    }
    // 本文は権限の失敗を見分けるためだけに読み、ログや例外には入れない(docs/design/security.md)
    const body = await res.text().catch(() => '');
    if (res.status === 400 && PERMISSION_DENIED.test(body)) {
      throw new DataSourceError('forbidden', 'Azure DevOps の権限がありません', undefined, describeCall(res.status, path));
    }
    throw new DataSourceError('unavailable', 'Azure DevOps が作成を受け付けませんでした', undefined, describeCall(res.status, path));
  };

  /** 作る作業項目の、タイトル・スプリント・エリアの操作 */
  const newItemOps = async (s: ConnectionSettings, title: string, iterationPath: string): Promise<PatchOp[]> => [
    { op: 'add', path: '/fields/System.Title', value: title },
    { op: 'add', path: '/fields/System.IterationPath', value: iterationPath },
    { op: 'add', path: '/fields/System.AreaPath', value: await teamDefaultArea(s) },
  ];

  /** プロジェクトの作業項目を、条件の「かつ」で探し、ID を優先順に返す。時刻を比べる条件があれば timePrecision を付ける */
  const wiqlIds = async (
    s: ConnectionSettings,
    process: WorkItemProcess,
    conditions: readonly string[],
    options: { timePrecision?: boolean } = {},
  ) => {
    // 並び順のフィールドは、プロセスの設定を読むときにフィールド名の形を確かめている
    const query = [
      'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project',
      ...conditions.map((c) => `AND ${c}`),
      `ORDER BY [${process.orderField}] ASC, [System.Id] ASC`,
    ].join(' ');
    const path = teamApi(s, options.timePrecision === true ? 'wit/wiql?timePrecision=true' : 'wit/wiql');
    const result = await get<{ workItems?: unknown }>(s, withVersion(path), {
      method: 'POST',
      contentType: 'application/json',
      body: JSON.stringify({ query }),
    });
    return (Array.isArray(result.workItems) ? (result.workItems as Fields[]) : []).flatMap((w) => (typeof w.id === 'number' ? [w.id] : []));
  };

  /** プロジェクトの Wiki の ID。一覧にはコードの Wiki も並ぶので、プロジェクトの Wiki を選ぶ(計画 sprint-board の D8)。無ければ null */
  const projectWikiId = async (s: ConnectionSettings): Promise<string | null> => {
    const { value } = await get<{ value?: unknown }>(s, withVersion(projectApi(s, 'wiki/wikis')));
    const wiki = (Array.isArray(value) ? (value as Fields[]) : []).find((w) => w.type === 'projectWiki');
    return wiki === undefined || typeof wiki.id !== 'string' || !isGuid(wiki.id) ? null : wiki.id;
  };
  const wikiPagesApi = (s: ConnectionSettings, wikiId: string, path: string, query = '') =>
    withVersion(projectApi(s, `wiki/wikis/${wikiId}/pages?path=${encodeURIComponent(path)}${query}`));
  /** 応答の ETag を版にする。弱い ETag の印と引用符を外す */
  const versionOf = (res: Response) => (res.headers.get('etag') ?? '').replace(/^W\//, '').replace(/"/g, '');

  const readWikiPage = async (s: ConnectionSettings, wikiId: string, path: string): Promise<WikiPageDto | null> => {
    const pagePath = wikiPagesApi(s, wikiId, path, '&includeContent=true');
    const res = await call(s.organization, pagePath);
    if (res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new DataSourceError('unavailable', 'Azure DevOps の応答を読めません', undefined, describeCall(res.status, pagePath));
    }
    const version = versionOf(res);
    const body = await json<{ content?: unknown }>(res);
    return { path, content: typeof body.content === 'string' ? body.content : '', version };
  };

  const wikiPage = async (path: string): Promise<WikiPageDto | null> => {
    const s = await target();
    const wikiId = await projectWikiId(s);
    return wikiId === null ? null : readWikiPage(s, wikiId, path);
  };

  /** Wiki のページの PUT。読んだページなら If-Match に版を付け、新しいページなら付けない(計画 devops-wiki-save) */
  const putWikiPage = async (s: ConnectionSettings, wikiId: string, path: string, content: string, version: string | null) => {
    const pagePath = wikiPagesApi(s, wikiId, path);
    const res = await call(s.organization, pagePath, {
      method: 'PUT',
      contentType: 'application/json',
      body: JSON.stringify({ content }),
      ...(version === null ? {} : { ifMatch: `"${version}"` }),
    });
    if (res.ok) {
      await res.body?.cancel();
      const saved = versionOf(res);
      if (saved === '')
        throw new DataSourceError('unavailable', 'Azure DevOps の応答を読めません', undefined, describeCall(res.status, pagePath));
      return { kind: 'saved' as const, version: saved };
    }
    // 本文は権限の失敗を見分けるためだけに読み、ログや例外には入れない(docs/design/security.md)
    const body = await res.text().catch(() => '');
    if (/TF401027/.test(body)) {
      throw new DataSourceError('forbidden', 'Azure DevOps の権限がありません', undefined, describeCall(res.status, pagePath));
    }
    return { kind: 'rejected' as const, status: res.status, pagePath };
  };

  /** 新しいページの途中のページが無ければ、上から順に空のページを作る(計画 devops-wiki-save の D2) */
  const ensureAncestors = async (s: ConnectionSettings, wikiId: string, path: string) => {
    const ancestors: string[] = [];
    for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) ancestors.push(path.slice(0, at));
    // 親から上へたどり、最初にあるページまでの無いページを集める
    const missing: string[] = [];
    for (const ancestor of ancestors) {
      if ((await readWikiPage(s, wikiId, ancestor)) !== null) break;
      missing.push(ancestor);
    }
    for (const ancestor of missing.reverse()) {
      const result = await putWikiPage(s, wikiId, ancestor, '', null);
      // 他の人が先に作っていたら、そのまま続ける
      if (result.kind === 'rejected' && (await readWikiPage(s, wikiId, ancestor)) === null) {
        throw new DataSourceError(
          'unavailable',
          'Azure DevOps が保存を受け付けませんでした',
          undefined,
          describeCall(result.status, result.pagePath),
        );
      }
    }
  };

  const saveWikiPage = async (page: WikiPage): Promise<SaveResult<WikiPage>> => {
    const s = await target();
    const wikiId = await projectWikiId(s);
    // プロジェクトの Wiki は作らない(計画 devops-wiki-save の D5)
    if (wikiId === null) throw new DataSourceError('unavailable', 'プロジェクトの Wiki がありません');
    if (page.version === null) await ensureAncestors(s, wikiId, page.path);
    const result = await putWikiPage(s, wikiId, page.path, page.content, page.version);
    if (result.kind === 'saved')
      return { kind: 'saved', value: WikiPage.fromDto({ path: page.path, content: page.content, version: result.version }) };
    // 版が合わない・既にあるときの状態コードは確かめていないので、読み直した版で決める(計画 devops-wiki-save の D1)
    const latest = await readWikiPage(s, wikiId, page.path);
    if (latest === null && page.version !== null) return { kind: 'notFound' };
    if (latest !== null && latest.version !== page.version) return { kind: 'conflict', latest: WikiPage.fromDto(latest) };
    throw new DataSourceError(
      'unavailable',
      'Azure DevOps が保存を受け付けませんでした',
      undefined,
      describeCall(result.status, result.pagePath),
    );
  };

  /**
   * 作業項目を 1 件読む。無い・読めない・種類が違うときは null(計画 devops-task-read)。
   * 1 件の取得の API は、作業項目が無いときもプロジェクトが無いときも 404 を返すので、まとめての取得を 1 件で使う
   */
  const one = async (s: ConnectionSettings, id: number, types: readonly string[], request: Parameters<typeof batch>[2]) => {
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    const [item] = await batch(s, [id], request);
    return item !== undefined && types.includes(text(item.fields['System.WorkItemType'])) ? item : null;
  };
  /** タスクを、親のリンク付きで 1 件読む。取り下げたタスクも返す */
  const readTask = async (s: ConnectionSettings, process: WorkItemProcess, id: number) =>
    one(s, id, process.taskTypes, { $expand: 'Relations' });
  const readPbi = async (s: ConnectionSettings, process: WorkItemProcess, id: number) =>
    one(s, id, process.pbiTypes, { fields: parentFields(process) });

  /**
   * 状態を変える保存で送る操作。同じ分類なら送らない。違えば作業項目の種類を読み、その種類の状態の名前を選ぶ(計画 devops-process-config の D1、D5)。
   * 種類が読めなければ notFound、書きたい分類の状態が無い種類なら送らずに失敗する
   */
  const stateOp = async (
    s: ConnectionSettings,
    process: WorkItemProcess,
    types: readonly string[],
    id: number,
    change: StateChange,
  ): Promise<PatchOp | null | 'notFound'> => {
    if (sameCategory(change)) return null;
    const item = await one(s, id, types, { fields: ['System.WorkItemType'] });
    if (item === null) return 'notFound';
    const write = stateToWrite(process, text(item.fields['System.WorkItemType']), change);
    if (write.kind === 'missing') throw new DataSourceError('unavailable', 'Azure DevOps に、この状態に当たる状態がありません');
    return write.kind === 'write' ? { op: 'add', path: '/fields/System.State', value: write.name } : null;
  };

  /** 自分と、自分のサインインの名前(担当に書く値。計画 devops-work-item-save の D3) */
  const signedInUser = async (s: ConnectionSettings) => {
    // connectionData はプレビューの版でしか受け付けない(7.1 だと 400。試用環境で確かめた)
    const { authenticatedUser } = await get<{ authenticatedUser?: Fields }>(s, `_apis/connectionData?api-version=${API_VERSION}-preview`);
    const id = authenticatedUser?.id;
    const name = authenticatedUser?.providerDisplayName;
    if (typeof id !== 'string') throw new DataSourceError('unavailable', 'Azure DevOps の応答を読めません');
    const account = ((authenticatedUser?.properties ?? {}) as Fields).Account;
    const accountValue = typeof account === 'object' && account !== null ? (account as Fields).$value : undefined;
    return {
      person: { id, displayName: typeof name === 'string' ? name : '' },
      account: typeof accountValue === 'string' && accountValue !== '' ? accountValue : null,
    };
  };

  /**
   * 作業項目の変えた項目だけを、読んだ rev の確かめを先頭に付けて送る(ADR-0009、計画 devops-work-item-save)。
   * rev が合わないかは、状態コードでなく読み直した rev で決める(D1)。結果は PATCH の応答から作る(D4)
   */
  const writeWorkItem = async (
    s: ConnectionSettings,
    types: readonly string[],
    id: number,
    rev: number,
    ops: readonly PatchOp[],
  ): Promise<WriteResult> => {
    const reread = async (): Promise<WriteResult> => {
      const latest = await one(s, id, types, { $expand: 'Relations' });
      if (latest === null) return { kind: 'notFound' };
      return latest.rev === rev ? { kind: 'saved', item: latest } : { kind: 'conflict', item: latest };
    };
    if (!Number.isSafeInteger(id) || id <= 0) return { kind: 'notFound' };
    if (ops.length === 0) return reread();
    const path = withVersion(projectApi(s, `wit/workitems/${id}?$expand=Relations`));
    const res = await call(s.organization, path, {
      method: 'PATCH',
      contentType: 'application/json-patch+json',
      body: JSON.stringify([{ op: 'test', path: '/rev', value: rev }, ...ops]),
    });
    if (res.ok) {
      const item = asWorkItem(await json<unknown>(res));
      if (item === null)
        throw new DataSourceError('unavailable', 'Azure DevOps の応答を読めません', undefined, describeCall(res.status, path));
      return { kind: 'saved', item };
    }
    // 本文は権限の失敗を見分けるためだけに読み、ログや例外には入れない(docs/design/security.md)
    const body = await res.text().catch(() => '');
    if (res.status === 400 && PERMISSION_DENIED.test(body)) {
      throw new DataSourceError('forbidden', 'Azure DevOps の権限がありません', undefined, describeCall(res.status, path));
    }
    const result = await reread();
    if (result.kind === 'saved') {
      // rev は合っているのに断られた(規則に合わない値など)。競合ではないので当て直さない(計画の Q4)
      throw new DataSourceError('unavailable', 'Azure DevOps が保存を受け付けませんでした', undefined, describeCall(res.status, path));
    }
    return result;
  };

  const toSaveResult = async <T>(result: WriteResult, make: (item: WorkItem) => T | Promise<T>): Promise<SaveResult<T>> =>
    result.kind === 'notFound'
      ? result
      : result.kind === 'saved'
        ? { kind: 'saved', value: await make(result.item) }
        : { kind: 'conflict', latest: await make(result.item) };

  /** 作業項目の種類を、番号ごとにまとめて読む。読めない番号は入らない */
  const typesOf = async (s: ConnectionSettings, ids: readonly number[]) =>
    new Map((await batch(s, ids, { fields: ['System.WorkItemType'] })).map((item) => [item.id, typeOf(item)]));

  /**
   * PBI の DTO にする。親の種類をまとめて 1 回で読み、Feature のレベルの種類のときだけ親の番号を featureId にする(計画 devops-epic-feature-read の D3)。
   * 種類を既に読んだ作業項目は known に渡す
   */
  const pbisOf = async (
    s: ConnectionSettings,
    process: WorkItemProcess,
    items: readonly WorkItem[],
    known: ReadonlyMap<number, string> = new Map(),
  ): Promise<PbiDto[]> => {
    const parentIds = [...new Set(items.flatMap((item) => parentIdOf(item) ?? []))];
    const unknown = parentIds.filter((id) => !known.has(id));
    const types = new Map([...known, ...(process.featureTypes.length === 0 || unknown.length === 0 ? [] : await typesOf(s, unknown))]);
    return items.map((item) => {
      const parentId = parentIdOf(item);
      const isFeature = parentId !== null && process.featureTypes.includes(types.get(parentId) ?? '');
      return pbiOf(process, item, isFeature ? parentId : null);
    });
  };
  const pbiDtoOf = async (s: ConnectionSettings, process: WorkItemProcess, item: WorkItem) =>
    (await pbisOf(s, process, [item]))[0] as PbiDto;

  /**
   * Epic と Feature の一覧(ポートの約束と、計画 devops-epic-feature-read の D4)。
   * Feature はチームの PBI(完了も含む)の親とチームのエリアのもの、その依存の先 1 段。Epic はそれらの親とチームのエリアのもの
   */
  const epicsAndFeatures = async (): Promise<{ epics: EpicDto[]; features: FeatureDto[] }> => {
    const s = await target();
    const [areaConditions, process] = await Promise.all([teamAreaConditions(s), processOf(s)]);
    if (areaConditions.length === 0 || process.featureTypes.length === 0) return { epics: [], features: [] };
    const area = `(${areaConditions.join(' OR ')})`;
    const portfolioTypes = [...process.featureTypes, ...process.epicTypes];
    const [pbiIds, portfolioIds] = await Promise.all([
      wiqlIds(s, process, [typeCondition(process.pbiTypes), ...stateExclusions(process, process.pbiTypes, ['Removed']), area]),
      wiqlIds(s, process, [typeCondition(portfolioTypes), ...stateExclusions(process, portfolioTypes, ['Removed']), area]),
    ]);
    // PBI は親の番号だけが要るので、本文を運ばないようフィールドを指定して読む
    const [teamPbis, areaItems] = await Promise.all([
      batch(s, pbiIds, { fields: ['System.WorkItemType', 'System.State', 'System.Parent'] }),
      batch(s, portfolioIds, { $expand: 'Relations' }),
    ]);
    const known = new Map(areaItems.map((item) => [item.id, item]));
    /** まだ読んでいない作業項目を読んで known に足す */
    const readMore = async (ids: readonly number[], request: Parameters<typeof batch>[2]) => {
      const missing = [...new Set(ids)].filter((id) => !known.has(id));
      for (const item of await batch(s, missing, request)) known.set(item.id, item);
    };
    const isLive = (types: readonly string[]) => (item: WorkItem | undefined) =>
      item !== undefined && types.includes(typeOf(item)) && !isRemoved(process, typeOf(item), stateNameOf(item));
    const liveFeature = isLive(process.featureTypes);
    const liveEpic = isLive(process.epicTypes);

    const pbiParents = teamPbis.filter((p) => !isRemoved(process, typeOf(p), stateNameOf(p))).flatMap((p) => parentIdOf(p) ?? []);
    await readMore(pbiParents, { $expand: 'Relations' });
    const scoped = [...new Set([...areaItems.map((item) => item.id), ...pbiParents])].flatMap((id) => {
      const item = known.get(id);
      return item !== undefined && liveFeature(item) ? [item] : [];
    });
    const scopedIds = new Set(scoped.map((f) => f.id));
    // 依存の先は 1 段だけたどる
    const predecessorIds = scoped.flatMap((f) => linkedIds(f, PREDECESSOR_LINK));
    await readMore(predecessorIds, { $expand: 'Relations' });
    const outer = [...new Set(predecessorIds)].flatMap((id) => {
      const item = known.get(id);
      return !scopedIds.has(id) && item !== undefined && liveFeature(item) ? [item] : [];
    });

    // Feature の親は、取り下げた Epic でも種類を見て番号を返すので、取り下げも含めて読む
    const features = [...scoped, ...outer];
    await readMore(
      features.flatMap((f) => parentIdOf(f) ?? []),
      { fields: ['System.WorkItemType', 'System.Title', 'System.State', process.orderField] },
    );
    const epicIdOf = (feature: WorkItem) => {
      const parentId = parentIdOf(feature);
      const parent = parentId === null ? undefined : known.get(parentId);
      return parent !== undefined && process.epicTypes.includes(typeOf(parent)) ? (parentId as number) : null;
    };
    const scopedEpicIds = new Set([...areaItems.filter(liveEpic).map((e) => e.id), ...scoped.flatMap((f) => epicIdOf(f) ?? [])]);
    const epics = [...new Set([...scopedEpicIds, ...outer.flatMap((f) => epicIdOf(f) ?? [])])].flatMap((id) => {
      const item = known.get(id);
      return item !== undefined && liveEpic(item) ? [item] : [];
    });
    const stateOf = (item: WorkItem) => portfolioStateOf(process, typeOf(item), stateNameOf(item)) as EpicDto['state'];
    return {
      epics: byOrder(process, epics).map((e) => ({
        id: e.id,
        title: text(e.fields['System.Title']),
        state: stateOf(e),
        inTeamScope: scopedEpicIds.has(e.id),
      })),
      features: byOrder(process, features).map((f) => ({
        id: f.id,
        title: text(f.fields['System.Title']),
        state: stateOf(f),
        epicId: epicIdOf(f),
        predecessorIds: linkedIds(f, PREDECESSOR_LINK),
        inTeamScope: scopedIds.has(f.id),
      })),
    };
  };

  /** バックログの一覧(listBacklog)と同じ、チームのエリアの完了・取り下げでないストーリーの WIQL の条件 */
  const backlogPbiConditions = (process: WorkItemProcess, areaConditions: readonly string[]) => [
    typeCondition(process.pbiTypes),
    ...stateExclusions(process, process.pbiTypes),
    `(${areaConditions.join(' OR ')})`,
  ];

  /**
   * バックログの並べ替え(計画 devops-backlog-reorder)。前後の作業項目は、一覧と同じ条件と順で DevOps の今の並びを読んで決め(D1)、
   * チームの並べ替えの API に送る。並び順の値は DevOps が付ける。一覧に無ければ送らずに notFound(D2)、既にその位置なら送らない(D3)
   */
  const moveInBacklog = async (id: number, position: MovePosition): Promise<{ kind: 'moved' } | { kind: 'notFound' }> => {
    const s = await target();
    const [areaConditions, process] = await Promise.all([teamAreaConditions(s), processOf(s)]);
    if (areaConditions.length === 0) return { kind: 'notFound' };
    const ids = await wiqlIds(s, process, backlogPbiConditions(process, areaConditions));
    const read = await batch(s, ids, { fields: ['System.WorkItemType', 'System.State', process.orderField] });
    const order = byOrder(
      process,
      read.filter((item) => !isClosedItem(process, item)),
    ).map((item) => item.id);
    const neighbors = reorderNeighbors(order, id, position);
    if (neighbors.kind === 'notFound') return neighbors;
    if (neighbors.kind === 'unchanged') return { kind: 'moved' };
    // 送る番号は、どれも DevOps から読んだ一覧の番号(利用者の値をそのまま送らない)
    const path = withVersion(teamApi(s, 'work/workitemsorder'));
    const res = await call(s.organization, path, {
      method: 'PATCH',
      contentType: 'application/json',
      body: JSON.stringify({ ids: [id], previousId: neighbors.previousId, nextId: neighbors.nextId, parentId: 0 }),
    });
    if (res.ok) {
      await res.body?.cancel();
      return { kind: 'moved' };
    }
    if (res.status === 404) {
      await res.body?.cancel();
      throw new DataSourceError('targetNotFound', '接続設定のプロジェクトかチームが見つかりません', undefined, describeCall(404, path));
    }
    // 本文は権限の失敗を見分けるためだけに読み、ログや例外には入れない(docs/design/security.md)
    const body = await res.text().catch(() => '');
    if (res.status === 400 && PERMISSION_DENIED.test(body)) {
      throw new DataSourceError('forbidden', 'Azure DevOps の権限がありません', undefined, describeCall(res.status, path));
    }
    throw new DataSourceError('unavailable', 'Azure DevOps が並べ替えを受け付けませんでした', undefined, describeCall(res.status, path));
  };

  /** Feature の下の PBI を、完了も含めて並び順で。子のリンクから読み、エリアでは絞らない(計画 devops-epic-feature-read の D5) */
  const pbisOfFeatures = async (featureIds: readonly number[]): Promise<PbiDto[]> => {
    const wanted = [...new Set(featureIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
    if (wanted.length === 0) return [];
    const s = await target();
    const process = await processOf(s);
    const features = (await batch(s, wanted, { $expand: 'Relations' })).filter((f) => process.featureTypes.includes(typeOf(f)));
    const children = await batch(s, [...new Set(features.flatMap((f) => linkedIds(f, CHILD_LINK)))], { $expand: 'Relations' });
    const pbis = children.filter((item) => process.pbiTypes.includes(typeOf(item)) && !isRemoved(process, typeOf(item), stateNameOf(item)));
    return pbisOf(s, process, byOrder(process, pbis), new Map(features.map((f) => [f.id, typeOf(f)])));
  };

  return {
    query: {
      whoAmI: async () => (await signedInUser(await target())).person,

      listTeamMembers: async () => {
        const s = await target();
        const members: Person[] = [];
        for (let skip = 0; ;) {
          const path = `_apis/projects/${s.project.id}/teams/${s.team.id}/members?$top=${PAGE_SIZE}&$skip=${skip}`;
          const { value } = await get<{ value?: unknown }>(s, withVersion(path));
          const page = (Array.isArray(value) ? (value as Fields[]) : []).flatMap((m) => personOf(m.identity) ?? []);
          // 1 ページの件数は DevOps が上限を決めることがあるので、空のページが返るまで読む
          if (page.length === 0) break;
          members.push(...page);
          skip += page.length;
        }
        return members;
      },

      listSprints: async () => {
        const s = await target();
        const [iterations, settings] = await Promise.all([
          get<{ value?: unknown }>(s, withVersion(teamApi(s, 'work/teamsettings/iterations'))),
          teamSettings(s),
        ]);
        const sprints = (Array.isArray(iterations.value) ? (iterations.value as Fields[]) : []).flatMap((it): SprintDto[] => {
          const { id, name, path } = it;
          if (typeof id !== 'string' || typeof name !== 'string' || typeof path !== 'string') return [];
          const attributes = (it.attributes ?? {}) as Fields;
          return [{ id, name, path, startDate: dateOf(attributes.startDate), finishDate: dateOf(attributes.finishDate) }];
        });
        return { rootPath: backlogRootPath(s, settings), sprints: sprints.sort(byStartDate) };
      },

      getTeamCalendar: async (sprintId): Promise<TeamCalendarDto> => {
        // URL のパスに入れる前に、GUID の形かを確かめる(docs/design/security.md)
        if (!isGuid(sprintId)) throw new DataSourceError('targetNotFound', 'スプリントの ID が正しくありません');
        const s = await target();
        const [settings, daysOff] = await Promise.all([
          teamSettings(s),
          get<{ daysOff?: unknown }>(s, withVersion(teamApi(s, `work/teamsettings/iterations/${sprintId}/teamdaysoff`))),
        ]);
        const workingDays = Array.isArray(settings.workingDays)
          ? WEEKDAYS.filter((d) => (settings.workingDays as unknown[]).some((w) => typeof w === 'string' && w.toLowerCase() === d))
          : [];
        const ranges = (Array.isArray(daysOff.daysOff) ? (daysOff.daysOff as Fields[]) : []).flatMap((r) => {
          const start = dateOf(r.start);
          const end = dateOf(r.end);
          return start === null || end === null ? [] : [{ start, end }];
        });
        return { workingDays, daysOff: ranges };
      },

      listSprintWorkItems: async (iterationPath) => {
        const s = await target();
        const [areaConditions, process] = await Promise.all([teamAreaConditions(s), processOf(s)]);
        if (areaConditions.length === 0) return { tasks: [], parents: [] };
        const ids = await wiqlIds(s, process, [
          typeCondition(process.taskTypes),
          `[System.IterationPath] = ${wiqlString(iterationPath)}`,
          ...stateExclusions(process, process.taskTypes, ['Removed']),
          `(${areaConditions.join(' OR ')})`,
        ]);
        const tasks = (await batch(s, ids, { $expand: 'Relations' }))
          .filter((item) => isLiveTask(process, item))
          .map((item) => taskOf(process, item));

        // 親の PBI はリンクが要らないのでフィールドを指定して取り、優先順で並べ直す(計画の D7)
        const parentIds = [...new Set(tasks.flatMap((t) => (t.parentId === null ? [] : [t.parentId])))];
        const parents = (await batch(s, parentIds, { fields: parentFields(process) })).map((item, index) => ({
          item,
          index,
          priority: item.fields[process.orderField],
        }));
        const sorted = parents
          .sort((a, b) => {
            const pa = typeof a.priority === 'number' ? a.priority : Number.POSITIVE_INFINITY;
            const pb = typeof b.priority === 'number' ? b.priority : Number.POSITIVE_INFINITY;
            return pa === pb ? a.index - b.index : pa - pb;
          })
          .map(({ item }) => item);
        return { tasks, parents: await pbisOf(s, process, sorted) };
      },

      listBacklog: async () => {
        const s = await target();
        const [areaConditions, process] = await Promise.all([teamAreaConditions(s), processOf(s)]);
        if (areaConditions.length === 0) return { pbis: [], tasks: [], teamTasks: [] };
        // PBI もチームタスクの候補も、チームのエリアで絞る(計画 devops-backlog-read の D1、D4)
        const area = `(${areaConditions.join(' OR ')})`;
        const [pbiIds, openTaskIds] = await Promise.all([
          wiqlIds(s, process, backlogPbiConditions(process, areaConditions)),
          wiqlIds(s, process, [typeCondition(process.taskTypes), ...stateExclusions(process, process.taskTypes), area]),
        ]);
        // WIQL で除けなかった完了・取り下げは、読んだ後に種類ごとの分類で除く(計画 devops-process-config の D6)
        // 並び順の値の無いもの(アプリで作ったストーリー)を最後にするため、並び順の値で並べ直す(計画 devops-work-item-create の D9)
        const pbis = byOrder(
          process,
          (await batch(s, pbiIds, { $expand: 'Relations' })).filter((item) => !isClosedItem(process, item)),
        );
        // 子タスクは PBI のリンクから集め、エリアでは絞らない(計画 devops-backlog-read の D2)。チームタスクの候補と 1 回にまとめて読む
        const childIds = [...new Set(pbis.flatMap((p) => linkedIds(p, CHILD_LINK)))];
        const read = (await batch(s, [...new Set([...childIds, ...openTaskIds])], { $expand: 'Relations' })).filter((item) =>
          isLiveTask(process, item),
        );
        const byId = new Map(read.map((item) => [item.id, item]));
        const pick = (ids: readonly number[]) => ids.flatMap((id) => byId.get(id) ?? []);
        return {
          pbis: await pbisOf(s, process, pbis),
          tasks: byOrder(process, pick(childIds)).map((item) => taskOf(process, item)),
          // 親へのリンクの無い、完了していないものがチームタスク。並びは WIQL の順(優先順)
          teamTasks: pick(openTaskIds)
            .filter((item) => linkedIds(item, PARENT_LINK).length === 0 && !isClosedItem(process, item))
            .map((item) => taskOf(process, item)),
        };
      },

      listChildTasks: async (pbiId) => {
        if (!Number.isInteger(pbiId) || pbiId <= 0) return [];
        const s = await target();
        const [[pbi], process] = await Promise.all([batch(s, [pbiId], { $expand: 'Relations' }), processOf(s)]);
        if (pbi === undefined) return [];
        const children = await batch(s, linkedIds(pbi, CHILD_LINK), { $expand: 'Relations' });
        return byOrder(
          process,
          children.filter((item) => isLiveTask(process, item)),
        ).map((item) => taskOf(process, item));
      },

      getTask: async (id) => {
        const s = await target();
        const process = await processOf(s);
        const item = await readTask(s, process, id);
        if (item === null) return null;
        const task = taskOf(process, item);
        // 取り下げたタスクは読み取りに返さない(ポートの約束。計画 task-parking)
        if (task.state === 'removed') return null;
        const parent = task.parentId === null ? null : await readPbi(s, process, task.parentId);
        return {
          task,
          parent: parent === null ? null : await pbiDtoOf(s, process, parent),
          changedBy: personOf(item.fields['System.ChangedBy']),
        };
      },
      listChangedSince: async (since) => {
        // 時刻は受け取った Date から作り直し、利用者の文字列を WIQL に入れない(docs/design/security.md)
        const from = since.getTime();
        if (!Number.isFinite(from)) throw new RangeError('listChangedSince: 時刻が正しくありません');
        const s = await target();
        const [areaConditions, process] = await Promise.all([teamAreaConditions(s), processOf(s)]);
        if (areaConditions.length === 0) return { tasks: [], pbis: [] };
        // WIQL が秒までしか比べなくても取りこぼさないよう、秒に切り捨てた時刻以後を問い合わせ、ミリ秒まではここで比べる(計画 devops-changed-since の D2)
        const wholeSecond = new Date(Math.floor(from / 1000) * 1000).toISOString();
        const ids = await wiqlIds(
          s,
          process,
          [
            typeCondition([...process.taskTypes, ...process.pbiTypes]),
            `[System.ChangedDate] >= ${wiqlString(wholeSecond)}`,
            `(${areaConditions.join(' OR ')})`,
          ],
          { timePrecision: true },
        );
        // 取り下げたタスクも返す(画面から消すために読み直す。計画 devops-changed-since の D4)
        const changed = (await batch(s, ids, { $expand: 'Relations' })).filter((item) => {
          const at = Date.parse(text(item.fields['System.ChangedDate']));
          return Number.isFinite(at) && at > from;
        });
        const typed = (types: readonly string[]) => changed.filter((item) => types.includes(text(item.fields['System.WorkItemType'])));
        return {
          tasks: typed(process.taskTypes).map((item) => taskOf(process, item)),
          pbis: await pbisOf(s, process, typed(process.pbiTypes)),
        };
      },
      listEpicsAndFeatures: epicsAndFeatures,
      listPbisOfFeatures: pbisOfFeatures,
      getWikiPage: wikiPage,
    },
    tasks: {
      get: async (id) => {
        const s = await target();
        const process = await processOf(s);
        const item = await readTask(s, process, id);
        return item === null ? null : Task.fromDto(taskOf(process, item));
      },
      save: async (task) => {
        const changed = task.changedFields();
        // 依存とタグを変える操作と、親を外すだけの操作は今のアプリに無いので作らない(計画 devops-work-item-save の D5、devops-work-item-create の 3-3)
        if (changed.predecessorIds !== undefined || changed.tags !== undefined || changed.parentId === null) {
          throw new DataSourceError('notImplemented', 'この変更は、DevOps 版ではまだ使えません');
        }
        const s = await target();
        const process = await processOf(s);
        const ops: PatchOp[] = [];
        if (changed.parentId !== undefined) {
          // 親は 1 つだけなので、今の親のリンクを外してから新しい親のリンクを足す。同じ 1 回の更新で送る(計画 devops-work-item-create の D6)
          if (task.original.parentId !== null) {
            const current = await readTask(s, process, task.id);
            if (current === null) return { kind: 'notFound' };
            // 位置は読み直したタスクのリンクの並びで数える。読んだ rev と違えば、更新全体が rev の確かめで断られて競合になる
            const at = (current.relations ?? []).findIndex((r) => r.rel === PARENT_LINK);
            if (at >= 0) ops.push({ op: 'remove', path: `/relations/${at}` });
          }
          ops.push(parentLinkOp(s, changed.parentId));
        }
        if (changed.title !== undefined) ops.push({ op: 'add', path: '/fields/System.Title', value: changed.title });
        if (changed.state !== undefined) {
          const op = await stateOp(s, process, process.taskTypes, task.id, { level: 'task', from: task.original.state, to: changed.state });
          if (op === 'notFound') return { kind: 'notFound' };
          if (op !== null) ops.push(op);
        }
        if (changed.assignedTo !== undefined) {
          const person = changed.assignedTo;
          let value = '';
          if (person !== null) {
            // 担当は自分にするか外すかだけ(ADR-0011)。他の人の ID が来たら送らない
            const me = await signedInUser(s);
            if (person.id !== me.person.id) throw new Error('担当にできるのは自分だけです');
            if (me.account === null) throw new DataSourceError('unavailable', 'Azure DevOps の応答を読めません');
            value = me.account;
          }
          ops.push({ op: 'add', path: '/fields/System.AssignedTo', value });
        }
        if (changed.iterationPath !== undefined)
          ops.push({ op: 'add', path: '/fields/System.IterationPath', value: changed.iterationPath });
        // 説明は HTML のまま書く(ADR-0018)
        if (changed.description !== undefined) ops.push({ op: 'add', path: `/fields/${DESCRIPTION}`, value: changed.description });
        return toSaveResult(await writeWorkItem(s, process.taskTypes, task.id, task.rev, ops), (item) =>
          Task.fromDto(taskOf(process, item)),
        );
      },
      saveAll: notYet,
      create: async (input) => {
        const s = await target();
        const process = await processOf(s);
        const ops = await newItemOps(s, input.title, input.iterationPath);
        // タグは「; 」でつなぐ(計画 devops-work-item-create の 3-2)
        if (input.tags !== undefined && input.tags.length > 0)
          ops.push({ op: 'add', path: '/fields/System.Tags', value: input.tags.join('; ') });
        if (input.parentId !== null) ops.push(parentLinkOp(s, input.parentId));
        return Task.fromDto(taskOf(process, await createWorkItem(s, process.defaultTaskType, ops)));
      },
    },
    pbis: {
      get: async (id) => {
        const s = await target();
        const process = await processOf(s);
        const item = await readPbi(s, process, id);
        return item === null ? null : Pbi.fromDto(await pbiDtoOf(s, process, item));
      },
      save: async (pbi) => {
        const changed = pbi.changedFields();
        const s = await target();
        const process = await processOf(s);
        const ops: PatchOp[] = [];
        if (changed.title !== undefined) ops.push({ op: 'add', path: '/fields/System.Title', value: changed.title });
        if (changed.state !== undefined) {
          // 未着手と新規は同じ分類なので、書き戻しで未着手になっても、今が New や Approved なら書かない(ADR-0020)
          const op = await stateOp(s, process, process.pbiTypes, pbi.id, { level: 'pbi', from: pbi.original.state, to: changed.state });
          if (op === 'notFound') return { kind: 'notFound' };
          if (op !== null) ops.push(op);
        }
        if (changed.iterationPath !== undefined)
          ops.push({ op: 'add', path: '/fields/System.IterationPath', value: changed.iterationPath });
        // 説明と完了条件は HTML のまま書く(ADR-0018)
        if (changed.description !== undefined) ops.push({ op: 'add', path: `/fields/${DESCRIPTION}`, value: changed.description });
        if (changed.acceptanceCriteria !== undefined) {
          ops.push({ op: 'add', path: `/fields/${ACCEPTANCE_CRITERIA}`, value: changed.acceptanceCriteria });
        }
        return toSaveResult(await writeWorkItem(s, process.pbiTypes, pbi.id, pbi.rev, ops), async (item) =>
          Pbi.fromDto(await pbiDtoOf(s, process, item)),
        );
      },
      create: async (input) => {
        const s = await target();
        const [process, settings] = await Promise.all([processOf(s), teamSettings(s)]);
        // 親の Feature は付けない(計画 devops-work-item-create の Q2)。並び順の値は送らない(D5)
        const ops = await newItemOps(s, input.title, backlogRootPath(s, settings));
        return Pbi.fromDto(await pbiDtoOf(s, process, await createWorkItem(s, process.defaultPbiType, ops)));
      },
      move: moveInBacklog,
    },
    wikiPages: {
      get: async (path) => {
        const page = await wikiPage(path);
        return page === null ? null : WikiPage.fromDto(page);
      },
      save: saveWikiPage,
    },
  };
}

/** WIQL の文字列。「'」は「''」に重ねる */
const wiqlString = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** 種類の条件。名前は DevOps から読んだものでも、必ず WIQL の文字列にする */
const typeCondition = (types: readonly string[]) => `[System.WorkItemType] IN (${types.map(wiqlString).join(', ')})`;

/** 状態で除く条件。そのレベルのどの種類でも、除く分類に入る名前だけを使う(計画 devops-process-config の D6) */
const stateExclusions = (process: WorkItemProcess, types: readonly string[], categories?: readonly StateCategory[]) =>
  closedStateNames(process, types, categories).map((name) => `[System.State] <> ${wiqlString(name)}`);

/** DevOps の日付(0 時の UTC の時刻)の、日付の部分。PC の時差でずらさない(計画の D2) */
function dateOf(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

/** 開始日の順。日付の無いスプリントは最後 */
function byStartDate(a: SprintDto, b: SprintDto): number {
  if (a.startDate === b.startDate) return 0;
  if (a.startDate === null) return 1;
  if (b.startDate === null) return -1;
  return a.startDate < b.startDate ? -1 : 1;
}

function asWorkItem(value: unknown): WorkItem | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, rev, fields, relations } = value as Fields;
  if (typeof id !== 'number' || typeof fields !== 'object' || fields === null) return null;
  return {
    id,
    rev: typeof rev === 'number' ? rev : 0,
    fields: fields as Fields,
    ...(Array.isArray(relations) ? { relations: relations as Relation[] } : {}),
  };
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

function personOf(value: unknown): Person | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, displayName } = value as Fields;
  return typeof id === 'string' ? { id, displayName: text(displayName) } : null;
}

/** リンクの URL の最後の数字(作業項目の ID) */
function linkedIds(item: WorkItem, rel: string): number[] {
  return (item.relations ?? []).flatMap((r) => {
    if (r.rel !== rel || typeof r.url !== 'string') return [];
    const id = Number(/\/(\d+)$/.exec(r.url)?.[1]);
    return Number.isInteger(id) ? [id] : [];
  });
}

const PARENT_LINK = 'System.LinkTypes.Hierarchy-Reverse';
const CHILD_LINK = 'System.LinkTypes.Hierarchy-Forward';
/** 依存の先(Predecessor)へのリンク */
const PREDECESSOR_LINK = 'System.LinkTypes.Dependency-Reverse';

/** 親の番号。リンクを読んだときはリンクから、フィールドだけを読んだときは System.Parent から(計画 devops-epic-feature-read の D3) */
function parentIdOf(item: WorkItem): number | null {
  const linked = linkedIds(item, PARENT_LINK)[0];
  if (linked !== undefined) return linked;
  const field = item.fields['System.Parent'];
  return typeof field === 'number' && Number.isSafeInteger(field) && field > 0 ? field : null;
}

const typeOf = (item: WorkItem) => text(item.fields['System.WorkItemType']);
const stateNameOf = (item: WorkItem) => text(item.fields['System.State']);

/** 子タスクとして扱う作業項目か。種類がタスクで、取り下げていない(計画 devops-backlog-read の D3) */
function isLiveTask(process: WorkItemProcess, item: WorkItem): boolean {
  return process.taskTypes.includes(typeOf(item)) && !isRemoved(process, typeOf(item), stateNameOf(item));
}

/** 完了か取り下げの作業項目か(その種類の分類で) */
const isClosedItem = (process: WorkItemProcess, item: WorkItem) => isClosed(process, typeOf(item), stateNameOf(item));

/** 優先順の値の小さい順、同じなら ID の順。値の無いものは最後(計画 devops-backlog-read の D5)。優先順のフィールドはプロセスの設定から */
function byOrder(process: WorkItemProcess, items: readonly WorkItem[]): WorkItem[] {
  const priorityOf = (item: WorkItem) => {
    const value = item.fields[process.orderField];
    return typeof value === 'number' ? value : Number.POSITIVE_INFINITY;
  };
  return [...items].sort((a, b) => (priorityOf(a) === priorityOf(b) ? a.id - b.id : priorityOf(a) - priorityOf(b)));
}

function taskOf(process: WorkItemProcess, item: WorkItem): TaskDto {
  const f = item.fields;
  return {
    id: item.id,
    rev: item.rev,
    changedAt: text(f['System.ChangedDate']),
    title: text(f['System.Title']),
    // 状態は名前でなく、その種類の状態の分類で読む(ADR-0020)
    state: taskStateOf(process, typeOf(item), stateNameOf(item)),
    assignedTo: personOf(f['System.AssignedTo']),
    iterationPath: text(f['System.IterationPath']),
    description: text(f[DESCRIPTION]),
    parentId: linkedIds(item, PARENT_LINK)[0] ?? null,
    predecessorIds: linkedIds(item, PREDECESSOR_LINK),
    tags: text(f['System.Tags'])
      .split(';')
      .map((t) => t.trim())
      .filter((t) => t !== ''),
  };
}

/** PBI の DTO。親の Feature の番号は、親の種類を読んで決めたものを渡す(pbisOf) */
function pbiOf(process: WorkItemProcess, item: WorkItem, featureId: number | null): PbiDto {
  const f = item.fields;
  return {
    id: item.id,
    rev: item.rev,
    changedAt: text(f['System.ChangedDate']),
    title: text(f['System.Title']),
    state: pbiStateOf(process, typeOf(item), stateNameOf(item)),
    iterationPath: text(f['System.IterationPath']),
    description: text(f[DESCRIPTION]),
    acceptanceCriteria: text(f[ACCEPTANCE_CRITERIA]),
    featureId,
  };
}
