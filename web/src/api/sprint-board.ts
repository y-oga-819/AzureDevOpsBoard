import type { SprintNotes } from './sprint-notes';
import { ApiFailure, failureOf } from './connection';

/**
 * スプリント画面が呼ぶサーバーの API(GET /api/sprint-board)の応答の形。
 * 件数、割合、どのレーンに入れるかはサーバーが計算して返す。画面はこれを出すだけにする(計画 sprint-board)。
 */

export type Person = { id: string; displayName: string };
export type TaskState = 'todo' | 'inProgress' | 'done';

export interface TaskCard {
  id: number;
  /** 読んだときの rev。状態を変えるときに送り返すだけで、画面には出さない */
  rev: number;
  title: string;
  state: TaskState;
  assignee: Person | null;
  /** 「タスク分解」のタスク(自動で作られたもの) */
  isDecompose: boolean;
  /** 着手可能か、依存待ち(on は終わっていない依存の先の番号)。未着手の実タスクでなければ null。サーバーが決める(計画 task-dependency) */
  readiness: { kind: 'ready' } | { kind: 'waiting'; on: number[] } | null;
}

export interface Columns {
  todo: TaskCard[];
  inProgress: TaskCard[];
  done: TaskCard[];
}

export interface LaneCount {
  doneCount: number;
  totalCount: number;
  doneRatio: number;
}

export interface PbiLane extends LaneCount {
  /** title は読めなかったとき null(番号だけを出す) */
  pbi: { id: number; title: string | null };
  /** リストに出す、タスクの順のタスク */
  tasks: TaskCard[];
  /** カンバンに出す、状態ごとの列 */
  columns: Columns;
}

export interface TeamLane extends LaneCount {
  tasks: TaskCard[];
  columns: Columns;
}

export interface CompletedPbi {
  id: number;
  title: string | null;
  doneCount: number;
  totalCount: number;
}

export interface ProgressBar {
  done: number;
  total: number;
  /** 目盛りの最大に対する完了の幅(0〜1) */
  doneRatio: number;
  /** 目盛りの最大に対する全体の幅(0〜1) */
  totalRatio: number;
}

/** 前後のスプリントの指し先(計画 sprint-navigation) */
export interface SprintRef {
  id: string;
}

/** 次に計画するスプリント(今日より後に始まる最初のスプリント)。id はバックログ画面へ渡すだけで、画面には出さない(計画 plan-entry) */
export type PlanNext = { id: string; name: string } | null;

/** 空の状態の案内に使うスプリント */
export interface SprintSummary {
  name: string;
  startDate: string;
  finishDate: string;
}

/** 今日を含むスプリントが無い理由。どれに当たるかはサーバーが決める(計画 sprint-empty-state) */
export type NoCurrentSprintReason =
  | { kind: 'noSprints' }
  | { kind: 'notStarted'; next: SprintSummary }
  | { kind: 'between'; next: SprintSummary }
  | { kind: 'undated'; sprint: { name: string } }
  | { kind: 'ended'; last: SprintSummary };

export type SprintBoard =
  | {
      kind: 'found';
      sprint: { id: string; name: string; startDate: string; finishDate: string; businessDays: { elapsed: number; total: number } };
      /** メモを読めない接続(DevOps 版は準備中)なら null */
      notes: SprintNotes | null;
      progress: { planned: ProgressBar; unplanned: ProgressBar; todayRatio: number | null };
      people: Person[];
      lanes: PbiLane[];
      teamLane: TeamLane;
      completedPbis: CompletedPbi[];
      /** 前後のスプリント。画面は id をサーバーに送り返すだけで、画面には出さない */
      previous: SprintRef | null;
      next: SprintRef | null;
      /** 今日のスプリントか。違えば「今日のスプリントへ」を出す */
      isCurrent: boolean;
      planNext: PlanNext;
      /** 締めたかと「スプリントを締める」を出すか。締めるを使えない接続(DevOps 版は準備中)なら null(計画 sprint-close) */
      close: { closed: boolean; canClose: boolean } | null;
      /** 見ているスプリントの DevOps のタスクボード。null なら「DevOpsで開く ↗」を出さない(計画 devops-links) */
      devOpsUrl: string | null;
    }
  /** 今日を含むスプリントが無い。today はサーバーが使った今日(YYYY-MM-DD) */
  | {
      kind: 'noCurrentSprint';
      today: string;
      reason: NoCurrentSprintReason;
      previous: SprintRef | null;
      next: SprintRef | null;
      planNext: PlanNext;
      /** 空の状態から開く DevOps の画面。sprint は次のスプリント、teamSettings はチームの設定。null なら出さない(計画 devops-links の D3) */
      devOps: { kind: 'sprint' | 'teamSettings'; url: string } | null;
    }
  /** 見ていたスプリントが見つからない(DevOps で消されたか、日付が外された) */
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

/** スプリント画面の中身を読む。sprintId が無ければ今日のスプリント。失敗したら、理由を持った ApiFailure を throw する */
export async function fetchSprintBoard(sprintId?: string): Promise<SprintBoard> {
  let response: Response;
  const path = sprintId === undefined ? '/api/sprint-board' : `/api/sprint-board?sprint=${encodeURIComponent(sprintId)}`;
  try {
    response = await fetch(path, { credentials: 'same-origin' });
  } catch {
    throw new ApiFailure({ kind: 'failed' });
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiFailure(failureOf(response.status, body));
  return body as SprintBoard;
}
