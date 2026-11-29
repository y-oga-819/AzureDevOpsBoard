import { call } from './tasks';

/**
 * 計画のペインが呼ぶサーバーの API(/api/plan/:sprintId の下。計画 sprint-planning-tab)。
 * どのタスクを入れるか・外してよいかはサーバーが最新を見て決める。失敗したら、理由を持った ApiFailure を throw する
 */

export type PlanResultKind = 'saved' | 'notFound' | 'done' | 'otherSprint' | 'inProgress' | 'busy';

export type SavePlanResult =
  { kind: 'done'; results: { id: number; kind: PlanResultKind }[] } | { kind: 'sprintNotFound' } | { kind: 'notConfigured' };

export type DropPbiResult =
  | { kind: 'saved'; added: number; skipped: number }
  /** 実タスクが無かったので「タスク分解」を作って、このスプリントに入れた */
  | { kind: 'decomposed' }
  | { kind: 'parentNotFound' }
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

export type DropTeamTaskResult =
  | { kind: 'saved' }
  | { kind: 'notFound' }
  | { kind: 'notTeamTask' }
  | { kind: 'otherSprint'; sprintName: string }
  | { kind: 'busy' }
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

const json = (body: unknown): RequestInit => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** チェックの付け外しをまとめて保存する。planned はスプリントに入れるか */
export function savePlanChanges(sprintId: string, changes: { id: number; planned: boolean }[]): Promise<SavePlanResult> {
  return call<SavePlanResult>(`/api/plan/${encodeURIComponent(sprintId)}/tasks`, { method: 'PUT', ...json({ changes }) });
}

/** PBI を計画に落とす */
export function dropPbi(sprintId: string, pbiId: number): Promise<DropPbiResult> {
  return call<DropPbiResult>(`/api/plan/${encodeURIComponent(sprintId)}/pbis/${pbiId}`, { method: 'POST' });
}

/** チームタスクを計画に落とす */
export function dropTeamTask(sprintId: string, taskId: number): Promise<DropTeamTaskResult> {
  return call<DropTeamTaskResult>(`/api/plan/${encodeURIComponent(sprintId)}/team-tasks/${taskId}`, { method: 'POST' });
}
