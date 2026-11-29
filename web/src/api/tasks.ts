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
