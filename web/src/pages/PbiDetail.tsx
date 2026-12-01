import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { BacklogRow } from '../api/backlog';
import { ApiFailure } from '../api/connection';
import { createPbi, fetchFeatureChoices, removePbi, type CreatePbiResult, type FeatureChoices } from '../api/pbis';
import { AddTask } from './AddTask';
import { PBI_STATE_LABELS, SprintBadges, TASK_STATE_LABELS } from './backlog-parts';
import { ConflictPanel } from './ConflictPanel';
import { DevOpsLink } from './DevOpsLink';
import { createFailureMessage, saveFailureMessage } from './load-failure';
import { sendPbi, type Notice } from './plan-drop';
import { usePbiEdits, type PbiField } from './pbi-edits';
import type { ConflictChoice } from './text-edits';

const FIELD_LABELS: Record<PbiField, string> = { title: 'タイトル', description: '説明', acceptanceCriteria: '完了条件' };

/**
 * 右のペインの PBI の詳細(画面イメージのバックログ画面の詳細タブ。計画 pbi-detail)。一覧の行をそのまま出す(D1)。
 * タイトル・説明・完了条件は入力欄を離れると保存し、書きかけと保存の様子は PBI を移っても消えない所(pbi-edits)に持つ(D10)。
 * 状態とスプリントはタスクから自動で決まるので、人が変えられるのは取り下げだけ。
 * 「スプリント 13 に追加」は計画のペインで選んでいるスプリントに入れる(計画 plan-entry)。「DevOpsで開く ↗」は作業項目の画面を新しいタブで開く(計画 devops-links の D4)
 */
