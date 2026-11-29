import type { Person } from '../../ports/types.js';
import { mergeField, type FieldMerge } from './field-merge.js';

/**
 * 画面で見た担当。画面は DevOps の利用者の ID を持たないので(計画 task-assignee の D10)、自分・未割当・他の人(表示名)で表す
 */
export type SeenAssignee = 'me' | 'none' | { other: string };

export const isSeenAssignee = (value: unknown): value is SeenAssignee =>
  value === 'me' ||
  value === 'none' ||
  (typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length === 1 &&
    typeof (value as { other?: unknown }).other === 'string');

/** 比べるための値。他の人は表示名で見分ける(表示名が同じ別人は見分けられない) */
const keyOfSeen = (seen: SeenAssignee): string => (typeof seen === 'string' ? seen : `other:${seen.other}`);
const keyOf = (assignedTo: Person | null, me: Person): string =>
  assignedTo === null ? 'none' : assignedTo.id === me.id ? 'me' : `other:${assignedTo.displayName}`;

/**
 * 担当の 3 者比較(ADR-0009、計画 conflict-resolution)。base は画面で見た担当、mine は自分の操作(自分にする・外す)、latest は今の DevOps の担当。
 * 他の人の担当は外さない(計画 task-assignee の D11)。操作しても見た担当と変わらない組は、最新が見たときのままのときだけ保存しないで済ませる
 */
export function mergeAssignee({
  base,
  mine,
  latest,
  me,
}: {
  base: SeenAssignee;
  mine: 'me' | 'none';
  latest: Person | null;
  me: Person;
}): FieldMerge {
  const seen = keyOfSeen(base);
  const now = keyOf(latest, me);
  if (mine === 'none' && now.startsWith('other:')) return 'conflict';
  if (mine === seen) return now === seen ? 'unchanged' : 'conflict';
  return mergeField({ base: seen, mine, latest: now });
}
