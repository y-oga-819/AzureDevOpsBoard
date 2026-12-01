import { useRef, useState } from 'react';
import { ApiFailure, type Failure } from '../api/connection';
import { movePbi, type MovePosition } from '../api/pbis';
import { saveFailureMessage } from './load-failure';

/** 落とした先の行の、上半分(前)か下半分(後ろ)か */
export type Placement = 'before' | 'after';

/**
 * 落とした位置から、送る位置と、すぐ出す順を作る(計画 backlog-reorder の D1)。今と同じ順になるなら null(送らない)。
 * 順そのものはサーバーが決めるので、ここで作る順は送り終わるまでの見た目にだけ使う
 */
export function planMove(
  ids: readonly number[],
  moving: number,
  target: number,
  placement: Placement,
): { position: MovePosition; ids: number[] } | null {
  if (moving === target || !ids.includes(moving) || !ids.includes(target)) return null;
  const next = ids.filter((id) => id !== moving);
  const at = next.indexOf(target) + (placement === 'before' ? 0 : 1);
  next.splice(at, 0, moving);
  if (next.every((id, i) => id === ids[i])) return null;
  return { position: placement === 'before' ? { before: target } : { after: target }, ids: next };
}

/** 送り終わるまでの順を、サーバーから届いた行に重ねる。順に無い行(あとから足された PBI)は後ろに残す。順の番号は並んだ位置で振り直す */
export function applyOrder<T extends { id: number; rank: number }>(rows: readonly T[], order: readonly number[] | null): T[] {
  if (order === null) return [...rows];
  const at = (id: number) => {
    const i = order.indexOf(id);
    return i < 0 ? order.length : i;
  };
  return [...rows].sort((a, b) => at(a.id) - at(b.id)).map((row, i) => ({ ...row, rank: i + 1 }));
}

/**
 * バックログ画面の並べ替え(計画 backlog-reorder)。
 * - 落としたらすぐ順を変えて見せ(order)、サーバーへは落とした順に 1 本ずつ送る(D3、D4)
 * - 送り終わるまでは、読み直しが届いても order を重ねて出す(取り込みなどで跳ね戻らない)
 * - 1 本でも送れなければ、残りは送らずに捨て、知らせを 1 つ出す。どの結果でも最後に読み直して DevOps の今に合わせる
 */
export function useReorder({ reload }: { reload: () => Promise<unknown> }) {
  const [order, setOrder] = useState<number[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const queue = useRef<{ id: number; position: MovePosition }[]>([]);
  const sending = useRef(false);

  const finish = async () => {
    await reload().catch(() => {});
    // 読み直している間に次を落としたら、その分を送る
    if (queue.current.length > 0) {
      void send();
      return;
    }
    sending.current = false;
    setOrder(null);
  };

  const send = async () => {
    sending.current = true;
    for (let next = queue.current.shift(); next !== undefined; next = queue.current.shift()) {
      let message: string | null = null;
      try {
        const result = await movePbi(next.id, next.position);
        if (result.kind === 'notFound')
          message = '並べ替えられませんでした。DevOps で完了・取り下げにされたか、消されたストーリーがあります';
      } catch (err) {
        const failure: Failure = err instanceof ApiFailure ? err.failure : { kind: 'failed' };
        message = saveFailureMessage(failure, 'ストーリーの順番');
      }
      if (message !== null) {
        queue.current = [];
        setNotice(message);
        break;
      }
    }
    await finish();
  };

  return {
    order,
    notice,
    /** ids は今出している順 */
    move: (ids: readonly number[], moving: number, target: number, placement: Placement) => {
      const planned = planMove(ids, moving, target, placement);
      if (planned === null) return;
      setNotice(null);
      setOrder(planned.ids);
      queue.current.push({ id: moving, position: planned.position });
      if (!sending.current) void send();
    },
  };
}