export function PbiDetail({
  pbi,
  onPrevious,
  onNext,
  onRemoved,
  onOpenTask,
  onChanged,
  planSprint,
}: {
  pbi: BacklogRow;
  /** 前・次の PBI に移る。先頭・末尾では null(押せない) */
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
  /** 取り下げた・見つからなかった。message は右のペインに出す知らせ */
  onRemoved: (message: string) => void;
  onOpenTask: (id: number) => void;
  /** 一覧を読み直す */
  onChanged: () => void;
  /** 計画のペインで選んでいるスプリント。null なら「スプリント 13 に追加」を出さない */
  planSprint: { id: string; name: string; isCurrent: boolean } | null;
}) {
  const edits = usePbiEdits();
  const text = edits.of(pbi.id);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const descriptionId = useId();
  const criteriaId = useId();
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const criteriaRef = useRef<HTMLTextAreaElement>(null);
  // その PBI の保存中は取り下げない。自分の保存と取り下げの順番がずれないように(タスク詳細の担当・状態と同じ)
  const busy = removing || text.pending > 0;

  const shown = (field: PbiField) => text.drafts[field]?.value ?? pbi[field];
  const textInput = (field: PbiField) => ({
    value: shown(field),
    // 比較パネルがある間は直せない(計画 conflict-resolution)
    readOnly: text.conflicts[field] !== undefined,
    onChange: (e: { target: { value: string } }) => edits.edit(pbi.id, field, pbi[field], e.target.value),
    onBlur: () => edits.leave(pbi.id, field),
  });
  const conflictPanel = (field: PbiField) => {
    const conflict = text.conflicts[field];
    if (conflict === undefined) return null;
    return (
      <ConflictPanel
        label={FIELD_LABELS[field]}
        mine={shown(field)}
        latest={conflict.latest}
        latestBy={conflict.by}
        canKeepBoth={conflict.both !== null}
        onChoose={(choice: ConflictChoice) => {
          edits.resolve(pbi.id, field, choice);
          if (choice !== 'both') return;
          if (field === 'description') descriptionRef.current?.focus();
          if (field === 'acceptanceCriteria') criteriaRef.current?.focus();
        }}
      />
    );
  };

  const remove = async () => {
    setRemoving(true);
    setNotice(null);
    try {
      const result = await removePbi(pbi.id);
      switch (result.kind) {
        case 'removed':
          edits.discard(pbi.id);
          onRemoved(`#${pbi.id} を取り下げました`);
          return;
        case 'notFound':
          edits.discard(pbi.id);
          onRemoved(`#${pbi.id} は一覧からなくなりました`);
          return;
        case 'notConfigured':
          // 一覧を読み直すと、接続設定へ移る
          onChanged();
          return;
      }
    } catch (err) {
      setRemoving(false);
      setConfirming(false);
      setNotice(saveFailureMessage(err instanceof ApiFailure ? err.failure : { kind: 'failed' }, 'ストーリー'));
    }
  };

  const message = notice ?? text.error ?? edits.conflictMessage(pbi.id);
  return (
    <div className="pbi-detail">
      <div className="pbi-detail-head">
        <div className="pbi-detail-title">
          <div className="sub">{`ストーリー #${pbi.id} ・ 優先順 ${pbi.rank}`}</div>
          {/* 入力中も止めない。止めると入力中の文字が失われる(計画 task-text-autosave の D8) */}
          <input className="title-input is-plain" aria-label="タイトル" {...textInput('title')} />
          {conflictPanel('title')}
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="前のストーリー"
          disabled={onPrevious === null}
          onClick={onPrevious ?? undefined}
        >
          ↑
        </button>
        <button type="button" className="icon-button" aria-label="次のストーリー" disabled={onNext === null} onClick={onNext ?? undefined}>
          ↓
        </button>
      </div>

      {message !== null && (
        <div className="notice is-error" role="alert">
          {message}
        </div>
      )}

      <div className="pbi-detail-grid">
        <div>
          <div className="field-label">状態(タスクから自動)</div>
          <div className="pbi-detail-value">
            <span className={`pbi-state is-${pbi.state}`} data-testid="pbi-state">
              {PBI_STATE_LABELS[pbi.state]}
            </span>
            {!confirming && (
              <button type="button" className="small" disabled={busy} onClick={() => setConfirming(true)}>
                取り下げる
              </button>
            )}
          </div>
        </div>
        <div>
          <div className="field-label">スプリント(タスクから自動)</div>
          <div className="pbi-detail-value" data-testid="pbi-sprints">
            {pbi.sprints.length === 0 ? (
              <span className="muted">まだどのタスクも入っていません</span>
            ) : (
              <SprintBadges sprints={pbi.sprints} />
            )}
          </div>
        </div>
      </div>

      {confirming && (
        // 押し間違いで消さないよう、その場で確かめる。ブラウザのダイアログは使わない(計画の Q1、D13)
        <div className="pbi-remove-confirm" role="group" aria-label="取り下げの確認">
          <span>取り下げると一覧から消えます。タスクは消しませんが、スプリントに入っていないタスクはこのアプリに出なくなります</span>
          <div className="pbi-remove-actions">
            <button type="button" className="danger-button" disabled={busy} onClick={() => void remove()}>
              取り下げる
            </button>
            <button type="button" className="small" disabled={removing} onClick={() => setConfirming(false)}>
              やめる
            </button>
          </div>
        </div>
      )}

      <div className="memo">
        <label htmlFor={descriptionId}>説明(なぜ・誰のため)</label>
        {conflictPanel('description')}
        <textarea id={descriptionId} ref={descriptionRef} rows={3} {...textInput('description')} />
      </div>
      <div className="memo">
        <label htmlFor={criteriaId}>完了条件</label>
        {conflictPanel('acceptanceCriteria')}
        <textarea id={criteriaId} ref={criteriaRef} rows={3} {...textInput('acceptanceCriteria')} />
      </div>

      <div className="pbi-detail-tasks">
        <div className="pbi-detail-tasks-head">
          <span>タスク</span>
          {pbi.totalCount > 0 && <span className="pbi-count" data-testid="task-count">{`(${pbi.doneCount}/${pbi.totalCount})`}</span>}
        </div>
        <ul aria-label="タスク">
          {pbi.tasks.map((task) => (
            <li key={task.id} className="pbi-detail-task">
              <span className={`state is-${task.state}`}>{TASK_STATE_LABELS[task.state]}</span>
              <button type="button" className="link-button pbi-detail-task-title" onClick={() => onOpenTask(task.id)}>
                {`#${task.id} ${task.title}`}
              </button>
              <span className={task.sprint?.isPlanning ? 'backlog-task-sprint is-planning' : 'backlog-task-sprint'}>
                {task.sprint?.name ?? '未設定'}
              </span>
            </li>
          ))}
        </ul>
        {/* 足す先のスプリントは、一覧の追加欄と同じ決まり(計画 backlog-task-add の D2)。親が見つからなければ読み直すと詳細が閉じる */}
        <AddTask
          inline
          parentId={pbi.id}
          sprintId={pbi.newTaskSprint?.id ?? null}
          inputLabel="タスクを追加"
          placeholder="＋ タスクを追加(Enterで登録)"
          hint={pbi.newTaskSprint === null ? 'スプリント未設定で登録されます' : `${pbi.newTaskSprint.name} に入ります`}
          listName="一覧"
          onChanged={onChanged}
          onParentNotFound={onChanged}
        />
      </div>

      {planSprint !== null && <AddToPlan pbi={pbi} sprint={planSprint} busy={busy} onChanged={onChanged} />}

      <div className="save-status">
        <span className="dot" aria-hidden="true" />
        変更は自動で保存されます{busy ? ' ・ 保存しています…' : text.savedAt === null ? '' : ` ・ ${text.savedAt} 保存済み`}
        {pbi.devOpsUrl !== null && (
          <DevOpsLink url={pbi.devOpsUrl} className="save-status-link">
            DevOpsで開く ↗
          </DevOpsLink>
        )}
      </div>
    </div>
  );
}

