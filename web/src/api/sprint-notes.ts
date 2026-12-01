import { call } from './tasks';

/** NextAction の 1 項目 */
export interface NextAction {
  text: string;
  done: boolean;
}

/** スプリント画面のゴール・朝会アジェンダ・NextAction・議事録(GET /api/sprint-board の notes。計画 sprint-notes) */
export interface SprintNotes {
  /** ゴール。無ければ '' */
  goal: string;
  agenda: string[];
  /** 議題の節が無く、前のスプリントの議題を出しているとき、そのスプリントの名前 */
  agendaFrom: string | null;
  nextActions: NextAction[];
  /** 議事録を選べる日と、その日の議事録。日付の順 */
  minutes: { date: string; text: string }[];
  /** 今日がスプリントの中なら今日 */
  today: string | null;
  /** 保存先のメモ用のタスクの題名(DevOps でどのタスクを見ればよいか) */
  taskTitle: string;
}

export type ItemList = 'agenda' | 'nextActions';

/** 議題・NextAction の操作。項目は文字で探す(計画 sprint-notes の D7) */
export type ItemChange =
  | { list: ItemList; op: 'add'; text: string }
  | { list: ItemList; op: 'remove'; text: string }
  | { list: 'nextActions'; op: 'check'; text: string; done: boolean }
  | { list: 'agenda'; op: 'move'; text: string; before: string | null };

export type SaveItemsResult =
  { kind: 'saved'; agenda: string[]; nextActions: NextAction[] } | { kind: 'sprintNotFound' } | { kind: 'notConfigured' };

export type SaveMinutesResult =
  | { kind: 'saved'; text: string }
  | { kind: 'conflict'; latest: string; both: string }
  | { kind: 'dayNotFound' }
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

/** 議題・NextAction の操作をまとめて送る。失敗したら、理由を持った ApiFailure を throw する */
export function saveItems(sprintId: string, changes: readonly ItemChange[]): Promise<SaveItemsResult> {
  return call<SaveItemsResult>(`/api/sprint-notes/${encodeURIComponent(sprintId)}/items`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ changes }),
  });
}

/** その日の議事録を保存する。base は書き始めたときに元にした値 */
export function saveMinutes(sprintId: string, date: string, base: string, text: string): Promise<SaveMinutesResult> {
  return call<SaveMinutesResult>(`/api/sprint-notes/${encodeURIComponent(sprintId)}/minutes/${encodeURIComponent(date)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ base, text }),
  });
}
