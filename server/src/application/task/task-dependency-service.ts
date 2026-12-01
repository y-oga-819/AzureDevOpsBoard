import { createsCycle } from '../../domain/work-item/task-dependency.js';
import { isDecomposeTask } from '../../domain/work-item/decompose.js';
import type { Task } from '../../domain/work-item/task.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import type { TaskDto, TaskState } from '../../ports/types.js';
import { saveField } from '../work-item/save-field.js';
import { liveTasks } from './live-tasks.js';

/** 依存するタスク 1 件の表示。題名と状態は読めなければ null(消された、取り下げた、タスクでない。計画 task-dependency の Q2) */
export type PredecessorView = { id: number; title: string | null; state: Exclude<TaskState, 'removed'> | null };

export type PredecessorChoicesView =
  { kind: 'found'; tasks: { id: number; title: string }[] } | { kind: 'notFound' } | { kind: 'notConfigured' };

export type ChangeDependencyResult =
  | { kind: 'saved'; task: { id: number; rev: number; predecessors: PredecessorView[] } }
  /** 足すと循環になる。何も保存していない */
  | { kind: 'cycle' }
  /** 足すタスクが無いか、取り下げてある */
  | { kind: 'predecessorNotFound' }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/** 循環をたどる段の上限。これより深い鎖は循環でないとみなし、最後は DevOps に任せる(計画 task-dependency の D3) */
const MAX_DEPTH = 50;

/** 依存の先を、番号の順に表示の形にする */
export async function predecessorViews(data: DataSource, ids: readonly number[]): Promise<PredecessorView[]> {
  if (ids.length === 0) return [];
  const found = new Map((await data.query.listTasks(ids)).map((t) => [t.id, t]));
  return ids.map((id) => {
    const task = found.get(id);
    return task === undefined || task.state === 'removed' ? { id, title: null, state: null } : { id, title: task.title, state: task.state };
  });
}

/** タスク詳細で依存するタスクを足す・外すユースケース(計画 task-dependency) */
export function createTaskDependencyService(data: DataSource, settings: SettingsStore) {
  const withSettings = async <T>(run: () => Promise<T>): Promise<T | { kind: 'notConfigured' }> => {
    if ((await settings.load()).kind !== 'saved') return { kind: 'notConfigured' };
    try {
      return await run();
    } catch (err) {
      if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
      throw err;
    }
  };

  /** start から依存の先をたどり、たどれたタスクの依存の先を返す。known は読み済みのタスク */
  const predecessorGraph = async (start: number, known: readonly TaskDto[]) => {
    const graph = new Map<number, readonly number[]>(known.map((t) => [t.id, t.predecessorIds]));
    let frontier = [start].filter((id) => !graph.has(id));
    for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
      if (frontier.length === 0) {
        const next = [...graph.values()].flat().filter((id) => !graph.has(id));
        if (next.length === 0) break;
        frontier = [...new Set(next)];
      }
      const read = await data.query.listTasks(frontier);
      for (const id of frontier) graph.set(id, read.find((t) => t.id === id)?.predecessorIds ?? []);
      frontier = [];
    }
    return graph;
  };

  const savedView = async (task: Task) => ({
    kind: 'saved' as const,
    task: { id: task.id, rev: task.rev, predecessors: await predecessorViews(data, task.fields.predecessorIds) },
  });

  return {
    /**
     * 候補は同じスプリントと同じストーリーの完了していないタスク。自分・依存済み・タスク分解・足すと循環になるもの(分かっている範囲)を除き、
     * 同じストーリーのものを先に、あとはタスクの順(計画 task-dependency の Q3)
     */
    getChoices: (id: number): Promise<PredecessorChoicesView> =>
      withSettings(async () => {
        const found = await data.query.getTask(id);
        if (found === null) return { kind: 'notFound' as const };
        const { task } = found;
        const [{ sprints }, siblings] = await Promise.all([
          data.query.listSprints(),
          task.parentId === null ? Promise.resolve([]) : data.query.listChildTasks(task.parentId),
        ]);
        const sprint = sprints.find((s) => s.path === task.iterationPath) ?? null;
        const sprintTasks = sprint === null ? [] : (await data.query.listSprintWorkItems(sprint.path)).tasks;
        const pool = [...siblings, ...sprintTasks.filter((t) => !siblings.some((s) => s.id === t.id))];
        const graph = new Map(pool.map((t) => [t.id, t.predecessorIds]));
        graph.set(task.id, task.predecessorIds);
        const tasks = pool
          .filter(
            (t) =>
              t.id !== task.id &&
              t.state !== 'done' &&
              t.state !== 'removed' &&
              !isDecomposeTask(t) &&
              !task.predecessorIds.includes(t.id) &&
              !createsCycle(task.id, t.id, graph),
          )
          .map((t) => ({ id: t.id, title: t.title }));
        return { kind: 'found' as const, tasks };
      }),

    addPredecessor: (id: number, predecessorId: number): Promise<ChangeDependencyResult> =>
      withSettings(async () => {
        if ((await liveTasks(data.tasks).get(id)) === null) return { kind: 'notFound' as const };
        const [target] = await data.query.listTasks([predecessorId]);
        if (target === undefined) return { kind: 'predecessorNotFound' as const };
        const self = await data.query.listTasks([id]);
        const graph = await predecessorGraph(predecessorId, [...self, target]);
        if (createsCycle(id, predecessorId, graph)) return { kind: 'cycle' as const };
        const outcome = await saveField(
          liveTasks(data.tasks),
          id,
          // 集合に足すだけなので、見た値と比べる競合は無い(計画 task-dependency の D2)
          (latest) => (latest.fields.predecessorIds.includes(predecessorId) ? 'unchanged' : 'apply'),
          (latest) => latest.dependOn(predecessorId),
        );
        if (outcome.kind === 'notFound') return outcome;
        return savedView(outcome.kind === 'saved' ? outcome.value : outcome.latest);
      }),

    removePredecessor: (id: number, predecessorId: number): Promise<ChangeDependencyResult> =>
      withSettings(async () => {
        const outcome = await saveField(
          liveTasks(data.tasks),
          id,
          (latest) => (latest.fields.predecessorIds.includes(predecessorId) ? 'apply' : 'unchanged'),
          (latest) => latest.removeDependency(predecessorId),
        );
        if (outcome.kind === 'notFound') return outcome;
        return savedView(outcome.kind === 'saved' ? outcome.value : outcome.latest);
      }),
  };
}
