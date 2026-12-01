import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiFailure, type Failure } from '../api/connection';
import type { TaskState } from '../api/sprint-board';
import {
  addTaskPredecessor,
  changeTaskAssignee,
  changeTaskParent,
  changeTaskSprint,
  changeTaskState,
  fetchPredecessorChoices,
  fetchTaskChoices,
  fetchTaskDetail,
  removeTaskPredecessor,
  type ChangeDependencyResult,
  type Predecessor,
  type SeenAssignee,
  type TaskDetail as Detail,
  type TaskDetailView,
} from '../api/tasks';
import { changeMessage, externalChange, type ExternalChange } from './external-change';
import { failureMessage, saveFailureMessage } from './load-failure';
import { ConflictPanel } from './ConflictPanel';
import { HtmlField } from './HtmlField';
import { TASK_DETAIL_QUERY, useTaskEdits, type ConflictChoice, type TextField } from './task-edits';

const STATE_LABELS: Record<TaskState, string> = { todo: '未着手', inProgress: '進行中', done: '完了' };
const STATES: readonly TaskState[] = ['todo', 'inProgress', 'done'];

type SaveResult =
  | { kind: 'saved'; change: Partial<Detail> }
  /** 先に同じ項目が変わっていた。what は「担当が「dev2」」のように、何に変わっていたか */
  | { kind: 'conflict'; what: string }
  /** 選んだ先が見つからない、またはこの接続ではまだできない。message を出し、候補を読み直す(計画 task-move) */
  | { kind: 'rejected'; message: string }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/** 詳細の読み取りに、開いている間の読み直しで分かった他の人の変更を付けたもの(計画 external-change-notice) */
type Loaded = TaskDetailView & { change?: ExternalChange };

/** 画面で見た担当。他の人は表示名で送る(計画 conflict-resolution) */
const seenAssignee = (task: Detail): SeenAssignee =>
  task.assignee === null ? 'none' : task.assignedToMe ? 'me' : { other: task.assignee.displayName };
const assigneeLabel = (latest: { assignee: { displayName: string } | null }) => latest.assignee?.displayName ?? '未割当';
/** 親ストーリーの表示。題名が読めなければ番号だけ */
const parentLabel = (parent: Detail['parent']) =>
  parent === null ? 'なし(チームタスク)' : parent.title === null ? `#${parent.id}` : `#${parent.id} ${parent.title}`;
/** 依存するタスク 1 件の表示。「#132 題名(完了)」。読めなければ「#999(読めません)」 */
const predecessorLabel = (p: Predecessor) =>
  p.title === null || p.state === null ? `#${p.id}(読めません)` : `#${p.id} ${p.title}(${STATE_LABELS[p.state]})`;
