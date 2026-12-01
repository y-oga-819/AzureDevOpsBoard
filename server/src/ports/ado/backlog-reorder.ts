import type { MovePosition } from '../data-source.js';

/** 並べ替えの API に送る前後の作業項目。0 は「無し」(一番上・一番下) */
export type ReorderNeighbors =
  | { kind: 'send'; previousId: number; nextId: number }
  /** 既にその位置にある */
  | { kind: 'unchanged' }
  /** 動かすものか基準が、今の一覧に無い */
  | { kind: 'notFound' };

/**
 * DevOps の並べ替えの API に送る前後の作業項目を、DevOps の今のチームのバックログの順(order)から決める(計画 devops-backlog-reorder の D1〜D3)。
 * 動かすものを先に除いた並びで、基準のすぐ前とすぐ後ろを見る
 */
export function reorderNeighbors(order: readonly number[], id: number, position: MovePosition): ReorderNeighbors {
  const anchor = 'before' in position ? position.before : position.after;
  const at = order.indexOf(id);
  if (at < 0 || anchor === id || !order.includes(anchor)) return { kind: 'notFound' };
  const rest = order.filter((other) => other !== id);
  const anchorAt = rest.indexOf(anchor);
  const insertAt = 'before' in position ? anchorAt : anchorAt + 1;
  const previousId = rest[insertAt - 1] ?? 0;
  const nextId = rest[insertAt] ?? 0;
  const current = { previousId: order[at - 1] ?? 0, nextId: order[at + 1] ?? 0 };
  if (current.previousId === previousId && current.nextId === nextId) return { kind: 'unchanged' };
  return { kind: 'send', previousId, nextId };
}
