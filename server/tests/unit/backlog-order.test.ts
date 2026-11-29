import { describe, expect, it } from 'vitest';
import { reorderDecision } from '../../src/domain/backlog/backlog-order.js';
import type { PbiState } from '../../src/ports/types.js';

type 状態 = PbiState | null;

describe('PBI を並べ替えてよいか', () => {
  it.each([
    { id: 'BACKLOG-ORDER-RULE-1 新規の PBI を承認の PBI の前後に動かせる', 動かす: 'new' as 状態, 基準: 'approved' as 状態 },
    { id: 'BACKLOG-ORDER-RULE-2 コミットの PBI を新規の PBI の前後に動かせる', 動かす: 'committed' as 状態, 基準: 'new' as 状態 },
  ])('$id', ({ 動かす, 基準 }) => {
    // why: バックログの一覧に出ている PBI どうしなら、画面で見た位置へそのまま移すため(計画 backlog-reorder の D2)
    expect(reorderDecision({ moving: 動かす, target: 基準 })).toBe('move');
  });

  it.each([
    { id: 'BACKLOG-ORDER-RULE-3 動かす PBI が完了なら見つからない', 動かす: 'done' as 状態, 基準: 'new' as 状態 },
    { id: 'BACKLOG-ORDER-RULE-4 動かす PBI が取り下げなら見つからない', 動かす: 'removed' as 状態, 基準: 'new' as 状態 },
    { id: 'BACKLOG-ORDER-RULE-5 動かす PBI が無ければ見つからない', 動かす: null as 状態, 基準: 'new' as 状態 },
    { id: 'BACKLOG-ORDER-RULE-6 基準の PBI が完了なら見つからない', 動かす: 'new' as 状態, 基準: 'done' as 状態 },
    { id: 'BACKLOG-ORDER-RULE-7 基準の PBI が取り下げなら見つからない', 動かす: 'new' as 状態, 基準: 'removed' as 状態 },
    { id: 'BACKLOG-ORDER-RULE-8 基準の PBI が無ければ見つからない', 動かす: 'new' as 状態, 基準: null as 状態 },
  ])('$id', ({ 動かす, 基準 }) => {
    // why: 画面で見たあとに完了・取り下げにされたり消されたりした PBI を、黙って動かしたり基準にしたりしないため。一覧に無い PBI の前後に入れると、画面に出ていない位置に入る(計画 backlog-reorder の D2)
    expect(reorderDecision({ moving: 動かす, target: 基準 })).toBe('notFound');
  });
});
