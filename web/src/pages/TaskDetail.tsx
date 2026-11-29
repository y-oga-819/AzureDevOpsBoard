import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { ApiFailure, type Failure } from '../api/connection';
import type { TaskState } from '../api/sprint-board';
import { changeTaskAssignee, changeTaskState, fetchTaskDetail, type TaskDetail as Detail, type TaskDetailView } from '../api/tasks';
import { failureMessage } from './load-failure';

/** タスク詳細の読み取りのキー。カンバンでタスクを動かしたときも読み直す(計画 task-assignee の同時の操作の表) */
export const TASK_DETAIL_QUERY = ['task'] as const;

const STATE_LABELS: Record<TaskState, string> = { todo: '未着手', inProgress: '進行中', done: '完了' };
const STATES: readonly TaskState[] = ['todo', 'inProgress', 'done'];

/** 12:06。保存できた時刻を PC の時刻の時:分で出す(計画 task-assignee の D8) */
const clock = (date: Date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

type SaveResult = { kind: 'saved'; change: Partial<Detail> } | { kind: 'conflict' } | { kind: 'notFound' } | { kind: 'notConfigured' };

/**
 * タスク詳細(画面イメージのタスク詳細ドロワー)。担当を自分にする・外すことと、状態を変えることができる。
 * 開くタスクが変わったら中身を作り直し、前のタスクの知らせや「保存済み」を出さない(計画 task-assignee の同時の操作の表)
 */
export function TaskDetail({ id, onClose, onSaved }: { id: number; onClose: () => void; onSaved: () => void }) {
  return (
    <aside className="drawer" aria-label="タスク詳細">
      <DetailBody key={id} id={id} onClose={onClose} onSaved={onSaved} />
    </aside>
  );
}

/** 先に画面を変えず、保存中は操作できなくし、応答の値を入れる(計画 task-assignee の D9) */
function DetailBody({ id, onClose, onSaved }: { id: number; onClose: () => void; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const queryKey = [...TASK_DETAIL_QUERY, id];
  const query = useQuery({ queryKey, queryFn: () => fetchTaskDetail(id) });
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const stateId = useId();

  const save = (send: () => Promise<SaveResult>) => {
    setSaving(true);
    setNotice(null);
    send().then(
      (result) => {
        setSaving(false);
        switch (result.kind) {
          case 'saved':
            queryClient.setQueryData<TaskDetailView>(queryKey, (current) =>
              current?.kind === 'found' ? { kind: 'found', task: { ...current.task, ...result.change } } : current,
            );
            setSavedAt(clock(new Date()));
            break;
          case 'conflict':
            setNotice('他の人が先にこのタスクを変えていたので、最新の内容を読み直しました。もう一度操作してください');
            void queryClient.invalidateQueries({ queryKey });
            break;
          case 'notFound':
            // 読み直すと「見つかりません」になる
            void queryClient.invalidateQueries({ queryKey });
            break;
          case 'notConfigured':
            // スプリント画面を読み直すと、接続設定へ移る
            break;
        }
        onSaved();
      },
      (err: unknown) => {
        setSaving(false);
        setNotice(saveFailureMessage(err instanceof ApiFailure ? err.failure : { kind: 'failed' }));
      },
    );
  };

  const assign = (task: Detail, assignee: 'me' | null) =>
    save(async () => {
      const result = await changeTaskAssignee(task.id, task.rev, assignee);
      if (result.kind !== 'saved') return result;
      const { rev, assignee: saved, assignedToMe } = result.task;
      return { kind: 'saved', change: { rev, assignee: saved, assignedToMe } };
    });
  const changeState = (task: Detail, state: TaskState) => {
    if (state === task.state) return;
    save(async () => {
      const result = await changeTaskState(task.id, task.rev, state);
      if (result.kind !== 'saved') return result;
      return { kind: 'saved', change: { rev: result.task.rev, state: result.task.state } };
    });
  };

  const found = query.data?.kind === 'found' ? query.data.task : null;
  return (
    <>
      <div className="drawer-head">
        <div className="drawer-title">
          {found !== null && (
            <>
              <div className="sub">タスク #{found.id}</div>
              <h2>{found.title}</h2>
            </>
          )}
        </div>
        <button type="button" className="icon-button" aria-label="閉じる" onClick={onClose}>
          ×
        </button>
      </div>

      {notice !== null && (
        <div className="notice is-error" role="alert">
          {notice}
        </div>
      )}

      {query.isPending ? (
        <div role="status">読み込んでいます…</div>
      ) : query.isError ? (
        <div className="notice is-error" role="alert">
          {loadFailureMessage(query.error instanceof ApiFailure ? query.error.failure : { kind: 'failed' })}
        </div>
      ) : query.data.kind === 'notFound' ? (
        <div className="notice is-warning" role="alert">
          このタスクは見つかりません。DevOps で消された可能性があります
        </div>
      ) : found === null ? null : (
        <>
          <dl className="detail-grid">
            <div className="field">
              <dt>
                <label htmlFor={stateId}>状態</label>
              </dt>
              <dd>
                <select
                  id={stateId}
                  value={found.state}
                  disabled={saving}
                  onChange={(e) => changeState(found, e.target.value as TaskState)}
                >
                  {STATES.map((s) => (
                    <option key={s} value={s}>
                      {STATE_LABELS[s]}
                    </option>
                  ))}
                </select>
              </dd>
            </div>
            <div className="field">
              <dt>スプリント</dt>
              <dd className="value">{found.sprintName ?? '未設定'}</dd>
            </div>
            <div className="field">
              <dt>担当</dt>
              <dd className="value assignee">
                <span className={found.assignee === null ? 'who is-none' : found.assignedToMe ? 'who is-me' : 'who'}>
                  {found.assignee === null
                    ? '未割当'
                    : found.assignedToMe
                      ? `${found.assignee.displayName}(あなた)`
                      : found.assignee.displayName}
                </span>
                {/* 外せるのは自分の担当だけ。他人への割り当ては出さない(計画 task-assignee の D3、D11) */}
                <button type="button" className="small" disabled={saving} onClick={() => assign(found, found.assignedToMe ? null : 'me')}>
                  {found.assignedToMe ? '外す' : '自分にする'}
                </button>
              </dd>
            </div>
            <div className="field">
              <dt>親PBI</dt>
              <dd className="value">
                {found.parent === null
                  ? 'なし(チームタスク)'
                  : found.parent.title === null
                    ? `#${found.parent.id}`
                    : `#${found.parent.id} ${found.parent.title}`}
              </dd>
            </div>
          </dl>
          <div className="save-status">
            <span className="dot" aria-hidden="true" />
            変更は自動で保存されます{saving ? ' ・ 保存しています…' : savedAt === null ? '' : ` ・ ${savedAt} 保存済み`}
          </div>
        </>
      )}
    </>
  );
}

/** 詳細を読めなかったときの案内。DevOps 版はまだ読めない(計画 task-assignee の D7) */
function loadFailureMessage(failure: Failure): string {
  switch (failure.kind) {
    case 'notImplemented':
      return 'この接続では、まだタスクの詳細を開けません(DevOps 版は準備中です)';
    case 'failed':
    case 'invalidOrganizationUrl':
    case 'invalidSettings':
      return 'タスクの詳細を読み込めませんでした。開き直してください';
    default:
      return failureMessage(failure);
  }
}

/** 担当や状態を変えられなかった理由ごとの知らせ。カンバンの文言(状態を「動かす」)とは分ける */
function saveFailureMessage(failure: Failure): string {
  switch (failure.kind) {
    case 'forbidden':
      return '書き込む権限がありません。PIM で writer を有効にしてから、もう一度操作してください';
    case 'signInRequired':
      return 'ログインが必要か、この組織に参加していません。接続設定でログインの状態を確かめてください';
    case 'notImplemented':
      return 'この接続では、まだタスクを変えられません(DevOps 版は準備中です)';
    default:
      return 'タスクを変えられませんでした。少し待ってから、もう一度操作してください';
  }
}
