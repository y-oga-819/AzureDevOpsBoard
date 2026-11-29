import { isOpenTeamTask } from '../work-item/parking.js';
import { isDecomposeTask } from './sprint-backlog.js';
import type { SprintDto, TaskFields } from '../../ports/types.js';
import { sprintOrder } from './sprint-navigation.js';
import type { DatedSprint } from './sprint-situation.js';

/**
 * バックログ画面の計画のペインの決まり(計画 sprint-planning-tab)。
 * 計画に入れる・外すのはタスクの Iteration Path だけ。PBI の Iteration は子タスクから書き戻す(pbi-rollup)。
 */

type Place = Pick<TaskFields, 'state' | 'iterationPath'>;
const isOpen = (task: Pick<TaskFields, 'state'>) => task.state === 'todo' || task.state === 'inProgress';

export type PlanChange =
  /** この Iteration に移す */
  | { kind: 'move'; iterationPath: string }
  /** もうそうなっている(何も保存しない) */
  | { kind: 'unchanged' }
  /** 別のスプリントに入っている(動かさない。計画の D2) */
  | { kind: 'otherSprint' }
  /** 完了している(終わったスプリントのまま) */
  | { kind: 'done' }
  /** 進行中なので外さない(計画の D17) */
  | { kind: 'inProgress' }
  /** 無いか、取り下げてある */
  | { kind: 'notFound' };

/**
 * チェックの付け外しで、最新のタスクをどうするか(計画の 3-2 のチェックの保存の表)。
 * 入れるのはスプリント未設定(ルート)のタスクだけ、外すのはそのスプリントの未着手のタスクだけ。親とタグ(タスク分解)は見ない
 */
export function planChange(latest: Place | null, planned: boolean, sprintPath: string, rootPath: string): PlanChange {
  if (latest === null || latest.state === 'removed') return { kind: 'notFound' };
  if (latest.state === 'done') return { kind: 'done' };
  const here = planned ? sprintPath : rootPath;
  const from = planned ? rootPath : sprintPath;
  if (latest.iterationPath === here) return { kind: 'unchanged' };
  if (latest.iterationPath === from) {
    if (!planned && latest.state === 'inProgress') return { kind: 'inProgress' };
    return { kind: 'move', iterationPath: here };
  }
  return { kind: 'otherSprint' };
}

/** PBI を計画のペインに落としたときに入れる子タスク。未完了でスプリント未設定のもの(並びはそのまま) */
export function tasksToPlan<T extends Place & { id: number }>(children: readonly T[], rootPath: string): T[] {
  return children.filter((t) => isOpen(t) && t.iterationPath === rootPath);
}

/** 自動で作る「タスク分解」のタイトル(計画 decompose-task の D1) */
export const DECOMPOSE_TITLE = 'タスク分解';

/**
 * PBI を計画のペインに落としたとき、「タスク分解」を作るか(計画 decompose-task の 3-2)。
 * 実タスク(タスク分解以外)が無く、未完了のタスク分解も無いときだけ作る。完了したタスク分解だけなら、まだ分解が要るので作る。
 * children は取り下げを除いた子タスク(listChildTasks)
 */
export function needsDecompose(children: readonly Pick<TaskFields, 'state' | 'tags'>[]): boolean {
  return children.every((t) => t.state === 'removed' || (isDecomposeTask(t) && t.state === 'done'));
}

export type TeamTaskDrop = PlanChange | { kind: 'notTeamTask' };

/** チームタスクを計画のペインに落としたときにどうするか。未完了のチームタスクでなければ受けない(計画の D3) */
export function teamTaskDrop(latest: (Place & Pick<TaskFields, 'parentId'>) | null, sprintPath: string, rootPath: string): TeamTaskDrop {
  if (latest === null || latest.state === 'removed') return { kind: 'notFound' };
  if (!isOpenTeamTask(latest)) return { kind: 'notTeamTask' };
  return planChange(latest, true, sprintPath, rootPath);
}

export type PlanTiming = 'current' | 'next' | 'later';

/**
 * 計画のペインで選べるスプリント(計画の D5)。日付のあるスプリントのうち、今日より前に終わっていないものを並びの順に。
 * 今日を含むものは current、今日より後に始まるものの最初は next、それより後は later。today は YYYY-MM-DD
 */
