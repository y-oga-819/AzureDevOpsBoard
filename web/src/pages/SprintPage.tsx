import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { BACKLOG_QUERY } from '../api/backlog';
import { Link, Navigate } from 'react-router';
import { ApiFailure, type Failure } from '../api/connection';
import { changeTaskState } from '../api/tasks';
import { failureMessage } from './load-failure';
import type { PlanEntryState } from './plan-entry';
import { AddTask } from './AddTask';
import { DevOpsLink } from './DevOpsLink';
import { SprintCloseControl } from './SprintClose';
import { SprintNotes } from './SprintNotes';
import { TaskDetail } from './TaskDetail';
import { TASK_DETAIL_QUERY, useTaskEdits } from './task-edits';
import {
  fetchSprintBoard,
  type CompletedPbi,
  type NoCurrentSprintReason,
  type PlanNext,
  type ProgressBar,
  type SprintBoard,
  type SprintRef,
  type SprintSummary,
  type TaskCard,
  type TaskState,
} from '../api/sprint-board';

export const SPRINT_BOARD_QUERY = ['sprint-board'] as const;

type Found = Extract<SprintBoard, { kind: 'found' }>;
type View = 'kanban' | 'list';
/** 人のチップ。すべて / その人 / 未割当 */
type Filter = { kind: 'all' } | { kind: 'person'; id: string } | { kind: 'unassigned' };

const STATE_LABELS: Record<TaskState, string> = { todo: '未着手', inProgress: '進行中', done: '完了' };
const STATES: readonly TaskState[] = ['todo', 'inProgress', 'done'];
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

/**
 * スプリント画面(画面イメージのスプリント画面)。サーバーが返したリードモデルを出すだけにする。
 * 画面で行うのは、人のチップでカードを隠すことと、見えているカードを数えることだけ(計画の D5)。
 */
export function SprintPage() {
  // 大きく表示。画面の中だけで覚え、スプリントを移っても続き、ほかの画面へ移ると戻る(計画 large-display の D3)
  const [large, setLarge] = useState(false);
  return (
    // 大きく表示の間は、画面の枠の CSS が左のメニューを隠す(計画 large-display)
    <div className={large ? 'sprint-page is-large' : 'sprint-page'}>
      <SprintScreen large={large} onLargeChange={setLarge} />
    </div>
  );
}

