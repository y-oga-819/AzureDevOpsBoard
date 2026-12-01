import type { DataSourceSeed } from '../../src/ports/seed.js';
import type { PbiFields, PbiState, Person, PortfolioState, TaskFields, TaskState } from '../../src/ports/types.js';

/**
 * 偽の DevOps サーバーの、チームの Boards と Wiki の読み取り(テスト用。計画 sprint-board)。
 * DevOps 版が頼る形だけを真似る。本物と違うと分かったら、ここを直してからテストを直す。
 * - スプリントの日付は、日付の 0 時の UTC(`2026-11-25T00:00:00Z`)で返す(推測。計画の「確かめられていないこと」)
 * - WIQL は、DevOps 版が使う条件(作業項目の種類、Iteration Path、状態、エリアパス、変更時刻)だけを解釈する。知らない条件は 400 を返す
 *   変更時刻の条件は、`timePrecision=true` が無ければ 400(時刻付きの値を日付の精度で比べられないため)。あっても秒までしか比べない(悪いほうの推測。計画 devops-changed-since の D2)
 *   作業項目の種類は `IN ('…', '…')` も受け付ける
 *   エリアパスの条件どうしは「または」、ほかの条件は「かつ」として扱う。結果は seed の配列の順(= 優先順)
 * - 作業項目のまとめての取得は 200 件まで。リンク($expand)とフィールドの指定を一緒に送ると 400(推測)
 *   読めない ID があると、`errorPolicy: Omit` なら その位置を null にして返し、指定しなければ全体を 404 にする(推測。計画の D7)
 * - プロセスは Scrum(既定)・Agile・独自のプロセス(種類・状態・並び順のフィールドの名前が全部違い、要求のレベルに種類が 2 つ)。種類・状態・並び順のフィールドの名前は、プロセスごとの表(PROCESSES)で決める(計画 devops-process-config)
 *   チームのバックログ設定(work/backlogconfiguration)と、プロジェクトの作業項目の種類の一覧(wit/workitemtypes。種類ごとの状態と分類を含む)を返す(推測。計画の「確かめられていないこと」)
 *   seed の状態は、プロセスの表で DevOps の状態の名前にする。Agile の PBI の未着手(approved)は New。要求のレベルの種類は seed の PBI に交互に割り当てる
 *   まとめての取得の fields に、そのプロセスに無いフィールド(Agile の BacklogPriority など)を指定すると 400(推測)
 * - seed の配列の順番を、プロセスの並び順のフィールド(Scrum は BacklogPriority、Agile は StackRank)の値にする(PBI もタスクも)。WIQL の並び順がそのフィールドでなければ 400
 * - PBI のリンクには、子のタスクへのリンク(Hierarchy-Forward)を seed のタスクの順で入れる(推測。計画 devops-backlog-read)
 * - seed の Epic と Feature も作業項目として持つ(計画 devops-epic-feature-read の D6)。種類の名前はプロセスの表で決め、バックログ設定の Story より上のレベルに rank を付けて返す
 *   PBI の親は featureId、Feature の親は epicId、依存の先は predecessorIds のリンクにする(parentIds で親を差し替えられる)。親があればフィールド System.Parent も返す(推測)
 *   inTeamScope が false の Epic と Feature は、チームのエリアの外(`<プロジェクト>\別のチーム`)に置く
 * - Wiki のページの本文は `includeContent=true` のときだけ返す
 * - Wiki のページは seed を写して持つ。下のページがあれば、途中のページもある(本文は空)として扱う(計画 devops-wiki-save の D6)
 *   PUT は `If-Match` が今の版(`"<版>"`)と合えば書き換えて版を 1 増やし 200、合わなければ wikiMismatchStatus(既定は 412)。
 *   `If-Match` が無ければ、ページがあれば wikiMismatchStatus、親のページが無ければ 404(推測)、それ以外は作って 201。応答の見出しに新しい ETag を付ける
 * - 最後に変えた人(System.ChangedBy)は、担当と同じ形(id・表示名・uniqueName)で返す。指定の無い作業項目には返さない
 * - 作業項目の更新(PATCH、計画 devops-work-item-save の D6)は、seed を写したものを書き換え、rev を 1 増やし、変わった時刻(now)と最後に変えた人(自分)を付ける
 *   `test /rev` が合わなければ revMismatchStatus(既定は 412。本物の状態コードは確かめていない)。書けないチームのエリアの作業項目は 400 と TF237111(作成と同じ。推測)
 *   書けるのはタイトル・状態・スプリント・担当・説明・完了条件だけ。知らない項目・状態の名前・人は 400。説明などは送られた HTML のまま持つ
 *   担当は uniqueName(`<id>@contoso.com`)で受け付け、空の文字で外す。Content-Type が application/json-patch+json でなければ 415(推測)。応答は、まとめての取得の 1 件と同じ形
 *   タスクの親のリンクは、`remove /relations/<位置>`(その位置が親のリンクのときだけ)で外し、`add /relations/-` で付ける。親が既にあるのに付けると 400(計画 devops-work-item-create の D7。推測)
 *   タスクの依存のリンク(Dependency-Reverse)も、`remove /relations/<位置>` で外し、`add /relations/-` で付ける。リンクの操作は前から順に当てる。
 *   依存の先は別のタスクだけで、もうある・自分・無い番号は 400、足すと循環になるなら 400(本文の形は推測)。依存を変えたら相手のタスクにも版を付ける(計画 devops-task-dependency の D5。推測)
 * - タスクのリンクには、依存の先(Dependency-Reverse)の後ろに、自分を依存の先にしている作業項目への Successor(Dependency-Forward)を入れる(推測)
 * - 作業項目の作成(`wit/workitems/$<種類>` の POST。validateOnly のときは扱わず fake-devops.ts に任せる)は、seed の写しにタスクかストーリーを足す(計画 devops-work-item-create の D7)
 *   番号は今ある最大の番号の次、rev は 1、状態はその種類の最初の状態、並び順の値は無し。種類がタスクか要求のレベルの種類でなければ 400
 *   タイトルが無い、スプリントがバックログの一番上のパスかチームのスプリントでない、知らない項目は 400(推測)。エリアが無ければプロジェクトの一番上、書けないチームのエリアなら 400 と TF237111
 *   親のリンクは、タスクならどの作業項目へも、ストーリーなら Feature のレベルの種類へだけ付けられ、親の版も上げる。それ以外は 400(計画 devops-story-feature-link の D5。推測)
 * - バックログの並べ替え(チームの `work/workitemsorder` の PATCH。計画 devops-backlog-reorder)は、`ids` の 1 件の並び順の値を `previousId` と `nextId` の値の間にし、
 *   その作業項目にだけ自分の変更の版を付ける。0 は「無し」(一番上・一番下)。前後の両方が 0、無い作業項目、並び順の値の無い前後は 400(推測)。
 *   書けないチームのエリアの作業項目は 400 と TF237111(更新と同じ。推測)。応答は `{ count, value: [{ id, order }] }`(推測)
 */
