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
  /** 説明(なぜ・誰のため)と完了条件。右のペインの詳細に出す(計画 pbi-detail) */
  description: string;
  acceptanceCriteria: string;
}

/** バックログの一覧の読み取りのキー。右のペインの PBI の詳細もここから出す(計画 pbi-detail の D1) */
export const BACKLOG_QUERY = ['backlog'] as const;

/** タスク置き場のタスク(親の PBI が無く、スプリントにも入っていない、未完了のタスク。計画 task-parking) */
export interface ParkedTask {
  id: number;
  title: string;
}

export type Backlog = { kind: 'found'; pbis: BacklogRow[]; parked: ParkedTask[] } | { kind: 'notConfigured' };

/** バックログの一覧を読む。失敗したら、理由を持った ApiFailure を throw する */
export async function fetchBacklog(): Promise<Backlog> {
  let response: Response;
  try {
    response = await fetch('/api/backlog', { credentials: 'same-origin' });
  } catch {
    throw new ApiFailure({ kind: 'failed' });
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiFailure(failureOf(response.status, body));
  return body as Backlog;
}