/** 依存するタスクの候補。タスクごとに違う(同じスプリントと同じストーリー。計画 task-dependency の Q3) */
const predecessorChoicesQuery = (id: number) => ['predecessor-choices', id];
/** スプリントと親ストーリーの候補。タスクによらないので、詳細を開くたびに読み直さず 1 つを共有する(計画 task-move の D1) */
const TASK_CHOICES_QUERY = ['task-choices'];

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
  const choices = useQuery({ queryKey: TASK_CHOICES_QUERY, queryFn: fetchTaskChoices });
  const options = choices.data?.kind === 'found' ? choices.data : null;
  const edits = useTaskEdits();
  const text = edits.of(id);
  const [saving, setSaving] = useState(false);
  /** 「＋ 依存を追加」を押して、候補の選択欄を出しているか */
  const [adding, setAdding] = useState(false);
  const predecessorChoices = useQuery({
    queryKey: predecessorChoicesQuery(id),
    queryFn: () => fetchPredecessorChoices(id),
    enabled: adding,
  });
  const [notice, setNotice] = useState<string | null>(null);
  const stateId = useId();
  const sprintFieldId = useId();
  const parentFieldId = useId();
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
          case 'rejected':
            setNotice(result.message);
            void queryClient.invalidateQueries({ queryKey: TASK_CHOICES_QUERY });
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

  const changeSprint = (task: Detail, sprintId: string | null) =>
    save(async () => {
      const result = await changeTaskSprint(task.id, task.sprintId, sprintId);
      switch (result.kind) {
        case 'saved':
          return { kind: 'saved', change: { rev: result.task.rev, sprintId: result.task.sprintId, sprintName: result.task.sprintName } };
        case 'conflict':
          return { kind: 'conflict', what: `スプリントが「${result.latest.sprintName ?? '未設定'}」` };
        case 'sprintNotFound':
          return { kind: 'rejected', message: 'スプリントが見つかりません。DevOps で消された可能性があります。候補を読み直しました' };
        default:
          return result;
      }
    });
  const changeParent = (task: Detail, parentId: number | null) =>
    save(async () => {
      let result;
      try {
        result = await changeTaskParent(task.id, task.parent?.id ?? null, parentId);
      } catch (err) {
        // DevOps 版は親を外すだけの書き込みをまだ持たない(計画 task-move の D4)
        if (parentId === null && err instanceof ApiFailure && err.failure.kind === 'notImplemented') {
          return { kind: 'rejected', message: 'この接続では、まだ親を外せません(DevOps 版は準備中です)' };
        }
        throw err;
      }
      switch (result.kind) {
        case 'saved':
          return { kind: 'saved', change: { rev: result.task.rev, parent: result.task.parent } };
        case 'conflict':
          return { kind: 'conflict', what: `親ストーリーが「${parentLabel(result.latest.parent)}」` };
        case 'parentNotFound':
          return {
            kind: 'rejected',
            message: `#${parentId} のストーリーが見つかりません。完了したか、取り下げられた可能性があります。候補を読み直しました`,
          };
        default:
          return result;
      }
    });

  /** 依存を足す・外す。DevOps 版はまだ書けないので準備中と出す(計画 task-dependency の D4) */
  const changeDependency = (predecessorId: number, send: () => Promise<ChangeDependencyResult>) =>
    save(async () => {
      let result;
      try {
        result = await send();
      } catch (err) {
        if (err instanceof ApiFailure && err.failure.kind === 'notImplemented') {
          return { kind: 'rejected', message: 'この接続では、まだ依存を変えられません(DevOps 版は準備中です)' };
        }
        throw err;
      }
      switch (result.kind) {
        case 'saved':
          setAdding(false);
          return { kind: 'saved', change: { rev: result.task.rev, predecessors: result.task.predecessors } };
        case 'cycle':
          return { kind: 'rejected', message: `#${predecessorId} を足すと互いに待ち合い、どちらも着手できなくなるので、足しませんでした` };
        case 'predecessorNotFound':
          void queryClient.invalidateQueries({ queryKey: predecessorChoicesQuery(id) });
          return {
            kind: 'rejected',
            message: `#${predecessorId} のタスクが見つかりません。消されたか、取り下げられた可能性があります。候補を読み直しました`,
          };
        default:
          return result;
      }
    });

  const found = query.data?.kind === 'found' ? query.data.task : null;
  /** スプリントの選択肢。今のスプリントが候補に無ければ(終わったスプリントなど)、選んだまま出す(計画 task-move の Q1) */
  const sprintOptions = (task: Detail) => {
    const listed = options?.sprints ?? [];
    const current =
      task.sprintId === null || listed.some((s) => s.id === task.sprintId) ? [] : [{ id: task.sprintId, name: task.sprintName ?? '' }];
    return [...current, ...listed];
  };
  /** 親ストーリーの選択肢。今の親が候補に無ければ(完了したストーリーなど)、選んだまま出す */
  const parentOptions = (task: Detail) => {
    const listed = (options?.parents ?? []).map((p) => ({ id: p.id, label: parentLabel(p) }));
    const parent = task.parent;
    const current = parent === null || listed.some((p) => p.id === parent.id) ? [] : [{ id: parent.id, label: parentLabel(parent) }];
    return [...current, ...listed];
  };
  // 候補を読み終わるまでと、保存している間は変えられない
  const moveLocked = busy || options === null;
  /** 入力欄の値。書きかけがあれば、読んだ値より書きかけを出す(読み直しで消さない) */
  const shown = (task: Detail, field: TextField) => text.drafts[field]?.value ?? task[field];
  const textInput = (task: Detail, field: TextField) => ({
    value: shown(task, field),
    // 比較パネルがある間は直せない。直せると「両方を残して編集」の内容が直した分を消すため(計画 conflict-resolution)
    readOnly: text.conflicts[field] !== undefined,
    onChange: (e: { target: { value: string } }) => edits.edit(task.id, field, task[field], e.target.value),
    onBlur: () => edits.leave(task.id, field),
  });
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
        onChoose={(choice: ConflictChoice) => {
          edits.resolve(id, field, choice);
          if (choice === 'both') memoRef.current?.focus();
        }}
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
              <dt>
                <label htmlFor={sprintFieldId}>スプリント</label>
              </dt>
              <dd>
                <select
                  id={sprintFieldId}
                  value={found.sprintId ?? ''}
                  disabled={moveLocked}
                  onChange={(e) => changeSprint(found, e.target.value === '' ? null : e.target.value)}
                >
                  <option value="">未設定</option>
                  {sprintOptions(found).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </dd>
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
              <dt>
                <label htmlFor={parentFieldId}>親ストーリー</label>
              </dt>
              <dd>
                <select
                  id={parentFieldId}
                  value={found.parent === null ? '' : String(found.parent.id)}
                  disabled={moveLocked}
                  onChange={(e) => changeParent(found, e.target.value === '' ? null : Number(e.target.value))}
                >
                  <option value="">{parentLabel(null)}</option>
                  {parentOptions(found).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </dd>
            </div>
          </dl>
          {choices.isError && (
            <div className="notice is-warning">スプリントと親ストーリーの候補を読み込めませんでした。開き直してください</div>
          )}
          <div className="dependencies">
            <div className="dependencies-head">
              依存するタスク<span className="hint">(全部完了すると「着手可能」になります)</span>
            </div>
            <ul className="chips" aria-label="依存するタスク">
              {found.predecessors.map((p) => (
                <li key={p.id} className={p.state === 'done' ? 'chip is-done' : p.state === null ? 'chip is-unknown' : 'chip'}>
                  {predecessorLabel(p)}
                  <button
                    type="button"
                    className="chip-remove"
                    aria-label={`#${p.id} の依存を外す`}
                    disabled={busy}
                    onClick={() => changeDependency(p.id, () => removeTaskPredecessor(found.id, p.id))}
                  />
                </li>
              ))}
            </ul>
            {!adding ? (
              <button type="button" className="chip-add" disabled={busy} onClick={() => setAdding(true)}>
                ＋ 依存を追加
              </button>
            ) : predecessorChoices.data?.kind === 'found' && predecessorChoices.data.tasks.length === 0 ? (
              <div className="hint">
                選べるタスクがありません。同じスプリントか同じストーリーの、終わっていないタスクから選べます
                <button type="button" className="small" onClick={() => setAdding(false)}>
                  閉じる
                </button>
              </div>
            ) : (
              <div className="dependency-pick">
                <select
                  aria-label="依存するタスクを選ぶ"
                  value=""
                  disabled={busy || predecessorChoices.data?.kind !== 'found'}
                  onChange={(e) => {
                    const predecessorId = Number(e.target.value);
                    if (predecessorId > 0) changeDependency(predecessorId, () => addTaskPredecessor(found.id, predecessorId));
                  }}
                >
                  <option value="">選んでください</option>
                  {(predecessorChoices.data?.kind === 'found' ? predecessorChoices.data.tasks : []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {`#${t.id} ${t.title}`}
                    </option>
                  ))}
                </select>
                <button type="button" className="small" onClick={() => setAdding(false)}>
                  やめる
                </button>
              </div>
            )}
            {predecessorChoices.isError && <div className="notice is-warning">候補を読み込めませんでした。もう一度押してください</div>}
          </div>
          {/* 書式付きの表示と HTML の入力欄を切り替える。タスクを移ったら値で決め直す(計画 html-field-view) */}
          <HtmlField
            key={found.id}
            id={memoId}
            label="メモ"
            name="メモ"
            rows={6}
            textareaRef={memoRef}
            conflictPanel={conflictPanel(found, 'memo')}
            input={textInput(found, 'memo')}
          />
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