export interface FakeBoardOptions {
  /** このデータを持つチーム */
  teamId: string;
  /** チームのプロセス。既定は Scrum */
  process?: FakeProcess;
  /** 作業項目ごとの、DevOps の状態の名前(seed の状態より優先する。Agile の Resolved など) */
  stateNames?: Record<number, string>;
  /** 作業項目ごとのエリアパス。書いていない作業項目は `<プロジェクト>\<チーム>` */
  areaPaths?: Record<number, string>;
  /** チームの範囲(Team Field Values)。既定は `<プロジェクト>\<チーム>` で配下を含む */
  teamAreas?: { value: string; includeChildren: boolean }[];
  /** 取り下げた(Removed)タスク */
  removedTaskIds?: readonly number[];
  /** プロジェクトの Wiki があるか。既定はある */
  hasProjectWiki?: boolean;
  /** コードの Wiki(リポジトリを Wiki として出したもの)も、プロジェクトの Wiki より前に一覧に出すか */
  hasCodeWiki?: boolean;
  /** WIQL には出るが、まとめての取得では読めない作業項目(消された、エリアの権限が無い) */
  unreadableIds?: readonly number[];
  /** 優先順の値(BacklogPriority)が無い作業項目 */
  noPriorityIds?: readonly number[];
  /** 作業項目ごとの親(seed の parentId・featureId・epicId より優先する。Epic の直下の Story などを作るため) */
  parentIds?: Record<number, number>;
  /** seed のタスクのうち、種類をタスク以外(Bug など)にする作業項目 */
  workItemTypes?: Record<number, string>;
  /** 作業項目ごとの、最後に変えた人(System.ChangedBy) */
  changedBy?: Record<number, Person>;
  /** 作業項目ごとの変更時刻(System.ChangedDate)。書いていない作業項目は DEFAULT_CHANGED_AT */
  changedAt?: Record<number, string>;
  /** 更新で付ける変わった時刻の時計。既定は今の時刻 */
  now?: () => Date;
  /** 更新の `test /rev` が合わないときの状態コード。既定は 412 */
  revMismatchStatus?: number;
  /** Wiki のページの PUT で、版が合わないとき・既にあるページを作ろうとしたときの状態コード。既定は 412 */
  wikiMismatchStatus?: number;
  /** 要求のレベルの既定の種類(バックログ設定の defaultWorkItemType)。既定は要求のレベルの 1 つ目の種類 */
  defaultPbiType?: string;
  /** Wiki のページの PUT を、版に関係なくこの応答で断る(権限や規則で断られた場合を作るため) */
  rejectWikiWrites?: { status: number; message: string };
}

/** 偽のサーバーが受け取った作業項目の更新(JSON Patch) */
export interface FakeWorkItemPatch {
  id: number;
  ops: { op: string; path: string; value?: unknown }[];
}

/** 偽のサーバーが受け取った作業項目の作成(JSON Patch) */
export interface FakeWorkItemCreate {
  /** URL の `$<種類>` の種類 */
  type: string;
  ops: { op: string; path: string; value?: unknown }[];
}

/** 偽のサーバーが受け取ったバックログの並べ替えの本文 */
export interface FakeReorder {
  ids?: unknown;
  previousId?: unknown;
  nextId?: unknown;
  parentId?: unknown;
}

/** 偽のサーバーが受け取った Wiki のページの PUT */
export interface FakeWikiWrite {
  path: string;
  /** If-Match の見出し。無ければ null */
  ifMatch: string | null;
  content: string;
}

/** 変更時刻の指定の無い作業項目の変更時刻 */
export const DEFAULT_CHANGED_AT = '2026-11-27T01:00:00.000Z';

type Handled = { status: number; body?: unknown; headers?: Record<string, string> } | null;

const WIKI_ID = 'f1e2d3c4-b5a6-4978-8a6b-5c4d3e2f1a0b';
const CODE_WIKI_ID = 'c0de0000-b5a6-4978-8a6b-5c4d3e2f1a0b';

export type FakeProcess = 'scrum' | 'agile' | 'custom';
type StateCategory = 'Proposed' | 'InProgress' | 'Resolved' | 'Completed' | 'Removed';
type FakeType = { name: string; states: [string, StateCategory][] };

/** プロセスごとの名前(Scrum と Agile の標準のプロセス) */
export const PROCESSES: Record<
  FakeProcess,
  {
    /** 要求のレベルの種類と、seed の状態を置く名前。seed の PBI に順に(交互に)割り当てる */
    pbiTypes: { name: string; states: Record<PbiState, string> }[];
    taskType: string;
    orderField: string;
    taskStates: Record<TaskState, string>;
    /** Story より上のレベルの種類(Feature と Epic)と、seed の状態を置く名前 */
    featureType: string;
    epicType: string;
    portfolioStates: Record<PortfolioState | 'removed', string>;
    types: FakeType[];
  }
