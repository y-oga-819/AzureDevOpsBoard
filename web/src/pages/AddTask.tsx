import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ApiFailure } from '../api/connection';
import { createTask, type CreateTaskResult } from '../api/tasks';
import { createFailureMessage } from './load-failure';

type Notice = { kind: 'added'; id: number } | { kind: 'error'; message: string } | null;

/**
 * 「＋ タスクを追加」のボタンと、押すと出るタイトルの入力欄(計画 task-create)。
 * スプリント画面のリストと、バックログ画面の一覧(#14)に置く。読み直す先は置く側が onChanged で決める。
 * - スプリント画面はボタンを押すと入力欄が出る。バックログ画面は入力欄を出したままにする(inline。計画 backlog-task-add の D1)
 * - Enter で作る。日本語入力の変換を確定する Enter では作らない。離れても作らない(計画の D1)
 * - 作れたら入力欄を空にして開いたまま、続けて足せるようにする
 * - 作れなかったら入力を残して理由を出す
 */
export function AddTask({
  label,
  parentId,
  sprintId,
  onChanged,
  inline = false,
  inputLabel = '新しいタスクのタイトル',
  placeholder = 'タイトルを入力して Enter',
  hint,
  listName = 'リスト',
  onParentNotFound,
}: {
  /** ボタンの文言(「＋ タスクを追加」「＋ チームタスクを追加」)。inline なら使わない */
  label?: string;
  /** 親の PBI。null ならチームタスク */
  parentId: number | null;
  /** 入れるスプリントの id。null ならスプリント未設定 */
  sprintId: string | null;
  /** 作れたあとと、DevOps の今と画面が違うかもしれない失敗のあとに呼ぶ(一覧を読み直す) */
  onChanged: () => void;
  /** ボタンを出さず、入力欄を出したままにする。空のまま Enter を押しても離れても閉じない(計画 backlog-task-add の D4) */
  inline?: boolean;
  /** 入力欄の名前(読み上げ) */
  inputLabel?: string;
  placeholder?: string;
  /** 入力欄の右に出す案内(足す先のスプリントなど) */
  hint?: string;
  /** 作れたか分からないときに「確かめて」と指す場所の名前(「リスト」「一覧」) */
  listName?: string;
  /** 親の PBI が見つからないと返されたときに呼ぶ(置く側が、行が消えても分かるように知らせる) */
  onParentNotFound?: () => void;
}) {
  const [opened, setOpen] = useState(false);
  const open = inline || opened;
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const input = useRef<HTMLInputElement>(null);
  // inline の入力欄は、出ただけではカーソルを取らない(▶ で開くたびに取ると、開いた別の PBI の入力欄から移ってしまう)
  const focusNext = useRef(false);

  // ボタンで開いたときと、作り終えて押せるようになったときに、入力欄にカーソルを置く(続けて入力できるように)
  useEffect(() => {
    if (open && !saving && (!inline || focusNext.current)) {
      focusNext.current = false;
      input.current?.focus();
    }
  }, [open, saving, inline]);

  const submit = async () => {
    if (saving) return;
    if (title.trim() === '') {
      // 空のまま Enter を押したら閉じる(inline は閉じたままにならず、何もしない)
      setOpen(false);
      return;
    }
    focusNext.current = true;
    setSaving(true);
    setNotice(null);
    let result: CreateTaskResult;
    try {
      result = await createTask({ title, parentId, sprintId });
    } catch (err) {
      setSaving(false);
      setNotice({ kind: 'error', message: createFailureMessage(err instanceof ApiFailure ? err.failure : { kind: 'failed' }, listName) });
      // 作れたかどうかをリストで確かめられるよう、読み直す(計画の D10)
      onChanged();
      return;
    }
    setSaving(false);
    switch (result.kind) {
      case 'created':
        setTitle('');
        setNotice({ kind: 'added', id: result.task.id });
        break;
      case 'invalidTitle':
        setNotice({
          kind: 'error',
          message: result.reason === 'tooLong' ? `タイトルは ${result.maxLength} 文字までです` : 'タイトルを入力してください',
        });
        return;
      case 'parentNotFound':
        setNotice({ kind: 'error', message: 'この PBI が見つかりません。DevOps で消されたか取り下げられた可能性があります' });
        onParentNotFound?.();
        break;
      case 'sprintNotFound':
        setNotice({ kind: 'error', message: 'このスプリントが見つかりません。画面を開き直してください' });
        break;
      case 'notConfigured':
        break;
    }
    onChanged();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // 変換の確定の Enter(isComposing。古い Safari は keyCode 229)では作らない
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    void submit();
  };

  return (
    <div className={inline ? 'add-task is-inline' : 'add-task'}>
      {open ? (
        <div className="add-task-field">
          <input
            ref={input}
            className="add-task-input"
            aria-label={inputLabel}
            placeholder={placeholder}
            value={title}
            disabled={saving}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={onKeyDown}
            onBlur={() => {
              // 空のまま離れたら閉じる。文字があれば作らずに残す(計画の D1)。inline は閉じない
              if (!inline && !saving && title.trim() === '') {
                setOpen(false);
                setNotice(null);
              }
            }}
          />
          {hint !== undefined && (
            <span className="add-task-hint" data-testid="add-hint">
              {hint}
            </span>
          )}
        </div>
      ) : (
        <button type="button" className="add-task-button" onClick={() => setOpen(true)}>
          {label}
        </button>
      )}
      {notice?.kind === 'added' && (
        <p role="status" className="add-task-notice">
          #{notice.id} を追加しました
        </p>
      )}
      {notice?.kind === 'error' && (
        <p role="alert" className="add-task-notice is-error">
          {notice.message}
        </p>
      )}
    </div>
  );
}
