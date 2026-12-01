import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type DragEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { ApiFailure, type Failure } from '../api/connection';
import { BACKLOG_QUERY, backlogQueryKey, fetchBacklog, type BacklogRow } from '../api/backlog';
import { AddTask } from './AddTask';
import { applyOrder, useReorder, type Placement } from './backlog-order';
import { PBI_STATE_LABELS, SprintBadges, TASK_STATE_LABELS } from './backlog-parts';
import { failureMessage } from './load-failure';
import { ParkingLot, ParkingNoticeBar, useParking, type Parking } from './ParkingLot';
import { AddPbi, PbiDetail } from './PbiDetail';
import { PlanPane, type PlanDragging } from './PlanPane';
import { planSprintOf } from './plan-entry';
import { usePbiEdits } from './pbi-edits';
import { SPRINT_BOARD_QUERY } from './SprintPage';
import { TaskDetail } from './TaskDetail';
import { useTaskEdits } from './task-edits';

export { BACKLOG_QUERY } from '../api/backlog';

/**
 * 右のペインの様子(計画 pbi-detail の右のペインの表)。
 * none は PBI を選んでいない(message は取り下げた・一覧からなくなったときの知らせ)、adding は「＋ ストーリーを追加」のタイトルの入力中
 */
type Pane =
  { kind: 'none'; message: string | null; discard: number | null } | { kind: 'detail'; id: number } | { kind: 'adding'; previous: Pane };

/**
 * バックログ画面(画面イメージのバックログ画面の左の一覧)。サーバーが返したリードモデルを出すだけにする。
 * 右のペインはタブ「スプリント計画｜詳細」。最初はスプリント計画(計画 sprint-planning-tab)、ストーリーのタイトルを押すと選んだ PBI の詳細(計画 pbi-detail)。
 * 計画のペインで選んだスプリントで読み、バッジの青と足す先もそのスプリントになる(計画 sprint-planning-tab の D1)。
 * 開いた PBI の中でタスクを追加できる(計画 backlog-task-add)。
 * 一覧の下にチームタスクを出し、チームタスクを PBI の行へドラッグできる(計画 task-parking)。
 * PBI の行をドラッグして一覧の中に落とすと並べ替え、計画のペインに落とすと計画に入れる(計画 backlog-reorder の D6)
 */
