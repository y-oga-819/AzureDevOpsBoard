import { DECOMPOSE_TAG } from '../sprint/sprint-backlog.js';
import { sprintOrder } from '../sprint/sprint-navigation.js';
import type { PbiState, SprintDto, TaskFields } from '../../ports/types.js';

/** PBI の状態とスプリントの計算に要る、子タスクの項目 */
export type ChildTask = Pick<TaskFields, 'state' | 'iterationPath' | 'tags'>;

const isDecompose = (task: ChildTask) => task.tags.includes(DECOMPOSE_TAG);

/**
 * PBI の状態を子タスクから決める(データ設計書の「状態の決まり方」。計画 task-state)。上から順に当てはめる。
 * 1. 取り下げ済みなら取り下げ(人が決める状態なので変えない)
 * 2. タスク分解が未完了、または実タスクが 0 件なら新規
 * 3. 実タスクが全部完了なら完了
 * 4. 実タスクが 1 件でもスプリントに入っていれば(過去を含む)進行中
 * 5. それ以外は未着手
 * 「スプリントに入っている」は、Iteration のパスがチームのスプリントの一覧にあること(計画の D5)。
 */
export function pbiState(input: { current: PbiState; tasks: readonly ChildTask[]; sprints: readonly SprintDto[] }): PbiState {
  const { current, tasks, sprints } = input;
  if (current === 'removed') return 'removed';
  const real = tasks.filter((t) => !isDecompose(t));
  if (real.length === 0 || tasks.some((t) => isDecompose(t) && t.state !== 'done')) return 'new';
  if (real.every((t) => t.state === 'done')) return 'done';
  const sprintPaths = new Set(sprints.map((s) => s.path));
  if (real.some((t) => sprintPaths.has(t.iterationPath))) return 'committed';
  return 'approved';
}

/**
 * PBI のスプリントを子タスクから決める。タスク(タスク分解を含む)が入っているスプリントのうち、一番新しいもの。
 * 新しさは並び(sprint-navigation)の順。日付の無いスプリントは、日付のあるスプリントより後とみなす(計画の D6)。
 * どのタスクもスプリントに入っていなければルート。
 */
export function pbiIteration(input: { tasks: readonly ChildTask[]; sprints: readonly SprintDto[]; rootPath: string }): string {
  const { tasks, sprints, rootPath } = input;
  const dated = sprintOrder(sprints);
  const datedPaths = new Set(dated.map((s) => s.path));
  const ordered = [...dated, ...sprints.filter((s) => !datedPaths.has(s.path))];
  const used = new Set(tasks.map((t) => t.iterationPath));
  const newest = ordered.filter((s) => used.has(s.path)).at(-1);
  return newest?.path ?? rootPath;
}
