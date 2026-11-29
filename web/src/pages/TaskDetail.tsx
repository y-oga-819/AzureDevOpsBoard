import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiFailure, type Failure } from '../api/connection';
import type { TaskState } from '../api/sprint-board';
import {
  changeTaskAssignee,
  changeTaskState,
  fetchTaskDetail,
  type SeenAssignee,
  type TaskDetail as Detail,
  type TaskDetailView,
} from '../api/tasks';
import { changeMessage, externalChange, type ExternalChange } from './external-change';
import { failureMessage, saveFailureMessage } from './load-failure';
import { TASK_DETAIL_QUERY, useTaskEdits, type ConflictChoice, type TextField } from './task-edits';

const STATE_LABELS: Record<TaskState, string> = { todo: '未着手', inProgress: '進行中', done: '完了' };
const STATES: readonly TaskState[] = ['todo', 'inProgress', 'done'];

type SaveResult =
  | { kind: 'saved'; change: Partial<Detail> }
  /** 先に同じ項目が変わっていた。what は「担当が「dev2」」のように、何に変わっていたか */
  | { kind: 'conflict'; what: string }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/** 詳細の読み取りに、開いている間の読み直しで分かった他の人の変更を付けたもの(計画 external-change-notice) */
type Loaded = TaskDetailView & { change?: ExternalChange };

/** 画面で見た担当。他の人は表示名で送る(計画 conflict-resolution) */
const seenAssignee = (task: Detail): SeenAssignee =>
  task.assignee === null ? 'none' : task.assignedToMe ? 'me' : { other: task.assignee.displayName };
