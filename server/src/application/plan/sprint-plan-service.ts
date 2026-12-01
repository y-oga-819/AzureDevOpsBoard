import { DECOMPOSE_TAG } from '../../domain/sprint/sprint-backlog.js';
import {
  DECOMPOSE_TITLE,
  needsDecompose,
  planChange,
  plannableSprints,
  tasksToPlan,
  teamTaskDrop,
  type PlanChange,
  type TeamTaskDrop,
} from '../../domain/sprint/sprint-plan.js';
import type { Task } from '../../domain/work-item/task.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource, type SaveResult } from '../../ports/data-source.js';
import { writeBackParent } from '../task/parent-write-back.js';

/** まとめた保存の 1 件ずつの結果(計画 sprint-planning-tab の 3-2) */
export type PlanResultKind = 'saved' | 'notFound' | 'done' | 'otherSprint' | 'inProgress' | 'busy';

export type SaveChangesResult =
  { kind: 'done'; results: { id: number; kind: PlanResultKind }[] } | { kind: 'sprintNotFound' } | { kind: 'notConfigured' };

export type DropPbiResult =
  /** added は入れた件数、skipped は最新で確かめて入れられなかった件数 */
  | { kind: 'saved'; added: number; skipped: number }
  /** 実タスクが無かったので「タスク分解」を作って、このスプリントに入れた(計画 decompose-task) */
  | { kind: 'decomposed' }
  | { kind: 'parentNotFound' }
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

export type DropTeamTaskResult =
  | { kind: 'saved' }
  | { kind: 'notFound' }
  | { kind: 'notTeamTask' }
  | { kind: 'otherSprint'; sprintName: string }
  | { kind: 'busy' }
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

/** まとめた保存の 1 件の結果。チェックの保存の決まり(planChange)は notTeamTask を返さない */
const resultKind = (outcome: Outcome | undefined): PlanResultKind =>
  outcome === undefined ? 'busy' : outcome.kind === 'notTeamTask' ? 'notFound' : outcome.kind;

/** 保存の直前に他の更新が入ったとき、読み直して決まりを当て直す回数(計画の D16) */
const SAVE_ATTEMPTS = 2;

/** 1 件ずつの保存を同時に送る数(ADR-0022、計画 devops-plan-save の D4) */
const SAVE_CONCURRENCY = 4;

type Decide = (latest: Task | null) => PlanChange | TeamTaskDrop;
type Outcome = { kind: 'saved'; task: Task | null } | { kind: Exclude<(PlanChange | TeamTaskDrop)['kind'], 'move' | 'unchanged'> | 'busy' };

/**
 * 計画のペインのユースケース(計画 sprint-planning-tab)。動かすのはタスクの Iteration Path だけで、
 * どれも保存の直前に読んだ最新のタスクに決まり(domain/sprint/sprint-plan.ts)を当てる。動かしたタスクの親の PBI は書き戻す
 */
