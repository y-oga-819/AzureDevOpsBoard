import { ApiFailure, failureOf } from './connection';
import type { TaskState } from './sprint-board';

/**
 * バックログ画面が呼ぶサーバーの API(GET /api/backlog)の応答の形。
 * 状態、件数、バッジ、計画するスプリントかはサーバーが決めて返す。画面はこれを出すだけにする(計画 backlog-list)。
 */

/** タスクから計算した PBI の状態。新規・未着手・進行中・完了 */
export type BacklogState = 'new' | 'approved' | 'committed' | 'done';

export interface SprintBadge {
  /** 丸の中の文字 */
  label: string;
  /** スプリントの名前(重ねたときと読み上げ) */
  name: string;
  isPlanning: boolean;
}

export interface BacklogTask {
  id: number;
  title: string;
  state: TaskState;
  /** ルートなら null(「未設定」) */
  sprint: { name: string; isPlanning: boolean } | null;
}

export interface BacklogRow {
  id: number;
  title: string;
  rank: number;
  state: BacklogState;
  doneCount: number;
  totalCount: number;
  sprints: SprintBadge[];
  tasks: BacklogTask[];
  /** タスクを足したときに入るスプリント。null ならスプリント未設定。id は作る API に送り返すだけで、画面には出さない */
  newTaskSprint: { id: string; name: string } | null;
  /** DevOps の作業項目の画面。null なら「DevOpsで開く ↗」を出さない(計画 devops-links の D4) */
  devOpsUrl: string | null;
  /** 説明(なぜ・誰のため)と完了条件。右のペインの詳細に出す(計画 pbi-detail) */
  description: string;
  acceptanceCriteria: string;
  /** 計画のペインへ落としたときに入るもの。tasks は入るタスクの件数、decompose はタスク分解を作るか(サーバーが決める。計画 plan-entry) */
  toPlan: { tasks: number; decompose: boolean };
}

/** バックログの一覧の読み取りのキー。右のペインの PBI の詳細もここから出す(計画 pbi-detail の D1) */
export const BACKLOG_QUERY = ['backlog'] as const;

/** チームタスク(親の PBI が無い、未完了のタスク。スプリントに入っているものも含む。計画 task-parking) */
export interface TeamTask {
  id: number;
  title: string;
  /** ルートなら null(「未設定」) */
  sprint: { name: string; isPlanning: boolean } | null;
}

/** 計画のペインのタスクの行(計画 sprint-planning-tab)。planned はスプリントに入っているか、locked はチェックできない理由(null ならチェックできる) */
export interface PlanTask {
  id: number;
  title: string;
  planned: boolean;
  locked: string | null;
  /** 「タスク分解」のタスク(自動で作られたもの)。印「自動生成」を出す */
  isDecompose: boolean;
}

export interface PlanCard {
  pbi: { id: number; title: string };
  tasks: PlanTask[];
  doneCount: number;
  /** 未完了のタスクが全部タスク分解で、完了したタスクも無い。説明を「タスクがないため…」にする */
  decomposeOnly: boolean;
}

/** 計画のペインで選べるスプリント。id はサーバーに送り返すだけで、画面には出さない */
export interface PlanSprint {
  id: string;
  name: string;
  startDate: string;
  finishDate: string;
  timing: 'current' | 'next' | 'later';
}

/** 計画のペイン。selected が null なら選べるスプリントが無い */
export interface Plan {
  sprints: PlanSprint[];
  selected: { id: string; name: string } | null;
  cards: PlanCard[];
  teamTasks: PlanTask[];
  /** 前のスプリントが終わっていて、未完了のタスクが残っていれば、その名前と件数 */
  previous: {
    name: string;
    openCount: number;
  } | null; /** 選んだスプリントのゴール(メモ用のタスク)。無ければ ''。メモを読めない接続(DevOps 版は準備中)なら null(計画 sprint-goal、sprint-notes) */
  goal: string | null;
}

/** epic は一覧を絞っている Epic(選んでいなければ null。計画 epic-select) */
export type Backlog =
  | { kind: 'found'; pbis: BacklogRow[]; teamTasks: TeamTask[]; plan: Plan; epic: { id: number; name: string } | null }
  | { kind: 'notConfigured' };

/** 計画のペインで選んだスプリントごとの、一覧の読み取りのキー。null は既定(サーバーが決める計画するスプリント) */
export const backlogQueryKey = (sprintId: string | null) => [...BACKLOG_QUERY, sprintId ?? 'default'] as const;

/** バックログの一覧を読む。sprintId は計画のペインで選んだスプリント。失敗したら、理由を持った ApiFailure を throw する */
export async function fetchBacklog(sprintId: string | null = null): Promise<Backlog> {
  let response: Response;
  try {
    const path = sprintId === null ? '/api/backlog' : `/api/backlog?sprint=${encodeURIComponent(sprintId)}`;
    response = await fetch(path, { credentials: 'same-origin' });
  } catch {
    throw new ApiFailure({ kind: 'failed' });
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiFailure(failureOf(response.status, body));
  return body as Backlog;
}
