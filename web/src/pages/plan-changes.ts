import type { QueryClient } from '@tanstack/react-query';
import { createContext, useContext, useSyncExternalStore } from 'react';
import { BACKLOG_QUERY } from '../api/backlog';
import { ApiFailure, type Failure } from '../api/connection';
import { savePlanChanges, type PlanResultKind } from '../api/plan';
import { saveFailureMessage } from './load-failure';

/** 最後の操作から送るまで待つ時間(docs/design/sync.md) */
export const PLAN_SAVE_DELAY_MS = 1500;

/** まとめた保存の 1 件ずつの、保存できなかった理由の文言(計画 sprint-planning-tab の 3-2) */
const resultMessage = (id: number, kind: Exclude<PlanResultKind, 'saved'>): string => {
  switch (kind) {
    case 'notFound':
      return `#${id} が見つかりません。DevOps で消されたか取り下げられた可能性があります`;
    case 'done':
      return `#${id} は完了しているので動かしませんでした`;
    case 'otherSprint':
      return `#${id} は他の人が別のスプリントに動かしました`;
    case 'inProgress':
      return `#${id} は進行中なので外しませんでした`;
    case 'busy':
      return `#${id} は他の更新と重なって保存できませんでした。もう一度試してください`;
  }
};

/**
 * 計画のペインのチェックの付け外しを覚え、最後の操作から 1.5 秒後にまとめて送る(計画 sprint-planning-tab)。
 * 画面の枠の側に 1 つだけ持ち、バックログ画面を離れても送り続ける(D18)。
 * - 見た目は「サーバーの値 + タスクごとの上書き」。上書きは待っている分、送っている分、保存して読み直しを待つ分の順に見る
 * - 比べる値は、送っている(または読み直しを待つ)ならその値、無ければサーバーの値。比べる値に戻したものは送らない(差し引きゼロ)
 * - 送るのは 1 度に 1 回だけ。送っている間に待ちが終わったら、結果のあとに送る
 * - 待っている変更は 1 つのスプリントの分だけ。別のスプリントで付け外したら、前のスプリントの分をすぐ送る
 */
export class PlanChanges {
  private sprintId: string | null = null;
  private pending = new Map<number, boolean>();
  private inflight = new Map<number, boolean>();
  /** 保存できて、そのあとの読み直しを待っている値 */
  private awaiting = new Map<number, boolean>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sending = false;
  private flushAfterSend = false;
  private messages: string[] = [];
  private version = 0;
  private listeners = new Set<() => void>();

  /** onSaved は送ったあと(どの結果でも)。スプリント画面を読み直す */
  constructor(
    private readonly queryClient: QueryClient,
    private readonly onSaved: () => void = () => {},
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = () => this.version;

  private changed() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  /** チェックの見た目。server はサーバーが返した値 */
  planned(id: number, server: boolean): boolean {
    return this.pending.get(id) ?? this.inflight.get(id) ?? this.awaiting.get(id) ?? server;
  }

  /** 保存できなかった理由。新しく送るときに消す */
  notices(): readonly string[] {
    return this.messages;
  }

  /** 送信待ちか、送っている変更があるか(ブラウザを閉じるときに確認する) */
  hasUnsaved(): boolean {
    return this.pending.size > 0 || this.inflight.size > 0;
  }

  /** チェックを付け外す。server はサーバーが返した値 */
  set(sprintId: string, changes: readonly { id: number; server: boolean; planned: boolean }[]) {
    if (this.sprintId !== null && this.sprintId !== sprintId && this.pending.size > 0) this.flush();
    this.sprintId = sprintId;
    for (const { id, server, planned } of changes) {
      const compare = this.inflight.get(id) ?? this.awaiting.get(id) ?? server;
      if (planned === compare) this.pending.delete(id);
      else this.pending.set(id, planned);
    }
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = this.pending.size === 0 ? null : setTimeout(() => this.flush(), PLAN_SAVE_DELAY_MS);
    this.changed();
  }

  /** 待たずに送る(スプリントを変えたとき) */
  flush() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.pending.size === 0 || this.sprintId === null) return;
    if (this.sending) {
      this.flushAfterSend = true;
      return;
    }
    void this.send(this.sprintId);
  }

  private async send(sprintId: string) {
    const batch = new Map(this.pending);
    this.pending.clear();
    for (const [id, planned] of batch) this.inflight.set(id, planned);
    this.sending = true;
    this.messages = [];
    this.changed();
    const messages: string[] = [];
    const saved = new Map<number, boolean>();
    try {
      const result = await savePlanChanges(
        sprintId,
        [...batch].map(([id, planned]) => ({ id, planned })),
      );
      if (result.kind === 'done') {
        for (const { id, kind } of result.results) {
          if (kind === 'saved') saved.set(id, batch.get(id) ?? false);
          else messages.push(resultMessage(id, kind));
        }
      } else if (result.kind === 'sprintNotFound') {
        messages.push('スプリントが見つかりません。画面を開き直してください');
      }
    } catch (err) {
      const failure: Failure = err instanceof ApiFailure ? err.failure : { kind: 'failed' };
      messages.push(saveFailureMessage(failure));
    }
    // 保存より前に始まった読み直しで、保存した値が一瞬戻らないよう止める
    await this.queryClient.cancelQueries({ queryKey: BACKLOG_QUERY });
    for (const id of batch.keys()) this.inflight.delete(id);
    for (const [id, planned] of saved) this.awaiting.set(id, planned);
    this.messages = messages;
    this.sending = false;
    this.changed();
    // 保存できたか分からない失敗もあるので、どの結果でも読み直す。読み直しが届いたら、保存した分の上書きを消す
    this.onSaved();
    await this.queryClient.invalidateQueries({ queryKey: BACKLOG_QUERY }).catch(() => undefined);
    for (const [id, planned] of saved) {
      if (this.awaiting.get(id) === planned) this.awaiting.delete(id);
    }
    this.changed();
    if (this.flushAfterSend) {
      this.flushAfterSend = false;
      this.flush();
    }
  }
}

export const PlanChangesContext = createContext<PlanChanges | null>(null);

/** 計画のペインのチェックの付け外し。変わったら描き直す */
export function usePlanChanges(): PlanChanges {
  const changes = useContext(PlanChangesContext);
  if (changes === null) throw new Error('PlanChangesContext がありません');
  useSyncExternalStore(changes.subscribe, changes.getVersion);
  return changes;
}