export function plannableSprints(sprints: readonly SprintDto[], today: string): { sprint: DatedSprint; timing: PlanTiming }[] {
  let nextGiven = false;
  return sprintOrder(sprints)
    .filter((s) => s.finishDate >= today)
    .map((sprint) => {
      if (sprint.startDate <= today) return { sprint, timing: 'current' as const };
      const timing = nextGiven ? ('later' as const) : ('next' as const);
      nextGiven = true;
      return { sprint, timing };
    });
}

/**
 * 計画のペインのタスクの行。planned はこのスプリントに入っているか(チェックの初めの値)。
 * locked はチェックできない理由(別のスプリントならその名前、進行中なら「進行中」)。null ならチェックできる
 */
export interface PlanTask {
  id: number;
  title: string;
  planned: boolean;
  locked: string | null;
  /** 「タスク分解」のタスク(自動で作られたもの) */
  isDecompose: boolean;
}

/** 進行中のタスクの、チェックできない理由 */
export const IN_PROGRESS_LOCK = '進行中';

export interface PlanCard {
  pbi: { id: number; title: string };
  tasks: PlanTask[];
  /** このカードの PBI の完了したタスクの件数(行には出さない) */
  doneCount: number;
  /** 未完了のタスクが全部タスク分解で、完了したタスクも無い(説明を「タスクがないため…」にする。計画 decompose-task の D5) */
  decomposeOnly: boolean;
}

type PlanSourceTask = Place & Pick<TaskFields, 'title' | 'parentId' | 'tags'> & { id: number };

const lastSegment = (path: string) => path.split('\\').at(-1) ?? path;

/**
 * 選んだスプリントの PBI のカードとチームタスクのカード(計画の 3-2 のカードの表)。
 * カードはそのスプリントにタスク(完了を含む)がある PBI だけを、渡された PBI の順(バックログの優先順)に。
 * 行は未完了のタスクだけ。チームタスクは、そのスプリントの未完了のものだけ
 */
export function planCards(input: {
  pbis: readonly { id: number; title: string }[];
  tasks: readonly PlanSourceTask[];
  teamTasks: readonly PlanSourceTask[];
  sprints: readonly SprintDto[];
  rootPath: string;
  sprintPath: string;
}): { cards: PlanCard[]; teamTasks: PlanTask[] } {
  const { pbis, tasks, teamTasks, sprints, rootPath, sprintPath } = input;
  const names = new Map(sprints.map((s) => [s.path, s.name]));
  const row = (t: PlanSourceTask): PlanTask => {
    const planned = t.iterationPath === sprintPath;
    let locked: string | null = null;
    if (!planned && t.iterationPath !== rootPath) locked = names.get(t.iterationPath) ?? lastSegment(t.iterationPath);
    else if (planned && t.state === 'inProgress') locked = IN_PROGRESS_LOCK;
    return { id: t.id, title: t.title, planned, locked, isDecompose: isDecomposeTask(t) };
  };
  const cards = pbis.flatMap((pbi) => {
    const children = tasks.filter((t) => t.parentId === pbi.id && t.state !== 'removed');
    if (!children.some((t) => t.iterationPath === sprintPath)) return [];
    const open = children.filter(isOpen);
    const doneCount = children.filter((t) => t.state === 'done').length;
    return [
      {
        pbi: { id: pbi.id, title: pbi.title },
        tasks: open.map(row),
        doneCount,
        decomposeOnly: open.length > 0 && doneCount === 0 && open.every(isDecomposeTask),
      },
    ];
  });
  return {
    cards,
    teamTasks: teamTasks.filter((t) => isOpenTeamTask(t) && t.iterationPath === sprintPath).map(row),
  };
}

/**
 * 選んだスプリントの直前(並びの順)のスプリントに残っている未完了のタスク(計画の D4)。
 * 直前が無いか、まだ終わっていない(終了日が今日以降)か、未完了が 0 件なら null。today は YYYY-MM-DD
 */
export function previousLeftover(
  sprints: readonly SprintDto[],
  sprintPath: string,
  tasks: readonly Place[],
  today: string,
): { name: string; openCount: number } | null {
  const order = sprintOrder(sprints);
  const index = order.findIndex((s) => s.path === sprintPath);
  const previous = index > 0 ? order[index - 1] : undefined;
  if (previous === undefined || previous.finishDate >= today) return null;
  const openCount = tasks.filter((t) => isOpen(t) && t.iterationPath === previous.path).length;
  return openCount === 0 ? null : { name: previous.name, openCount };
}
