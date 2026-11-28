import type { PbiDto, Person, TaskDto, TaskState } from '../../ports/types.js';

/** 「タスク分解」のタスクに付けるタグ(データの置き場所) */
export const DECOMPOSE_TAG = 'app-decompose';

export interface TaskCard {
  id: number;
  title: string;
  state: TaskState;
  /** 担当者。担当が無ければ null */
  assignee: Person | null;
  /** 「タスク分解」のタスク(自動で作られたもの) */
  isDecompose: boolean;
}

export interface Columns {
  todo: TaskCard[];
  inProgress: TaskCard[];
  done: TaskCard[];
}

export interface LaneCount {
  /** このスプリントの完了したタスクの数 */
  doneCount: number;
  totalCount: number;
  /** doneCount / totalCount。0〜1 */
  doneRatio: number;
}

export interface PbiLane extends LaneCount {
  /** 親の PBI。title は読めなかったとき null(番号だけを出す) */
  pbi: { id: number; title: string | null };
  /** リストで出すための、タスクの順のままのタスク */
  tasks: TaskCard[];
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

export interface SprintBacklog {
  lanes: PbiLane[];
  teamLane: TeamLane;
  /** このスプリントのタスクが全部完了した PBI(計画の D4)。カンバンでは畳む */
  completedPbis: CompletedPbi[];
  /** 人で絞り込むチップに出す人。チームのメンバーの順、メンバーでない担当者は後ろ */
  people: Person[];
}

export interface SprintBacklogInput {
  /** タスクの順に並んだ、スプリントのタスク */
  tasks: readonly TaskDto[];
  /** バックログの順に並んだ、親の PBI */
  parents: readonly PbiDto[];
  members: readonly Person[];
}

/** スプリントバックログ(PBI ごとのレーン、チームタスクのレーン、完了した PBI、人) */
export function sprintBacklog(input: SprintBacklogInput): SprintBacklog {
  void input;
  throw new Error('未実装');
}
