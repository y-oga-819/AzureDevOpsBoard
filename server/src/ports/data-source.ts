import type { Pbi } from '../domain/work-item/pbi.js';
import type { Task } from '../domain/work-item/task.js';
import type { WikiPage } from '../domain/wiki/wiki-page.js';
import type { EpicDto, FeatureDto, PbiDto, Person, SprintDto, TaskDto, TeamCalendarDto, WikiPageDto } from './types.js';

/**
 * Azure DevOps とのやり取りのポート(ADR-0008、ADR-0011)。DevOps 版とモック版が実装する。
 * - 読み取りは BoardQuery(DTO を返す)、書き込みは集約ごとのリポジトリに分ける。
 * - 呼び出し元が処理を続ける失敗(競合、無い、一部だけ失敗)は戻り値で返す。
 * - リクエスト全体を続けられない失敗(認証切れ、権限切れ、スロットリング、届かない)は DataSourceError を throw する。
 */
export interface DataSource {
  query: BoardQuery;
  tasks: TaskRepository;
  pbis: PbiRepository;
  wikiPages: WikiPageRepository;
}

/** 読み取り。画面のリードモデルは、これが返す DTO からアプリケーション層で組み立てる */
export interface BoardQuery {
  whoAmI(): Promise<Person>;
  listTeamMembers(): Promise<Person[]>;
  /** チームのスプリントを開始日の順に。日付の無いスプリントは最後 */
  listSprints(): Promise<{ rootPath: string; sprints: SprintDto[] }>;
  /** チームの稼働日(曜日)と、そのスプリントの期間のチームの休み。営業日を数えるのに使う */
  getTeamCalendar(sprintId: string): Promise<TeamCalendarDto>;
  /**
   * そのスプリントのタスク(親の無いタスクも含む)と、その親の PBI。
   * タスクはタスクの順(タスクボードの順)、親の PBI はバックログの順に並べる。取り下げたタスクは含めない。
   */
  listSprintWorkItems(iterationPath: string): Promise<{ tasks: TaskDto[]; parents: PbiDto[] }>;
  /**
   * 完了・取り下げを除いた PBI を優先順に、その子タスク全部(スプリントの内と外。タスクの順)、未完了のチームタスク(親が無く、完了・取り下げでないタスク。スプリントの内と外)。
   * 取り下げたタスクは含めない(PBI の状態を listChildTasks と同じタスクで計算するため。計画 backlog-list)
   */
  listBacklog(): Promise<{ pbis: PbiDto[]; tasks: TaskDto[]; teamTasks: TaskDto[] }>;
  /** その PBI の子タスク全部(スプリントの内と外)。取り下げたタスクは含めない。PBI の状態とスプリントの計算に使う(計画 task-state) */
  listChildTasks(pbiId: number): Promise<TaskDto[]>;
  /**
   * タスク 1 件と、その親の PBI と、最後に変えた人(DevOps の System.ChangedBy)。タスクが無ければ null、親が無いか読めなければ parent は null。
   * タスク詳細に使う(計画 task-assignee、external-change-notice)。最後に変えた人は表示にだけ使うので、集約には持たせない。
   * 取り下げたタスクは null を返す(ほかの読み取りと同じ。計画 task-parking)。書く側の tasks.get は、取り下げたかを確かめるために取り下げたタスクも返す
   */
  getTask(id: number): Promise<{ task: TaskDto; parent: PbiDto | null; changedBy: Person | null } | null>;
  /**
   * 番号で指したタスクを、指定した順に。無い・取り下げ・タスクでない番号は飛ばす。
   * 依存の先の状態を読むのに使う(スプリントの外や別のストーリーのタスクのことがある。計画 task-dependency の D1)
   */
  listTasks(ids: readonly number[]): Promise<TaskDto[]>;
  /** 指定した時刻より後に変わった作業項目(同じ時刻は含めない) */
  listChangedSince(since: Date): Promise<{ tasks: TaskDto[]; pbis: PbiDto[] }>;
  /**
   * Epic と Feature を、それぞれバックログの順に。取り下げたものは返さない(ADR-0020、計画 epic-feature-read)。
   * Feature は、チームの PBI(完了も含む)の親、チームのエリアの Feature、それらの依存の先の Feature(1 段だけ。別の Epic でも)。
   * Epic は、それらの Feature の親と、チームのエリアの Epic。親の Feature と Epic は、チームのエリアの外にあっても読む。
   * 依存の先として読んだだけの Feature と、その親としてだけ読んだ Epic は、inTeamScope を false にする。
   * 変わった作業項目(listChangedSince)には Epic と Feature を含めないので、変わったかは読み直すまで分からない。
   */
  listEpicsAndFeatures(): Promise<{ epics: EpicDto[]; features: FeatureDto[] }>;
  /** 親がその Feature のどれかである PBI を、完了も含めてバックログの順に。取り下げた PBI は含めない(線表で Feature ごとの Story の件数と一覧を出す。計画 epic-feature-read) */
  listPbisOfFeatures(featureIds: readonly number[]): Promise<PbiDto[]>;
  /** プロジェクト Wiki のページ。無ければ null。読むだけの画面はこれを使い、書く画面は WikiPageRepository を使う(計画 sprint-board の D8) */
  getWikiPage(path: string): Promise<WikiPageDto | null>;
}

