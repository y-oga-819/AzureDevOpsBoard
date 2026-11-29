import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { ApiFailure, type Failure } from '../api/connection';
import type { TaskState } from '../api/sprint-board';
import { changeTaskAssignee, changeTaskState, fetchTaskDetail, type TaskDetail as Detail, type TaskDetailView } from '../api/tasks';
import { failureMessage, saveFailureMessage } from './load-failure';
import { TASK_DETAIL_QUERY, useTaskEdits, type TextField } from './task-edits';

const STATE_LABELS: Record<TaskState, string> = { todo: '未着手', inProgress: '進行中', done: '完了' };
const STATES: readonly TaskState[] = ['todo', 'inProgress', 'done'];

type SaveResult = { kind: 'saved'; change: Partial<Detail> } | { kind: 'conflict' } | { kind: 'notFound' } | { kind: 'notConfigured' };

/**
 * タスク詳細(画面イメージのタスク詳細ドロワー)。担当を自分にする・外すこと、状態を変えること、タイトルとメモを書くことができる。
 * 開くタスクが変わったら中身を作り直し、前のタスクの知らせを出さない(計画 task-assignee の同時の操作の表)。
 * タイトルとメモの書きかけと保存の様子は、閉じても消えない所(task-edits)に持つ(計画 task-text-autosave の D4)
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
  const edits = useTaskEdits();
  const text = edits.of(id);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const stateId = useId();
  const memoId = useId();
  // 担当と状態は、タイトルやメモの保存中も押せない(rev がずれて自分の保存どうしで競合しないため。計画 task-text-autosave の D8)
  const busy = saving || text.pending > 0;

  const save = (send: () => Promise<SaveResult>) => {
    setSaving(true);
    setNotice(null);
    send().then(
      async (result) => {
        // 送っている途中の読み取り(取り込みの読み直し)を止める。古い読み取りで、保存した内容と rev を戻さないため(計画 external-changes-sync)
        await queryClient.cancelQueries({ queryKey });
        setSaving(false);
        switch (result.kind) {
          case 'saved':
            queryClient.setQueryData<TaskDetailView>(queryKey, (current) =>
              current?.kind === 'found' ? { kind: 'found', task: { ...current.task, ...result.change } } : current,
            );
            edits.markSaved(id);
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
  /** 入力欄の値。書きかけがあれば、読んだ値より書きかけを出す(読み直しで消さない) */
  const shown = (task: Detail, field: TextField) => text.drafts[field]?.value ?? task[field];
  const textInput = (task: Detail, field: TextField) => ({
    value: shown(task, field),
    onChange: (e: { target: { value: string } }) => edits.edit(task.id, field, task[field], e.target.value),
    onBlur: () => edits.leave(task.id, field),
  });
  const latest = (field: TextField, label: string) =>
    text.latest[field] === undefined ? null : (
      <div className="latest">
        <span className="latest-label">DevOps の最新</span>
        {/* 利用者の入力なので、HTML にせず読み取り専用の欄の値として出す(セキュリティで守ること) */}
        <textarea readOnly aria-label={`DevOps の最新の${label}`} value={text.latest[field]} rows={field === 'title' ? 1 : 4} />
      </div>
    );
  const message = notice ?? text.error;
  return (
    <>
      <div className="drawer-head">
        <div className="drawer-title">
          {found !== null && (
            <>
              <div className="sub">タスク #{found.id}</div>
              {/* 入力中も止めない。止めると入力中の文字が失われる(計画 task-text-autosave の D8) */}
              <input className="title-input" aria-label="タイトル" {...textInput(found, 'title')} />
              {latest('title', 'タイトル')}
            </>
          )}
        </div>
        <button type="button" className="icon-button" aria-label="閉じる" onClick={onClose}>
          ×
        </button>
      </div>

      {message !== null && (
        <div className="notice is-error" role="alert">
          {message}
        </div>
      )}

      {query.isPending ? (
        <div role="status">読み込んでいます…</div>
      ) : query.data === undefined ? (
        <div className="notice is-error" role="alert">
          {/* 読み直しに失敗しても、前の中身があれば残す(計画 external-changes-sync) */}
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
                <select id={stateId} value={found.state} disabled={busy} onChange={(e) => changeState(found, e.target.value as TaskState)}>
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
                <button type="button" className="small" disabled={busy} onClick={() => assign(found, found.assignedToMe ? null : 'me')}>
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
          <div className="memo">
            <label htmlFor={memoId}>メモ</label>
            <textarea id={memoId} rows={6} {...textInput(found, 'memo')} />
            {latest('memo', 'メモ')}
          </div>
          <div className="save-status">
            <span className="dot" aria-hidden="true" />
            変更は自動で保存されます{busy ? ' ・ 保存しています…' : text.savedAt === null ? '' : ` ・ ${text.savedAt} 保存済み`}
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