> = {
  scrum: {
    pbiTypes: [
      {
        name: 'Product Backlog Item',
        states: { new: 'New', approved: 'Approved', committed: 'Committed', done: 'Done', removed: 'Removed' },
      },
    ],
    taskType: 'Task',
    orderField: 'Microsoft.VSTS.Common.BacklogPriority',
    taskStates: { todo: 'To Do', inProgress: 'In Progress', done: 'Done', removed: 'Removed' },
    featureType: 'Feature',
    epicType: 'Epic',
    portfolioStates: { new: 'New', inProgress: 'In Progress', done: 'Done', removed: 'Removed' },
    types: [
      {
        name: 'Product Backlog Item',
        states: [
          ['New', 'Proposed'],
          ['Approved', 'Proposed'],
          ['Committed', 'InProgress'],
          ['Done', 'Completed'],
          ['Removed', 'Removed'],
        ],
      },
      {
        name: 'Task',
        states: [
          ['To Do', 'Proposed'],
          ['In Progress', 'InProgress'],
          ['Done', 'Completed'],
          ['Removed', 'Removed'],
        ],
      },
      {
        name: 'Bug',
        states: [
          ['New', 'Proposed'],
          ['Approved', 'Proposed'],
          ['Committed', 'InProgress'],
          ['Done', 'Completed'],
          ['Removed', 'Removed'],
        ],
      },
      {
        name: 'Feature',
        states: [
          ['New', 'Proposed'],
          ['In Progress', 'InProgress'],
          ['Done', 'Completed'],
          ['Removed', 'Removed'],
        ],
      },
      {
        name: 'Epic',
        states: [
          ['New', 'Proposed'],
          ['In Progress', 'InProgress'],
          ['Done', 'Completed'],
          ['Removed', 'Removed'],
        ],
      },
    ],
  },
  agile: {
    pbiTypes: [{ name: 'User Story', states: { new: 'New', approved: 'New', committed: 'Active', done: 'Closed', removed: 'Removed' } }],
    taskType: 'Task',
    orderField: 'Microsoft.VSTS.Common.StackRank',
    taskStates: { todo: 'New', inProgress: 'Active', done: 'Closed', removed: 'Removed' },
    featureType: 'Feature',
    epicType: 'Epic',
    portfolioStates: { new: 'New', inProgress: 'Active', done: 'Closed', removed: 'Removed' },
    types: [
      {
        name: 'User Story',
        states: [
          ['New', 'Proposed'],
          ['Active', 'InProgress'],
          ['Resolved', 'Resolved'],
          ['Closed', 'Completed'],
          ['Removed', 'Removed'],
        ],
      },
      {
        name: 'Task',
        states: [
          ['New', 'Proposed'],
          ['Active', 'InProgress'],
          ['Closed', 'Completed'],
          ['Removed', 'Removed'],
        ],
      },
      {
        name: 'Bug',
        states: [
          ['New', 'Proposed'],
          ['Active', 'InProgress'],
          ['Resolved', 'Resolved'],
          ['Closed', 'Completed'],
        ],
      },
      {
        name: 'Feature',
        states: [
          ['New', 'Proposed'],
          ['Active', 'InProgress'],
          ['Resolved', 'Resolved'],
          ['Closed', 'Completed'],
          ['Removed', 'Removed'],
        ],
      },
      {
        name: 'Epic',
        states: [
          ['New', 'Proposed'],
          ['Active', 'InProgress'],
          ['Resolved', 'Resolved'],
          ['Closed', 'Completed'],
          ['Removed', 'Removed'],
        ],
      },
    ],
  },
  // 継承プロセスで種類・状態・並び順のフィールドの名前を全部変え、要求のレベルに状態の名前の違う種類を 2 つ置いたプロセス
  custom: {
    pbiTypes: [
      { name: 'Story', states: { new: 'Idea', approved: 'Idea', committed: 'Building', done: 'Shipped', removed: 'Dropped' } },
      { name: 'Ticket', states: { new: 'Open', approved: 'Open', committed: 'Working', done: 'Fixed', removed: 'Cancelled' } },
    ],
    taskType: 'Work',
    orderField: 'Custom.Rank',
    taskStates: { todo: 'Queued', inProgress: 'Doing', done: 'Finished', removed: 'Discarded' },
    featureType: 'Capability',
    epicType: 'Theme',
    portfolioStates: { new: 'Idea', inProgress: 'Building', done: 'Shipped', removed: 'Dropped' },
    types: [
      {
        name: 'Story',
        states: [
          ['Idea', 'Proposed'],
          ['Ready', 'Proposed'],
          ['Building', 'InProgress'],
          ['Reviewing', 'Resolved'],
          ['Shipped', 'Completed'],
          ['Dropped', 'Removed'],
        ],
      },
      {
        name: 'Ticket',
        states: [
          ['Open', 'Proposed'],
          ['Working', 'InProgress'],
          ['Fixed', 'Completed'],
          ['Cancelled', 'Removed'],
        ],
      },
      {
        name: 'Work',
        states: [
          ['Queued', 'Proposed'],
          ['Doing', 'InProgress'],
          ['Finished', 'Completed'],
          ['Discarded', 'Removed'],
        ],
      },
      {
        name: 'Bug',
        states: [
          ['Open', 'Proposed'],
          ['Working', 'InProgress'],
          ['Fixed', 'Completed'],
        ],
      },
      {
        name: 'Capability',
        states: [
          ['Idea', 'Proposed'],
          ['Building', 'InProgress'],
          ['Shipped', 'Completed'],
          ['Dropped', 'Removed'],
        ],
      },
      {
        name: 'Theme',
        states: [
          ['Idea', 'Proposed'],
          ['Building', 'InProgress'],
          ['Shipped', 'Completed'],
          ['Dropped', 'Removed'],
        ],
      },
    ],
  },
};

/** 親へのリンクの種類 */
const PARENT_REL = 'System.LinkTypes.Hierarchy-Reverse';

/** 依存の先へのリンクの種類 */
const PREDECESSOR_REL = 'System.LinkTypes.Dependency-Reverse';

