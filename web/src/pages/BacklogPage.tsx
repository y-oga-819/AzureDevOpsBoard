import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Navigate } from 'react-router';
import { ApiFailure, type Failure } from '../api/connection';
import { fetchBacklog, type BacklogRow, type BacklogState } from '../api/backlog';
import type { TaskState } from '../api/sprint-board';
import { failureMessage } from './load-failure';

export const BACKLOG_QUERY = ['backlog'] as const;

const PBI_STATE_LABELS: Record<BacklogState, string> = { new: '新規', approved: '未着手', committed: '進行中', done: '完了' };
const TASK_STATE_LABELS: Record<TaskState, string> = { todo: '未着手', inProgress: '進行中', done: '完了' };

/**
 * バックログ画面(画面イメージのバックログ画面の左の一覧)。サーバーが返したリードモデルを出すだけにする。
 * 並べ替え(#13)、タスクの追加(#14)、タスク置き場(#15)、右のペイン(#16、#17)は、作るストーリーまで出さない(計画 backlog-list の Q7)
 */
export function BacklogPage() {
  const query = useQuery({ queryKey: BACKLOG_QUERY, queryFn: fetchBacklog });
  // 開いている PBI。画面の中だけで覚え、読み直しでは残す(計画の 3-5 の 9)
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const toggle = (id: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (query.isPending) {
    return (
      <div className="backlog" role="status">
        読み込んでいます…
      </div>
    );
  }
  // 読み直しに失敗しても、前の中身があれば残す(取り込みの読み直しで画面を消さない)
  if (query.isError && query.data === undefined) {
    const failure: Failure = query.error instanceof ApiFailure ? query.error.failure : { kind: 'failed' };
    return (
      <div className="backlog">
        <div className="notice is-error" role="alert">
          {failureMessage(failure, 'バックログ画面')}
          {failure.kind === 'targetNotFound' && (
            <>
              {' '}
              <Link to="/connect">接続設定</Link>
            </>
          )}
        </div>
      </div>
    );
  }
  const backlog = query.data;
  if (backlog.kind === 'notConfigured') return <Navigate to="/connect" replace />;
  return (
    <div className="backlog">
      <div>
        <h1>プロダクトバックログ</h1>
        <div className="sub">上ほど優先。▶ でタスクを表示</div>
      </div>
      {backlog.pbis.length === 0 ? (
        <div className="notice is-info">未完了の PBI はありません</div>
      ) : (
        <div className="backlog-table">
          <div className="backlog-columns" aria-hidden="true">
            <span className="col-toggle" />
            <span className="col-rank">順</span>
            <span className="col-title">タイトル</span>
            <span className="col-state">状態(自動)</span>
            <span className="col-sprints">スプリント</span>
          </div>
          <ol className="backlog-list" aria-label="PBI の一覧">
            {backlog.pbis.map((pbi) => (
              <PbiRow key={pbi.id} pbi={pbi} open={open.has(pbi.id)} onToggle={() => toggle(pbi.id)} />
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function PbiRow({ pbi, open, onToggle }: { pbi: BacklogRow; open: boolean; onToggle: () => void }) {
  const name = `#${pbi.id} ${pbi.title}`;
  return (
    <li className="backlog-item" aria-label={name}>
      <div className="backlog-row">
        <button
          type="button"
          className="col-toggle row-toggle"
          aria-label={open ? 'タスクを隠す' : 'タスクを表示'}
          aria-expanded={open}
          onClick={onToggle}
        >
          {open ? '▼' : '▶'}
        </button>
        <span className="col-rank" data-testid="rank">
          {pbi.rank}
        </span>
        <span className="col-title">
          <span className="pbi-title">{name}</span>
          {pbi.totalCount > 0 && <span className="pbi-count" data-testid="count">{`(${pbi.doneCount}/${pbi.totalCount})`}</span>}
        </span>
        <span className="col-state">
          <span className={`pbi-state is-${pbi.state}`} data-testid="state">
            {PBI_STATE_LABELS[pbi.state]}
          </span>
        </span>
        <span className="col-sprints" data-testid="sprints">
          {pbi.sprints.length === 0
            ? '—'
            : pbi.sprints.map((sprint) => (
                <span
                  key={sprint.name}
                  role="img"
                  className={sprint.isPlanning ? 'sprint-badge is-planning' : 'sprint-badge'}
                  aria-label={sprint.isPlanning ? `${sprint.name}(計画するスプリント)` : sprint.name}
                  title={sprint.name}
                >
                  {sprint.label}
                </span>
              ))}
        </span>
      </div>
      {open && (
        <div className="backlog-tasks">
          {pbi.tasks.length === 0 ? (
            <div className="backlog-tasks-empty">タスクはまだありません</div>
          ) : (
            <ul aria-label={`#${pbi.id} のタスク`}>
              {pbi.tasks.map((task) => (
                <li key={task.id} className="backlog-task">
                  <span className={`state is-${task.state}`} data-testid="state">
                    {TASK_STATE_LABELS[task.state]}
                  </span>
                  <span className="backlog-task-title" data-testid="title">{`#${task.id} ${task.title}`}</span>
                  <span
                    className={task.sprint?.isPlanning ? 'backlog-task-sprint is-planning' : 'backlog-task-sprint'}
                    data-testid="sprint"
                  >
                    {task.sprint?.name ?? '未設定'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}
