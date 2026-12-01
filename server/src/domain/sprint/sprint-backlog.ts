import type { PbiDto, Person, TaskDto, TaskState } from '../../ports/types.js';
import { isDecomposeTask } from '../work-item/decompose.js';
import { taskReadiness, type Readiness } from '../work-item/task-readiness.js';

export { DECOMPOSE_TAG, isDecomposeTask } from '../work-item/decompose.js';

export interface TaskCard {
  id: number;
  /** 読んだときの rev。画面は状態を変えるときに送り返すだけで、出さない(計画 task-state) */
  rev: number;
  title: string;
  state: TaskState;
  /** 担当者。担当が無ければ null */
  assignee: Person | null;
  /** 「タスク分解」のタスク(自動で作られたもの) */
  isDecompose: boolean;
  /** 着手可能か依存待ちか。未着手の実タスクでなければ null(計画 task-dependency) */
  readiness: Readiness;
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
  /** 依存の先の状態。スプリントのタスクに無い依存の先を読んだもの(計画 task-dependency の D1)。読めないものは無い */
  predecessorStates?: ReadonlyMap<number, TaskState>;
}

/** スプリントのタスクの依存の先のうち、スプリントのタスクに無いもの。スプリント画面はこれだけを読み足す(計画 task-dependency の D1) */
export function outsidePredecessorIds(tasks: readonly TaskDto[]): number[] {
  const inSprint = new Set(tasks.map((t) => t.id));
  return [...new Set(tasks.flatMap((t) => t.predecessorIds))].filter((id) => !inSprint.has(id));
}

/** スプリントバックログ(PBI ごとのレーン、チームタスクのレーン、完了した PBI、人) */
export function sprintBacklog({ tasks, parents, members, predecessorStates = new Map() }: SprintBacklogInput): SprintBacklog {
  const inSprint = new Map(tasks.map((t) => [t.id, t.state]));
  const stateOf = (id: number) => inSprint.get(id) ?? predecessorStates.get(id);
  const cardsOf = (list: readonly TaskDto[]) => cardsWith(list, stateOf);
  const byParent = new Map<number, TaskDto[]>();
  const teamTasks: TaskDto[] = [];
  for (const task of tasks) {
    if (task.parentId === null) {
      teamTasks.push(task);
      continue;
    }
    byParent.set(task.parentId, [...(byParent.get(task.parentId) ?? []), task]);
  }

  // 読めた親はバックログの順、読めなかった親はその後ろにタスクの順で並べる(計画の D7、SPRINT-BOARD-7)
  const titles = new Map(parents.map((p) => [p.id, p.title]));
  const parentIds = [...parents.map((p) => p.id).filter((id) => byParent.has(id)), ...[...byParent.keys()].filter((id) => !titles.has(id))];

  const lanes: PbiLane[] = [];
  const completedPbis: CompletedPbi[] = [];
  for (const id of parentIds) {
    const list = byParent.get(id) ?? [];
    const pbi = { id, title: titles.get(id) ?? null };
    const count = laneCount(list);
    // このスプリントのタスクが全部完了したら畳む(計画の D4)
    if (count.doneCount === count.totalCount) completedPbis.push({ ...pbi, doneCount: count.doneCount, totalCount: count.totalCount });
    else lanes.push({ pbi, ...count, ...cardsOf(list) });
  }

  return {
    lanes,
    teamLane: { ...laneCount(teamTasks), ...cardsOf(teamTasks) },
    completedPbis,
    people: peopleOf(tasks, members),
  };
}

function laneCount(list: readonly TaskDto[]): LaneCount {
  const doneCount = list.filter((t) => t.state === 'done').length;
  return { doneCount, totalCount: list.length, doneRatio: list.length === 0 ? 0 : doneCount / list.length };
}

function cardsWith(list: readonly TaskDto[], stateOf: (id: number) => TaskState | undefined): { tasks: TaskCard[]; columns: Columns } {
  const cards = list.map((t): TaskCard => ({
    id: t.id,
    rev: t.rev,
    title: t.title,
    state: t.state,
    assignee: t.assignedTo,
    isDecompose: isDecomposeTask(t),
    readiness: taskReadiness(t, stateOf),
  }));
  return {
    tasks: cards,
    columns: {
      todo: cards.filter((c) => c.state === 'todo'),
      inProgress: cards.filter((c) => c.state === 'inProgress'),
      done: cards.filter((c) => c.state === 'done'),
    },
  };
}

/** チームのメンバーの順に、メンバーでない担当者をタスクの順で後ろに足す */
function peopleOf(tasks: readonly TaskDto[], members: readonly Person[]): Person[] {
  const people = [...members];
  const known = new Set(members.map((m) => m.id));
  for (const { assignedTo } of tasks) {
    if (assignedTo === null || known.has(assignedTo.id)) continue;
    known.add(assignedTo.id);
    people.push(assignedTo);
  }
  return people;
}
