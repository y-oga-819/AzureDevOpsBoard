import { useEffect, useId, useRef, useState } from 'react';
import { ApiFailure } from '../api/connection';
import { closeSprint, fetchClosePreview, undoCloseSprint, type ClosePreview, type CloseTask, type ReopenTo } from '../api/sprint-close';
import { failureMessage, saveFailureMessage } from './load-failure';

/** 締めた直後に「元に戻す」を出しておく時間(計画 sprint-close の D6) */
export const UNDO_MS = 8000;

const STATE_LABELS: Record<CloseTask['state'], string> = { todo: '未着手', inProgress: '進行中' };
/** 12/8。日付だけを扱うので UTC で読む */
const monthDay = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
};

type Found = Extract<ClosePreview, { kind: 'found' }>;
/** 締めた直後の知らせ。undo があれば「元に戻す」を出す */
type Toast = { text: string; undo: { sprintId: string; ids: number[]; reopenTo: ReopenTo } | null };

/**
 * 見出しの「スプリントを締める」と「締めました」、確認ダイアログ、締めた直後の「元に戻す」(画面イメージの確認ダイアログ。計画 sprint-close)。
 * 出すか・何を外すかはサーバーが決め、画面は出すだけにする。onChanged はタスクを動かした後に画面を読み直す
 */
export function SprintCloseControl({
  sprint,
  close,
  onChanged,
}: {
  sprint: { id: string; name: string };
  close: { closed: boolean; canClose: boolean };
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => {
    if (toast?.undo == null) return;
    const timer = setTimeout(() => setToast(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const undo = async (target: NonNullable<Toast['undo']>) => {
    setToast(null);
    try {
      const result = await undoCloseSprint(target.sprintId, target.ids, target.reopenTo);
      setToast({ text: result.kind === 'undone' ? '元に戻しました' : '元に戻せませんでした。画面を開き直してください', undo: null });
    } catch (err) {
      setToast({ text: err instanceof ApiFailure ? saveFailureMessage(err.failure) : '元に戻せませんでした', undo: null });
    }
    onChanged();
  };

  return (
    <>
      {close.closed && <span className="closed-mark">締めました</span>}
      {close.canClose && (
        <button type="button" className="button is-outline" onClick={() => setOpen(true)}>
          スプリントを締める
        </button>
      )}
      {open && (
        <CloseDialog
          sprint={sprint}
          onCancel={() => setOpen(false)}
          onDone={(next) => {
            setOpen(false);
            setToast(next);
            onChanged();
          }}
        />
      )}
      {toast !== null && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo !== null && (
            <button type="button" className="toast-action" onClick={() => void undo(toast.undo as NonNullable<Toast['undo']>)}>
              元に戻す
            </button>
          )}
        </div>
      )}
    </>
  );
}

function CloseDialog({
  sprint,
  onCancel,
  onDone,
}: {
  sprint: { id: string; name: string };
  onCancel: () => void;
  onDone: (toast: Toast) => void;
}) {
  const titleId = useId();
  const [preview, setPreview] = useState<Found | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let alive = true;
    fetchClosePreview(sprint.id).then(
      (result) => {
        if (!alive) return;
        if (result.kind === 'found') setPreview(result);
        else setError('このスプリントは締められません。画面を開き直してください');
      },
      (err: unknown) => {
        if (alive) setError(err instanceof ApiFailure ? failureMessage(err.failure) : 'スプリント画面を読み込めませんでした');
      },
    );
    return () => {
      alive = false;
    };
  }, [sprint.id]);

  useEffect(() => cancelRef.current?.focus(), []);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await closeSprint(sprint.id);
      if (result.kind === 'closed') {
        const count = result.released.length;
        onDone({
          text: count === 0 ? `${sprint.name} を締めました` : `${sprint.name} を締めました。${count}件をスプリントから外しました`,
          undo: { sprintId: sprint.id, ids: result.released, reopenTo: result.reopenTo },
        });
      } else if (result.kind === 'incomplete') {
        onDone({
          text: `${result.remaining}件は他の更新と重なってスプリントから外せませんでした。もう一度締めてください`,
          undo: null,
        });
      } else {
        setError('このスプリントは締められません。画面を開き直してください');
        setBusy(false);
      }
    } catch (err) {
      setError(err instanceof ApiFailure ? saveFailureMessage(err.failure, 'スプリント') : 'スプリントを締められませんでした');
      setBusy(false);
    }
  };

  const total = preview === null ? 0 : preview.storyTasks.length + preview.teamTasks.length;
  return (
    <div className="dialog-backdrop" onKeyDown={(e) => e.key === 'Escape' && onCancel()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div>
          <h2 id={titleId}>{sprint.name} を締めます</h2>
          {preview !== null && (
            <p className="dialog-lead">
              {total === 0
                ? `未完了のタスクはありません。完了したタスクは${sprint.name}に残ります。`
                : `未完了のタスク ${total}件を${sprint.name}から外します。完了したタスクは${sprint.name}に残ります。`}
            </p>
          )}
        </div>
        {preview === null && error === null && <p className="sub">読み込んでいます…</p>}
        {preview?.beforeLastDay === true && (
          <div className="notice is-warning">まだ最終日({monthDay(preview.sprint.finishDate)})前です。このまま締めることもできます。</div>
        )}
        {preview !== null && total > 0 && (
          <section className="close-groups">
            {preview.storyTasks.length > 0 && (
              <CloseGroup
                title={`スプリント未設定に戻るタスク ${preview.storyTasks.length}件`}
                note="(次の計画でストーリーを置くと、チェック済みで入ります)"
                tasks={preview.storyTasks}
              />
            )}
            {preview.teamTasks.length > 0 && (
              <CloseGroup
                title={`タスク置き場へ移るタスク ${preview.teamTasks.length}件`}
                note="(チームタスク)"
                tasks={preview.teamTasks}
              />
            )}
          </section>
        )}
        {preview !== null && (
          <ul className="dialog-notes">
            <li>タスクの状態(進行中など)はそのまま残ります</li>
            <li>ストーリーの状態は自動で決まり直します(完了したタスクがあれば進行中のまま)</li>
            <li>締めた後、数秒間は「元に戻す」で取り消せます</li>
          </ul>
        )}
        {error !== null && (
          <div className="notice is-error" role="alert">
            {error}
          </div>
        )}
        <div className="dialog-actions">
          <button type="button" className="button" ref={cancelRef} onClick={onCancel}>
            キャンセル
          </button>
          <button type="button" className="button is-primary" disabled={preview === null || busy} onClick={() => void submit()}>
            {total === 0 ? '締める' : `${total}件を外して締める`}
          </button>
        </div>
      </div>
    </div>
  );
}

function CloseGroup({ title, note, tasks }: { title: string; note: string; tasks: CloseTask[] }) {
  return (
    <div className="close-group">
      <div className="close-group-head">
        {title}
        <span className="sub">{note}</span>
      </div>
      <ul aria-label={title}>
        {tasks.map((t) => (
          <li key={t.id} className="close-row">
            <span className={`state is-${t.state}`}>{STATE_LABELS[t.state]}</span>
            <span className="close-title">
              #{t.id} {t.title}
            </span>
            {t.parentId !== null && <span className="sub">#{t.parentId}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
