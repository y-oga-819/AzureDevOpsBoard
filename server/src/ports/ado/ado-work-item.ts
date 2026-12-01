import { closedStateNames, type StateCategory, type WorkItemProcess } from './work-item-process.js';

/**
 * DevOps の作業項目の形と、それを読む小さな関数(データの取り口と接続の確認の DevOps 版で共有する。計画 devops-epic-choices の D1)。
 */
export type Fields = Record<string, unknown>;
export type Relation = { rel?: unknown; url?: unknown };
export type WorkItem = { id: number; rev: number; fields: Fields; relations?: Relation[] };

/** WIQL の文字列。「'」は「''」に重ねる */
export const wiqlString = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** 種類の条件。名前は DevOps から読んだものでも、必ず WIQL の文字列にする */
export const typeCondition = (types: readonly string[]) => `[System.WorkItemType] IN (${types.map(wiqlString).join(', ')})`;

/** 状態で除く条件。そのレベルのどの種類でも、除く分類に入る名前だけを使う(計画 devops-process-config の D6) */
export const stateExclusions = (process: WorkItemProcess, types: readonly string[], categories?: readonly StateCategory[]) =>
  closedStateNames(process, types, categories).map((name) => `[System.State] <> ${wiqlString(name)}`);

export function asWorkItem(value: unknown): WorkItem | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, rev, fields, relations } = value as Fields;
  if (typeof id !== 'number' || typeof fields !== 'object' || fields === null) return null;
  return {
    id,
    rev: typeof rev === 'number' ? rev : 0,
    fields: fields as Fields,
    ...(Array.isArray(relations) ? { relations: relations as Relation[] } : {}),
  };
}

export const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** リンクの先の作業項目の ID(URL の最後の数字)。指定の種類のリンクでなければ null */
export function linkTargetOf(relation: Relation, rel: string): number | null {
  if (relation.rel !== rel || typeof relation.url !== 'string') return null;
  const id = Number(/\/(\d+)$/.exec(relation.url)?.[1]);
  return Number.isInteger(id) ? id : null;
}

/** リンクの URL の最後の数字(作業項目の ID) */
export function linkedIds(item: WorkItem, rel: string): number[] {
  return (item.relations ?? []).flatMap((r) => {
    const id = linkTargetOf(r, rel);
    return id === null ? [] : [id];
  });
}

export const PARENT_LINK = 'System.LinkTypes.Hierarchy-Reverse';
export const CHILD_LINK = 'System.LinkTypes.Hierarchy-Forward';
/** 依存の先(Predecessor)へのリンク */
export const PREDECESSOR_LINK = 'System.LinkTypes.Dependency-Reverse';

/** 親の番号。リンクを読んだときはリンクから、フィールドだけを読んだときは System.Parent から(計画 devops-epic-feature-read の D3) */
export function parentIdOf(item: WorkItem): number | null {
  const linked = linkedIds(item, PARENT_LINK)[0];
  if (linked !== undefined) return linked;
  const field = item.fields['System.Parent'];
  return typeof field === 'number' && Number.isSafeInteger(field) && field > 0 ? field : null;
}

export const typeOf = (item: WorkItem) => text(item.fields['System.WorkItemType']);
export const stateNameOf = (item: WorkItem) => text(item.fields['System.State']);

/** 優先順の値の小さい順、同じなら ID の順。値の無いものは最後(計画 devops-backlog-read の D5)。優先順のフィールドはプロセスの設定から */
export function byOrder(process: WorkItemProcess, items: readonly WorkItem[]): WorkItem[] {
  const priorityOf = (item: WorkItem) => {
    const value = item.fields[process.orderField];
    return typeof value === 'number' ? value : Number.POSITIVE_INFINITY;
  };
  return [...items].sort((a, b) => (priorityOf(a) === priorityOf(b) ? a.id - b.id : priorityOf(a) - priorityOf(b)));
}
