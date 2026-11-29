import type { QueryClient } from '@tanstack/react-query';
import { createContext, useContext, useSyncExternalStore } from 'react';
import { ApiFailure } from '../api/connection';
import { changeTaskMemo, changeTaskTitle, type ChangeMemoResult, type ChangeTitleResult, type TaskDetailView } from '../api/tasks';
import { saveFailureMessage } from './load-failure';

/** タスク詳細の読み取りのキー。カンバンでタスクを動かしたときも読み直す(計画 task-assignee の同時の操作の表) */
export const TASK_DETAIL_QUERY = ['task'] as const;

export type TextField = 'title' | 'memo';
/** 書きかけの入力。base は書き始めたときに元にした値(読んだ値か、前に保存できた値か、競合のときの DevOps の最新) */
type Draft = { base: string; value: string };
/** by は最新を書いた人の表示名(分からなければ null) */
type Conflict = { latest: string; both: string | null; by: string | null };
/** パネルで選ぶこと。両方を残して編集・DevOps の内容を使う・自分の内容で上書き */
export type ConflictChoice = 'both' | 'latest' | 'mine';

/** 1 つのタスクの、書きかけと保存の様子 */
export interface TaskEditState {
  drafts: Partial<Record<TextField, Draft>>;
  /**
   * 同じ項目が先に変わっていたときの比較パネル(計画 conflict-resolution)。latest は競合したときの DevOps の最新、
   * both は「両方を残して編集」で入力欄に入れる内容(タイトルは null)。パネルがある間は、その項目を送らない
   */
  conflicts: Partial<Record<TextField, Conflict>>;
  /** 保存できなかった知らせ。詳細を閉じていれば、スプリント画面にタスクの番号付きで出す(D10)。パネルの知らせとは分けて持つ */
  error: string | null;
  /** 送っている途中と、送るのを待っている保存の数 */
  pending: number;
  /** 保存できた時刻(12:06) */
  savedAt: string | null;
}

const EMPTY: TaskEditState = { drafts: {}, conflicts: {}, error: null, pending: 0, savedAt: null };
const LABELS: Record<TextField, string> = { title: 'タイトル', memo: 'メモ' };
const hasConflict = (state: TaskEditState) => Object.values(state.conflicts).some((c) => c !== undefined);