/** リンクの値(`{ rel, url }`)から、リンクの先の番号を読む。指定の種類(既定は親)のリンクでなければ null */
function linkTarget(value: unknown, kind: string = PARENT_REL): number | null {
  if (typeof value !== 'object' || value === null) return null;
  const { rel, url } = value as { rel?: unknown; url?: unknown };
  if (rel !== kind || typeof url !== 'string') return null;
  const id = Number(/\/_apis\/wit\/workItems\/(\d+)$/i.exec(url)?.[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** DevOps の人の項目(IdentityRef)の形 */
const identity = (person: Person) => ({ id: person.id, displayName: person.displayName, uniqueName: `${person.id}@contoso.com` });

const timestamp = (date: string | null) => (date === null ? undefined : `${date}T00:00:00Z`);

export function createFakeBoard(
  options: FakeBoardOptions & { data: DataSourceSeed },
  projectName: string,
  teamName: string,
  /** そのエリアパスの作業項目を書けるか(fake-devops.ts が接続の seed の権限から決める) */
  canWrite: (areaPath: string) => boolean = () => true,
) {
  const { teamId } = options;
  const process = PROCESSES[options.process ?? 'scrum'];
  /** seed の PBI の位置から、要求のレベルの種類を決める(交互に割り当てる) */
  const pbiTypeOf = (index: number) => process.pbiTypes[index % process.pbiTypes.length] as (typeof process.pbiTypes)[number];
  /** このプロセスの作業項目が持つフィールド。まとめての取得で、これ以外を指定すると 400 */
  const knownFields = new Set([
    'System.WorkItemType',
    'System.Title',
    'System.State',
    'System.IterationPath',
    'System.AreaPath',
    'System.Description',
    'System.ChangedDate',
    'System.ChangedBy',
    'System.AssignedTo',
    'System.Tags',
    'Microsoft.VSTS.Common.AcceptanceCriteria',
    'System.Parent',
    process.orderField,
  ]);
  /** 更新で変えた状態の名前。seed の状態より優先する */
  const stateNames = new Map(Object.entries(options.stateNames ?? {}).map(([id, name]) => [Number(id), name]));
  // 更新で書き換えるので写して持つ(テストごとに同じ seed を使うため)
  const data = structuredClone(options.data) as Omit<DataSourceSeed, 'tasks' | 'pbis'> & {
    tasks: (TaskFields & { id: number })[];
    pbis: (PbiFields & { id: number; featureId?: number | null })[];
  };
  const now = options.now ?? (() => new Date());
  const revs = new Map<number, number>();
  const changedAt = new Map(Object.entries(options.changedAt ?? {}).map(([id, at]) => [Number(id), at]));
  const changedBy = new Map(Object.entries(options.changedBy ?? {}).map(([id, person]) => [Number(id), person]));
  const patches: FakeWorkItemPatch[] = [];
  const creates: FakeWorkItemCreate[] = [];
  /** 作成で作った作業項目の種類とエリア */
  const createdTypes = new Map<number, string>();
  const createdAreas = new Map<number, string>();
  const removed = new Set(options.removedTaskIds ?? []);
  const unreadable = new Set(options.unreadableIds ?? []);
  // 作成で作った作業項目には並び順の値を付けない(計画 devops-work-item-create の D5)ので、ここに足す
  const noPriority = new Set(options.noPriorityIds ?? []);
  /** 並べ替えで付けた並び順の値。seed の配列の順の値より優先する */
  const reordered = new Map<number, number>();
  const reorders: FakeReorder[] = [];
  const wikiVersions = new Map(data.wikiPages.map((p) => [p.path, 1]));
  const wikiWrites: FakeWikiWrite[] = [];
  /** ページがあるか。下のページがあれば、途中のページもある */
  const wikiPageOf = (path: string): { path: string; content: string } | null => {
    if (path === '/') return { path, content: '' };
    const page = data.wikiPages.find((p) => p.path === path);
    if (page !== undefined) return page;
    return data.wikiPages.some((p) => p.path.startsWith(`${path}/`)) ? { path, content: '' } : null;
  };
  const parentPathOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
  const putWikiPage = (path: string, ifMatch: string | null, content: string): Handled => {
    wikiWrites.push({ path, ifMatch, content });
    if (options.rejectWikiWrites !== undefined) {
      return { status: options.rejectWikiWrites.status, body: { message: options.rejectWikiWrites.message } };
    }
    const current = wikiPageOf(path);
    const mismatch = { status: options.wikiMismatchStatus ?? 412, body: { message: 'fake: the page version does not match' } };
    if (ifMatch === null) {
      if (current !== null) return mismatch;
      if (wikiPageOf(parentPathOf(path)) === null) return { status: 404, body: { message: 'fake: the parent page does not exist' } };
    } else if (current === null || ifMatch !== `"${wikiVersions.get(path) ?? 1}"`) {
      return mismatch;
    }
    const version = (current === null ? 0 : (wikiVersions.get(path) ?? 1)) + 1;
    data.wikiPages = [...data.wikiPages.filter((p) => p.path !== path), { path, content }];
    wikiVersions.set(path, version);
    return { status: current === null ? 201 : 200, body: { path, content }, headers: { etag: `"${version}"` } };
  };

  const items = () => {
    const defaultArea = `${projectName}\\${teamName}`;
    const areaOf = (id: number, inTeamScope = true) =>
      options.areaPaths?.[id] ?? createdAreas.get(id) ?? (inTeamScope ? defaultArea : `${projectName}\\別のチーム`);
    const changedAtOf = (id: number) => changedAt.get(id) ?? DEFAULT_CHANGED_AT;
    const tasks = data.tasks.map((t, index) => ({
      id: t.id,
      type: options.workItemTypes?.[t.id] ?? createdTypes.get(t.id) ?? process.taskType,
      state: stateNames.get(t.id) ?? process.taskStates[removed.has(t.id) ? 'removed' : t.state],
      iterationPath: t.iterationPath,
      areaPath: areaOf(t.id),
      changedAt: changedAtOf(t.id),
      priority: (index + 1) * 10,
      parent: t.parentId,
      predecessors: t.predecessorIds,
      fields: {
        'System.Title': t.title,
        'System.Description': t.description,
        'System.Tags': t.tags.join('; '),
        ...(t.assignedTo === null ? {} : { 'System.AssignedTo': identity(t.assignedTo) }),
      },
    }));
    const pbis = data.pbis.map((p, index) => {
      const pbiType = process.pbiTypes.find((t) => t.name === createdTypes.get(p.id)) ?? pbiTypeOf(index);
      return {
        id: p.id,
        type: pbiType.name,
        state: stateNames.get(p.id) ?? pbiType.states[p.state],
        iterationPath: p.iterationPath,
        areaPath: areaOf(p.id),
        changedAt: changedAtOf(p.id),
        priority: reordered.get(p.id) ?? (index + 1) * 10,
        parent: p.featureId ?? null,
        predecessors: [] as readonly number[],
        fields: {
          'System.Title': p.title,
          'System.Description': p.description,
          'Microsoft.VSTS.Common.AcceptanceCriteria': p.acceptanceCriteria,
        },
      };
    });
    const portfolio = <T extends { id: number; title: string; state: PortfolioState | 'removed'; inTeamScope?: boolean }>(
      list: readonly T[],
      type: string,
      parentOf: (item: T) => number | null,
      predecessorsOf: (item: T) => readonly number[],
    ) =>
      list.map((item, index) => ({
        id: item.id,
        type,
        state: stateNames.get(item.id) ?? process.portfolioStates[item.state],
        iterationPath: data.rootPath,
        areaPath: areaOf(item.id, item.inTeamScope),
        changedAt: changedAtOf(item.id),
        priority: (index + 1) * 10,
        parent: parentOf(item),
        predecessors: predecessorsOf(item),
        fields: { 'System.Title': item.title, 'System.Description': '' },
      }));
    const all = [
      ...tasks,
      ...pbis,
      ...portfolio(
        data.features ?? [],
        process.featureType,
        (f) => f.epicId,
        (f) => f.predecessorIds,
      ),
      ...portfolio(
        data.epics ?? [],
        process.epicType,
        () => null,
        () => [],
      ),
    ].map((item) => ({ ...item, parent: options.parentIds?.[item.id] ?? item.parent }));
    const link = (rel: string, id: number) => ({ rel, url: `https://fake/_apis/wit/workItems/${id}` });
    // 親子は両方向のリンクにする。子のリンクは seed の順(タスク → PBI → Feature)
    return all.map(({ parent, predecessors, ...item }) => ({
      ...item,
      fields: { ...item.fields, ...(parent === null ? {} : { 'System.Parent': parent }) },
      // 親のリンクは依存のリンクの後ろに置く(位置を 0 と決め打ちした実装を見つけるため。計画 devops-work-item-create の D7)
      relations: [
        ...predecessors.map((id) => link(PREDECESSOR_REL, id)),
        ...all
          .filter((other) => other.predecessors.includes(item.id))
          .map((other) => link('System.LinkTypes.Dependency-Forward', other.id)),
        ...all.filter((child) => child.parent === item.id).map((child) => link('System.LinkTypes.Hierarchy-Forward', child.id)),
        ...(parent === null ? [] : [link('System.LinkTypes.Hierarchy-Reverse', parent)]),
      ],
    }));
  };

  const teamAreas = () => options.teamAreas ?? [{ value: `${projectName}\\${teamName}`, includeChildren: true }];

  /** DevOps 版が使う条件だけを解釈する。知らない条件があれば null */
  const runWiql = (query: string, timePrecision: boolean): number[] | null => {
    const condition = /\[([\w.]+)\]\s*(=|<>|>=|>|UNDER)\s*'((?:[^']|'')*)'/gi;
    const inList = /\[([\w.]+)\]\s*IN\s*\(((?:\s*'(?:[^']|'')*'\s*,?)+)\)/gi;
    const unquote = (value: string) => value.replace(/''/g, "'");
    const conditions = [
      ...[...query.matchAll(condition)].map((m) => ({
        field: m[1] ?? '',
        op: (m[2] ?? '').toUpperCase(),
        values: [unquote(m[3] ?? '')],
      })),
      ...[...query.matchAll(inList)].map((m) => ({
        field: m[1] ?? '',
        op: 'IN',
        values: [...(m[2] ?? '').matchAll(/'((?:[^']|'')*)'/g)].map((v) => unquote(v[1] ?? '')),
      })),
    ];
    const leftover = query
      .replace(inList, '')
      .replace(condition, '')
      .replace(/\[System\.TeamProject\]\s*=\s*@project/gi, '')
      .replace(/SELECT\s+\[System\.Id\]\s+FROM\s+WorkItems\s+WHERE/i, '')
      .replace(/ORDER\s+BY\s+\[[\w.]+\](\s+(ASC|DESC))?(\s*,\s*\[[\w.]+\](\s+(ASC|DESC))?)*/i, '')
      .replace(/\b(AND|OR)\b|[()]/gi, '')
      .trim();
    const known = new Set(['System.WorkItemType', 'System.IterationPath', 'System.State', 'System.AreaPath', 'System.ChangedDate']);
    if (leftover !== '' || conditions.some((c) => !known.has(c.field))) return null;
    // 並び順は、プロセスの並び順のフィールドで並べる WIQL だけを受け付ける
    const orderBy = /ORDER\s+BY\s+\[([\w.]+)\]/i.exec(query)?.[1];
    if (orderBy !== undefined && orderBy !== process.orderField) return null;
    if (conditions.some((c) => c.field === 'System.ChangedDate') && !timePrecision) return null;
    /** 秒までの時刻(ミリ秒を切り捨てる) */
    const seconds = (iso: string) => Math.floor(Date.parse(iso) / 1000);
    const matches = (value: string, c: { op: string; values: string[] }) => {
      const [first = ''] = c.values;
      if (c.op === 'IN') return c.values.includes(value);
      if (c.op === '=') return value === first;
      if (c.op === '<>') return value !== first;
      if (c.op === '>=') return seconds(value) >= seconds(first);
      if (c.op === '>') return seconds(value) > seconds(first);
      return value === first || value.startsWith(`${first}\\`);
    };
    const areaConditions = conditions.filter((c) => c.field === 'System.AreaPath');
    const others = conditions.filter((c) => c.field !== 'System.AreaPath');
    const valueOf = (item: ReturnType<typeof items>[number], field: string) =>
      field === 'System.WorkItemType'
        ? item.type
        : field === 'System.IterationPath'
          ? item.iterationPath
          : field === 'System.State'
            ? item.state
            : field === 'System.ChangedDate'
              ? item.changedAt
              : item.areaPath;
    return items()
      .filter((item) => others.every((c) => matches(valueOf(item, c.field), c)))
      .filter((item) => areaConditions.length === 0 || areaConditions.some((c) => matches(item.areaPath, c)))
      .sort((a, b) => a.priority - b.priority)
      .map((item) => item.id);
  };

  type Item = ReturnType<typeof items>[number];

  /** まとめての取得の 1 件と、更新の応答の形 */
  const workItemJson = (item: Item, request: { $expand?: string; fields?: string[] }) => {
    const by = changedBy.get(item.id);
    const fields: Record<string, unknown> = {
      'System.WorkItemType': item.type,
      'System.State': item.state,
      'System.IterationPath': item.iterationPath,
      'System.AreaPath': item.areaPath,
      'System.ChangedDate': item.changedAt,
      ...(noPriority.has(item.id) ? {} : { [process.orderField]: item.priority }),
      ...(by === undefined ? {} : { 'System.ChangedBy': identity(by) }),
      ...item.fields,
    };
    // フィールドを指定したら、指定したフィールドだけを返す
    const picked =
      request.fields === undefined ? fields : Object.fromEntries(Object.entries(fields).filter(([k]) => request.fields?.includes(k)));
    return {
      id: item.id,
      rev: revs.get(item.id) ?? 1,
      fields: picked,
      ...(request.$expand?.toLowerCase() === 'relations' ? { relations: item.relations } : {}),
    };
  };

  const people = () => [data.me, ...data.members];
  /** その種類の状態の名前か */
  const isStateOf = (type: string, name: unknown) =>
    process.types.find((t) => t.name === type)?.states.some(([state]) => state === name) === true;

  /** 作業項目に自分の変更の版を付ける(rev を 1 増やし、変わった時刻と最後に変えた人を付ける) */
  const bump = (id: number) => {
    revs.set(id, (revs.get(id) ?? 1) + 1);
    changedAt.set(id, now().toISOString());
    changedBy.set(id, data.me);
  };

  /** バックログの並べ替え(計画 devops-backlog-reorder) */
  const reorder = (request: FakeReorder): Handled => {
    reorders.push(request);
    const invalid = { status: 400, body: { message: 'fake: invalid reorder' } };
    const { ids, previousId, nextId } = request;
    if (!Array.isArray(ids) || ids.length !== 1 || typeof previousId !== 'number' || typeof nextId !== 'number') return invalid;
    const all = items();
    const item = all.find((i) => i.id === ids[0]);
    if (item === undefined) return invalid;
    if (!canWrite(item.areaPath)) {
      return {
        status: 400,
        body: { message: 'TF237111: The current user does not have permissions to save work items under the specified area path.' },
      };
    }
    const orderOf = (id: number) => {
      const neighbor = all.find((i) => i.id === id);
      return neighbor === undefined || noPriority.has(id) ? null : neighbor.priority;
    };
    const previous = previousId === 0 ? undefined : orderOf(previousId);
    const next = nextId === 0 ? undefined : orderOf(nextId);
    if (previous === null || next === null || (previous === undefined && next === undefined)) return invalid;
    const order = previous === undefined ? (next as number) - 5 : next === undefined ? previous + 5 : (previous + next) / 2;
    reordered.set(item.id, order);
    noPriority.delete(item.id);
    bump(item.id);
    return { status: 200, body: { count: 1, value: [{ id: item.id, order }] } };
  };

  /** 作業項目の更新(計画 devops-work-item-save の D6) */
  const updateWorkItem = (id: number, ops: FakeWorkItemPatch['ops'], url: URL, contentType: string): Handled => {
    patches.push({ id, ops });
    if (contentType !== 'application/json-patch+json') return { status: 415, body: { message: 'fake: use application/json-patch+json' } };
    const item = items().find((i) => i.id === id);
    if (item === undefined || unreadable.has(id)) {
      return { status: 404, body: { message: `TF401232: Work item ${id} does not exist, or you do not have permissions to read it.` } };
    }
    if (!canWrite(item.areaPath)) {
      return {
        status: 400,
        body: {
          message: 'TF237111: The current user does not have permissions to save work items under the specified area path.',
          typeKey: 'WorkItemTrackingAreaPathPermissionException',
        },
      };
    }
    const rev = revs.get(id) ?? 1;
    const test = ops.find((op) => op.op === 'test' && op.path === '/rev');
    if (test !== undefined && test.value !== rev) {
      return { status: options.revMismatchStatus ?? 412, body: { message: 'fake: the rev does not match' } };
    }
    const task = data.tasks.find((t) => t.id === id && item.type === process.taskType);
    const pbi = data.pbis.find((p) => p.id === id && process.pbiTypes.some((t) => t.name === item.type));
    const target: { title: string; iterationPath: string; description: string } | undefined = task ?? pbi;
    if (target === undefined) return { status: 400, body: { message: 'fake: unsupported work item type' } };
    const invalid = { status: 400, body: { message: 'fake: invalid patch' } };
    // リンクの操作を先に確かめ、断るときは何も変えない。位置は、前の操作を当てた後のリンクの並びで数える(JSON Patch と同じく順に当てる)
    let parent = task?.parentId ?? null;
    let predecessors = [...(task?.predecessorIds ?? [])];
    const links = item.relations.map((r) => ({ rel: r.rel, id: Number(/(\d+)$/.exec(r.url)?.[1]) }));
    /** 依存の先をたどって、そのタスクに戻るか(開いたタスクの依存は、この更新で当てた後のもので数える) */
    const reaches = (from: number, to: number): boolean => {
      const seen = new Set<number>();
      const stack = [from];
      while (stack.length > 0) {
        const at = stack.pop() as number;
        if (at === to) return true;
        if (seen.has(at)) continue;
        seen.add(at);
        stack.push(...(at === id ? predecessors : (data.tasks.find((t) => t.id === at)?.predecessorIds ?? [])));
      }
      return false;
    };
    for (const op of ops) {
      const at = /^\/relations\/(\d+|-)$/.exec(op.path)?.[1];
      if (at === undefined) continue;
      if (task === undefined) return invalid;
      if (op.op === 'remove' && at !== '-') {
        const removing = links[Number(at)];
        if (removing?.rel === PARENT_REL && parent !== null) parent = null;
        else if (removing?.rel === PREDECESSOR_REL) predecessors = predecessors.filter((p) => p !== removing.id);
        else return invalid;
        links.splice(Number(at), 1);
      } else if (op.op === 'add' && at === '-' && linkTarget(op.value, PREDECESSOR_REL) !== null) {
        const predecessorId = linkTarget(op.value, PREDECESSOR_REL) as number;
        if (predecessorId === id || predecessors.includes(predecessorId) || !data.tasks.some((t) => t.id === predecessorId)) return invalid;
        if (reaches(predecessorId, id)) {
          return { status: 400, body: { message: 'TF201063: fake: the link would create a circular relationship.' } };
        }
        predecessors.push(predecessorId);
        links.push({ rel: PREDECESSOR_REL, id: predecessorId });
      } else if (op.op === 'add' && at === '-') {
        const parentId = linkTarget(op.value);
        if (parentId === null || parentId === id || !items().some((i) => i.id === parentId)) return invalid;
        links.push({ rel: PARENT_REL, id: parentId });
        if (parent !== null) {
          return {
            status: 400,
            body: {
              message: 'TF201036: You cannot add a Parent link to this work item because a work item can have only one Parent link.',
            },
          };
        }
        parent = parentId;
      } else return invalid;
    }
    for (const op of ops) {
      if (op.op === 'test' || op.path.startsWith('/relations/')) continue;
      const field = op.path.replace(/^\/fields\//, '');
      const value = op.value;
      if (op.op !== 'add' && op.op !== 'replace') return invalid;
      if (field === 'System.Title' && typeof value === 'string') target.title = value;
      else if (field === 'System.IterationPath' && typeof value === 'string') target.iterationPath = value;
      else if (field === 'System.Description' && typeof value === 'string') target.description = value;
      else if (field === 'Microsoft.VSTS.Common.AcceptanceCriteria' && typeof value === 'string' && pbi !== undefined)
        pbi.acceptanceCriteria = value;
      else if (field === 'System.State' && typeof value === 'string' && isStateOf(item.type, value)) stateNames.set(id, value);
      else if (field === 'System.AssignedTo' && task !== undefined && value === '') task.assignedTo = null;
      else if (field === 'System.AssignedTo' && task !== undefined) {
        const person = people().find((p) => identity(p).uniqueName === value);
        if (person === undefined) return { status: 400, body: { message: `fake: unknown identity ${String(value)}` } };
        task.assignedTo = person;
      } else return invalid;
    }
    // 親子のリンクを付け外ししたら、相手(前の親と新しい親)にも版を付ける(計画 devops-work-item-create の D8。推測)
    if (task !== undefined && task.parentId !== parent) {
      for (const other of [task.parentId, parent]) if (other !== null) bump(other);
      task.parentId = parent;
    }
    // 依存のリンクを付け外ししたら、相手のタスクにも版を付ける(Successor のリンクが変わる。計画 devops-task-dependency の D5。推測)
    if (task !== undefined) {
      const before = task.predecessorIds;
      for (const other of [...before.filter((p) => !predecessors.includes(p)), ...predecessors.filter((p) => !before.includes(p))])
        bump(other);
      task.predecessorIds = predecessors;
    }
    revs.set(id, rev + 1);
    changedAt.set(id, now().toISOString());
    changedBy.set(id, data.me);
    const updated = items().find((i) => i.id === id);
    return updated === undefined
      ? invalid
      : { status: 200, body: workItemJson(updated, { $expand: url.searchParams.get('$expand') ?? '' }) };
  };

  /** 作業項目の作成(計画 devops-work-item-create の D7) */
  const createWorkItem = (type: string, ops: FakeWorkItemCreate['ops'], url: URL, contentType: string): Handled => {
    creates.push({ type, ops });
    if (contentType !== 'application/json-patch+json') return { status: 415, body: { message: 'fake: use application/json-patch+json' } };
    const isTask = type === process.taskType;
    if (!isTask && !process.pbiTypes.some((t) => t.name === type)) {
      return { status: 400, body: { message: `TF201037: fake: unsupported work item type ${type}` } };
    }
    const invalid = (message: string) => ({ status: 400, body: { message: `fake: ${message}` } });
    const fields = new Map<string, unknown>();
    let parentId: number | null = null;
    for (const op of ops) {
      if (op.op !== 'add') return invalid('unsupported operation');
      if (op.path === '/relations/-') {
        const target = linkTarget(op.value);
        // タスクの親はどの作業項目でもよく、ストーリーの親は Feature のレベルの種類だけを受け付ける(計画 devops-story-feature-link の D5。推測)
        const parent = items().find((i) => i.id === target);
        if (target === null || parentId !== null || parent === undefined || (!isTask && parent.type !== process.featureType)) {
          return invalid('invalid relation');
        }
        parentId = target;
        continue;
      }
      const field = op.path.replace(/^\/fields\//, '');
      const allowed = ['System.Title', 'System.IterationPath', 'System.AreaPath', ...(isTask ? ['System.Tags'] : [])];
      if (!allowed.includes(field) || typeof op.value !== 'string') return invalid(`unsupported field ${field}`);
      fields.set(field, op.value);
    }
    const title = fields.get('System.Title');
    if (typeof title !== 'string' || title === '') return invalid('the title is required');
    const iterationPath = (fields.get('System.IterationPath') as string | undefined) ?? projectName;
    if (iterationPath !== data.rootPath && !data.sprints.some((sp) => sp.path === iterationPath)) {
      return { status: 400, body: { message: `TF401347: Invalid tree name given for work item -1, field 'System.IterationPath'.` } };
    }
    const areaPath = (fields.get('System.AreaPath') as string | undefined) ?? projectName;
    if (!canWrite(areaPath)) {
      return {
        status: 400,
        body: {
          message: 'TF237111: The current user does not have permissions to save work items under the specified area path.',
          typeKey: 'WorkItemTrackingAreaPathPermissionException',
        },
      };
    }
    const id = Math.max(0, ...items().map((i) => i.id)) + 1;
    if (isTask) {
      const tags = ((fields.get('System.Tags') as string | undefined) ?? '')
        .split(';')
        .map((t) => t.trim())
        .filter((t) => t !== '');
      data.tasks.push({ id, title, state: 'todo', assignedTo: null, iterationPath, description: '', parentId, predecessorIds: [], tags });
    } else {
      data.pbis.push({ id, title, state: 'new', iterationPath, description: '', acceptanceCriteria: '', featureId: parentId });
    }
    if (parentId !== null) bump(parentId);
    createdTypes.set(id, type);
    createdAreas.set(id, areaPath);
    noPriority.add(id);
    revs.set(id, 1);
    changedAt.set(id, now().toISOString());
    changedBy.set(id, data.me);
    const created = items().find((i) => i.id === id);
    return created === undefined
      ? invalid('not created')
      : { status: 200, body: workItemJson(created, { $expand: url.searchParams.get('$expand') ?? '' }) };
  };

  return {
    teamId,

    /** 受け取った作業項目の更新(届いた順) */
    patches: () => [...patches],
    /** 受け取った作業項目の作成(届いた順。validateOnly は含まない) */
    creates: () => [...creates],
    wikiWrites: () => [...wikiWrites],
    reorders: () => [...reorders],

    authenticatedUser: () => ({
      id: data.me.id,
      providerDisplayName: data.me.displayName,
      // サインインの名前(推測。計画 devops-work-item-save の D3)
      properties: { Account: { $type: 'System.String', $value: identity(data.me).uniqueName } },
    }),

    members: () => data.members.map((m) => ({ identity: { id: m.id, displayName: m.displayName, uniqueName: `${m.id}@contoso.com` } })),

    /** /<組織>/<プロジェクト>/<チーム>/_apis/... */
    handleTeam: async (teamPath: string, url: URL, method: string, body: () => Promise<string>): Promise<Handled> => {
      if (teamPath === '_apis/work/teamsettings/iterations' && method === 'GET') {
        return {
          status: 200,
          body: {
            count: data.sprints.length,
            value: data.sprints.map((s) => ({
              id: s.id,
              name: s.name,
              path: s.path,
              attributes: { startDate: timestamp(s.startDate), finishDate: timestamp(s.finishDate) },
            })),
          },
        };
      }
      const daysOff = /^_apis\/work\/teamsettings\/iterations\/([^/]+)\/teamdaysoff$/.exec(teamPath);
      if (daysOff && method === 'GET') {
        if (!data.sprints.some((s) => s.id === daysOff[1])) return { status: 404, body: { message: 'iteration not found' } };
        const ranges = data.teamDaysOff.find((d) => d.sprintId === daysOff[1])?.daysOff ?? [];
        return { status: 200, body: { daysOff: ranges.map((r) => ({ start: timestamp(r.start), end: timestamp(r.end) })) } };
      }
      if (teamPath === '_apis/work/teamsettings' && method === 'GET') {
        return { status: 200, body: { backlogIteration: { id: 'root', name: data.rootPath, path: '' }, workingDays: data.workingDays } };
      }
      if (teamPath === '_apis/work/backlogconfiguration' && method === 'GET') {
        return { status: 200, body: backlogConfigurationJson(options.process ?? 'scrum', options.defaultPbiType) };
      }
      if (teamPath === '_apis/work/teamsettings/teamfieldvalues' && method === 'GET') {
        const values = teamAreas();
        return { status: 200, body: { field: { referenceName: 'System.AreaPath' }, defaultValue: values[0]?.value, values } };
      }
      if (teamPath === '_apis/work/workitemsorder' && method === 'PATCH') {
        return reorder(JSON.parse(await body()) as FakeReorder);
      }
      if (teamPath === '_apis/wit/wiql' && method === 'POST') {
        const { query } = JSON.parse(await body()) as { query: string };
        const ids = runWiql(query, url.searchParams.get('timePrecision') === 'true');
        if (ids === null) return { status: 400, body: { message: 'fake: unsupported WIQL' } };
        const top = Number(url.searchParams.get('$top') ?? String(ids.length));
        return { status: 200, body: { workItems: ids.slice(0, top).map((id) => ({ id })) } };
      }
      return null;
    },

    /** /<組織>/<プロジェクト>/_apis/... */
    handleProject: async (
      path: string,
      url: URL,
      method: string,
      body: () => Promise<string>,
      contentType = '',
      ifMatch: string | null = null,
    ): Promise<Handled> => {
      if (path === 'wit/workitemtypes' && method === 'GET') {
        return { status: 200, body: workItemTypesJson(options.process ?? 'scrum') };
      }
      if (path === 'wit/workitemsbatch' && method === 'POST') {
        const request = JSON.parse(await body()) as { ids: number[]; $expand?: string; fields?: string[]; errorPolicy?: string };
        if (request.ids.length > 200) return { status: 400, body: { message: 'VS403474: too many ids' } };
        const unknown = request.fields?.find((f) => !knownFields.has(f));
        if (unknown !== undefined) return { status: 400, body: { message: `TF51535: Cannot find field ${unknown}.` } };
        if (request.$expand !== undefined && request.fields !== undefined) {
          return { status: 400, body: { message: 'The expand parameter can not be used with the fields parameter.' } };
        }
        // まとめての取得はチームの範囲で絞らない(親の PBI がエリアの外でも取れる)
        const all = items();
        const omit = request.errorPolicy?.toLowerCase() === 'omit';
        const readable = (id: number) => !unreadable.has(id) && all.some((i) => i.id === id);
        if (!omit && request.ids.some((id) => !readable(id))) {
          return { status: 404, body: { message: 'TF401232: Work item does not exist, or you do not have permissions to read it.' } };
        }
        const value = request.ids.map((id) => {
          const item = all.find((i) => i.id === id);
          if (item === undefined || unreadable.has(id)) return null;
          return workItemJson(item, request);
        });
        return { status: 200, body: { count: value.length, value } };
      }
      // 作業項目の作成。validateOnly(接続設定の権限の確認)は fake-devops.ts に任せる
      const create = /^wit\/workitems\/\$(.+)$/.exec(path);
      if (create && method === 'POST' && url.searchParams.get('validateOnly') !== 'true') {
        return createWorkItem(create[1] ?? '', JSON.parse(await body()) as FakeWorkItemCreate['ops'], url, contentType);
      }
      const update = /^wit\/workitems\/(\d+)$/.exec(path);
      if (update && method === 'PATCH') {
        return updateWorkItem(Number(update[1]), JSON.parse(await body()) as FakeWorkItemPatch['ops'], url, contentType);
      }
      if (path === 'wiki/wikis' && method === 'GET') {
        const wikis = [
          ...(options.hasCodeWiki === true ? [{ id: CODE_WIKI_ID, name: 'docs', type: 'codeWiki' }] : []),
          ...(options.hasProjectWiki === false ? [] : [{ id: WIKI_ID, name: 'project.wiki', type: 'projectWiki' }]),
        ];
        return { status: 200, body: { count: wikis.length, value: wikis } };
      }
      if (path === `wiki/wikis/${WIKI_ID}/pages` && method === 'PUT' && options.hasProjectWiki !== false) {
        const { content } = JSON.parse(await body()) as { content?: unknown };
        return putWikiPage(url.searchParams.get('path') ?? '', ifMatch, typeof content === 'string' ? content : '');
      }
      if (path === `wiki/wikis/${WIKI_ID}/pages` && method === 'GET' && options.hasProjectWiki !== false) {
        const pagePath = url.searchParams.get('path') ?? '';
        const page = wikiPageOf(pagePath);
        if (page === null) return { status: 404, body: { message: 'WikiPageNotFoundException' } };
        const includeContent = url.searchParams.get('includeContent') === 'true';
        return {
          status: 200,
          body: { path: page.path, ...(includeContent ? { content: page.content } : {}) },
          headers: { etag: `"${wikiVersions.get(page.path) ?? 1}"` },
        };
      }
      if (path === `wiki/wikis/${CODE_WIKI_ID}/pages` && method === 'GET') {
        return {
          status: 200,
          body: { path: url.searchParams.get('path') ?? '', content: '## ゴール\nコードの Wiki のページ' },
          headers: { etag: '"9"' },
        };
      }
      return null;
    },
  };
}

/** チームのバックログ設定(work/backlogconfiguration)の応答。Bug はタスクとして扱う設定(asTasks)にし、タスクのレベルにも Bug を並べる。各レベルに rank を付ける */
export function backlogConfigurationJson(name: FakeProcess, defaultPbiType?: string) {
  const process = PROCESSES[name];
  const typeRef = (type: string) => ({ name: type, url: `https://fake/_apis/wit/workItemTypes/${encodeURIComponent(type)}` });
  return {
    requirementBacklog: {
      id: 'Microsoft.RequirementCategory',
      rank: 1,
      name: 'Stories',
      type: 'requirement',
      workItemTypes: process.pbiTypes.map((t) => typeRef(t.name)),
      defaultWorkItemType: typeRef(defaultPbiType ?? process.pbiTypes[0]?.name ?? ''),
    },
    taskBacklog: {
      id: 'Microsoft.TaskCategory',
      rank: 0,
      name: 'Tasks',
      type: 'task',
      workItemTypes: [typeRef(process.taskType), typeRef('Bug')],
      defaultWorkItemType: typeRef(process.taskType),
    },
    // rank は小さいほど下のレベル(推測。計画 devops-epic-feature-read の D2)。配列は上のレベルから並べる
    portfolioBacklogs: [
      { id: 'Microsoft.EpicCategory', name: 'Epics', type: 'portfolio', rank: 3, workItemTypes: [typeRef(process.epicType)] },
      { id: 'Microsoft.FeatureCategory', name: 'Features', type: 'portfolio', rank: 2, workItemTypes: [typeRef(process.featureType)] },
    ],
    bugWorkItems: { id: 'Microsoft.BugCategory', name: 'Bugs', workItemTypes: [typeRef('Bug')] },
    backlogFields: { typeFields: { Order: process.orderField, Activity: 'Microsoft.VSTS.Common.Activity' } },
    bugsBehavior: 'asTasks',
  };
}

/** プロジェクトの作業項目の種類の一覧(wit/workitemtypes)の応答。種類ごとの状態と分類を、プロセスの順で返す */
export function workItemTypesJson(name: FakeProcess) {
  const value = PROCESSES[name].types.map((t) => ({
    name: t.name,
    referenceName: `Microsoft.VSTS.WorkItemTypes.${t.name.replace(/ /g, '')}`,
    states: t.states.map(([state, category]) => ({ name: state, color: '000000', category })),
  }));
  return { count: value.length, value };
}
