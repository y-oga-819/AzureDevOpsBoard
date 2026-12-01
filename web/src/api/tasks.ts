import { ApiFailure, failureOf } from './connection';
import type { TaskState } from './sprint-board';

/** タスクの状態を変えた結果(PATCH /api/tasks/:id/state。計画 task-state) */
export type ChangeStateResult =
  | { kind: 'saved'; task: { id: number; rev: number; state: TaskState } }
  /** 先に状態が変わっていた。latest は今の状態 */
  | { kind: 'conflict'; latest: { state: TaskState } }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/**
 * タスクの状態を変える。base は画面で見た状態で、サーバーが最新と比べて競合を決める(計画 conflict-resolution)。
 * 失敗したら、理由を持った ApiFailure を throw する
 */
export async function changeTaskState(id: number, base: TaskState, state: TaskState): Promise<ChangeStateResult> {
  let response: Response;
  try {
    response = await fetch(`/api/tasks/${id}/state`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ base, state }),
    });
  } catch {
    throw new ApiFailure({ kind: 'failed' });
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiFailure(failureOf(response.status, body));
  return body as ChangeStateResult;
}

/** タスク詳細(GET /api/tasks/:id。計画 task-assignee)。rev は保存の結果のどちらが新しいかを比べるだけで、出さない */
export interface TaskDetail {
  id: number;
  rev: number;
  title: string;
  state: TaskState;
  /** チームのスプリントの id。入っていなければ null。スプリントを変えるときに見た値として送る */
  sprintId: string | null;
  /** チームのスプリントに入っていなければ null */
  sprintName: string | null;
  assignee: { displayName: string } | null;
  /** 担当が自分か。サーバーが決める */
  assignedToMe: boolean;
  /** 親 PBI。題名が読めなければ title は null */
  parent: { id: number; title: string | null } | null;
  /** メモ。テキストとして出し、HTML として出さない */
  memo: string;
  /** 依存するタスク(依存の順)。題名と状態は読めなければ null(計画 task-dependency) */
  predecessors: Predecessor[];
  /** 最後に変えた人の表示名(読めなければ null)と、それが自分か(サーバーが決める)と、時刻(ISO 8601) */
  lastChange: { by: string | null; byMe: boolean; at: string };
}

export type TaskDetailView = { kind: 'found'; task: TaskDetail } | { kind: 'notFound' } | { kind: 'notConfigured' };

/** 担当を変えた結果(PATCH /api/tasks/:id/assignee) */
export type ChangeAssigneeResult =
  | { kind: 'saved'; task: { id: number; rev: number; assignee: { displayName: string } | null; assignedToMe: boolean } }
  /** 先に担当が変わっていた。latest は今の担当 */
  | { kind: 'conflict'; latest: { assignee: { displayName: string } | null; assignedToMe: boolean } }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

export async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { credentials: 'same-origin', ...init });
  } catch {
    throw new ApiFailure({ kind: 'failed' });
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiFailure(failureOf(response.status, body));
  return body as T;
}

/** タスク詳細を読む。失敗したら、理由を持った ApiFailure を throw する */
export function fetchTaskDetail(id: number): Promise<TaskDetailView> {
  return call<TaskDetailView>(`/api/tasks/${id}`);
}

/** 画面で見た担当。DevOps の利用者の ID は持たないので、他の人は表示名で表す */
export type SeenAssignee = 'me' | 'none' | { other: string };

/** 担当を自分にする('me')か、自分の担当を外す(null)。担当にする人はサーバーが決める。base は画面で見た担当 */
export function changeTaskAssignee(id: number, base: SeenAssignee, assignee: 'me' | null): Promise<ChangeAssigneeResult> {
  return call<ChangeAssigneeResult>(`/api/tasks/${id}/assignee`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ base, assignee }),
  });
}

/** タイトルを変えた結果(PATCH /api/tasks/:id/title。計画 task-text-autosave) */
export type ChangeTitleResult =
  /** title はサーバーが整えた値(改行をスペースに、前後の空白を除く) */
  | { kind: 'saved'; task: { id: number; rev: number; title: string } }
  | { kind: 'invalidTitle'; reason: 'empty' }
  | { kind: 'invalidTitle'; reason: 'tooLong'; maxLength: number }
  /** 他の人が同じ項目を先に変えていた。何も保存していない */
  /** changedBy は最新を書いた人の表示名。分からなければ null */
  | { kind: 'conflict'; latest: { rev: number; title: string; changedBy: string | null } }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/** メモを変えた結果(PATCH /api/tasks/:id/memo) */
export type ChangeMemoResult =
  | { kind: 'saved'; task: { id: number; rev: number; memo: string } }
  | { kind: 'invalidMemo'; reason: 'tooLong'; maxLength: number }
  /** both は「両方を残して編集」で入力欄に入れる内容。まとめ方はサーバーが決める */
  | { kind: 'conflict'; latest: { rev: number; memo: string; changedBy: string | null }; both: string }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/** タイトルを変える。base は書き始めたときに元にした値。rev は送らず、競合はサーバーが決める */
export function changeTaskTitle(id: number, base: string, title: string): Promise<ChangeTitleResult> {
  return call<ChangeTitleResult>(`/api/tasks/${id}/title`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ base, title }),
  });
}

/** メモを変える。base は書き始めたときに元にした値 */
export function changeTaskMemo(id: number, base: string, memo: string): Promise<ChangeMemoResult> {
  return call<ChangeMemoResult>(`/api/tasks/${id}/memo`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ base, memo }),
  });
}

