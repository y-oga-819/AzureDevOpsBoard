import type { FieldMerge } from '../../domain/work-item/field-merge.js';
import { DataSourceError, type SaveResult } from '../../ports/data-source.js';

/** 作業項目の集約のリポジトリのうち、1 つの項目の保存に要るもの(TaskRepository と PbiRepository) */
export interface WorkItemRepository<T> {
  get(id: number): Promise<T | null>;
  save(item: T): Promise<SaveResult<T>>;
}

/** written は、この操作で DevOps に保存したか(最新がもう自分の値だったときは false) */
export type FieldOutcome<T> = { kind: 'saved'; value: T; written: boolean } | { kind: 'conflict'; latest: T } | { kind: 'notFound' };

/**
 * 1 つの項目を、最新を読んで 3 者比較してから保存する(ADR-0009、計画 conflict-resolution)。タスクと PBI で使う(計画 pbi-detail)。
 * 他の人が別の項目だけを変えていれば、最新の rev で自分の項目だけを当てる。保存の直前に他の更新が入ったら、比べ直して 1 回だけ当て直す。
 * merge が notFound を返したら、最新があっても見つからないとして扱う(取り下げてある PBI など)
 */
export async function saveField<T>(
  repo: WorkItemRepository<T>,
  id: number,
  merge: (latest: T) => FieldMerge | 'notFound',
  apply: (latest: T) => T,
): Promise<FieldOutcome<T>> {
  const attempt = async (retry: boolean): Promise<FieldOutcome<T>> => {
    const latest = await repo.get(id);
    if (latest === null) return { kind: 'notFound' };
    const result = merge(latest);
    if (result === 'notFound') return { kind: 'notFound' };
    if (result === 'unchanged') return { kind: 'saved', value: latest, written: false };
    if (result === 'conflict') return { kind: 'conflict', latest };
    const saved = await repo.save(apply(latest));
    if (saved.kind === 'saved') return { kind: 'saved', value: saved.value, written: true };
    if (saved.kind === 'notFound') return { kind: 'notFound' };
    if (retry) return attempt(false);
    // 比べ直しても保存できなかった。項目が変わっていないのに競合と返すと事実と違うので、混み合っているとして返す(計画 conflict-resolution)
    const again = merge(saved.latest);
    if (again === 'notFound') return { kind: 'notFound' };
    if (again === 'conflict') return { kind: 'conflict', latest: saved.latest };
    if (again === 'unchanged') return { kind: 'saved', value: saved.latest, written: false };
    throw new DataSourceError('unavailable', '保存の直前に他の更新が続きました');
  };
  return attempt(true);
}