function SprintScreen({ large, onLargeChange }: { large: boolean; onLargeChange: (large: boolean) => void }) {
  // 見ているスプリント。画面の中だけで覚え、開き直すと今日のスプリントに戻る(計画 sprint-navigation の D1)
  const [sprintId, setSprintId] = useState<string | undefined>(undefined);
  // カンバンとリストの切り替えは、スプリントを移っても残す(計画 sprint-navigation の D13)
  const [view, setView] = useState<View>('kanban');
  const query = useQuery({
    queryKey: [...SPRINT_BOARD_QUERY, sprintId ?? 'current'],
    queryFn: () => fetchSprintBoard(sprintId),
    // 移るときは前の中身を出したまま読む(計画 sprint-navigation の D12)
    placeholderData: keepPreviousData,
  });
  const moving = query.isPlaceholderData;
  const queryClient = useQueryClient();
  // 締める・元に戻すでタスクが動いたら、スプリント画面とバックログ画面を読み直す(計画 sprint-close)
  const reload = () => {
    void queryClient.invalidateQueries({ queryKey: SPRINT_BOARD_QUERY });
    void queryClient.invalidateQueries({ queryKey: BACKLOG_QUERY });
  };
  const nav = (refs: {
    previous: SprintRef | null;
    next: SprintRef | null;
    isCurrent: boolean;
    planNext?: PlanNext;
    devOpsUrl?: string | null;
    closeControl?: ReactNode;
  }) => (
    <SprintNav
      {...refs}
      planNext={refs.planNext ?? null}
      devOpsUrl={refs.devOpsUrl ?? null}
      closeControl={refs.closeControl ?? null}
      disabled={moving}
      onMove={setSprintId}
      large={large}
      onLargeChange={onLargeChange}
    />
  );

  if (query.isPending) {
    return (
      <div className="sprint" role="status">
        読み込んでいます…
      </div>
    );
  }
  // 読み直しに失敗しても、前の中身があれば残す(取り込みの読み直しで画面を消さない。計画 external-changes-sync)
  if (query.isError && query.data === undefined) {
    const failure: Failure = query.error instanceof ApiFailure ? query.error.failure : { kind: 'failed' };
    return (
      <div className="sprint">
        <div className="notice is-error" role="alert">
          {failureMessage(failure)}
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
  const board = query.data;
  if (board.kind === 'notConfigured') return <Navigate to="/connect" replace />;
  if (board.kind === 'noCurrentSprint') {
    return (
      // 空の状態では、見出しの右に「次のスプリントを計画」を出さず、本文の「スプリント N の計画を始める」だけにする(計画 plan-entry の D3)
      <EmptySprint
        today={board.today}
        reason={board.reason}
        planNext={board.planNext}
        devOps={board.devOps}
        nav={nav({ previous: board.previous, next: board.next, isCurrent: true })}
      />
    );
  }
  if (board.kind === 'sprintNotFound') {
    return (
      <div className="sprint">
        <div className="sprint-head">
          <h1>スプリント</h1>
          {nav({ previous: null, next: null, isCurrent: false })}
        </div>
        <div className="notice is-warning" role="alert">
          このスプリントは見つかりません。DevOps で消されたか、日付が外された可能性があります
        </div>
      </div>
    );
  }
  return (
    // スプリントを移ったら、人の絞り込みと段の開閉は戻す(計画 sprint-navigation の D13)
    <SprintBoardView
      key={sprintId ?? 'current'}
      board={board}
      view={view}
      onViewChange={setView}
      nav={nav({
        previous: board.previous,
        next: board.next,
        isCurrent: board.isCurrent,
        planNext: board.planNext,
        devOpsUrl: board.devOpsUrl,
        closeControl:
          board.close === null ? null : (
            <SprintCloseControl sprint={{ id: board.sprint.id, name: board.sprint.name }} close={board.close} onChanged={reload} />
          ),
      })}
    />
  );
}

/**
 * 見出しの「‹ 前のスプリント」「次 ›」と、今日のスプリントでないときの「今日のスプリントへ」。
 * 前後はサーバーが決める。端のスプリントではボタンを出したまま押せなくする(計画 sprint-navigation の D2、D4)
 */
function SprintNav({
  previous,
  next,
  isCurrent,
  planNext,
  devOpsUrl,
  closeControl,
  disabled,
  onMove,
  large,
  onLargeChange,
}: {
  previous: SprintRef | null;
  next: SprintRef | null;
  isCurrent: boolean;
  /** 「次のスプリントを計画」の行き先。null なら出さない(計画 plan-entry の D2) */
  planNext: PlanNext;
  /** 見ているスプリントの DevOps のタスクボード。null なら出さない(空の状態と見つからないときは本文の側に出す。計画 devops-links の D3、D6) */
  devOpsUrl: string | null;
  /** 「スプリントを締める」と「締めました」。締めるを使えない接続と空の状態では null(計画 sprint-close) */
  closeControl: ReactNode;
  disabled: boolean;
  onMove: (sprintId: string | undefined) => void;
  large: boolean;
  onLargeChange: (large: boolean) => void;
}) {
  return (
    <div className="sprint-nav">
      {!isCurrent && (
        <button type="button" className="button" disabled={disabled} onClick={() => onMove(undefined)}>
          今日のスプリントへ
        </button>
      )}
      <button type="button" className="button" disabled={disabled || previous === null} onClick={() => onMove(previous?.id)}>
        ‹ 前のスプリント
      </button>
      <button type="button" className="button" disabled={disabled || next === null} onClick={() => onMove(next?.id)}>
        次 ›
      </button>
      {/* 会議で映すための大きく表示。押されている間は文言を変えず、押された見た目にする(計画 large-display の D5、D6) */}
      <button type="button" className={large ? 'button is-on' : 'button'} aria-pressed={large} onClick={() => onLargeChange(!large)}>
        大きく表示
      </button>
      {closeControl}
      {planNext !== null && <PlanLink sprint={planNext}>次のスプリントを計画</PlanLink>}
      {devOpsUrl !== null && <DevOpsLink url={devOpsUrl}>DevOpsで開く ↗</DevOpsLink>}
    </div>
  );
}

/**
 * バックログ画面へ移り、計画のペインでそのスプリントを選ぶリンク(計画 plan-entry)。
 * スプリントの id はアドレスに出さず、画面の移動の履歴の state で渡す(D4)
 */
function PlanLink({ sprint, children }: { sprint: { id: string }; children: ReactNode }) {
  return (
    <Link className="button is-primary plan-link" to="/backlog" state={{ planSprint: sprint.id } satisfies PlanEntryState}>
      {children}
    </Link>
  );
}

/** 11/25(水)。日付だけを扱うので UTC で曜日を出す */
export function shortDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WEEKDAYS[d.getUTCDay()] ?? ''})`;
}

/** スプリント 13(12/15(火)〜12/28(月)) */
const sprintWithPeriod = (sprint: SprintSummary) => `${sprint.name}(${shortDate(sprint.startDate)}〜${shortDate(sprint.finishDate)})`;
const REOPEN = '画面を開き直すと表示されます。';

/** 今日を含むスプリントが無い理由ごとの見出しと案内(計画 sprint-empty-state の 2-4)。どれに当たるかはサーバーが決める */
function emptyMessage(reason: NoCurrentSprintReason): { heading: string; body: ReactNode } {
  switch (reason.kind) {
    case 'notStarted':
      return {
        heading: 'まだスプリントは始まっていません',
        body: (
          <>
            次のスプリントは <b>{sprintWithPeriod(reason.next)}</b>です。
          </>
        ),
      };
    case 'between':
      return {
        heading: '今日を含むスプリントはありません',
        body: (
          <>
            次のスプリントは <b>{sprintWithPeriod(reason.next)}</b>です。
          </>
        ),
      };
    case 'noSprints':
      return {
        heading: 'このチームにスプリントがありません',
        body: `チーム管理者に、日付付きのスプリントを数か月分まとめて作り、このチームのスプリントとして選んでもらってください。作られたら、${REOPEN}`,
      };
    case 'undated':
      return {
        heading: `${reason.sprint.name} の日付が設定されていません`,
        body: `開始日と終了日がないと、どのスプリントが今なのか判断できません。チーム管理者に日付の設定を依頼してください。設定されたら、${REOPEN}`,
      };
    case 'ended':
      return {
        heading: '今日を含むスプリントはありません',
        body: (
          <>
            最後のスプリントは <b>{sprintWithPeriod(reason.last)}</b>
            で、もう終わっています。チーム管理者に、次のスプリントを作ってもらってください。作られたら、
            {REOPEN}
          </>
        ),
      };
  }
}

/**
 * 画面イメージのスプリント画面(開始前・空の状態)。次に始まるスプリントがあれば、計画を始める文とリンクを出す(計画 plan-entry の D3)。
 * DevOps へのリンクは、次のスプリントがあればそのスプリント、無ければチームの設定を開く(計画 devops-links の D3)
 */
function EmptySprint({
  today,
  reason,
  planNext,
  devOps,
  nav,
}: {
  today: string;
  reason: NoCurrentSprintReason;
  planNext: PlanNext;
  devOps: { kind: 'sprint' | 'teamSettings'; url: string } | null;
  nav: ReactNode;
}) {
  const headingId = useId();
  const { heading, body } = emptyMessage(reason);
  return (
    <div className="sprint">
      <div className="sprint-head">
        <h1>スプリント</h1>
        {nav}
      </div>
      <section className="empty-sprint" aria-labelledby={headingId}>
        <div className="sub">今日 {shortDate(today)}</div>
        <h2 id={headingId}>{heading}</h2>
        <p>
          {body}
          {planNext !== null && (
            <>
              <br />
              バックログからストーリーを選んで、スプリントの計画を始めましょう。
            </>
          )}
        </p>
        {(planNext !== null || devOps !== null) && (
          <div className="empty-actions">
            {planNext !== null && <PlanLink sprint={planNext}>{`${planNext.name} の計画を始める`}</PlanLink>}
            {/* 画面イメージのとおり、次のスプリントはボタンの見た目、チームの設定は文字のリンクにする */}
            {devOps?.kind === 'sprint' && (
              <DevOpsLink url={devOps.url} className="button is-large">
                DevOpsでスプリントを見る ↗
              </DevOpsLink>
            )}
            {devOps?.kind === 'teamSettings' && <DevOpsLink url={devOps.url}>DevOpsのチーム設定を開く ↗</DevOpsLink>}
          </div>
        )}
        <div className="note">スプリントは DevOps のチーム設定で管理しています(作成・日付の変更はチーム管理者)</div>
      </section>
    </div>
  );
}

const percent = (ratio: number) => `${Math.round(ratio * 1000) / 10}%`;

function SprintBoardView({
  board,
  view,
  onViewChange,
  nav,
}: {
  board: Found;
  view: View;
  onViewChange: (view: View) => void;
  nav: ReactNode;
}) {
  const { sprint, notes, progress } = board;
  const { elapsed, total } = sprint.businessDays;
  return (
    <div className="sprint">
      <div className="sprint-head">
        <div>
          <h1>{sprint.name}</h1>
          <div className="sub">
            {shortDate(sprint.startDate)}〜{shortDate(sprint.finishDate)} ・ 営業日 {elapsed} / {total} 日経過
          </div>
        </div>
        {nav}
      </div>

      {/* ゴールはメモ用のタスクに置く。メモを読めない接続(DevOps 版は準備中)では出さない(計画 sprint-notes の D6) */}
      {notes !== null && (
        <section className="card" aria-label="スプリントゴール">
          <div className="label">スプリントゴール</div>
          {notes.goal === '' ? <div className="goal is-empty">ゴールはまだ書かれていません</div> : <div className="goal">{notes.goal}</div>}
        </section>
      )}

      <section className="card" aria-labelledby="progress-title">
        <div className="progress-head">
          <h2 id="progress-title">進捗</h2>
          <span className="sub">件数ベース・2本とも同じ目盛り</span>
        </div>
        <div className="progress">
          <ProgressRow label="計画タスク" bar={progress.planned} tone="planned" />
          <ProgressRow label="計画外" bar={progress.unplanned} tone="unplanned" />
          {progress.todayRatio !== null && (
            <div className="today-line" style={{ left: `calc(108px + (100% - 216px) * ${progress.todayRatio})` }}>
              <span>
                今日({elapsed}/{total}営業日)
              </span>
            </div>
          )}
        </div>
        <div className="hint">濃い色＝完了、薄い色＝残り。計画外＝ストーリーに紐づかないチームタスク。</div>
      </section>

      {/* スプリントバックログの右に朝会アジェンダ・NextAction・議事録。幅が狭ければ下へ回る(画面イメージ。計画 sprint-notes) */}
      <div className="sprint-columns">
        <Backlog board={board} view={view} onViewChange={onViewChange} />
        {notes === null ? (
          <aside className="sprint-notes" aria-label="朝会">
            <section className="card notes-card">
              <div className="notice">この接続では、まだ朝会アジェンダ・NextAction・議事録を使えません(DevOps 版は準備中です)</div>
            </section>
          </aside>
        ) : (
          <SprintNotes sprintId={sprint.id} notes={notes} />
        )}
      </div>
    </div>
  );
}

function ProgressRow({ label, bar, tone }: { label: string; bar: ProgressBar; tone: 'planned' | 'unplanned' }) {
  return (
    <div className="progress-row">
      <div className="progress-label">{label}</div>
      <div
        className={`progress-bar is-${tone}`}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={bar.total}
        aria-valuenow={bar.done}
        aria-valuetext={`${bar.total} 件中 ${bar.done} 件完了`}
      >
        <div className="rest" style={{ width: percent(bar.totalRatio) }} />
        <div className="done" style={{ width: percent(bar.doneRatio) }} />
      </div>
      <div className="progress-count">
        <b>{bar.done}</b> / {bar.total} 件
      </div>
    </div>
  );
}

type MovableCard = TaskCard & { saving: boolean };
/** parentId はタスクを追加するときの親の PBI(チームタスクの段は null) */
type LaneModel = { key: string; title: string; isTeam: boolean; parentId: number | null; count: string; tasks: MovableCard[] };

function Backlog({ board, view, onViewChange: setView }: { board: Found; view: View; onViewChange: (view: View) => void }) {
  const [filter, setFilter] = useState<Filter>({ kind: 'all' });
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [completedOpen, setCompletedOpen] = useState(false);
  // 開いているタスク詳細。画面の中だけで覚え、スプリントを移ると閉じる(計画 task-assignee の D1)
  const [openTaskId, setOpenTaskId] = useState<number | null>(null);
  const queryClient = useQueryClient();
  const { overrides, dragging, notice, move, startDrag, endDrag } = useTaskMoves();
  // 詳細を閉じたあとに、タイトルやメモを保存できなかったタスク(計画 task-text-autosave の D10)
  const unsaved = useTaskEdits()
    .errors()
    .filter((e) => e.id !== openTaskId);

  /** 保存中と、保存したが読み直しがまだのカードは、画面で動かした状態と新しい rev を出す(読み直しで消さない) */
  const effective = (card: TaskCard): TaskCard & { saving: boolean } => {
    const o = overrides.get(card.id);
    if (o === undefined || (!o.saving && o.rev <= card.rev)) return { ...card, saving: false };
    return { ...card, state: o.state, rev: o.rev, saving: o.saving };
  };
  const visible = (card: TaskCard) =>
    filter.kind === 'all' || (filter.kind === 'unassigned' ? card.assignee === null : card.assignee?.id === filter.id);
  const lanes: LaneModel[] = [
    ...board.lanes.map((lane) => ({
      key: String(lane.pbi.id),
      title: lane.pbi.title === null ? `#${lane.pbi.id}` : `#${lane.pbi.id} ${lane.pbi.title}`,
      isTeam: false,
      parentId: lane.pbi.id,
      count: `${lane.doneCount}/${lane.totalCount}`,
      tasks: lane.tasks.map(effective),
    })),
    {
      key: 'team',
      title: 'チームタスク(ストーリーなし)',
      isTeam: true,
      parentId: null,
      count: `${board.teamLane.doneCount}/${board.teamLane.totalCount}`,
      tasks: board.teamLane.tasks.map(effective),
    },
  ]
    .map((lane) => ({ ...lane, tasks: lane.tasks.filter(visible) }))
    // 絞り込んだ人のカードが無いレーンは隠す(計画の D5)
    .filter((lane) => filter.kind === 'all' || lane.tasks.length > 0);
  const columnCount = (state: TaskState) => lanes.reduce((n, lane) => n + lane.tasks.filter((t) => t.state === state).length, 0);
  const toggleLane = (key: string) =>
    setClosed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const chip = (label: string, value: Filter) => {
    const pressed = filter.kind === value.kind && (value.kind !== 'person' || (filter.kind === 'person' && filter.id === value.id));
    return (
      <button key={label} type="button" className={pressed ? 'chip is-on' : 'chip'} aria-pressed={pressed} onClick={() => setFilter(value)}>
        {label}
      </button>
    );
  };

  return (
    <section className="card sprint-backlog" aria-labelledby="backlog-title">
      <div className="backlog-head">
        <h2 id="backlog-title">スプリントバックログ</h2>
        <div className="toggle" role="group" aria-label="表示の切り替え">
          {(['list', 'kanban'] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} className={view === v ? 'is-on' : ''} onClick={() => setView(v)}>
              {v === 'list' ? 'リスト' : 'カンバン'}
            </button>
          ))}
        </div>
        <div className="spacer" />
        {chip('すべて', { kind: 'all' })}
        {board.people.map((p) => chip(p.displayName, { kind: 'person', id: p.id }))}
        {chip('未割当', { kind: 'unassigned' })}
      </div>

      {notice !== null && (
        <div className="notice is-error" role="alert">
          {notice}
        </div>
      )}
      {unsaved.map((e) => (
        <div key={e.id} className="notice is-error" role="alert">
          タスク #{e.id}: {e.message}
        </div>
      ))}

      {view === 'kanban' && (
        <div className="columns-head">
          {STATES.map((state) => (
            <h3 key={state} className={`is-${state}`}>
              <span className="dot" aria-hidden="true" />
              {STATE_LABELS[state]} <span className="count">{columnCount(state)}</span>
            </h3>
          ))}
        </div>
      )}

      {lanes.map((lane) => {
        const open = !closed.has(lane.key);
        return (
          <section key={lane.key} className={lane.isTeam ? 'lane is-team' : 'lane'} aria-label={lane.title}>
            <div className="lane-head">
              <button
                type="button"
                className="lane-toggle"
                aria-label={open ? 'この段を閉じる' : 'この段を開く'}
                aria-expanded={open}
                onClick={() => toggleLane(lane.key)}
              >
                {open ? '▼' : '▶'}
              </button>
              <span className="lane-title">{lane.title}</span>
              {lane.isTeam && <span className="badge is-unplanned">計画外</span>}
              <span className="spacer" />
              <span className="lane-count">{lane.count}</span>
            </div>
            {open &&
              (view === 'kanban' ? (
                <div className="lane-columns">
                  {STATES.map((state) => (
                    <ul
                      key={state}
                      aria-label={STATE_LABELS[state]}
                      className={dragging?.laneKey === lane.key ? `column is-${state} is-drop-target` : `column is-${state}`}
                      onDragOver={(e) => {
                        // 落とせるのは同じレーンの列だけ(計画 task-state の D2)
                        if (dragging?.laneKey === lane.key) e.preventDefault();
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragging === null || dragging.laneKey !== lane.key) return;
                        const card = lane.tasks.find((t) => t.id === dragging.id);
                        if (card !== undefined) move(card, state);
                        endDrag();
                      }}
                    >
                      {lane.tasks
                        .filter((t) => t.state === state)
                        .map((t) => (
                          <KanbanCard
                            key={t.id}
                            card={t}
                            onOpen={() => setOpenTaskId(t.id)}
                            onDragStart={() => startDrag({ id: t.id, laneKey: lane.key })}
                            onDragEnd={endDrag}
                          />
                        ))}
                    </ul>
                  ))}
                </div>
              ) : (
                <>
                  <ul aria-label="タスク" className="task-list">
                    {lane.tasks.map((t) => (
                      <li key={t.id} className="task-row">
                        <span className={`state is-${t.state}`}>{STATE_LABELS[t.state]}</span>
                        <button type="button" className="task-title task-link" onClick={() => setOpenTaskId(t.id)}>
                          #{t.id} {t.title}
                        </button>
                        {t.isDecompose && <span className="badge">自動生成</span>}
                        <span className={t.assignee === null ? 'who is-none' : 'who'}>{t.assignee?.displayName ?? '未割当'}</span>
                      </li>
                    ))}
                  </ul>
                  <AddTask
                    label={lane.isTeam ? '＋ チームタスクを追加' : '＋ タスクを追加'}
                    parentId={lane.parentId}
                    sprintId={board.sprint.id}
                    onChanged={() => void queryClient.invalidateQueries({ queryKey: SPRINT_BOARD_QUERY })}
                  />
                </>
              ))}
          </section>
        );
      })}

      {board.completedPbis.length > 0 && (
        <CompletedPbis pbis={board.completedPbis} open={completedOpen} onToggle={() => setCompletedOpen((v) => !v)} />
      )}

      {openTaskId !== null && (
        <TaskDetail
          id={openTaskId}
          onClose={() => setOpenTaskId(null)}
          onSaved={() => void queryClient.invalidateQueries({ queryKey: SPRINT_BOARD_QUERY })}
        />
      )}
    </section>
  );
}

