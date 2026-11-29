import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router';
import { ApiFailure, type Failure } from '../api/connection';
import {
  fetchSprintBoard,
  type CompletedPbi,
  type NoCurrentSprintReason,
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
  const nav = (refs: { previous: SprintRef | null; next: SprintRef | null; isCurrent: boolean }) => (
    <SprintNav {...refs} disabled={moving} onMove={setSprintId} />
  );

  if (query.isPending) {
    return (
      <div className="sprint" role="status">
        読み込んでいます…
      </div>
    );
  }
  if (query.isError) {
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
      <EmptySprint today={board.today} reason={board.reason} nav={nav({ previous: board.previous, next: board.next, isCurrent: true })} />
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
      nav={nav({ previous: board.previous, next: board.next, isCurrent: board.isCurrent })}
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
  disabled,
  onMove,
}: {
  previous: SprintRef | null;
  next: SprintRef | null;
  isCurrent: boolean;
  disabled: boolean;
  onMove: (sprintId: string | undefined) => void;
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
    </div>
  );
}

/** 読み込めなかった理由ごとの案内。文言は接続設定の画面にそろえる(計画の D16) */
function failureMessage(failure: Failure): string {
  switch (failure.kind) {
    case 'signInRequired':
      return 'ログインが必要か、この組織に参加していません。接続設定でログインの状態を確かめてください';
    case 'forbidden':
      return 'この組織を読む権限がありません';
    case 'throttled':
      return failure.retryAfterSeconds === null
        ? 'DevOps が混み合っています。少し待ってから画面を開き直してください'
        : `DevOps が混み合っています。${failure.retryAfterSeconds} 秒後に画面を開き直してください`;
    case 'unavailable':
      return 'DevOps に接続できません。ネットワークを確かめてから画面を開き直してください';
    case 'sessionExpired':
      return 'アプリが再起動されました。画面を開き直してください';
    case 'targetNotFound':
      return '接続先のチームが見つからないか、見る権限がありません。接続設定を確かめてください';
    case 'invalidOrganizationUrl':
    case 'invalidSettings':
    case 'failed':
      return 'スプリント画面を読み込めませんでした。画面を開き直してください';
  }
}

/** 11/25(水)。日付だけを扱うので UTC で曜日を出す */
function shortDate(date: string): string {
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

/** 画面イメージのスプリント画面(開始前・空の状態)。「計画を始める」と DevOps へのリンクは #17、#30 で足す(Q1) */
function EmptySprint({ today, reason, nav }: { today: string; reason: NoCurrentSprintReason; nav: ReactNode }) {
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
        <p>{body}</p>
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
  const { sprint, goal, progress } = board;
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

      <section className="card" aria-label="スプリントゴール">
        <div className="label">スプリントゴール</div>
        {goal === null ? <div className="goal is-empty">ゴールはまだ書かれていません</div> : <div className="goal">{goal}</div>}
      </section>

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
        <div className="hint">濃い色＝完了、薄い色＝残り。計画外＝PBIに紐づかないチームタスク。</div>
      </section>

      <Backlog board={board} view={view} onViewChange={onViewChange} />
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

type LaneModel = { key: string; title: string; isTeam: boolean; count: string; tasks: TaskCard[] };

function Backlog({ board, view, onViewChange: setView }: { board: Found; view: View; onViewChange: (view: View) => void }) {
  const [filter, setFilter] = useState<Filter>({ kind: 'all' });
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [completedOpen, setCompletedOpen] = useState(false);

  const visible = (card: TaskCard) =>
    filter.kind === 'all' || (filter.kind === 'unassigned' ? card.assignee === null : card.assignee?.id === filter.id);
  const lanes: LaneModel[] = [
    ...board.lanes.map((lane) => ({
      key: String(lane.pbi.id),
      title: lane.pbi.title === null ? `#${lane.pbi.id}` : `#${lane.pbi.id} ${lane.pbi.title}`,
      isTeam: false,
      count: `${lane.doneCount}/${lane.totalCount}`,
      tasks: lane.tasks,
    })),
    {
      key: 'team',
      title: 'チームタスク(PBIなし)',
      isTeam: true,
      count: `${board.teamLane.doneCount}/${board.teamLane.totalCount}`,
      tasks: board.teamLane.tasks,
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
    <section className="card" aria-labelledby="backlog-title">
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

      {view === 'kanban' && (
        <div className="columns-head">
          {STATES.map((state) => (
            <h3 key={state}>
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
                    <ul key={state} aria-label={STATE_LABELS[state]} className="column">
                      {lane.tasks
                        .filter((t) => t.state === state)
                        .map((t) => (
                          <li key={t.id} className="task-card">
                            <div className="task-title">
                              #{t.id} {t.title}
                            </div>
                            <div className="task-meta">
                              {t.isDecompose && <span className="badge">自動生成</span>}
                              <span className={t.assignee === null ? 'who is-none' : 'who'}>{t.assignee?.displayName ?? '未割当'}</span>
                            </div>
                          </li>
                        ))}
                    </ul>
                  ))}
                </div>
              ) : (
                <ul aria-label="タスク" className="task-list">
                  {lane.tasks.map((t) => (
                    <li key={t.id} className="task-row">
                      <span className={`state is-${t.state}`}>{STATE_LABELS[t.state]}</span>
                      <span className="task-title">
                        #{t.id} {t.title}
                      </span>
                      {t.isDecompose && <span className="badge">自動生成</span>}
                      <span className={t.assignee === null ? 'who is-none' : 'who'}>{t.assignee?.displayName ?? '未割当'}</span>
                    </li>
                  ))}
                </ul>
              ))}
          </section>
        );
      })}

      {board.completedPbis.length > 0 && (
        <CompletedPbis pbis={board.completedPbis} open={completedOpen} onToggle={() => setCompletedOpen((v) => !v)} />
      )}
    </section>
  );
}

function CompletedPbis({ pbis, open, onToggle }: { pbis: CompletedPbi[]; open: boolean; onToggle: () => void }) {
  return (
    <div className="completed">
      <div className="completed-head">
        <button type="button" className="lane-toggle" aria-label="完了したPBIを開く" aria-expanded={open} onClick={onToggle}>
          {open ? '▼' : '▶'}
        </button>
        <span>完了したPBI {pbis.length}件</span>
        <span className="spacer" />
        <span className="hint">タスクが全部終わった PBI は、ここに畳まれます</span>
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
