import type { TaskState } from '../../ports/types.js';
import { isDecomposeTask } from './decompose.js';

/**
 * 未着手のタスクに出す「着手可能」と「依存待ち」(計画 task-dependency)。状態ではなく、依存の先の状態から決める表示。
 * waiting の on は終わっていない依存の先の番号を、依存の順に並べたもの。未着手の実タスクでなければ null
 */
export type Readiness = { kind: 'ready' } | { kind: 'waiting'; on: number[] } | null;

/**
 * stateOf は依存の先の状態。読めないもの(消された、タスクでない)は undefined。
 * 取り下げたか読めない依存の先は、もう終わらないので待たない(計画 task-dependency の Q2)
 */
export function taskReadiness(
  task: { state: TaskState; predecessorIds: readonly number[]; tags: readonly string[] },
  stateOf: (id: number) => TaskState | undefined,
): Readiness {
  if (task.state !== 'todo' || isDecomposeTask(task)) return null;
  const on = task.predecessorIds.filter((id) => {
    const state = stateOf(id);
    return state === 'todo' || state === 'inProgress';
  });
  return on.length === 0 ? { kind: 'ready' } : { kind: 'waiting', on };
}