const assigneeLabel = (latest: { assignee: { displayName: string } | null }) => latest.assignee?.displayName ?? '未割当';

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
  /** 開いたあとの最初の読み取りが終わったか。開いたとき(開き直しも)の読み取りでは、外部で更新を知らせない(計画 external-change-notice) */
  const opened = useRef(false);
  const query = useQuery<Loaded>({
    queryKey,
    queryFn: async () => {
      const next = await fetchTaskDetail(id);
      // 比べるのは届いた時点の表示。読んでいる間に入れた自分の保存の結果を、他の人の変更と取り違えないため
      const shown = queryClient.getQueryData<Loaded>(queryKey);
      if (!opened.current || shown?.kind !== 'found' || next.kind !== 'found') return next;
      const change = externalChange(shown.task, next.task);
      return change === null ? next : { ...next, change };
    },
  });
  useEffect(() => {
    if (query.isFetchedAfterMount) opened.current = true;
  }, [query.isFetchedAfterMount]);
  // 外部で更新のお知らせ。詳細を閉じるか、他の人の次の変更まで残す。開いたときに読み取りに付いていたものは出さない
  const incoming = query.data?.kind === 'found' ? (query.data.change ?? null) : null;
  const [external, setExternal] = useState<{ seen: ExternalChange | null; shown: ExternalChange | null }>({ seen: incoming, shown: null });
  if (incoming !== external.seen) setExternal({ seen: incoming, shown: incoming ?? external.shown });
  const edits = useTaskEdits();
  const text = edits.of(id);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const stateId = useId();
  const memoId = useId();
  const memoRef = useRef<HTMLTextAreaElement>(null);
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
            // 自分が別のタブや DevOps で変えた場合もあるので「他の人が」とは書かない(計画 conflict-resolution)
            setNotice(`先に${result.what}に変わっていたので、最新の内容を読み直しました。変えるときは、もう一度操作してください`);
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
      const result = await changeTaskAssignee(task.id, seenAssignee(task), assignee);
      if (result.kind === 'conflict') return { kind: 'conflict', what: `担当が「${assigneeLabel(result.latest)}」` };
      if (result.kind !== 'saved') return result;
      const { rev, assignee: saved, assignedToMe } = result.task;
      return { kind: 'saved', change: { rev, assignee: saved, assignedToMe } };
    });
  const changeState = (task: Detail, state: TaskState) => {
    if (state === task.state) return;
    save(async () => {
      const result = await changeTaskState(task.id, task.state, state);
      if (result.kind === 'conflict') return { kind: 'conflict', what: `状態が「${STATE_LABELS[result.latest.state]}」` };
      if (result.kind !== 'saved') return result;
      return { kind: 'saved', change: { rev: result.task.rev, state: result.task.state } };
    });
  };

  const found = query.data?.kind === 'found' ? query.data.task : null;
  /** 入力欄の値。書きかけがあれば、読んだ値より書きかけを出す(読み直しで消さない) */
  const shown = (task: Detail, field: TextField) => text.drafts[field]?.value ?? task[field];
  const textInput = (task: Detail, field: TextField) => ({
    value: shown(task, field),
    // 比較パネルがある間は直せない。直せると「両方を残して編集」の内容が直した分を消すため(計画 conflict-resolution)
    readOnly: text.conflicts[field] !== undefined,
    onChange: (e: { target: { value: string } }) => edits.edit(task.id, field, task[field], e.target.value),
    onBlur: () => edits.leave(task.id, field),
  });
  const choose = (field: TextField, choice: ConflictChoice) => {
    edits.resolve(id, field, choice);
    if (choice === 'both') memoRef.current?.focus();
  };
  const conflictPanel = (task: Detail, field: TextField) => {
    const conflict = text.conflicts[field];
    if (conflict === undefined) return null;
    return (
      <ConflictPanel
        label={field === 'title' ? 'タイトル' : 'メモ'}
        mine={shown(task, field)}
        latest={conflict.latest}
        latestBy={conflict.by}
        canKeepBoth={conflict.both !== null}
        onChoose={(choice) => choose(field, choice)}
      />
    );
  };
  const message = notice ?? text.error ?? edits.conflictMessage(id);
  const externalMessage =
    external.shown === null
      ? null
      : changeMessage(external.shown, (field) =>
          field === 'title' || field === 'memo'
            ? text.conflicts[field] !== undefined
              ? 'panel'
              : text.drafts[field] !== undefined
                ? 'draft'
                : 'applied'
            : 'applied',
        );
  return (
    <>
      <div className="drawer-head">
        <div className="drawer-title">
          {found !== null && (
            <>
              <div className="sub">タスク #{found.id}</div>
              {/* 入力中も止めない。止めると入力中の文字が失われる(計画 task-text-autosave の D8) */}
              <input className="title-input" aria-label="タイトル" {...textInput(found, 'title')} />
              {conflictPanel(found, 'title')}
            </>
          )}
        </div>
        <button type="button" className="icon-button" aria-label="閉じる" onClick={onClose}>
          ×
        </button>
      </div>

      {found !== null && externalMessage !== null && (
        <div className="notice is-info external-change" role="status">
          <b>外部で更新</b>
          <span>{externalMessage}</span>
        </div>
      )}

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
            {conflictPanel(found, 'memo')}
            <textarea id={memoId} ref={memoRef} rows={6} {...textInput(found, 'memo')} />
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

/**
 * 同じ項目が先に変わっていたときの比較パネル(画面イメージのタスク詳細「メモが競合しています」。計画 conflict-resolution)。
 * 内容は利用者の入力なので、HTML にせずテキストとして出す(セキュリティで守ること)
 */
function ConflictPanel({
  label,
  mine,
  latest,
  latestBy,
  canKeepBoth,
  onChoose,
}: {
  label: string;
  mine: string;
  latest: string;
  /** 最新を書いた人の表示名。分からなければ出さない */
  latestBy: string | null;
  canKeepBoth: boolean;
  onChoose: (choice: ConflictChoice) => void;
}) {
  const headId = useId();
  const mineId = useId();
  const latestId = useId();
  return (
    <div className="conflict" role="group" aria-labelledby={headId}>
      <div id={headId} className="conflict-head">
        {label}が競合しています
      </div>
      <div className="conflict-cols">
        <div className="conflict-col">
          <div id={mineId} className="conflict-label">
            あなたの編集
          </div>
          <div className="conflict-text" aria-labelledby={mineId}>
            {mine}
          </div>
        </div>
        <div className="conflict-col">
          <div id={latestId} className="conflict-label">
            {latestBy === null ? 'DevOps の最新' : `DevOps の最新(${latestBy})`}
          </div>
          <div className="conflict-text" aria-labelledby={latestId}>
            {latest}
          </div>
        </div>
      </div>
      <div className="conflict-actions">
        {canKeepBoth && (
          <button type="button" className="is-primary" onClick={() => onChoose('both')}>
            両方を残して編集
          </button>
        )}
        <button type="button" onClick={() => onChoose('latest')}>
          DevOps の内容を使う
        </button>
        <button type="button" onClick={() => onChoose('mine')}>
          自分の内容で上書き
        </button>
      </div>
    </div>
  );
}
