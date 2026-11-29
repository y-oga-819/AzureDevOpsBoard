import type { PbiState } from '../../ports/types.js';

/** バックログの一覧に出る PBI か(完了・取り下げでない)。一覧の読み取り(listBacklog)と同じ線引き */
const inBacklog = (state: PbiState | null): boolean => state !== null && state !== 'done' && state !== 'removed';

/**
 * PBI を並べ替えてよいか(計画 backlog-reorder の D2)。moving は動かす PBI、target は前後の基準にする PBI の今の状態(無ければ null)。
 * どちらかが一覧に無ければ、画面で見たあとに完了・取り下げにされたか消されたので、何も書かずに見つからないとする
 */
export function reorderDecision(input: { moving: PbiState | null; target: PbiState | null }): 'move' | 'notFound' {
  return inBacklog(input.moving) && inBacklog(input.target) ? 'move' : 'notFound';
}
