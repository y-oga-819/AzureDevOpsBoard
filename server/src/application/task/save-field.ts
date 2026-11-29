import type { FieldMerge } from '../../domain/work-item/field-merge.js';
import type { Task } from '../../domain/work-item/task.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';

/** written は、この操作で DevOps に保存したか(最新がもう自分の値だったときは false) */
export type FieldOutcome = { kind: 'saved'; task: Task; written: boolean } | { kind: 'conflict'; latest: Task } | { kind: 'notFound' };

/**
 * 1 つの項目を、最新を読んで 3 者比較してから保存する(ADR-0009、計画 conflict-resolution)。
 * 他の人が別の項目だけを変えていれば、最新の rev で自分の項目だけを当てる。保存の直前に他の更新が入ったら、比べ直して 1 回だけ当て直す
 */
export async function saveField(
  data: DataSource,
  id: number,
  merge: (latest: Task) => FieldMerge,
  apply: (latest: Task) => Task,
): Promise<FieldOutcome> {
  const attempt = async (retry: boolean): Promise<FieldOutcome> => {
    const latest = await data.tasks.get(id);
    // 取り下げたタスクは、詳細からも変えさせない(計画 task-parking)
    if (latest === null || latest.fields.state === 'removed') return { kind: 'notFound' };
    const result = merge(latest);
    if (result === 'unchanged') return { kind: 'saved', task: latest, written: false };
    if (result === 'conflict') return { kind: 'conflict', latest };
    const saved = await data.tasks.save(apply(latest));
    if (saved.kind === 'saved') return { kind: 'saved', task: saved.value, written: true };
    if (saved.kind === 'notFound') return { kind: 'notFound' };
    if (retry) return attempt(false);
    // 比べ直しても保存できなかった。項目が変わっていないのに競合と返すと事実と違うので、混み合っているとして返す(計画 conflict-resolution)
    const again = merge(saved.latest);
    if (again === 'conflict') return { kind: 'conflict', latest: saved.latest };
    if (again === 'unchanged') return { kind: 'saved', task: saved.latest, written: false };
    throw new DataSourceError('unavailable', '保存の直前に他の更新が続きました');
  };
  return attempt(true);
}