/** タスクを作った結果(POST /api/tasks。計画 task-create) */
export type CreateTaskResult =
  | { kind: 'created'; task: { id: number } }
  | { kind: 'invalidTitle'; reason: 'empty' }
  | { kind: 'invalidTitle'; reason: 'tooLong'; maxLength: number }
  /** 親の PBI が無いか、取り下げてある */
  | { kind: 'parentNotFound' }
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

/**
 * タスクを作る。parentId が null なら PBI の無いチームタスク、sprintId が null ならスプリント未設定。
 * スプリントのパスはサーバーが id から決める。失敗したら、理由を持った ApiFailure を throw する
 */
export function createTask(input: { title: string; parentId: number | null; sprintId: string | null }): Promise<CreateTaskResult> {
  return call<CreateTaskResult>('/api/tasks', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
}

/** チームタスクに親を付けた結果(PATCH /api/tasks/:id/parent。計画 task-parking) */
export type AttachTaskResult =
  | { kind: 'saved'; task: { id: number } }
  /** タスクが無いか、取り下げてある */
  | { kind: 'notFound' }
  /** 未完了のチームタスクではもう無い(他の人が先に動かした) */
  | { kind: 'notTeamTask' }
  /** PBI が無いか、完了か取り下げてある */
  | { kind: 'parentNotFound' }
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

/** チームタスクを取り下げた結果(POST /api/tasks/:id/remove) */
export type RemoveTaskResult = { kind: 'removed' } | { kind: 'notFound' } | { kind: 'notTeamTask' } | { kind: 'notConfigured' };

/** チームタスクを PBI のタスクにする。sprintId は一覧が返した足す先を送り返すだけ */
export function attachTask(id: number, parentId: number, sprintId: string | null): Promise<AttachTaskResult> {
  return call<AttachTaskResult>(`/api/tasks/${id}/parent`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ parentId, sprintId }),
  });
}

/** チームタスクを取り下げる */
export function removeTask(id: number): Promise<RemoveTaskResult> {
  return call<RemoveTaskResult>(`/api/tasks/${id}/remove`, { method: 'POST' });
}

/** タスク詳細のスプリントと親ストーリーの候補(GET /api/tasks/choices。計画 task-move) */
export type TaskChoicesView =
  { kind: 'found'; sprints: { id: string; name: string }[]; parents: { id: number; title: string }[] } | { kind: 'notConfigured' };

export function fetchTaskChoices(): Promise<TaskChoicesView> {
  return call<TaskChoicesView>('/api/tasks/choices');
}

/** スプリントを変えた結果(PATCH /api/tasks/:id/sprint) */
export type ChangeSprintResult =
  | { kind: 'saved'; task: { id: number; rev: number; sprintId: string | null; sprintName: string | null } }
  /** 先にスプリントが変わっていた。sprintName は今のスプリント(未設定なら null) */
  | { kind: 'conflict'; latest: { sprintName: string | null } }
  | { kind: 'sprintNotFound' }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/** スプリントを変える。base は画面で見たスプリントの id、sprintId は選んだスプリント(null は未設定) */
export function changeTaskSprint(id: number, base: string | null, sprintId: string | null): Promise<ChangeSprintResult> {
  return call<ChangeSprintResult>(`/api/tasks/${id}/sprint`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ base, sprintId }),
  });
}

/** 親ストーリーを変えた結果(PATCH /api/tasks/:id/parent-story) */
export type ChangeParentResult =
  | { kind: 'saved'; task: { id: number; rev: number; parent: TaskDetail['parent'] } }
  /** 先に親が変わっていた。parent は今の親(なしなら null) */
  | { kind: 'conflict'; latest: { parent: TaskDetail['parent'] } }
  | { kind: 'parentNotFound' }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/** 親ストーリーを変える。base は画面で見た親の番号、parentId は選んだストーリー(null はなし。チームタスクにする) */
export function changeTaskParent(id: number, base: number | null, parentId: number | null): Promise<ChangeParentResult> {
  return call<ChangeParentResult>(`/api/tasks/${id}/parent-story`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ base, parentId }),
  });
}

/** 依存するタスク 1 件。題名と状態は読めなければ null(消された、取り下げた) */
export type Predecessor = { id: number; title: string | null; state: TaskState | null };

/** 依存するタスクの候補(GET /api/tasks/:id/predecessor-choices。計画 task-dependency) */
export type PredecessorChoicesView =
  { kind: 'found'; tasks: { id: number; title: string }[] } | { kind: 'notFound' } | { kind: 'notConfigured' };

/** 依存を足した・外した結果 */
export type ChangeDependencyResult =
  | { kind: 'saved'; task: { id: number; rev: number; predecessors: Predecessor[] } }
  /** 足すと循環になる。何も保存していない */
  | { kind: 'cycle' }
  /** 足すタスクが無いか、取り下げてある */
  | { kind: 'predecessorNotFound' }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

export function fetchPredecessorChoices(id: number): Promise<PredecessorChoicesView> {
  return call<PredecessorChoicesView>(`/api/tasks/${id}/predecessor-choices`);
}

/** 依存の先を足す。もう足してあれば何も変えない */
export function addTaskPredecessor(id: number, predecessorId: number): Promise<ChangeDependencyResult> {
  return call<ChangeDependencyResult>(`/api/tasks/${id}/predecessors`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ predecessorId }),
  });
}

/** 依存の先を外す。もう無ければ何も変えない */
export function removeTaskPredecessor(id: number, predecessorId: number): Promise<ChangeDependencyResult> {
  return call<ChangeDependencyResult>(`/api/tasks/${id}/predecessors/${predecessorId}`, { method: 'DELETE' });
}
