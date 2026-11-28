import type { Pbi } from '../domain/work-item/pbi.js';
import type { Task } from '../domain/work-item/task.js';
import type { WikiPage } from '../domain/wiki/wiki-page.js';
import type { PbiDto, Person, SprintDto, TaskDto } from './types.js';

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
  /** そのスプリントのタスク(親の無いタスクも含む)と、その親の PBI */
  listSprintWorkItems(iterationPath: string): Promise<{ tasks: TaskDto[]; parents: PbiDto[] }>;
  /** 完了・取り下げを除いた PBI を優先順に、その子タスク、タスク置き場(親が無くルートにあるタスク) */
  listBacklog(): Promise<{ pbis: PbiDto[]; tasks: TaskDto[]; parkedTasks: TaskDto[] }>;
  /** 指定した時刻より後に変わった作業項目(同じ時刻は含めない) */
  listChangedSince(since: Date): Promise<{ tasks: TaskDto[]; pbis: PbiDto[] }>;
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

export type DataSourceErrorKind = 'unauthorized' | 'forbidden' | 'throttled' | 'unavailable' | 'notImplemented';

/** リクエスト全体を続けられない失敗。HTTP のハンドラーの 1 か所で画面向けの応答に変える */
export class DataSourceError extends Error {
  constructor(
    readonly kind: DataSourceErrorKind,
    message: string,
    /** throttled のとき、次に呼んでよいまでの秒数 */
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'DataSourceError';
  }
}
