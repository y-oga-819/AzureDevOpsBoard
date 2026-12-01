import type { Query, QueryClient } from '@tanstack/react-query';
import { createContext, useContext, useSyncExternalStore } from 'react';
import { ApiFailure } from '../api/connection';
import type { SprintBoard } from '../api/sprint-board';
import { saveItems, saveMinutes, type ItemChange, type NextAction, type SprintNotes } from '../api/sprint-notes';
import { saveFailureMessage } from './load-failure';
import { TextEdits, type TextSave } from './text-edits';

/** 最後の操作から送るまで待つ時間。議事録の 3 秒とそろえる(ADR-0005、計画 sprint-notes の D3) */
export const NOTES_SAVE_DELAY_MS = 3000;

export const MINUTES_HEADING_MESSAGE = '行の先頭に「##」があると Wiki の見出しになるため保存できません。「##」を消してください';

/** スプリント画面の読み取りのキー(SprintPage の SPRINT_BOARD_QUERY と同じ。画面の部品から読み込むと循環するので値で持つ) */
const BOARD_QUERY = ['sprint-board'] as const;

type Lists = { agenda: string[]; nextActions: NextAction[] };

/** スプリント画面の、そのスプリントの読み取りか。今日のスプリントは 'current' のキーで持つので、中身で選ぶ */
const isBoardOf = (sprintId: string) => (query: Query) => {
  const data = query.state.data as SprintBoard | undefined;
  return data?.kind === 'found' && data.sprint.id === sprintId;
};

/** スプリント画面の読み取りの notes を書き換える */
function setNotes(queryClient: QueryClient, sprintId: string, change: (notes: SprintNotes) => SprintNotes) {
  for (const query of queryClient.getQueryCache().findAll({ queryKey: BOARD_QUERY, predicate: isBoardOf(sprintId) })) {
    queryClient.setQueryData<SprintBoard>(query.queryKey, (current) =>
      current?.kind === 'found' ? { ...current, notes: change(current.notes) } : current,
    );
  }
}

/**
 * 送り終わるまでの見た目。操作を順に当てる。対象が無い操作は飛ばす(サーバーと同じく、他の人が先に消した項目)。
 * 正しい結果はサーバーが返すので、ここで作る並びは送り終わるまでの見た目にだけ使う
 */
export function applyChanges(lists: Lists, changes: readonly ItemChange[]): Lists {
  const agenda = [...lists.agenda];
  let nextActions = [...lists.nextActions];
  for (const change of changes) {
    if (change.list === 'agenda') {
      const at = agenda.indexOf(change.text);
      if (change.op === 'add') agenda.push(change.text);
      else if (at < 0) continue;
      else if (change.op === 'remove') agenda.splice(at, 1);
      else if (change.op === 'move') {
        agenda.splice(at, 1);
        const before = change.before === null ? -1 : agenda.indexOf(change.before);
        agenda.splice(before < 0 ? agenda.length : before, 0, change.text);
      }
    } else {
      const at = nextActions.findIndex((n) => n.text === change.text);
      if (change.op === 'add') nextActions.push({ text: change.text, done: false });
      else if (at < 0) continue;
      else if (change.op === 'remove') nextActions.splice(at, 1);
      else if (change.op === 'check') nextActions = nextActions.map((n, i) => (i === at ? { ...n, done: change.done } : n));
    }
  }
  return { agenda, nextActions };
}

/**
 * 朝会アジェンダと NextAction の操作を覚え、最後の操作から 3 秒後にまとめて送る(計画 sprint-notes の D3)。
 * 画面の枠の側に 1 つだけ持ち、スプリント画面を離れても送る。
 * - 見た目は「サーバーの値 + 送っている操作 + 待っている操作」
 * - 送るのは 1 度に 1 回だけ。送っている間に待ちが終わったら、結果のあとに送る
 * - 待っている操作は 1 つのスプリントの分だけ。別のスプリントで操作したら、前のスプリントの分をすぐ送る
 */
export class ItemChanges {
  private sprintId: string | null = null;
  private pending: ItemChange[] = [];
  private inflight: { sprintId: string; changes: ItemChange[] } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sendAfter = false;
  private message: string | null = null;
  private version = 0;
  private listeners = new Set<() => void>();

  /** reload は保存できなかったときに、スプリント画面を読み直す */
  constructor(
    private readonly queryClient: QueryClient,
    private readonly reload: () => void,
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

  /** 議題と NextAction の見た目 */
  view(sprintId: string, server: Lists): Lists {
    const sending = this.inflight?.sprintId === sprintId ? this.inflight.changes : [];
    const waiting = this.sprintId === sprintId ? this.pending : [];
    return applyChanges(server, [...sending, ...waiting]);
  }

  /** 保存中か、待っている操作があるか */
  saving(sprintId: string): boolean {
    return this.inflight?.sprintId === sprintId || (this.sprintId === sprintId && this.pending.length > 0);
  }

  /** 保存できなかった知らせ。新しく操作すると消す */
  notice(): string | null {
    return this.message;
  }

  hasUnsaved(): boolean {
    return this.pending.length > 0 || this.inflight !== null;
  }

  /** 操作した。別のスプリントの分が待っていれば、先にすぐ送る */
  change(sprintId: string, change: ItemChange) {
    if (this.sprintId !== null && this.sprintId !== sprintId && this.pending.length > 0) this.flush();
    this.sprintId = sprintId;
    this.pending.push(change);
    this.message = null;
    this.stopTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, NOTES_SAVE_DELAY_MS);
    this.changed();
  }

