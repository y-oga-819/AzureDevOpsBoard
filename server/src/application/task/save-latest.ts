import type { Task } from '../../domain/work-item/task.js';
import type { DataSource, SaveResult } from '../../ports/data-source.js';

/** 保存の直前に他の更新が入ったとき、読み直して決まりを当て直す回数(計画 sprint-planning-tab の D16) */
const SAVE_ATTEMPTS = 2;

/** 1 件ずつの保存を同時に送る数(ADR-0022、計画 devops-plan-save の D4) */
const SAVE_CONCURRENCY = 4;

/** 最新のタスクに当てる決まりの答え。move ならその Iteration に移す。それ以外の kind はそのまま結果になる */
export type IterationDecision<K extends string> = { kind: 'move'; iterationPath: string } | { kind: 'unchanged' } | { kind: K };

/** 1 件の結果。保存できたタスクは task を持つ(何も変えなかったときは null)。busy は競合し続けた */
export type SaveOutcome<K extends string> = { kind: 'saved'; task: Task | null } | { kind: K } | { kind: 'notFound' } | { kind: 'busy' };

/**
 * タスクを 1 件ずつ、同時に SAVE_CONCURRENCY 件まで並べて保存する(ADR-0022)。
 * 続けられない失敗(throw)が起きたら新しくは送らず、送っている分の結果を待って、結果と最初の失敗を返す(計画 devops-plan-save の D3)
 */
async function saveEach(data: DataSource, tasks: readonly Task[]) {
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
}

/**
 * id ごとに最新を読み、decide が move を返したものの Iteration Path を保存する。競合した分だけ読み直して decide からやり直す。
 * 保存の後に after(親の PBI の書き戻しなど)を呼ぶ。途中で続けられない失敗が起きても、保存できたタスクがあれば after を呼んでから最初の失敗を投げ直す
 * (計画 devops-plan-save の D3)。計画のペインとスプリントを締めるで使う(計画 sprint-close の D8)
 */
export async function saveLatestIterations<K extends string>(
  data: DataSource,
  ids: readonly number[],
  decide: (id: number, latest: Task | null) => IterationDecision<K>,
  after: (outcomes: Map<number, SaveOutcome<K>>) => Promise<void>,
): Promise<Map<number, SaveOutcome<K>>> {
  const outcomes = new Map<number, SaveOutcome<K>>();
  let pending = [...ids];
  let failure: { error: unknown } | null = null;
  for (let attempt = 0; attempt < SAVE_ATTEMPTS && pending.length > 0 && failure === null; attempt++) {
    const latest = await Promise.all(pending.map((id) => data.tasks.get(id)));
    const toSave: Task[] = [];
    pending.forEach((id, i) => {
      const task = latest[i] ?? null;
      const change = decide(id, task);
      if (change.kind === 'move') {
        if (task !== null) toSave.push(task.moveToIteration((change as { iterationPath: string }).iterationPath));
      } else if (change.kind === 'unchanged') outcomes.set(id, { kind: 'saved', task: null });
      else outcomes.set(id, { kind: change.kind as K });
    });
    const saved = await saveEach(data, toSave);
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
    const anySaved = [...outcomes.values()].some((o) => o.kind === 'saved' && (o as { task: Task | null }).task !== null);
    // 書き戻しも失敗したら、最初の失敗を返す
    if (anySaved) await after(outcomes).catch(() => undefined);
    throw failure.error;
  }
  for (const id of pending) outcomes.set(id, { kind: 'busy' });
  await after(outcomes);
  return outcomes;
}

/** 保存できたタスクの親の PBI の番号(重ねない) */
export function savedParents<K extends string>(outcomes: Map<number, SaveOutcome<K>>): Set<number> {
  const parents = new Set<number>();
  for (const outcome of outcomes.values()) {
    if (outcome.kind !== 'saved') continue;
    const task = (outcome as { task: Task | null }).task;
    if (task?.fields.parentId != null) parents.add(task.fields.parentId);
  }
  return parents;
}
