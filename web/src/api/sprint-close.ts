import { call } from './tasks';

/**
 * スプリントを締める API(/api/sprint-close/:sprintId の下。計画 sprint-close)。
 * どのタスクを外すかはサーバーが最新を見て決める。失敗したら、理由を持った ApiFailure を throw する
 */

export interface CloseTask {
  id: number;
  title: string;
  state: 'todo' | 'inProgress';
  parentId: number | null;
}

export type ClosePreview =
  | {
      kind: 'found';
      sprint: { id: string; name: string; finishDate: string };
      /** 最終日より前か(一言添える。止めない) */
      beforeLastDay: boolean;
      /** スプリント未設定に戻るタスク */
      storyTasks: CloseTask[];
      /** タスク置き場へ移るタスク(チームタスク) */
      teamTasks: CloseTask[];
    }
  | { kind: 'sprintNotFound' }
  | { kind: 'notStarted' }
  | { kind: 'notConfigured' };

export type ReopenTo = 'todo' | 'inProgress' | null;

export type CloseResult =
  /** released は外したタスクの番号。元に戻すときに reopenTo と一緒に送り返す */
  | { kind: 'closed'; released: number[]; reopenTo: ReopenTo }
  /** 他の更新と重なって外せなかったタスクが残った(締めていない) */
  | { kind: 'incomplete'; released: number[]; remaining: number }
  | { kind: 'sprintNotFound' }
  | { kind: 'notStarted' }
  | { kind: 'notConfigured' };

export type UndoResult =
  { kind: 'undone'; restored: number[] } | { kind: 'notClosed' } | { kind: 'sprintNotFound' } | { kind: 'notConfigured' };

const path = (sprintId: string) => `/api/sprint-close/${encodeURIComponent(sprintId)}`;

/** 確認ダイアログの中身を読む */
export function fetchClosePreview(sprintId: string): Promise<ClosePreview> {
  return call<ClosePreview>(path(sprintId));
}

/** 締める */
export function closeSprint(sprintId: string): Promise<CloseResult> {
  return call<CloseResult>(path(sprintId), { method: 'POST' });
}

/** 締めた直後に元に戻す */
export function undoCloseSprint(sprintId: string, ids: number[], reopenTo: ReopenTo): Promise<UndoResult> {
  return call<UndoResult>(`${path(sprintId)}/undo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids, reopenTo }),
  });
}
