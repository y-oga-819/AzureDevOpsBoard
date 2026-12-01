import { isGuid } from '../../domain/connection/guid.js';
import { DataSourceError } from '../data-source.js';
import type { EpicDto, FeatureDto } from '../types.js';
import { API_VERSION, describeCall, type createAdoClient } from './ado-client.js';
import {
  PREDECESSOR_LINK,
  asWorkItem,
  byOrder,
  linkedIds,
  parentIdOf,
  stateExclusions,
  stateNameOf,
  text,
  typeCondition,
  typeOf,
  wiqlString,
  type Fields,
  type WorkItem,
} from './ado-work-item.js';
import { isRemoved, portfolioStateOf, readProcess, type WorkItemProcess } from './work-item-process.js';

/** 読むチーム。データの取り口は保存した接続設定のチーム、接続の確認は画面で選んだチーム */
export interface TeamRef {
  organization: string;
  project: { id: string };
  team: { id: string };
}

/** 作業項目のまとめての取得の 1 回の上限 */
const BATCH_SIZE = 200;

/**
 * チームの作業項目の読み取り(計画 devops-epic-choices の D1)。データの取り口と接続の確認の DevOps 版が、同じたどり方で読むために共有する。
 * チームは引数で受け取る。プロジェクトとチームの ID は、呼ぶ側が GUID の形を確かめてから渡す(docs/design/security.md)
 */
export function createAdoTeamReader(
  { call, json }: Pick<ReturnType<typeof createAdoClient>, 'call' | 'json'>,
  { cacheProcess }: { cacheProcess: boolean },
) {
  /** 呼んで JSON を読む。404 は接続先(プロジェクトかチーム)が無いとして扱う */
  const get = async <T>(settings: TeamRef, path: string, init?: Parameters<typeof call>[2]): Promise<T> => {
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
  /** URL のパスに入れる前に、プロジェクトとチームの ID が GUID の形かを確かめる(docs/design/security.md)。違えば接続先が無いとして扱う */
  const guidOf = (id: string) => {
    if (!isGuid(id)) throw new DataSourceError('targetNotFound', 'プロジェクトかチームの ID が正しくありません');
    return id;
  };
  const teamApi = (s: TeamRef, path: string) => `${guidOf(s.project.id)}/${guidOf(s.team.id)}/_apis/${path}`;
  const projectApi = (s: TeamRef, path: string) => `${guidOf(s.project.id)}/_apis/${path}`;
  const withVersion = (path: string) => `${path}${path.includes('?') ? '&' : '?'}api-version=${API_VERSION}`;

  /**
   * チーム(組織・プロジェクト・チーム)ごとの、プロセスの設定。読めなかったときは覚えない(計画 devops-process-config の D3)。
   * 覚えるのは 30 秒ごとの取り込みで読むデータの取り口だけ。接続の確認は、設定を直して確かめ直す場所なので毎回読む(計画 devops-epic-choices の D1)
   */
  const processes = new Map<string, Promise<WorkItemProcess>>();
  const processOf = (s: TeamRef): Promise<WorkItemProcess> => {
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
    if (!cacheProcess) return reading;
    processes.set(key, reading);
    reading.catch(() => {
      if (processes.get(key) === reading) processes.delete(key);
    });
    return reading;
  };

  /** 作業項目をまとめて取る。読めない ID は飛ばす(計画の D7)。返す順は ids の順 */
  const batch = async (s: TeamRef, ids: readonly number[], request: { $expand: 'Relations' } | { fields: string[] }) => {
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

  const teamFieldValues = (s: TeamRef) =>
    get<{ defaultValue?: unknown; values?: unknown }>(s, withVersion(teamApi(s, 'work/teamsettings/teamfieldvalues')));

  /** チームの範囲の WIQL の条件。チームの設定のエリアの全部の値の「または」で使う(計画 sprint-board の D6) */
  const teamAreaConditions = async (s: TeamRef) => {
    const areas = await teamFieldValues(s);
    return (Array.isArray(areas.values) ? (areas.values as Fields[]) : []).flatMap((v) =>
      typeof v.value === 'string' ? [`[System.AreaPath] ${v.includeChildren === true ? 'UNDER' : '='} ${wiqlString(v.value)}`] : [],
    );
  };

  /** プロジェクトの作業項目を、条件の「かつ」で探し、ID を優先順に返す。時刻を比べる条件があれば timePrecision を付ける */
  const wiqlIds = async (
    s: TeamRef,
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

  /**
   * Epic と Feature の一覧(ポートの約束と、計画 devops-epic-feature-read の D4)。
   * Feature はチームの PBI(完了も含む)の親とチームのエリアのもの、その依存の先 1 段。Epic はそれらの親とチームのエリアのもの
   */
  const epicsAndFeatures = async (s: TeamRef): Promise<{ epics: EpicDto[]; features: FeatureDto[] }> => {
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

  return { get, teamApi, projectApi, withVersion, processOf, batch, teamFieldValues, teamAreaConditions, wiqlIds, epicsAndFeatures };
}
