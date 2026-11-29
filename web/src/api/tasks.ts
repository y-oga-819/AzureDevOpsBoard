import { ApiFailure, failureOf } from './connection';
import type { TaskState } from './sprint-board';

/** タスクの状態を変えた結果(PATCH /api/tasks/:id/state。計画 task-state) */
export type ChangeStateResult =
  | { kind: 'saved'; task: { id: number; rev: number; state: TaskState } }
  /** 画面が読んだ後に、他の人がこのタスクを変えた */
  | { kind: 'conflict' }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/** タスクの状態を変える。rev はスプリント画面で読んだもの。失敗したら、理由を持った ApiFailure を throw する */
export async function changeTaskState(id: number, rev: number, state: TaskState): Promise<ChangeStateResult> {
  let response: Response;
  try {
    response = await fetch(`/api/tasks/${id}/state`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rev, state }),
    });
  } catch {
    throw new ApiFailure({ kind: 'failed' });
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiFailure(failureOf(response.status, body));
  return body as ChangeStateResult;
}

/** タスク詳細(GET /api/tasks/:id。計画 task-assignee)。rev は担当や状態を変えるときに送り返すだけで、出さない */
export interface TaskDetail {
  id: number;
  rev: number;
  title: string;
  state: TaskState;
  /** チームのスプリントに入っていなければ null */
  sprintName: string | null;
  assignee: { displayName: string } | null;
  /** 担当が自分か。サーバーが決める */
  assignedToMe: boolean;
  /** 親 PBI。題名が読めなければ title は null */
  parent: { id: number; title: string | null } | null;
}

export type TaskDetailView = { kind: 'found'; task: TaskDetail } | { kind: 'notFound' } | { kind: 'notConfigured' };

/** 担当を変えた結果(PATCH /api/tasks/:id/assignee) */
export type ChangeAssigneeResult =
  | { kind: 'saved'; task: { id: number; rev: number; assignee: { displayName: string } | null; assignedToMe: boolean } }
  | { kind: 'conflict' }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

async function call<T>(path: string, init?: RequestInit): Promise<T> {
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

/** 担当を自分にする('me')か、自分の担当を外す(null)。担当にする人はサーバーが決める */
export function changeTaskAssignee(id: number, rev: number, assignee: 'me' | null): Promise<ChangeAssigneeResult> {
  return call<ChangeAssigneeResult>(`/api/tasks/${id}/assignee`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ rev, assignee }),
  });
}