export type SaveResult<T> =
  | { kind: 'saved'; value: T }
  /** 読んだ後に他の更新が入った。latest は最新の値 */
  | { kind: 'conflict'; latest: T }
  | { kind: 'notFound' };

export interface NewTask {
  title: string;
  parentId: number | null;
  iterationPath: string;
  tags?: readonly string[];
}

export interface NewPbi {
  title: string;
  /** 親の Feature。null なら親なしで作る。省けない項目にして、実装が黙って捨てないようにする(計画 story-feature-on-create の D3) */
  featureId: number | null;
}

export interface TaskRepository {
  get(id: number): Promise<Task | null>;
  /** 変えた項目だけを、読んだときの rev 付きで保存する */
  save(task: Task): Promise<SaveResult<Task>>;
  /** まとめて保存する。全体は 1 つのトランザクションにならないので、結果は 1 件ずつ返す(渡した順) */
  saveAll(tasks: readonly Task[]): Promise<SaveResult<Task>[]>;
  create(input: NewTask): Promise<Task>;
}

export type MovePosition = { before: number } | { after: number };

export interface PbiRepository {
  get(id: number): Promise<Pbi | null>;
  save(pbi: Pbi): Promise<SaveResult<Pbi>>;
  create(input: NewPbi): Promise<Pbi>;
  /** バックログの順番を変える。優先順の数値は直接書かない */
  move(id: number, position: MovePosition): Promise<{ kind: 'moved' } | { kind: 'notFound' }>;
}

export interface WikiPageRepository {
  get(path: string): Promise<WikiPage | null>;
  /** 読んだときの版付きで保存する。新しいページ(版が無い)を既にあるパスに保存すると競合 */
  save(page: WikiPage): Promise<SaveResult<WikiPage>>;
}

export type DataSourceErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'throttled'
  | 'unavailable'
  | 'notImplemented'
  /** 接続設定が無い(DevOps 版) */
  | 'notConfigured'
  /** 接続設定のプロジェクトかチームが DevOps に無い */
  | 'targetNotFound';

/** リクエスト全体を続けられない失敗。HTTP のハンドラーの 1 か所で画面向けの応答に変える */
export class DataSourceError extends Error {
  constructor(
    readonly kind: DataSourceErrorKind,
    message: string,
    /** throttled のとき、次に呼んでよいまでの秒数 */
    readonly retryAfterSeconds?: number,
    /** ログに出す、失敗した呼び出しの状態コードと API の場所(例: 400 _apis/connectionData)。応答の本文とトークンは入れない */
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'DataSourceError';
  }
}