export function createSprintPlanService(data: DataSource, settings: SettingsStore, today: () => string, log: (line: string) => void) {
  const configured = async () => (await settings.load()).kind === 'saved';

  /**
   * 同じ PBI のドロップを 1 件ずつ順に行うための、PBI ごとの最後のドロップ(計画 decompose-task の D7)。
   * 続けて落とした 2 件目は 1 件目が作ったタスク分解を読むので、タスク分解を 2 件作らない
   */
  const pbiDrops = new Map<number, Promise<unknown>>();
  const oneAtATime = <R>(pbiId: number, run: () => Promise<R>): Promise<R> => {
    const previous = pbiDrops.get(pbiId) ?? Promise.resolve();
    const current = previous.then(run, run);
    const settled = current.catch(() => undefined);
    pbiDrops.set(pbiId, settled);
    void settled.then(() => {
      if (pbiDrops.get(pbiId) === settled) pbiDrops.delete(pbiId);
    });
    return current;
  };

  /** 選べるスプリントから id で探す。受け取った id は一覧と照らし、見つけたスプリントのパスだけを使う(計画 sprint-navigation の D9) */
  const findSprint = async (sprintId: string) => {
    const { sprints, rootPath } = await data.query.listSprints();
    const found = plannableSprints(sprints, today()).find((p) => p.sprint.id === sprintId);
    return found === undefined ? null : { sprint: found.sprint, sprints, rootPath };
  };

  /**
   * タスクを 1 件ずつ、同時に SAVE_CONCURRENCY 件まで並べて保存する(ADR-0022)。
   * 続けられない失敗(throw)が起きたら新しくは送らず、送っている分の結果を待って、結果と最初の失敗を返す(計画 devops-plan-save の D3)
   */
  const saveEach = async (tasks: readonly Task[]) => {
    const results: (SaveResult<Task> | undefined)[] = [];
    const state: { failure: { error: unknown } | null; next: number } = { failure: null, next: 0 };
    const worker = async () => {
      while (state.failure === null && state.next < tasks.length) {
        const i = state.next++;
        try {
          results[i] = await data.tasks.save(tasks[i] as Task);
        } catch (error) {
          state.failure ??= { error };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(SAVE_CONCURRENCY, tasks.length) }, worker));
    return { results, failure: state.failure };
  };

  /**
   * id ごとに最新を読み、decide が move を返したものを保存する。競合した分だけ読み直して decide からやり直す。
   * 結果は ids の順に返す。保存できたタスクは task を持つ(何も変えなかったときは null)。
   * 保存の後に after(親の PBI の書き戻し)を呼ぶ。途中で続けられない失敗が起きても、保存できたタスクがあれば after を呼んでから最初の失敗を投げ直す(D3)
   */
  const saveLatest = async (
    ids: readonly number[],
    decide: (id: number) => Decide,
    after: (outcomes: Map<number, Outcome>) => Promise<void>,
  ): Promise<Map<number, Outcome>> => {
    const outcomes = new Map<number, Outcome>();
    let pending = [...ids];
    let failure: { error: unknown } | null = null;
    for (let attempt = 0; attempt < SAVE_ATTEMPTS && pending.length > 0 && failure === null; attempt++) {
      const latest = await Promise.all(pending.map((id) => data.tasks.get(id)));
      const toSave: Task[] = [];
      pending.forEach((id, i) => {
        const task = latest[i] ?? null;
        const change = decide(id)(task);
        if (change.kind === 'move' && task !== null) toSave.push(task.moveToIteration(change.iterationPath));
        else if (change.kind === 'unchanged') outcomes.set(id, { kind: 'saved', task: null });
        else if (change.kind !== 'move') outcomes.set(id, { kind: change.kind });
      });
      const saved = await saveEach(toSave);
      failure = saved.failure;
      pending = [];
      toSave.forEach((task, i) => {
        const result = saved.results[i];
        if (result?.kind === 'saved') outcomes.set(task.id, { kind: 'saved', task: result.value });
        else if (result?.kind === 'notFound') outcomes.set(task.id, { kind: 'notFound' });
        else if (result?.kind === 'conflict') pending.push(task.id);
      });
    }
    if (failure !== null) {
      const anySaved = [...outcomes.values()].some((o) => o.kind === 'saved' && o.task !== null);
      // 書き戻しも失敗したら、最初の失敗を返す
      if (anySaved) await after(outcomes).catch(() => undefined);
      throw failure.error;
    }
    for (const id of pending) outcomes.set(id, { kind: 'busy' });
    await after(outcomes);
    return outcomes;
  };

  /** 動かしたタスクの親の PBI を、重ねずに 1 回ずつ書き戻す */
  const writeBackParents = async (outcomes: Map<number, Outcome>) => {
    const parents = new Set<number>();
    for (const outcome of outcomes.values()) {
      if (outcome.kind === 'saved' && outcome.task?.fields.parentId != null) parents.add(outcome.task.fields.parentId);
    }
    for (const parentId of parents) await writeBackParent(data, parentId, log);
  };

  /** 読んでいる途中で接続設定が消された(DevOps 版は要求のたびに接続設定を読む) */
  const guard = async <R>(run: () => Promise<R>): Promise<R | { kind: 'notConfigured' }> => {
    if (!(await configured())) return { kind: 'notConfigured' };
    try {
      return await run();
    } catch (err) {
      if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
      throw err;
    }
  };

  return {
    /** チェックの変更をまとめて保存する。planned はスプリントに入れるか */
    saveChanges: (sprintId: string, changes: readonly { id: number; planned: boolean }[]): Promise<SaveChangesResult> =>
      guard(async () => {
        const found = await findSprint(sprintId);
        if (found === null) return { kind: 'sprintNotFound' as const };
        const planned = new Map(changes.map((c) => [c.id, c.planned]));
        const outcomes = await saveLatest(
          changes.map((c) => c.id),
          (id) => (latest) => planChange(latest?.fields ?? null, planned.get(id) ?? false, found.sprint.path, found.rootPath),
          writeBackParents,
        );
        return { kind: 'done' as const, results: changes.map((c) => ({ id: c.id, kind: resultKind(outcomes.get(c.id)) })) };
      }),

    /** PBI を計画に落とす。未完了でスプリント未設定の子タスクを全部入れる */
    dropPbi: (sprintId: string, pbiId: number): Promise<DropPbiResult> =>
      guard(() =>
        oneAtATime(pbiId, async () => {
          const found = await findSprint(sprintId);
          if (found === null) return { kind: 'sprintNotFound' as const };
          const pbi = await data.pbis.get(pbiId);
          if (pbi === null || pbi.fields.state === 'done' || pbi.fields.state === 'removed') return { kind: 'parentNotFound' as const };
          const children = await data.query.listChildTasks(pbiId);
          if (needsDecompose(children)) {
            // 実タスクが無いので、分解の作業を作ってこのスプリントに入れる(計画 decompose-task)
            await data.tasks.create({ title: DECOMPOSE_TITLE, parentId: pbiId, iterationPath: found.sprint.path, tags: [DECOMPOSE_TAG] });
            await writeBackParent(data, pbiId, log);
            return { kind: 'decomposed' as const };
          }
          const ids = tasksToPlan(children, found.rootPath).map((t) => t.id);
          if (ids.length === 0) return { kind: 'saved' as const, added: 0, skipped: 0 };
          const outcomes = await saveLatest(
            ids,
            () => (latest) => {
              // 読んでから保存までに他の人が PBI から外したタスクは入れない
              if (latest !== null && latest.fields.parentId !== pbiId) return { kind: 'otherSprint' };
              return planChange(latest?.fields ?? null, true, found.sprint.path, found.rootPath);
            },
            () => writeBackParent(data, pbiId, log),
          );
          const added = [...outcomes.values()].filter((o) => o.kind === 'saved' && o.task !== null).length;
          return { kind: 'saved' as const, added, skipped: ids.length - added };
        }),
      ),

    /** チームタスクを計画に落とす。親の無いまま、スプリント未設定ならそのスプリントに入れる */
    dropTeamTask: (sprintId: string, taskId: number): Promise<DropTeamTaskResult> =>
      guard(async () => {
        const found = await findSprint(sprintId);
        if (found === null) return { kind: 'sprintNotFound' as const };
        let otherSprintPath: string | null = null;
        // チームタスクには親が無いので、書き戻す PBI は無い
        const outcomes = await saveLatest(
          [taskId],
          () => (latest) => {
            const drop = teamTaskDrop(latest?.fields ?? null, found.sprint.path, found.rootPath);
            if (drop.kind === 'otherSprint') otherSprintPath = latest?.fields.iterationPath ?? null;
            return drop;
          },
          async () => {},
        );
        const outcome = outcomes.get(taskId);
        switch (outcome?.kind) {
          case 'saved':
            return { kind: 'saved' as const };
          case 'otherSprint': {
            const path = otherSprintPath ?? '';
            const sprintName = found.sprints.find((s) => s.path === path)?.name ?? path.split('\\').at(-1) ?? path;
            return { kind: 'otherSprint' as const, sprintName };
          }
          case 'notTeamTask':
            return { kind: 'notTeamTask' as const };
          case 'busy':
            return { kind: 'busy' as const };
          default:
            return { kind: 'notFound' as const };
        }
      }),
  };
}