  /** 待っている操作をすぐ送る(3 秒たった、スプリントを移った、画面を離れた) */
  flush() {
    this.stopTimer();
    if (this.pending.length === 0 || this.sprintId === null) return;
    if (this.inflight !== null) {
      this.sendAfter = true;
      return;
    }
    const sent = { sprintId: this.sprintId, changes: this.pending };
    this.pending = [];
    this.inflight = sent;
    this.changed();
    void this.send(sent);
  }

  private async send(sent: { sprintId: string; changes: ItemChange[] }) {
    try {
      const result = await saveItems(sent.sprintId, sent.changes);
      if (result.kind === 'saved') {
        // 返ってきた議題は、このスプリントのページの議題(引き継ぎではない)
        setNotes(this.queryClient, sent.sprintId, (notes) => ({
          ...notes,
          agenda: result.agenda,
          agendaFrom: null,
          nextActions: result.nextActions,
        }));
      } else {
        // 見つからなくなったスプリントか、接続設定が無い。読み直すと画面がそれを出す
        this.reload();
      }
    } catch (err) {
      this.message = saveFailureMessage(err instanceof ApiFailure ? err.failure : { kind: 'failed' }, '議題と NextAction');
      this.reload();
    } finally {
      this.inflight = null;
      this.changed();
      if (this.sendAfter) {
        this.sendAfter = false;
        this.flush();
      }
    }
  }

  private stopTimer() {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
  }
}

export const ItemChangesContext = createContext<ItemChanges | null>(null);

export function useItemChanges(): ItemChanges {
  const changes = useContext(ItemChangesContext);
  if (changes === null) throw new Error('ItemChangesContext がありません');
  useSyncExternalStore(changes.subscribe, changes.getVersion);
  return changes;
}

/** 議事録の書きかけを分けるキー。スプリントと日付 */
export const minutesKey = (sprintId: string, date: string) => `${sprintId} ${date}`;
const keyParts = (key: string) => {
  const at = key.lastIndexOf(' ');
  return { sprintId: key.slice(0, at), date: key.slice(at + 1) };
};

async function sendMinutes(key: string, _field: 'minutes', base: string, value: string): Promise<TextSave> {
  const { sprintId, date } = keyParts(key);
  const result = await saveMinutes(sprintId, date, base, value);
  switch (result.kind) {
    case 'saved':
      return { kind: 'saved', value: result.text, rev: null };
    case 'invalidMinutes':
      return { kind: 'rejected', message: MINUTES_HEADING_MESSAGE };
    case 'conflict':
      // Wiki のページを最後に変えた人を読むクエリは無いので、名前は出さない(ゴールと同じ)
      return { kind: 'conflict', latest: result.latest, rev: null, both: result.both, by: null };
    case 'dayNotFound':
    case 'sprintNotFound':
      return { kind: 'notFound' };
    case 'notConfigured':
      return result;
  }
}

/**
 * 議事録の書きかけと、日ごとの保存の列(計画 sprint-notes の D4)。ゴールと同じ部品を、スプリントと日付のキーで使う。
 * 離れたときか 3 秒手を止めたときに送る。画面の枠の側に 1 つだけ持つ
 */
export class MinutesEdits extends TextEdits<'minutes', string> {
  constructor(queryClient: QueryClient, reloadSprintBoard: () => void) {
    super({
      labels: { minutes: '議事録' },
      conflictReminder: '先に DevOps で議事録が変わっていました。議事録の欄で、残す内容を選んでください',
      failureMessage: (err) => saveFailureMessage(err instanceof ApiFailure ? err.failure : { kind: 'failed' }, '議事録'),
      send: sendMinutes,
      cancelReads: (key) => queryClient.cancelQueries({ queryKey: BOARD_QUERY, predicate: isBoardOf(keyParts(key).sprintId) }),
      setServer: (key, _field, value) => {
        const { sprintId, date } = keyParts(key);
        setNotes(queryClient, sprintId, (notes) => ({
          ...notes,
          minutes: notes.minutes.map((m) => (m.date === date ? { ...m, text: value } : m)),
        }));
      },
      onSaved: () => {},
      onNotFound: reloadSprintBoard,
      onNotConfigured: reloadSprintBoard,
      // サーバーは前後の空白を除いて保存する
      normalize: (value) => value.trim(),
      idleMs: NOTES_SAVE_DELAY_MS,
    });
  }
}

export const MinutesEditsContext = createContext<MinutesEdits | null>(null);

export function useMinutesEdits(): MinutesEdits {
  const edits = useContext(MinutesEditsContext);
  if (edits === null) throw new Error('MinutesEditsContext がありません');
  useSyncExternalStore(edits.subscribe, edits.getVersion);
  return edits;
}
