import { call } from './tasks';

/** スプリントゴールの保存の結果(PUT /api/plan/:sprintId/goal。計画 sprint-goal) */
export type SaveGoalResult =
  | { kind: 'saved'; goal: string }
  /** 行の先頭に「##」がある(Wiki の見出しになる) */
  | { kind: 'invalidGoal'; reason: 'heading' }
  /** 他の人が先にゴールを変えていた。both は「両方を残して編集」の内容 */
  | { kind: 'conflict'; latest: string; both: string }
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

/** スプリントゴールを保存する。base は書き始めたときに元にした値。失敗したら、理由を持った ApiFailure を throw する */
export function saveGoal(sprintId: string, base: string, goal: string): Promise<SaveGoalResult> {
  return call<SaveGoalResult>(`/api/plan/${encodeURIComponent(sprintId)}/goal`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ base, goal }),
  });
}