/** 12:06。保存できた時刻を PC の時刻の時:分で出す(計画 task-assignee の D8) */
export const clock = (date: Date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

type TextResult = ChangeTitleResult | ChangeMemoResult;

/**
 * タイトルとメモの書きかけと、タスクごとの保存の列(計画 task-text-autosave の D3、D4)。
 * 画面の枠の側に 1 つだけ持ち、タスク詳細を閉じても、スプリントを移っても消さない。表示と送り方だけで、業務ルールは持たない
 */
export class TaskEdits {
  private tasks = new Map<number, TaskEditState>();
  private queues = new Map<number, Promise<void>>();
  private listeners = new Set<() => void>();
  private version = 0;

  constructor(
    private readonly queryClient: QueryClient,
    /** スプリント画面を読み直す(カードのタイトルを変えるため) */
    private readonly reloadBoard: () => void,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getVersion = () => this.version;

  of(id: number): TaskEditState {
    return this.tasks.get(id) ?? EMPTY;
  }

  /** 書きかけか、保存中の変更があるか。ページを離れるときの確認に使う(D5) */
  hasUnsaved(): boolean {
    for (const state of this.tasks.values()) {
      if (state.pending > 0) return true;
      if (Object.values(state.drafts).some((d) => d !== undefined && d.value !== d.base)) return true;
    }
    return false;
  }

  /** 保存できなかったタスクと知らせ。パネルが残っているタスクも出す(詳細を閉じても気づけるように) */
  errors(): { id: number; message: string }[] {
    return [...this.tasks].flatMap(([id, s]) => {
      if (s.error !== null) return [{ id, message: s.error }];
      if (hasConflict(s)) return [{ id, message: '先に DevOps で変わっていた内容があります。タスクを開いて、残す内容を選んでください' }];
      return [];
    });
  }

  /** 詳細に出すパネルの知らせ。パネルが無ければ null */
  conflictMessage(id: number): string | null {
    const fields = (['title', 'memo'] as const).filter((f) => this.of(id).conflicts[f] !== undefined);
    if (fields.length === 0) return null;
    return `先に${fields.map((f) => LABELS[f]).join('と')}が変わっていました。競合のパネルで、残す内容を選んでください`;
  }

  /**
   * パネルで選んだ(計画 conflict-resolution)。どれを選んでも、元にした値は競合したときの最新にする。
   * 「両方を残して編集」は入力欄に入れるだけで、離れたときに送る。「自分の内容で上書き」はすぐ送る
   */
  resolve(id: number, field: TextField, choice: ConflictChoice) {
    const conflict = this.of(id).conflicts[field];
    if (conflict === undefined) return;
    const value = this.of(id).drafts[field]?.value;
    this.update(id, (s) => ({ ...s, conflicts: { ...s.conflicts, [field]: undefined } }));
    switch (choice) {
      case 'both':
        this.setDraft(id, field, { base: conflict.latest, value: conflict.both ?? value ?? conflict.latest });
        break;
      case 'latest':
        this.setDraft(id, field, undefined);
        break;
      case 'mine':
        if (value === undefined) return;
        this.setDraft(id, field, { base: conflict.latest, value });
        this.enqueue(id, () => this.saveText(id, field, value));
        break;
    }
  }

  /** 入力した。読んだ値(serverValue)は、書き始めたときだけ元にした値になる */
  edit(id: number, field: TextField, serverValue: string, value: string) {
    this.update(id, (s) => ({ ...s, drafts: { ...s.drafts, [field]: { base: s.drafts[field]?.base ?? serverValue, value } } }));
  }

  /** 入力欄から離れた。元にした値と違えば、そのタスクの保存の列に入れる(D2)。パネルがある間は何もしない */
  leave(id: number, field: TextField) {
    const draft = this.of(id).drafts[field];
    if (draft === undefined || this.of(id).conflicts[field] !== undefined) return;
    if (draft.value === draft.base) {
      this.setDraft(id, field, undefined);
      return;
    }
    const value = draft.value;
    this.enqueue(id, () => this.saveText(id, field, value));
  }

  /** 担当や状態を保存できた */
  markSaved(id: number) {
    this.update(id, (s) => ({ ...s, savedAt: clock(new Date()) }));
  }

  private enqueue(id: number, run: () => Promise<void>) {
    this.update(id, (s) => ({ ...s, pending: s.pending + 1 }));
    const previous = this.queues.get(id) ?? Promise.resolve();
    // 先頭が失敗しても次を止めない(D3)
    const next = previous.then(run).finally(() => this.update(id, (s) => ({ ...s, pending: s.pending - 1 })));
    this.queues.set(id, next);
  }

  /** 送る時点の元にした値で送る。前の保存の結果が元にした値になっている(D3)。パネルがある間は送らない(計画 conflict-resolution) */
  private async saveText(id: number, field: TextField, value: string) {
    const base = this.of(id).drafts[field]?.base;
    if (base === undefined || base === value || this.of(id).conflicts[field] !== undefined) return;
    this.update(id, (s) => ({ ...s, error: null }));
    let result: TextResult;
    try {
      result = field === 'title' ? await changeTaskTitle(id, base, value) : await changeTaskMemo(id, base, value);
    } catch (err) {
      this.setError(id, saveFailureMessage(err instanceof ApiFailure ? err.failure : { kind: 'failed' }));
      return;
    }
    // 送っている途中の詳細の読み取り(取り込みの読み直し)を止める。古い読み取りで、保存した内容と rev を戻さないため(計画 external-changes-sync)
    await this.queryClient.cancelQueries({ queryKey: [...TASK_DETAIL_QUERY, id] });
    switch (result.kind) {
      case 'saved': {
        const saved = 'title' in result.task ? result.task.title : result.task.memo;
        this.setServer(id, field, result.task.rev, saved);
        // 保存中に続けて入力していれば、入力を残し、保存できた値を元にした値にする(D8)
        const now = this.of(id).drafts[field];
        this.setDraft(id, field, now === undefined || now.value === value ? undefined : { base: saved, value: now.value });
        this.update(id, (s) => ({ ...s, savedAt: clock(new Date()) }));
        if (field === 'title') this.reloadBoard();
        break;
      }
      case 'invalidTitle':
      case 'invalidMemo':
        if (result.reason === 'empty') {
          // 空のタイトルは元に戻す(D1)
          if (this.of(id).drafts[field]?.value === value) this.setDraft(id, field, undefined);
          this.setError(id, `${LABELS[field]}は空にできないので、元に戻しました`);
        } else {
          this.setError(
            id,
            `${LABELS[field]}は ${result.maxLength.toLocaleString('ja-JP')} 文字までです。短くしてから入力欄を離れてください`,
          );
        }
        break;
      case 'conflict': {
        const latest = 'title' in result.latest ? result.latest.title : result.latest.memo;
        this.setServer(id, field, result.latest.rev, latest);
        // 入力は残し、元にした値は変えない。変えるのはパネルで選んだときだけ(列で待っている保存を黙って当てないため)
        const conflict: Conflict = { latest, both: 'both' in result ? result.both : null, by: result.latest.changedBy ?? null };
        this.update(id, (s) => ({ ...s, conflicts: { ...s.conflicts, [field]: conflict } }));
        break;
      }
      case 'notFound':
        // 読み直すと「見つかりません」になり、スプリント画面からも消える
        this.update(id, () => EMPTY);
        void this.queryClient.invalidateQueries({ queryKey: [...TASK_DETAIL_QUERY, id] });
        this.reloadBoard();
        break;
      case 'notConfigured':
        // スプリント画面を読み直すと、接続設定へ移る
        this.reloadBoard();
        break;
    }
  }

  /** 詳細の読み取りに、保存できた値か DevOps の最新を入れる。rev は新しいほうを残す */
  private setServer(id: number, field: TextField, rev: number, value: string) {
    this.queryClient.setQueryData<TaskDetailView>([...TASK_DETAIL_QUERY, id], (current) =>
      current?.kind === 'found'
        ? { kind: 'found', task: { ...current.task, rev: Math.max(rev, current.task.rev), [field]: value } }
        : current,
    );
  }

  private setDraft(id: number, field: TextField, draft: Draft | undefined) {
    this.update(id, (s) => ({ ...s, drafts: { ...s.drafts, [field]: draft } }));
  }

  private setError(id: number, error: string) {
    this.update(id, (s) => ({ ...s, error }));
  }

  private update(id: number, change: (state: TaskEditState) => TaskEditState) {
    this.tasks.set(id, change(this.of(id)));
    this.notify();
  }

  private notify() {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}

export const TaskEditsContext = createContext<TaskEdits | null>(null);

/** 書きかけと保存の列。変わったら描き直す */
export function useTaskEdits(): TaskEdits {
  const edits = useContext(TaskEditsContext);
  if (edits === null) throw new Error('TaskEditsContext がありません');
  useSyncExternalStore(edits.subscribe, edits.getVersion);
  return edits;
}
