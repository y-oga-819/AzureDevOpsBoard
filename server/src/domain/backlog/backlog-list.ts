import { sprintOrder } from '../sprint/sprint-navigation.js';
import { needsDecompose, tasksToPlan } from '../sprint/sprint-plan.js';
import { isOpenTeamTask } from '../work-item/parking.js';
import { pbiState } from '../work-item/pbi-rollup.js';
import type { PbiDto, PbiState, SprintDto, TaskDto, TaskState } from '../../ports/types.js';

/** 一覧のスプリントのバッジ。label は丸の中の文字、name は重ねたときと読み上げの名前 */
export interface SprintBadge {
  label: string;
  name: string;
  /** 計画するスプリントか(目立たせる) */
  isPlanning: boolean;
}

/** 展開した中のタスク。sprint はルートなら null */
export interface BacklogTask {
  id: number;
  title: string;
  state: TaskState;
  sprint: { name: string; isPlanning: boolean } | null;
}

/** 一覧の 1 行。状態はタスクから計算した値(取り下げた PBI は一覧に来ない) */
export interface BacklogRow {
  id: number;
  title: string;
  /** 優先順の順番。1 から */
  rank: number;
  state: Exclude<PbiState, 'removed'>;
  doneCount: number;
  totalCount: number;
  sprints: SprintBadge[];
  tasks: BacklogTask[];
  /** この PBI にタスクを足したときに入るスプリント。null ならスプリント未設定(計画 backlog-task-add) */
  newTaskSprint: { id: string; name: string } | null;
  /** 説明(なぜ・誰のため)と完了条件。右のペインの詳細に出す(計画 pbi-detail の D1) */
  description: string;
  acceptanceCriteria: string;
  /**
   * 計画のペインへ落としたときに入るもの(計画 plan-entry)。tasks は未完了でスプリント未設定の子タスクの件数、
   * decompose はタスク分解を作るか。PBI の詳細の「スプリント 13 に追加(未完了タスク 2件)」に出す
   */
  toPlan: { tasks: number; decompose: boolean };
}

export interface BacklogInput {
  /** 優先順に並んだ、未完了・未取り下げの PBI */
  pbis: readonly PbiDto[];
  /** その子タスク(タスクの順) */
  tasks: readonly TaskDto[];
  sprints: readonly SprintDto[];
  rootPath: string;
  /** 計画するスプリントの Iteration のパス。無ければ null */
  planningSprintPath: string | null;
}

/** バッジの文字。名前の末尾の数字、末尾が数字でなければ名前の全部(計画 backlog-list の Q4) */
export const badgeLabel = (name: string) => /(\d+)\s*$/.exec(name)?.[1] ?? name;

/** パスの最後の部分(チームのスプリントでない Iteration の表示) */
const lastSegment = (path: string) => path.split('\\').at(-1) ?? path;

/** バックログ画面の一覧(計画 backlog-list)。並びはポートが返した優先順のまま */
export function backlogList({ pbis, tasks, sprints, rootPath, planningSprintPath }: BacklogInput): BacklogRow[] {
  // スプリントの並び。日付の無いスプリントは後ろ(PBI のスプリントの計算と同じ)
  const dated = sprintOrder(sprints);
  const datedPaths = new Set(dated.map((s) => s.path));
  const ordered = [...dated, ...sprints.filter((s) => !datedPaths.has(s.path))];
  const byPath = new Map(ordered.map((s) => [s.path, s]));
  const isPlanning = (path: string) => path === planningSprintPath;
  const planning = planningSprintPath === null ? undefined : byPath.get(planningSprintPath);
  const sprintOf = taskSprint(sprints, rootPath, planningSprintPath);

  const byParent = new Map<number, TaskDto[]>();
  for (const task of tasks) {
    if (task.parentId === null) continue;
    byParent.set(task.parentId, [...(byParent.get(task.parentId) ?? []), task]);
  }

  return pbis.map((pbi, index) => {
    const children = byParent.get(pbi.id) ?? [];
    const used = new Set(children.map((t) => t.iterationPath));
    const state = pbiState({ current: pbi.state, tasks: children, sprints });
    return {
      id: pbi.id,
      title: pbi.title,
      rank: index + 1,
      // 一覧に来る PBI は取り下げていないので、計算した状態も取り下げにならない
      state: state === 'removed' ? 'new' : state,
      doneCount: children.filter((t) => t.state === 'done').length,
      totalCount: children.length,
      sprints: ordered
        .filter((s) => used.has(s.path))
        .map((s) => ({ label: badgeLabel(s.name), name: s.name, isPlanning: isPlanning(s.path) })),
      tasks: children.map((t) => ({ id: t.id, title: t.title, state: t.state, sprint: sprintOf(t.iterationPath) })),
      // 子タスク(完了とタスク分解を含む)が 1 件でも計画するスプリントにあれば、足すタスクもそこに入れる。バッジの青と同じ決まり(計画 backlog-task-add の D2)
      newTaskSprint: planning !== undefined && used.has(planning.path) ? { id: planning.id, name: planning.name } : null,
      description: pbi.description,
      acceptanceCriteria: pbi.acceptanceCriteria,
      // ドロップの処理(sprint-plan-service)と同じ決まりで数え、押したあとの結果と合わせる
      toPlan: { tasks: tasksToPlan(children, rootPath).length, decompose: needsDecompose(children) },
    };
  });
}

/** タスクのスプリントの表示。ルートなら null(「未設定」)、チームのスプリントでない Iteration はパスの最後の部分 */
function taskSprint(sprints: readonly SprintDto[], rootPath: string, planningSprintPath: string | null) {
  const byPath = new Map(sprints.map((s) => [s.path, s]));
  return (iterationPath: string): BacklogTask['sprint'] => {
    const sprint = byPath.get(iterationPath);
    if (sprint !== undefined) return { name: sprint.name, isPlanning: sprint.path === planningSprintPath };
    return iterationPath === rootPath ? null : { name: lastSegment(iterationPath), isPlanning: false };
  };
}

/** バックログ画面のチームタスク(親の PBI が無いタスク)の 1 行(計画 task-parking) */
export interface BacklogTeamTask {
  id: number;
  title: string;
  /** ルートなら null(「未設定」) */
  sprint: { name: string; isPlanning: boolean } | null;
}

/**
 * バックログ画面の下に出すチームタスク(計画 task-parking)。未完了のものだけを、ポートが返した順(タスクの順)のまま出す。
 * どのスプリントに入っているかを PBI のタスクと同じ形で出す(プロダクトバックログに無い作業がスプリントにあることを見えるようにする。2026-11-29 Yuki)
 */
export function teamTaskList({ tasks, sprints, rootPath, planningSprintPath }: Omit<BacklogInput, 'pbis'>): BacklogTeamTask[] {
  const sprintOf = taskSprint(sprints, rootPath, planningSprintPath);
  return tasks.filter((t) => isOpenTeamTask(t)).map((t) => ({ id: t.id, title: t.title, sprint: sprintOf(t.iterationPath) }));
}
