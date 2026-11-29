import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ApiFailure } from '../api/connection';
import { createTask, type CreateTaskResult } from '../api/tasks';
import { createFailureMessage } from './load-failure';

type Notice = { kind: 'added'; id: number } | { kind: 'error'; message: string } | null;

/**
 * 「＋ タスクを追加」のボタンと、押すと出るタイトルの入力欄(計画 task-create)。
 * スプリント画面のリストと、バックログ画面の一覧(#14)に置く。読み直す先は置く側が onChanged で決める。
 * - Enter で作る。日本語入力の変換を確定する Enter では作らない。離れても作らない(計画の D1)
 * - 作れたら入力欄を空にして開いたまま、続けて足せるようにする
 * - 作れなかったら入力を残して理由を出す
 */
export function AddTask({
  label,
  parentId,
  sprintId,
  onChanged,
}: {
  /** ボタンの文言(「＋ タスクを追加」「＋ チームタスクを追加」) */
  label: string;
  /** 親の PBI。null ならチームタスク */
  parentId: number | null;
  /** 入れるスプリントの id。null ならスプリント未設定 */
  sprintId: string | null;
  /** 作れたあとと、DevOps の今と画面が違うかもしれない失敗のあとに呼ぶ(一覧を読み直す) */
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const input = useRef<HTMLInputElement>(null);

  // 開いたときと、作り終えて押せるようになったときに、入力欄にカーソルを置く(続けて入力できるように)
  useEffect(() => {
    if (open && !saving) input.current?.focus();
  }, [open, saving]);

  const submit = async () => {
    if (saving) return;
    if (title.trim() === '') {
      setOpen(false);
      return;
    }
    setSaving(true);
    setNotice(null);
    let result: CreateTaskResult;
    try {
      result = await createTask({ title, parentId, sprintId });
    } catch (err) {
      setSaving(false);
      setNotice({ kind: 'error', message: createFailureMessage(err instanceof ApiFailure ? err.failure : { kind: 'failed' }) });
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
    <div className="add-task">
      {open ? (
        <input
          ref={input}
          className="add-task-input"
          aria-label="新しいタスクのタイトル"
          placeholder="タイトルを入力して Enter"
          value={title}
          disabled={saving}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => {
            // 空のまま離れたら閉じる。文字があれば作らずに残す(計画の D1)
            if (!saving && title.trim() === '') {
              setOpen(false);
              setNotice(null);
            }
          }}
        />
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