export function BacklogPage() {
  // 計画のペインで選んだスプリント。null は既定(サーバーが決める)。画面の中だけで覚える(計画 sprint-planning-tab の D10)
  // ほかの画面の入口から来たら、渡されたスプリントを初めの値にする(計画 plan-entry)
  const location = useLocation();
  const navigate = useNavigate();
  const [sprintId, setSprintId] = useState<string | null>(() => planSprintOf(location.state));
  useEffect(() => {
    // 受け取った値は履歴から消す。残すと、ペインで選び直したあとの再読み込みで入口のスプリントに戻る(計画 plan-entry の D4)
    if (location.state !== null) void navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate]);
  // スプリントを変えても、読み終わるまで前の中身を出したままにする
  const query = useQuery({ queryKey: backlogQueryKey(sprintId), queryFn: () => fetchBacklog(sprintId), placeholderData: keepPreviousData });
  const [tab, setTab] = useState<'plan' | 'detail'>('plan');
  // 計画のペインへドラッグしている PBI(計画 sprint-planning-tab の D15)
  const [draggingPbi, setDraggingPbi] = useState<number | null>(null);
  const queryClient = useQueryClient();
  const pbiEdits = usePbiEdits();
  const taskEdits = useTaskEdits();
  // 右のペイン。画面の中だけで覚え、読み直しでは残す
  const [pane, setPane] = useState<Pane>({ kind: 'none', message: null, discard: null });
  // バックログから開いたタスク詳細(計画 pbi-detail の D8)
  const [openTaskId, setOpenTaskId] = useState<number | null>(null);
  const reload = () => void queryClient.invalidateQueries({ queryKey: BACKLOG_QUERY });
  // 並べ替え。送り終わるまでの順を、届いた一覧に重ねて出す(計画 backlog-reorder の D3)
  const reorder = useReorder({ reload: () => queryClient.refetchQueries({ queryKey: BACKLOG_QUERY, type: 'active' }) });
  // PBI をドラッグして重ねている行と、その上半分か下半分か
  const [over, setOver] = useState<{ id: number; placement: Placement } | null>(null);
  // タスクを足そうとして見つからないと返された PBI。読み直した一覧から消えたら、一覧の上に知らせる(計画 backlog-task-add の D8)
  const [gone, setGone] = useState<number | null>(null);
  const rows = query.data?.kind === 'found' ? query.data.pbis : null;
  const selectedId = pane.kind === 'detail' ? pane.id : null;
  // 選んだ PBI が読み直しで一覧から消えたら(他の人が完了・取り下げにした)、詳細を閉じて知らせ、書きかけを捨てる(D5)
  if (rows !== null && selectedId !== null && !rows.some((r) => r.id === selectedId)) {
    setPane({ kind: 'none', message: `#${selectedId} は一覧からなくなりました`, discard: selectedId });
  }
  const discardId = pane.kind === 'none' ? pane.discard : null;
  useEffect(() => {
    if (discardId !== null) pbiEdits.discard(discardId);
  }, [discardId, pbiEdits]);
  // 開いている PBI。画面の中だけで覚え、読み直しでは残す(計画の 3-5 の 9)
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const toggle = (id: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // チームタスクを PBI に付けたら、その PBI を開く(計画 task-parking の D7)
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
  const loaded = query.data;
  if (loaded.kind === 'notConfigured') return <Navigate to="/connect" replace />;
  const backlog = { ...loaded, pbis: applyOrder(loaded.pbis, reorder.order) };
  const index = selectedId === null ? -1 : backlog.pbis.findIndex((p) => p.id === selectedId);
  const selected = backlog.pbis[index];
  const previous = index > 0 ? backlog.pbis[index - 1] : undefined;
  const next = index >= 0 ? backlog.pbis[index + 1] : undefined;
  // PBI の詳細の「スプリント 13 に追加」が入れる先。計画のペインで選んでいるスプリント(計画 plan-entry の D6)
  const planSelected = backlog.plan.selected;
  const planSprint =
    planSelected === null
      ? null
      : { ...planSelected, isCurrent: backlog.plan.sprints.find((s) => s.id === planSelected.id)?.timing === 'current' };
  const select = (id: number) => {
    setPane({ kind: 'detail', id });
    setTab('detail');
  };
  const dragging: PlanDragging =
    draggingPbi !== null ? { kind: 'pbi', id: draggingPbi } : parking.dragging !== null ? { kind: 'teamTask', id: parking.dragging } : null;
  const goneNotice = gone !== null && !backlog.pbis.some((pbi) => pbi.id === gone);
  // 出していない PBI とタスクの、保存できなかった知らせと残っている比較パネル(計画 pbi-detail の D15、右のペインの表)
  const unsaved = [
    ...pbiEdits
      .errors()
      .filter((e) => e.id !== selectedId)
      .map((e) => ({ key: `pbi-${e.id}`, text: `ストーリー #${e.id}: ${e.message}` })),
    ...taskEdits
      .errors()
      .filter((e) => e.id !== openTaskId)
      .map((e) => ({ key: `task-${e.id}`, text: `タスク #${e.id}: ${e.message}` })),
  ];
  return (
    <div className="backlog-page">
      <div className="backlog">
        <div className="backlog-title-row">
          <div>
            <h1>プロダクトバックログ</h1>
            <div className="sub">上ほど優先。⋮⋮ で並べ替え。▶ でタスクを表示・追加(リファインメントでの分解もここで)</div>
          </div>
          <div className="spacer" />
          <button
            type="button"
            className="button is-primary"
            onClick={() => {
              setPane((current) => (current.kind === 'adding' ? current : { kind: 'adding', previous: current }));
              setTab('detail');
            }}
          >
            ＋ ストーリーを追加
          </button>
        </div>
        {goneNotice && (
          <div className="notice is-error" role="alert" data-testid="backlog-notice">
            {`#${gone} が見つかりません。DevOps で消されたか取り下げられた可能性があります`}
          </div>
        )}
        {unsaved.map((e) => (
          <div key={e.key} className="notice is-error" role="alert">
            {e.text}
          </div>
        ))}
        {reorder.notice !== null && (
          <div className="notice is-error" role="alert" data-testid="order-notice">
            {reorder.notice}
          </div>
        )}
        <ParkingNoticeBar notice={parking.notice} />
        {backlog.epic !== null && (
          <div className="hint" data-testid="epic-filter">
            {`Epic「${backlog.epic.name}」のストーリーだけを出しています。`}
            <Link to="/connect">接続設定</Link>
            で変えられます
          </div>
        )}
        {backlog.pbis.length === 0 ? (
          <div className="notice is-info">
            {backlog.epic === null ? '未完了のストーリーはありません' : `Epic「${backlog.epic.name}」の未完了のストーリーはありません`}
          </div>
        ) : (
          <div className="backlog-table">
            <div className="backlog-columns" aria-hidden="true">
              <span className="col-grip" />
              <span className="col-toggle" />
              <span className="col-rank">順</span>
              <span className="col-title">タイトル</span>
              <span className="col-state">状態(自動)</span>
              <span className="col-sprints">スプリント</span>
            </div>
            <ol className="backlog-list" aria-label="ストーリーの一覧">
              {backlog.pbis.map((pbi) => (
                <PbiRow
                  key={pbi.id}
                  pbi={pbi}
                  open={open.has(pbi.id)}
                  selected={pbi.id === selectedId}
                  onToggle={() => toggle(pbi.id)}
                  onSelect={() => select(pbi.id)}
                  onChanged={reload}
                  onGone={() => setGone(pbi.id)}
                  parking={parking}
                  onDragStart={() => setDraggingPbi(pbi.id)}
                  onDragEnd={() => {
                    setDraggingPbi(null);
                    setOver(null);
                  }}
                  reorderTarget={{
                    placement: draggingPbi !== null && over?.id === pbi.id ? over.placement : null,
                    onDragOver: (e) => {
                      if (draggingPbi === null) return;
                      e.preventDefault();
                      const placement = placementOf(e);
                      if (over?.id !== pbi.id || over.placement !== placement) setOver({ id: pbi.id, placement });
                    },
                    onDragLeave: (e) => {
                      if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
                      if (over?.id === pbi.id) setOver(null);
                    },
                    onDrop: (e) => {
                      if (draggingPbi === null) return;
                      e.preventDefault();
                      const moving = draggingPbi;
                      setDraggingPbi(null);
                      setOver(null);
                      reorder.move(
                        backlog.pbis.map((p) => p.id),
                        moving,
                        pbi.id,
                        placementOf(e),
                      );
                    },
                  }}
                />
              ))}
            </ol>
          </div>
        )}
        <ParkingLot tasks={backlog.teamTasks} parking={parking} onChanged={reload} />
      </div>
      <aside className="backlog-pane" aria-label="右のペイン">
        <div role="tablist" className="pane-tabs" aria-label="右のペインの切り替え">
          <button
            type="button"
            role="tab"
            id="pane-tab-plan"
            aria-selected={tab === 'plan'}
            aria-controls="pane-plan"
            onClick={() => setTab('plan')}
          >
            スプリント計画
          </button>
          <button
            type="button"
            role="tab"
            id="pane-tab-detail"
            aria-selected={tab === 'detail'}
            aria-controls="pane-detail"
            onClick={() => setTab('detail')}
          >
            詳細
          </button>
        </div>
        {tab === 'plan' ? (
          <div role="tabpanel" id="pane-plan" aria-labelledby="pane-tab-plan">
            <PlanPane
              plan={backlog.plan}
              dragging={dragging}
              onSelectSprint={setSprintId}
              onOpenPbi={(id) => (backlog.pbis.some((p) => p.id === id) ? () => select(id) : null)}
              onDropped={reload}
              onDragDone={() => {
                setDraggingPbi(null);
                parking.endDrag();
              }}
            />
          </div>
        ) : (
          <div role="tabpanel" id="pane-detail" aria-labelledby="pane-tab-detail">
            {pane.kind === 'adding' ? (
              <AddPbi
                onCreated={async (id) => {
                  // 一覧に入ってから詳細を出す(先に出すと「一覧からなくなりました」になる)
                  await queryClient.refetchQueries({ queryKey: BACKLOG_QUERY, type: 'active' });
                  select(id);
                }}
                onFailed={reload}
                onCancel={() => setPane(pane.previous)}
              />
            ) : selected !== undefined ? (
              <PbiDetail
                key={selected.id}
                pbi={selected}
                onPrevious={previous === undefined ? null : () => select(previous.id)}
                onNext={next === undefined ? null : () => select(next.id)}
                onRemoved={(message) => {
                  setPane({ kind: 'none', message, discard: null });
                  reload();
                }}
                onOpenTask={setOpenTaskId}
                onChanged={reload}
                planSprint={planSprint}
              />
            ) : pane.kind === 'none' && pane.message !== null ? (
              <div className="pane-empty" role="status">
                {pane.message}
              </div>
            ) : (
              <div className="pane-empty">ストーリーのタイトルを押すと、ここに詳細を出します</div>
            )}
          </div>
        )}
      </aside>
      {openTaskId !== null && (
        <TaskDetail
          id={openTaskId}
          onClose={() => setOpenTaskId(null)}
          onSaved={() => {
            // タスクの状態を変えると PBI の状態とバッジも変わる(計画 pbi-detail の D15)
            reload();
            void queryClient.invalidateQueries({ queryKey: SPRINT_BOARD_QUERY });
          }}
        />
      )}
    </div>
  );
}

function PbiRow({
  pbi,
  open,
  selected,
  onToggle,
  onSelect,
  onChanged,
  onGone,
  parking,
  onDragStart,
  onDragEnd,
  reorderTarget,
}: {
  pbi: BacklogRow;
  open: boolean;
  selected: boolean;
  onToggle: () => void;
  onSelect: () => void;
  onChanged: () => void;
  onGone: () => void;
  parking: Parking;
  /** 行の上の部分を計画のペインへドラッグする。開いた中(タスクと追加欄)はドラッグしない(計画 sprint-planning-tab の D15) */
  onDragStart: () => void;
  onDragEnd: () => void;
  /** PBI のドラッグの受け口(並べ替え)。PBI をドラッグしていないときは、チームタスクの受け口に任せる(計画 backlog-reorder の 3-2) */
  reorderTarget: ReorderTarget;
}) {
  const name = `#${pbi.id} ${pbi.title}`;
  const { isOver, ...parkingHandlers } = parking.dropTarget(pbi);
  const className = [
    'backlog-item',
    selected ? 'is-selected' : '',
    isOver ? 'is-drop-target' : '',
    reorderTarget.placement === null ? '' : `is-drop-${reorderTarget.placement}`,
  ]
    .filter((c) => c !== '')
    .join(' ');
  // 並べ替えの受け口が受けなかった(PBI のドラッグでない)ときだけ、チームタスクの受け口に渡す
  const either = (mine: (e: DragEvent<HTMLLIElement>) => void, theirs: (e: DragEvent) => void) => (e: DragEvent<HTMLLIElement>) => {
    mine(e);
    if (!e.defaultPrevented) theirs(e);
  };
  return (
    <li
      className={className}
      aria-label={name}
      onDragOver={either(reorderTarget.onDragOver, parkingHandlers.onDragOver)}
      onDragLeave={(e) => {
        reorderTarget.onDragLeave(e);
        parkingHandlers.onDragLeave(e);
      }}
      onDrop={either(reorderTarget.onDrop, parkingHandlers.onDrop)}
    >
      <div
        className="backlog-row"
        draggable
        data-testid="pbi-drag"
        onDragStart={(e) => {
          e.dataTransfer?.setData('text/plain', String(pbi.id));
          onDragStart();
        }}
        onDragEnd={onDragEnd}
      >
        <span className="col-grip" aria-hidden="true">
          ⋮⋮
        </span>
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
          {/* 押すと右のペインに詳細を出す(画面イメージではタイトルがリンク。計画 pbi-detail) */}
          <button type="button" className="pbi-title link-button" onClick={onSelect}>
            {name}
          </button>
          {pbi.totalCount > 0 && <span className="pbi-count" data-testid="count">{`(${pbi.doneCount}/${pbi.totalCount})`}</span>}
        </span>
        <span className="col-state">
          <span className={`pbi-state is-${pbi.state}`} data-testid="state">
            {PBI_STATE_LABELS[pbi.state]}
          </span>
        </span>
        <span className="col-sprints" data-testid="sprints">
          {pbi.sprints.length === 0 ? '—' : <SprintBadges sprints={pbi.sprints} />}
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

type ReorderTarget = {
  placement: Placement | null;
  onDragOver: (e: DragEvent<HTMLLIElement>) => void;
  onDragLeave: (e: DragEvent<HTMLLIElement>) => void;
  onDrop: (e: DragEvent<HTMLLIElement>) => void;
};

/** 行の見出しの上半分なら前、下半分なら後ろ。開いた PBI は、開いた中ではなく見出しの高さで分ける(計画 backlog-reorder の 3-2) */
function placementOf(e: DragEvent<HTMLElement>): Placement {
  const row = e.currentTarget.querySelector('.backlog-row') ?? e.currentTarget;
  const rect = row.getBoundingClientRect();
  return e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
}
