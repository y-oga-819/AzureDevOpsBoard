import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Navigate } from 'react-router';
import { ApiFailure, type Failure } from '../api/connection';
import { fetchBacklog, type BacklogRow, type BacklogState } from '../api/backlog';
import type { TaskState } from '../api/sprint-board';
import { AddTask } from './AddTask';
import { failureMessage } from './load-failure';
import { ParkingLot, ParkingNoticeBar, useParking, type Parking } from './ParkingLot';

export const BACKLOG_QUERY = ['backlog'] as const;

const PBI_STATE_LABELS: Record<BacklogState, string> = { new: '新規', approved: '未着手', committed: '進行中', done: '完了' };
const TASK_STATE_LABELS: Record<TaskState, string> = { todo: '未着手', inProgress: '進行中', done: '完了' };

/**
 * バックログ画面(画面イメージのバックログ画面の左の一覧)。サーバーが返したリードモデルを出すだけにする。
 * 開いた PBI の中でタスクを追加できる(計画 backlog-task-add)。
 * 一覧の下にタスク置き場を出し、置き場のタスクを PBI の行へドラッグできる(計画 task-parking)。
 * 並べ替え(#13)、右のペイン(#16、#17)は、作るストーリーまで出さない(計画 backlog-list の Q7)
 */
export function BacklogPage() {
  const query = useQuery({ queryKey: BACKLOG_QUERY, queryFn: fetchBacklog });
  const queryClient = useQueryClient();
  const reload = () => void queryClient.invalidateQueries({ queryKey: BACKLOG_QUERY });
  // タスクを足そうとして見つからないと返された PBI。読み直した一覧から消えたら、一覧の上に知らせる(計画 backlog-task-add の D8)
  const [gone, setGone] = useState<number | null>(null);
  // 開いている PBI。画面の中だけで覚え、読み直しでは残す(計画の 3-5 の 9)
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const toggle = (id: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // 置き場のタスクを PBI に付けたら、その PBI を開く(計画 task-parking の D7)
  const parking = useParking({ onChanged: reload, onAttached: (id) => setOpen((current) => new Set(current).add(id)) });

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
  const goneNotice = gone !== null && !backlog.pbis.some((pbi) => pbi.id === gone);
  return (
    <div className="backlog">
      <div>
        <h1>プロダクトバックログ</h1>
        <div className="sub">上ほど優先。▶ でタスクを表示・追加(リファインメントでの分解もここで)</div>
      </div>
      {goneNotice && (
        <div className="notice is-error" role="alert" data-testid="backlog-notice">
          {`#${gone} が見つかりません。DevOps で消されたか取り下げられた可能性があります`}
        </div>
      )}
      <ParkingNoticeBar notice={parking.notice} />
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
              <PbiRow
                key={pbi.id}
                pbi={pbi}
                open={open.has(pbi.id)}
                onToggle={() => toggle(pbi.id)}
                onChanged={reload}
                onGone={() => setGone(pbi.id)}
                parking={parking}
              />
            ))}
          </ol>
        </div>
      )}
      <ParkingLot tasks={backlog.parked} parking={parking} onChanged={reload} />
    </div>
  );
}

function PbiRow({
  pbi,
  open,
  onToggle,
  onChanged,
  onGone,
  parking,
}: {
  pbi: BacklogRow;
  open: boolean;
  onToggle: () => void;
  onChanged: () => void;
  onGone: () => void;
  parking: Parking;
}) {
  const name = `#${pbi.id} ${pbi.title}`;
  const { isOver, ...dropHandlers } = parking.dropTarget(pbi);
  return (
    <li className={isOver ? 'backlog-item is-drop-target' : 'backlog-item'} aria-label={name} {...dropHandlers}>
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
        <div className="backlog-tasks" data-testid="backlog-tasks">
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
          <AddTask
            inline
            parentId={pbi.id}
            sprintId={pbi.newTaskSprint?.id ?? null}
            inputLabel={`#${pbi.id} にタスクを追加`}
            placeholder="＋ タスクを追加(Enterで登録)"
            hint={pbi.newTaskSprint === null ? 'スプリント未設定で登録されます' : `${pbi.newTaskSprint.name} に入ります`}
            listName="一覧"
            onChanged={onChanged}
            onParentNotFound={onGone}
          />
        </div>
      )}
    </li>
  );
}
