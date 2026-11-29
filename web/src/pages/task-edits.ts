import type { QueryClient } from '@tanstack/react-query';
import { createContext, useContext, useSyncExternalStore } from 'react';
import { ApiFailure } from '../api/connection';
import { changeTaskMemo, changeTaskTitle, type TaskDetailView } from '../api/tasks';
import { saveFailureMessage } from './load-failure';
import { TextEdits, type TextEditState, type TextSave } from './text-edits';

export { clock, type ConflictChoice } from './text-edits';

/** タスク詳細の読み取りのキー。カンバンでタスクを動かしたときも読み直す(計画 task-assignee の同時の操作の表) */
export const TASK_DETAIL_QUERY = ['task'] as const;

export type TextField = 'title' | 'memo';
export type TaskEditState = TextEditState<TextField>;

/** タスクのタイトルとメモを送り、結果を項目によらない形にする */
async function send(id: number, field: TextField, base: string, value: string): Promise<TextSave> {
  if (field === 'title') {
    const result = await changeTaskTitle(id, base, value);
    switch (result.kind) {
      case 'saved':
        return { kind: 'saved', value: result.task.title, rev: result.task.rev };
      case 'invalidTitle':
        return result.reason === 'empty'
          ? { kind: 'invalid', reason: 'empty' }
          : { kind: 'invalid', reason: 'tooLong', maxLength: result.maxLength };
      case 'conflict':
        return { kind: 'conflict', latest: result.latest.title, rev: result.latest.rev, both: null, by: result.latest.changedBy ?? null };
      default:
        return result;
    }
  }
  const result = await changeTaskMemo(id, base, value);
  switch (result.kind) {
    case 'saved':
      return { kind: 'saved', value: result.task.memo, rev: result.task.rev };
    case 'invalidMemo':
      return { kind: 'invalid', reason: 'tooLong', maxLength: result.maxLength };
    case 'conflict':
      return {
        kind: 'conflict',
        latest: result.latest.memo,
        rev: result.latest.rev,
        both: result.both,
        by: result.latest.changedBy ?? null,
      };
    default:
      return result;
  }
}

/**
 * タスクのタイトルとメモの書きかけと、タスクごとの保存の列(計画 task-text-autosave の D3、D4)。
 * 画面の枠の側に 1 つだけ持ち、タスク詳細を閉じても、スプリントを移っても消さない
 */
export class TaskEdits extends TextEdits<TextField> {
  constructor(
    queryClient: QueryClient,
    /** スプリント画面(とバックログ画面)を読み直す(カードのタイトルを変えるため) */
    reloadBoard: () => void,
  ) {
    super({
      labels: { title: 'タイトル', memo: 'メモ' },
      conflictReminder: '先に DevOps で変わっていた内容があります。タスクを開いて、残す内容を選んでください',
      failureMessage: (err) => saveFailureMessage(err instanceof ApiFailure ? err.failure : { kind: 'failed' }),
      send,
      cancelReads: (id) => queryClient.cancelQueries({ queryKey: [...TASK_DETAIL_QUERY, id] }),
      // rev は新しいほうを残す
      setServer: (id, field, value, rev) =>
        queryClient.setQueryData<TaskDetailView>([...TASK_DETAIL_QUERY, id], (current) =>
          current?.kind === 'found'
            ? { kind: 'found', task: { ...current.task, rev: Math.max(rev ?? 0, current.task.rev), [field]: value } }
            : current,
        ),
      onSaved: (_id, field) => {
        if (field === 'title') reloadBoard();
      },
      onNotFound: (id) => {
        // 読み直すと「見つかりません」になり、スプリント画面からも消える
        void queryClient.invalidateQueries({ queryKey: [...TASK_DETAIL_QUERY, id] });
        reloadBoard();
      },
      // スプリント画面を読み直すと、接続設定へ移る
      onNotConfigured: reloadBoard,
    });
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
