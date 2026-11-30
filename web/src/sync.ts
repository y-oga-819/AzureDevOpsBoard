import type { QueryClient } from '@tanstack/react-query';
import { createContext, useContext, useSyncExternalStore } from 'react';
import { ApiFailure, type Failure } from './api/connection';
import { fetchSync } from './api/sync';
import { TIMELINE_QUERY } from './api/timeline';
import { failureMessage } from './pages/load-failure';
import { BACKLOG_QUERY } from './pages/BacklogPage';
import { SPRINT_BOARD_QUERY } from './pages/SprintPage';
import { TASK_DETAIL_QUERY, clock } from './pages/task-edits';

/** ヘッダーの同期の表示。hidden は接続設定が無いか、DevOps 版で取り込みがまだ無いとき */
export type SyncView =
  { kind: 'hidden' } | { kind: 'shown'; syncedAt: string | null; notice: string | null; error: string | null; running: boolean };

const DEFAULT_INTERVAL_SECONDS = 30;

/**
 * 外の変更の取り込み(計画 external-changes-sync)。間隔ごとに 1 本ずつ API を呼び、他の人の変更があれば読み直す。
 * 起点はサーバーが作り、ここでは送り返すだけ。読み直せたときだけ起点を進める(読み直せなければ、次の回にもう一度数える)
 */
export class SyncController {
  private cursor: string | null = null;
  /** 開いたあと、または接続設定を保存したあとの最初の回。数えても知らせない(D4) */
  private first = true;
  private intervalSeconds = DEFAULT_INTERVAL_SECONDS;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private disposed = true;
  /** 接続設定を保存したら増やす。前の接続先への取り込みの結果を捨てるため */
  private generation = 0;
  private view: SyncView = { kind: 'hidden' };
  private listeners = new Set<() => void>();
  private onVisible: (() => void) | null = null;

  constructor(private readonly queryClient: QueryClient) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getView = () => this.view;

  start() {
    this.disposed = false;
    void this.run();
  }

  dispose() {
    this.disposed = true;
    this.clearTimer();
  }

  /** 接続設定を保存した。起点を捨て、起点なしから取り込み直す(D10) */
  restart() {
    this.generation += 1;
    this.cursor = null;
    this.first = true;
    this.clearTimer();
    void this.run();
  }

  /** 「今すぐ同期」。取り込みの途中なら何もしない(1 本ずつ) */
  syncNow = () => {
    this.clearTimer();
    void this.run();
  };

  private async run() {
    if (this.running || this.disposed) return;
    const generation = this.generation;
    this.running = true;
    if (this.view.kind === 'shown') this.update({ running: true });
    try {
      const result = await fetchSync(this.cursor);
      if (generation !== this.generation) return;
      if (result.kind === 'notConfigured') {
        // 接続設定を保存すると restart で再開する
        this.setView({ kind: 'hidden' });
        return;
      }
      this.intervalSeconds = result.intervalSeconds;
      const count = result.changedCount;
      if ((count === null || count > 0) && !(await this.reload())) {
        this.update({ error: 'DevOps と同期できませんでした', notice: null });
        this.schedule(this.intervalSeconds);
        return;
      }
      this.cursor = result.cursor;
      const notice = this.first
        ? null
        : count === null
          ? 'しばらく取り込んでいなかったので、最新の内容を読み直しました'
          : count > 0
            ? `DevOps 側の変更を ${count} 件取り込みました`
            : null;
      this.first = false;
      this.update({ syncedAt: clock(new Date()), notice, error: null });
      this.schedule(this.intervalSeconds);
    } catch (err) {
      if (generation === this.generation) this.fail(err instanceof ApiFailure ? err.failure : { kind: 'failed' });
    } finally {
      this.running = false;
      if (this.view.kind === 'shown') this.update({ running: false });
      if (generation !== this.generation) void this.run();
    }
  }

  /** 失敗の種類ごとに、続けるか止めるか(D7) */
  private fail(failure: Failure) {
    switch (failure.kind) {
      case 'notImplemented':
        this.setView({ kind: 'hidden' });
        return;
      case 'throttled': {
        const wait = Math.max(failure.retryAfterSeconds ?? this.intervalSeconds, this.intervalSeconds);
        this.update({ error: `DevOps が混み合っています。${wait} 秒後に取り込みます`, notice: null });
        this.schedule(wait);
        return;
      }
      case 'signInRequired':
      case 'sessionExpired':
      case 'forbidden':
      case 'targetNotFound':
        // 待っても直らないので止める。「今すぐ同期」で再開できる
        this.update({ error: failureMessage(failure), notice: null });
        return;
      default:
        this.update({ error: 'DevOps と同期できませんでした', notice: null });
        this.schedule(this.intervalSeconds);
    }
  }

  /**
   * スプリント画面、バックログ画面、線表、開いているタスク詳細を読み直す。読み直せなかったら false(画面の中身は前のまま残る)。
   * DevOps 版でまだ使えない画面(準備中)は、読み直せなくても失敗に数えない(計画 feature-timeline の D15)
   */
  private async reload(): Promise<boolean> {
    const keys = [SPRINT_BOARD_QUERY, BACKLOG_QUERY, TIMELINE_QUERY, TASK_DETAIL_QUERY];
    await Promise.all(keys.map((queryKey) => this.queryClient.invalidateQueries({ queryKey })));
    return !keys.some((queryKey) =>
      this.queryClient
        .getQueryCache()
        .findAll({ queryKey, type: 'active' })
        .some(
          (q) => q.state.status === 'error' && !(q.state.error instanceof ApiFailure && q.state.error.failure.kind === 'notImplemented'),
        ),
    );
  }

  /** 間隔のあとに取り込む。タブが見えていなければ、見えるようになってから取り込む(D8) */
  private schedule(seconds: number) {
    this.clearTimer();
    if (this.disposed) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!document.hidden) {
        void this.run();
        return;
      }
      this.onVisible = () => {
        if (document.hidden) return;
        this.clearTimer();
        void this.run();
      };
      document.addEventListener('visibilitychange', this.onVisible);
    }, seconds * 1000);
  }

  private clearTimer() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.onVisible !== null) document.removeEventListener('visibilitychange', this.onVisible);
    this.onVisible = null;
  }

  private update(change: Partial<Extract<SyncView, { kind: 'shown' }>>) {
    const current =
      this.view.kind === 'shown' ? this.view : { kind: 'shown' as const, syncedAt: null, notice: null, error: null, running: this.running };
    this.setView({ ...current, ...change });
  }

  private setView(view: SyncView) {
    this.view = view;
    for (const listener of this.listeners) listener();
  }
}

export const SyncContext = createContext<SyncController | null>(null);

/** ヘッダーの同期の表示 */
export function useSync(): { view: SyncView; syncNow: () => void } {
  const sync = useContext(SyncContext);
  if (sync === null) throw new Error('SyncContext がありません');
  const view = useSyncExternalStore(sync.subscribe, sync.getView);
  return { view, syncNow: sync.syncNow };
}