function CompletedPbis({ pbis, open, onToggle }: { pbis: CompletedPbi[]; open: boolean; onToggle: () => void }) {
  return (
    <div className="completed">
      <div className="completed-head">
        <button type="button" className="lane-toggle" aria-label="完了したストーリーを開く" aria-expanded={open} onClick={onToggle}>
          {open ? '▼' : '▶'}
        </button>
        <span>完了したストーリー {pbis.length}件</span>
        <span className="spacer" />
        <span className="hint">タスクが全部終わったストーリーは、ここに畳まれます</span>
      </div>
      {open && (
        <ul className="completed-list">
          {pbis.map((p) => (
            <li key={p.id}>
              {p.title === null ? `#${p.id}` : `#${p.id} ${p.title}`}({p.doneCount}/{p.totalCount})
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Override = { state: TaskState; rev: number; saving: boolean };

/**
 * カンバンでカードを動かす(計画 task-state)。画面を先に変えて保存を送り、結果で確定するか戻す。
 * 保存中のカードと、保存したが読み直しがまだのカードは overrides で出し、読み直しで消さない。
 */
function useTaskMoves() {
  const queryClient = useQueryClient();
  const [overrides, setOverrides] = useState<ReadonlyMap<number, Override>>(new Map());
  const [dragging, setDragging] = useState<{ id: number; laneKey: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const setOverride = (id: number, value: Override | null) =>
    setOverrides((current) => {
      const next = new Map(current);
      if (value === null) next.delete(id);
      else next.set(id, value);
      return next;
    });
  // タスク詳細を開いていれば、それも読み直す(新しい状態を出し、古い状態を見た値として送って自分の操作どうしで競合しないため。計画 task-assignee)
  const reload = () => {
    void queryClient.invalidateQueries({ queryKey: SPRINT_BOARD_QUERY });
    void queryClient.invalidateQueries({ queryKey: TASK_DETAIL_QUERY });
  };

  const move = (card: MovableCard, to: TaskState) => {
    if (card.saving || card.state === to) return;
    setNotice(null);
    setOverride(card.id, { state: to, rev: card.rev, saving: true });
    changeTaskState(card.id, card.state, to).then(
      (result) => {
        switch (result.kind) {
          case 'saved':
            setOverride(card.id, { state: result.task.state, rev: result.task.rev, saving: false });
            break;
          case 'conflict':
            setOverride(card.id, null);
            // 自分が別のタブや DevOps で変えた場合もあるので「他の人が」とは書かない(計画 conflict-resolution)
            setNotice(
              `先に #${card.id} の状態が「${STATE_LABELS[result.latest.state]}」に変わっていたので、最新の内容を読み直しました。動かすときは、もう一度動かしてください`,
            );
            break;
          case 'notFound':
            setOverride(card.id, null);
            setNotice('このタスクは見つかりません。DevOps で消された可能性があります。最新の内容を読み直しました');
            break;
          case 'notConfigured':
            // 読み直すと、スプリント画面が接続設定へ移る
            setOverride(card.id, null);
            break;
        }
        reload();
      },
      (err: unknown) => {
        setOverride(card.id, null);
        setNotice(moveFailureMessage(err instanceof ApiFailure ? err.failure : { kind: 'failed' }));
      },
    );
  };

  return {
    overrides,
    dragging,
    notice,
    move,
    startDrag: setDragging,
    endDrag: () => setDragging(null),
  };
}

/** 状態を変えられなかった理由ごとの知らせ(計画 task-state の保存の結果の表) */
function moveFailureMessage(failure: Failure): string {
  switch (failure.kind) {
    case 'forbidden':
      return '書き込む権限がありません。PIM で writer を有効にしてから、もう一度動かしてください';
    case 'signInRequired':
      return 'ログインが必要か、この組織に参加していません。接続設定でログインの状態を確かめてください';
    case 'notImplemented':
      return 'この接続では、まだ状態を変えられません(DevOps 版は準備中です)';
    default:
      return '状態を変えられませんでした。少し待ってから、もう一度動かしてください';
  }
}

/** カンバンのカード。横にドラッグして状態を変える。保存中は動かせない(計画 task-state の D3) */
function KanbanCard({
  card,
  onOpen,
  onDragStart,
  onDragEnd,
}: {
  card: MovableCard;
  onOpen: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  return (
    <li
      className={card.saving ? 'task-card is-saving' : 'task-card'}
      draggable={!card.saving}
      onDragStart={(e) => {
        e.dataTransfer?.setData('text/plain', String(card.id));
        onDragStart();
      }}
      onDragEnd={onDragEnd}
    >
      <button type="button" className="task-title task-link" onClick={onOpen}>
        #{card.id} {card.title}
      </button>
      <div className="task-meta">
        {card.isDecompose && <span className="badge">自動生成</span>}
        {/* 未着手の列にあるカードにだけ出す。動かした直後、読み直すまでの間に前の印を出さないため(計画 task-dependency の D5) */}
        {card.state === 'todo' && card.readiness !== null && (
          <span className={card.readiness.kind === 'ready' ? 'badge is-ready' : 'badge is-waiting'}>
            {card.readiness.kind === 'ready' ? '着手可能' : `依存待ち ${card.readiness.on.map((id) => `#${id}`).join('、')}`}
          </span>
        )}
        <span className={card.assignee === null ? 'who is-none' : 'who'}>{card.assignee?.displayName ?? '未割当'}</span>
      </div>
    </li>
  );
}