/**
 * 「＋ PBIを追加」で右のペインに出す、タイトルの入力欄(計画 pbi-detail の Q3)。押しただけでは作らず、Enter で作る。
 * 作れたら一覧を読み直してから、作った PBI の詳細を出す。作れなかったら入力を残して理由を出す。
 * 親の Feature は任意で、既定は「Feature なし」。候補は欄を開いたときに読み、読めなくても Feature なしで作れる(計画 story-feature-on-create)
 */
export function AddPbi({
  onCreated,
  onFailed,
  onCancel,
}: {
  onCreated: (id: number) => Promise<void>;
  /** DevOps の今と画面が違うかもしれない失敗のあとに呼ぶ(一覧を読み直す) */
  onFailed: () => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState('');
  const [featureId, setFeatureId] = useState<number | null>(null);
  const choices = useFeatureChoices();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const featureSelectId = useId();
  useEffect(() => {
    if (!saving) input.current?.focus();
  }, [saving]);

  const submit = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    let result: CreatePbiResult;
    try {
      result = await createPbi(title, featureId);
    } catch (err) {
      setSaving(false);
      const failure = err instanceof ApiFailure ? err.failure : { kind: 'failed' as const };
      // DevOps 版は親の Feature を付けて作れない(#123)。Feature なしなら作れることを添える
      setError(
        failure.kind === 'notImplemented' && featureId !== null
          ? 'この接続では、まだ親の Feature を付けて追加できません(DevOps 版は準備中です)。Feature なしなら追加できます'
          : createFailureMessage(failure, '一覧', 'ストーリー'),
      );
      // 作れたかどうかを一覧で確かめられるよう、読み直す(タスクの追加と同じ)
      onFailed();
      return;
    }
    switch (result.kind) {
      case 'created':
        await onCreated(result.pbi.id);
        return;
      case 'invalidTitle':
        setSaving(false);
        setError(result.reason === 'tooLong' ? `タイトルは ${result.maxLength} 文字までです` : 'タイトルを入力してください');
        return;
      case 'featureNotFound':
        // 欄を開いてから Feature が終わった・取り下げられた。候補を読み直して選び直してもらう(計画 story-feature-on-create の Q4)
        setSaving(false);
        setFeatureId(null);
        setError('選んだ Feature は候補からなくなりました。選び直してください');
        choices.reload();
        return;
      case 'notConfigured':
        setSaving(false);
        onFailed();
        return;
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // 変換の確定の Enter(isComposing。古い Safari は keyCode 229)では作らない
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    void submit();
  };
  return (
    <div className="pbi-detail">
      <div className="field-label">新しいストーリー</div>
      <input
        ref={input}
        className="title-input"
        aria-label="新しいストーリーのタイトル"
        placeholder="タイトルを入れて Enter で登録"
        value={title}
        disabled={saving}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div>
        <label className="field-label" htmlFor={featureSelectId}>
          親の Feature
        </label>
        <select
          id={featureSelectId}
          className="feature-select"
          value={featureId ?? ''}
          disabled={saving}
          onChange={(e) => setFeatureId(e.target.value === '' ? null : Number(e.target.value))}
        >
          <option value="">Feature なし</option>
          {choices.groups.map((g) => (
            <optgroup key={g.epic?.id ?? 'none'} label={g.epic?.name ?? 'Epic なし'}>
              {g.features.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {choices.failed && <div className="hint">Feature の候補を読めませんでした。Feature なしで追加できます</div>}
      </div>
      {error !== null && (
        <div className="notice is-error" role="alert">
          {error}
        </div>
      )}
      <div>
        <button type="button" className="small" disabled={saving} onClick={onCancel}>
          やめる
        </button>
      </div>
    </div>
  );
}

type FeatureGroups = Extract<FeatureChoices, { kind: 'found' }>['groups'];

/** 親の Feature の候補を読む。読めなければ候補なし(Feature なしだけ)にして failed を立てる */
function useFeatureChoices(): { groups: FeatureGroups; failed: boolean; reload: () => void } {
  const [state, setState] = useState<{ groups: FeatureGroups; failed: boolean }>({ groups: [], failed: false });
  const [round, setRound] = useState(0);
  useEffect(() => {
    let active = true;
    fetchFeatureChoices().then(
      (result) => {
        if (active) setState({ groups: result.kind === 'found' ? result.groups : [], failed: false });
      },
      () => {
        if (active) setState({ groups: [], failed: true });
      },
    );
    return () => {
      active = false;
    };
  }, [round]);
  return { ...state, reload: () => setRound((n) => n + 1) };
}

/**
 * 「スプリント 13 に追加(未完了タスク 2件)」(画面イメージのバックログ画面の詳細タブ。計画 plan-entry)。
 * 計画のペインへのドロップと同じ API と知らせの文言を使う。件数とタスク分解を作るかはサーバーが返す(D6、D7)
 */
function AddToPlan({
  pbi,
  sprint,
  busy,
  onChanged,
}: {
  pbi: BacklogRow;
  sprint: { id: string; name: string; isCurrent: boolean };
  /** その PBI の取り下げ中・保存中。順番がずれないよう押せなくする */
  busy: boolean;
  onChanged: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const { tasks, decompose } = pbi.toPlan;
  const target = sprint.isCurrent ? `${sprint.name}(実施中)` : `${sprint.name} `;
  const what = decompose ? 'タスク分解を作成' : tasks > 0 ? `未完了タスク ${tasks}件` : 'スプリント未設定のタスクなし';
  const add = async () => {
    setSending(true);
    setNotice(null);
    let next: Notice;
    try {
      next = await sendPbi(sprint, pbi.id);
    } catch (err) {
      next = { kind: 'error', message: saveFailureMessage(err instanceof ApiFailure ? err.failure : { kind: 'failed' }) };
    }
    setNotice(next);
    setSending(false);
    onChanged();
  };
  return (
    <div className="pbi-plan-add">
      {notice !== null && (
        <div className={notice.kind === 'done' ? 'notice is-info' : 'notice is-error'} role={notice.kind === 'done' ? 'status' : 'alert'}>
          {notice.message}
        </div>
      )}
      <button
        type="button"
        className="button is-outline"
        disabled={sending || busy || (!decompose && tasks === 0)}
        onClick={() => void add()}
      >
        {`${target}に追加(${what})`}
      </button>
    </div>
  );
}
