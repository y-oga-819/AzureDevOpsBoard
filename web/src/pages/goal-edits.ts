import type { Query, QueryClient } from '@tanstack/react-query';
import { createContext, useContext, useSyncExternalStore } from 'react';
import { BACKLOG_QUERY, type Backlog } from '../api/backlog';
import { ApiFailure } from '../api/connection';
import { saveGoal } from '../api/goal';
import { saveFailureMessage } from './load-failure';
import { TextEdits, type TextSave } from './text-edits';

/** 3 秒手を止めたら保存する(計画 sprint-goal) */
export const GOAL_IDLE_MS = 3000;

/** 計画のペインで、そのスプリントを選んでいる一覧の読み取りか。既定のスプリントは 'default' のキーで持つので、中身で選ぶ */
const isPlanOf = (sprintId: string) => (query: Query) => {
  const data = query.state.data as Backlog | undefined;
  return data?.kind === 'found' && data.plan.selected?.id === sprintId;
};

async function send(sprintId: string, _field: 'goal', base: string, value: string): Promise<TextSave> {
  const result = await saveGoal(sprintId, base, value);
  switch (result.kind) {
    case 'saved':
      return { kind: 'saved', value: result.goal, rev: null };
    case 'conflict':
      // メモ用のタスクを最後に変えた人は読んでいないので、名前は出さない(計画 sprint-goal の D8)
      return { kind: 'conflict', latest: result.latest, rev: null, both: result.both, by: null };
    case 'sprintNotFound':
      // 選べなくなったスプリント。読み直すと既定のスプリントに戻る
      return { kind: 'notFound' };
    case 'notConfigured':
      return result;
  }
}

/**
 * 計画のペインのスプリントゴールの書きかけと、スプリントごとの保存の列(計画 sprint-goal)。タスクと PBI と同じ部品を、スプリントの id で使う。
 * 画面の枠の側に 1 つだけ持つ
 */
export class GoalEdits extends TextEdits<'goal', string> {
  constructor(queryClient: QueryClient, reloadSprintBoard: () => void) {
    const reloadBacklog = () => void queryClient.invalidateQueries({ queryKey: BACKLOG_QUERY });
    super({
      labels: { goal: 'ゴール' },
      conflictReminder: '先に DevOps でゴールが変わっていました。計画のペインで、残す内容を選んでください',
      // 何を変えられなかったかを「タスク」でなく「スプリントゴール」と出す(計画 devops-sprint-notes-read の D4)
      failureMessage: (err) => saveFailureMessage(err instanceof ApiFailure ? err.failure : { kind: 'failed' }, 'スプリントゴール'),
      send,
      // 取り消すのは、そのスプリントを選んでいる読み取りだけ。全部を止めると、切り替えた先のスプリントの読み取りまで止まる
      cancelReads: (sprintId) => queryClient.cancelQueries({ queryKey: BACKLOG_QUERY, predicate: isPlanOf(sprintId) }),
      setServer: (sprintId, _field, value) => {
        for (const query of queryClient.getQueryCache().findAll({ queryKey: BACKLOG_QUERY, predicate: isPlanOf(sprintId) })) {
          queryClient.setQueryData<Backlog>(query.queryKey, (current) =>
            current?.kind === 'found' ? { ...current, plan: { ...current.plan, goal: value } } : current,
          );
        }
      },
      // スプリント画面にもゴールが出る
      onSaved: reloadSprintBoard,
      onNotFound: reloadBacklog,
      onNotConfigured: reloadBacklog,
      // サーバーは前後の空白を除いて保存する
      normalize: (value) => value.trim(),
      // 3 秒手を止めたら、離れなくても送る
      idleMs: GOAL_IDLE_MS,
    });
  }
}

export const GoalEditsContext = createContext<GoalEdits | null>(null);

/** ゴールの書きかけと保存の列。変わったら描き直す */
export function useGoalEdits(): GoalEdits {
  const edits = useContext(GoalEditsContext);
  if (edits === null) throw new Error('GoalEditsContext がありません');
  useSyncExternalStore(edits.subscribe, edits.getVersion);
  return edits;
}
