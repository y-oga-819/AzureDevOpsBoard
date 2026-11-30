import { isGuid } from '../../domain/connection/guid.js';
import type { ConnectionSettings } from '../../domain/connection/settings.js';
import { WikiPage } from '../../domain/wiki/wiki-page.js';
import { Pbi } from '../../domain/work-item/pbi.js';
import { Task } from '../../domain/work-item/task.js';
import type { SettingsStore } from '../connection.js';
import { DataSourceError, type DataSource, type SaveResult } from '../data-source.js';
import type { PbiDto, PbiState, Person, SprintDto, TaskDto, TaskState, TeamCalendarDto, Weekday, WikiPageDto } from '../types.js';
import { API_VERSION, PAGE_SIZE, createAdoClient, describeCall } from './ado-client.js';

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
const TASK_STATES: Record<string, TaskState> = { 'To Do': 'todo', 'In Progress': 'inProgress', Done: 'done', Removed: 'removed' };
const PBI_STATES: Record<string, PbiState> = { New: 'new', Approved: 'approved', Committed: 'committed', Done: 'done', Removed: 'removed' };
/** 状態を書くときの DevOps の名前 */
const TASK_STATE_NAMES: Record<TaskState, string> = { todo: 'To Do', inProgress: 'In Progress', done: 'Done', removed: 'Removed' };
const PBI_STATE_NAMES: Record<PbiState, string> = {
  new: 'New',
  approved: 'Approved',
  committed: 'Committed',
  done: 'Done',
  removed: 'Removed',
};
const DESCRIPTION = 'System.Description';
const ACCEPTANCE_CRITERIA = 'Microsoft.VSTS.Common.AcceptanceCriteria';
const TASK_TYPE = 'Task';
const PBI_TYPE = 'Product Backlog Item';
const WEEKDAYS: readonly Weekday[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const PARENT_FIELDS = [
  'System.WorkItemType',
  'System.Title',
  'System.State',
  'System.IterationPath',
  'System.Description',
  'System.ChangedDate',
  'Microsoft.VSTS.Common.AcceptanceCriteria',
  'Microsoft.VSTS.Common.BacklogPriority',
];

type Fields = Record<string, unknown>;
type Relation = { rel?: unknown; url?: unknown };
type WorkItem = { id: number; rev: number; fields: Fields; relations?: Relation[] };
/** 作業項目の更新の JSON Patch の 1 つの操作 */
type PatchOp = { op: 'add'; path: string; value: string };
/** 作業項目の更新の結果。集約にする前の形 */
type WriteResult = { kind: 'saved'; item: WorkItem } | { kind: 'conflict'; item: WorkItem } | { kind: 'notFound' };

/**
 * DevOps 版(ADR-0008)。スプリント画面に要る読み取り(計画 sprint-board の「DevOps 版の読み取り」)、バックログ画面の読み取り(計画 devops-backlog-read)、
 * タスク詳細とタスク・PBI 1 件の読み取り(計画 devops-task-read)、変わった作業項目の読み取り(計画 devops-changed-since)、
 * タスクと PBI の保存(計画 devops-work-item-save)、Wiki のページの保存(計画 devops-wiki-save)を作った。
 * 作ったメソッドは、契約テスト(tests/contract/)の readers に流す。残りは各ストーリーで足す。
 * - 接続設定は要求のたびに読む。無いか読めなければ notConfigured、プロジェクトかチームが 404 なら targetNotFound を throw する(計画の D9)
 * - URL のパスに入れる値は GUID の形のときだけにし、WIQL の文字列の「'」は重ねる(docs/design/security.md)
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

  /** チームの範囲の WIQL の条件。チームの設定のエリアの全部の値の「または」で使う(計画 sprint-board の D6) */
  const teamAreaConditions = async (s: ConnectionSettings) => {
    const areas = await get<{ values?: unknown }>(s, withVersion(teamApi(s, 'work/teamsettings/teamfieldvalues')));
    return (Array.isArray(areas.values) ? (areas.values as Fields[]) : []).flatMap((v) =>
      typeof v.value === 'string' ? [`[System.AreaPath] ${v.includeChildren === true ? 'UNDER' : '='} ${wiqlString(v.value)}`] : [],
    );
  };

  /** プロジェクトの作業項目を、条件の「かつ」で探し、ID を優先順に返す。時刻を比べる条件があれば timePrecision を付ける */
  const wiqlIds = async (s: ConnectionSettings, conditions: readonly string[], options: { timePrecision?: boolean } = {}) => {
    const query = [
      'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project',
      ...conditions.map((c) => `AND ${c}`),
      'ORDER BY [Microsoft.VSTS.Common.BacklogPriority] ASC, [System.Id] ASC',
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
  const one = async (s: ConnectionSettings, id: number, type: string, request: Parameters<typeof batch>[2]) => {
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    const [item] = await batch(s, [id], request);
    return item !== undefined && item.fields['System.WorkItemType'] === type ? item : null;
  };
  /** タスクを、親のリンク付きで 1 件読む。取り下げたタスクも返す */
  const readTask = async (s: ConnectionSettings, id: number) => one(s, id, TASK_TYPE, { $expand: 'Relations' });
  const readPbi = async (s: ConnectionSettings, id: number) => one(s, id, PBI_TYPE, { fields: PARENT_FIELDS });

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
    type: string,
    id: number,
    rev: number,
    ops: readonly PatchOp[],
  ): Promise<WriteResult> => {
    const reread = async (): Promise<WriteResult> => {
      const latest = await one(s, id, type, { $expand: 'Relations' });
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
    if (res.status === 400 && /TF237111|PermissionException/.test(body)) {
      throw new DataSourceError('forbidden', 'Azure DevOps の権限がありません', undefined, describeCall(res.status, path));
    }
    const result = await reread();
    if (result.kind === 'saved') {
      // rev は合っているのに断られた(規則に合わない値など)。競合ではないので当て直さない(計画の Q4)
      throw new DataSourceError('unavailable', 'Azure DevOps が保存を受け付けませんでした', undefined, describeCall(res.status, path));
    }
    return result;
  };

  const toSaveResult = <T>(result: WriteResult, make: (item: WorkItem) => T): SaveResult<T> =>
    result.kind === 'notFound'
      ? result
      : result.kind === 'saved'
        ? { kind: 'saved', value: make(result.item) }
        : { kind: 'conflict', latest: make(result.item) };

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
        const rootName = settings.backlogIteration?.name;
        return { rootPath: typeof rootName === 'string' ? rootName : s.project.name, sprints: sprints.sort(byStartDate) };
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
        const areaConditions = await teamAreaConditions(s);
        if (areaConditions.length === 0) return { tasks: [], parents: [] };
        const ids = await wiqlIds(s, [
          `[System.WorkItemType] = 'Task'`,
          `[System.IterationPath] = ${wiqlString(iterationPath)}`,
          `[System.State] <> 'Removed'`,
          `(${areaConditions.join(' OR ')})`,
        ]);
        const tasks = (await batch(s, ids, { $expand: 'Relations' })).map(taskOf);

        // 親の PBI はリンクが要らないのでフィールドを指定して取り、優先順で並べ直す(計画の D7)
        const parentIds = [...new Set(tasks.flatMap((t) => (t.parentId === null ? [] : [t.parentId])))];
        const parents = (await batch(s, parentIds, { fields: PARENT_FIELDS }))
          .map((item, index) => ({ item, index, priority: item.fields['Microsoft.VSTS.Common.BacklogPriority'] }))
          .sort((a, b) => {
            const pa = typeof a.priority === 'number' ? a.priority : Number.POSITIVE_INFINITY;
            const pb = typeof b.priority === 'number' ? b.priority : Number.POSITIVE_INFINITY;
            return pa === pb ? a.index - b.index : pa - pb;
          })
          .map(({ item }) => pbiOf(item));
        return { tasks, parents };
      },

      listBacklog: async () => {
        const s = await target();
        const areaConditions = await teamAreaConditions(s);
        if (areaConditions.length === 0) return { pbis: [], tasks: [], teamTasks: [] };
        // PBI もチームタスクの候補も、チームのエリアで絞る(計画 devops-backlog-read の D1、D4)
        const open = [`[System.State] <> 'Done'`, `[System.State] <> 'Removed'`, `(${areaConditions.join(' OR ')})`];
        const [pbiIds, openTaskIds] = await Promise.all([
          wiqlIds(s, [`[System.WorkItemType] = ${wiqlString(PBI_TYPE)}`, ...open]),
          wiqlIds(s, [`[System.WorkItemType] = ${wiqlString(TASK_TYPE)}`, ...open]),
        ]);
        const pbis = await batch(s, pbiIds, { $expand: 'Relations' });
        // 子タスクは PBI のリンクから集め、エリアでは絞らない(計画 devops-backlog-read の D2)。チームタスクの候補と 1 回にまとめて読む
        const childIds = [...new Set(pbis.flatMap((p) => linkedIds(p, CHILD_LINK)))];
        const read = (await batch(s, [...new Set([...childIds, ...openTaskIds])], { $expand: 'Relations' })).filter(isLiveTask);
        const byId = new Map(read.map((item) => [item.id, item]));
        const pick = (ids: readonly number[]) => ids.flatMap((id) => byId.get(id) ?? []);
        return {
          pbis: pbis.map(pbiOf),
          tasks: byBacklogPriority(pick(childIds)).map(taskOf),
          // 親へのリンクの無いものがチームタスク。並びは WIQL の順(優先順)
          teamTasks: pick(openTaskIds)
            .filter((item) => linkedIds(item, PARENT_LINK).length === 0)
            .map(taskOf),
        };
      },

      listChildTasks: async (pbiId) => {
        if (!Number.isInteger(pbiId) || pbiId <= 0) return [];
        const s = await target();
        const [pbi] = await batch(s, [pbiId], { $expand: 'Relations' });
        if (pbi === undefined) return [];
        const children = await batch(s, linkedIds(pbi, CHILD_LINK), { $expand: 'Relations' });
        return byBacklogPriority(children.filter(isLiveTask)).map(taskOf);
      },

      getTask: async (id) => {
        const s = await target();
        const item = await readTask(s, id);
        if (item === null) return null;
        const task = taskOf(item);
        // 取り下げたタスクは読み取りに返さない(ポートの約束。計画 task-parking)
        if (task.state === 'removed') return null;
        const parent = task.parentId === null ? null : await readPbi(s, task.parentId);
        return { task, parent: parent === null ? null : pbiOf(parent), changedBy: personOf(item.fields['System.ChangedBy']) };
      },
      listChangedSince: async (since) => {
        // 時刻は受け取った Date から作り直し、利用者の文字列を WIQL に入れない(docs/design/security.md)
        const from = since.getTime();
        if (!Number.isFinite(from)) throw new RangeError('listChangedSince: 時刻が正しくありません');
        const s = await target();
        const areaConditions = await teamAreaConditions(s);
        if (areaConditions.length === 0) return { tasks: [], pbis: [] };
        // WIQL が秒までしか比べなくても取りこぼさないよう、秒に切り捨てた時刻以後を問い合わせ、ミリ秒まではここで比べる(計画 devops-changed-since の D2)
        const wholeSecond = new Date(Math.floor(from / 1000) * 1000).toISOString();
        const ids = await wiqlIds(
          s,
          [
            `[System.WorkItemType] IN (${wiqlString(TASK_TYPE)}, ${wiqlString(PBI_TYPE)})`,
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
        const typed = (type: string) => changed.filter((item) => item.fields['System.WorkItemType'] === type);
        return { tasks: typed(TASK_TYPE).map(taskOf), pbis: typed(PBI_TYPE).map(pbiOf) };
      },
      // #99 で作る
      listEpicsAndFeatures: notYet,
      listPbisOfFeatures: notYet,
      getWikiPage: wikiPage,
    },
    tasks: {
      get: async (id) => {
        const item = await readTask(await target(), id);
        return item === null ? null : Task.fromDto(taskOf(item));
      },
      save: async (task) => {
        const changed = task.changedFields();
        // 親の付け替えは作成と一緒に作る。依存とタグを変える操作は無い(計画の D5)
        if (changed.parentId !== undefined || changed.predecessorIds !== undefined || changed.tags !== undefined) {
          throw new DataSourceError('notImplemented', 'タスクの親の付け替えは、DevOps 版ではまだ使えません');
        }
        const s = await target();
        const ops: PatchOp[] = [];
        if (changed.title !== undefined) ops.push({ op: 'add', path: '/fields/System.Title', value: changed.title });
        if (changed.state !== undefined) ops.push({ op: 'add', path: '/fields/System.State', value: TASK_STATE_NAMES[changed.state] });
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
        return toSaveResult(await writeWorkItem(s, TASK_TYPE, task.id, task.rev, ops), (item) => Task.fromDto(taskOf(item)));
      },
      saveAll: notYet,
      create: notYet,
    },
    pbis: {
      get: async (id) => {
        const item = await readPbi(await target(), id);
        return item === null ? null : Pbi.fromDto(pbiOf(item));
      },
      save: async (pbi) => {
        const changed = pbi.changedFields();
        const s = await target();
        const ops: PatchOp[] = [];
        if (changed.title !== undefined) ops.push({ op: 'add', path: '/fields/System.Title', value: changed.title });
        if (changed.state !== undefined) ops.push({ op: 'add', path: '/fields/System.State', value: PBI_STATE_NAMES[changed.state] });
        if (changed.iterationPath !== undefined)
          ops.push({ op: 'add', path: '/fields/System.IterationPath', value: changed.iterationPath });
        // 説明と完了条件は HTML のまま書く(ADR-0018)
        if (changed.description !== undefined) ops.push({ op: 'add', path: `/fields/${DESCRIPTION}`, value: changed.description });
        if (changed.acceptanceCriteria !== undefined) {
          ops.push({ op: 'add', path: `/fields/${ACCEPTANCE_CRITERIA}`, value: changed.acceptanceCriteria });
        }
        return toSaveResult(await writeWorkItem(s, PBI_TYPE, pbi.id, pbi.rev, ops), (item) => Pbi.fromDto(pbiOf(item)));
      },
      create: notYet,
      move: notYet,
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

/** 子タスクとして扱う作業項目か。種類がタスクで、取り下げていない(計画 devops-backlog-read の D3) */
function isLiveTask(item: WorkItem): boolean {
  return item.fields['System.WorkItemType'] === TASK_TYPE && item.fields['System.State'] !== 'Removed';
}

/** 優先順の値の小さい順、同じなら ID の順。値の無いものは最後(計画 devops-backlog-read の D5) */
function byBacklogPriority(items: readonly WorkItem[]): WorkItem[] {
  const priorityOf = (item: WorkItem) => {
    const value = item.fields['Microsoft.VSTS.Common.BacklogPriority'];
    return typeof value === 'number' ? value : Number.POSITIVE_INFINITY;
  };
  return [...items].sort((a, b) => (priorityOf(a) === priorityOf(b) ? a.id - b.id : priorityOf(a) - priorityOf(b)));
}

function taskOf(item: WorkItem): TaskDto {
  const f = item.fields;
  return {
    id: item.id,
    rev: item.rev,
    changedAt: text(f['System.ChangedDate']),
    title: text(f['System.Title']),
    // 継承したプロセスで足した状態は、未着手として扱う(計画の「確かめられていないこと」)
    state: TASK_STATES[text(f['System.State'])] ?? 'todo',
    assignedTo: personOf(f['System.AssignedTo']),
    iterationPath: text(f['System.IterationPath']),
    description: text(f[DESCRIPTION]),
    parentId: linkedIds(item, PARENT_LINK)[0] ?? null,
    predecessorIds: linkedIds(item, 'System.LinkTypes.Dependency-Reverse'),
    tags: text(f['System.Tags'])
      .split(';')
      .map((t) => t.trim())
      .filter((t) => t !== ''),
  };
}

function pbiOf(item: WorkItem): PbiDto {
  const f = item.fields;
  return {
    id: item.id,
    rev: item.rev,
    changedAt: text(f['System.ChangedDate']),
    title: text(f['System.Title']),
    state: PBI_STATES[text(f['System.State'])] ?? 'new',
    iterationPath: text(f['System.IterationPath']),
    description: text(f[DESCRIPTION]),
    acceptanceCriteria: text(f[ACCEPTANCE_CRITERIA]),
    // 親の Feature は #99 で読む
    featureId: null,
  };
}
