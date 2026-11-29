import { useState, type DragEvent } from 'react';
import type { Plan, PlanCard, PlanSprint, PlanTask } from '../api/backlog';
import { ApiFailure, type Failure } from '../api/connection';
import { dropPbi, dropTeamTask } from '../api/plan';
import { saveFailureMessage } from './load-failure';
import { PlanGoal } from './PlanGoal';
import { useGoalEdits } from './goal-edits';
import { usePlanChanges } from './plan-changes';
import { shortDate } from './SprintPage';

/** 計画のペインに落とせるもの。左の一覧の PBI か、チームタスク */
export type PlanDragging = { kind: 'pbi'; id: number } | { kind: 'teamTask'; id: number } | null;

type Notice = { kind: 'done' | 'error'; message: string } | null;

const TIMING_LABELS: Record<PlanSprint['timing'], string> = { current: ' ・ 実施中', next: ' ・ 次', later: '' };

/** 「スプリント 13 ・ 12/9(水)〜12/22(火) ・ 次」(計画 sprint-planning-tab の D5) */
const sprintLabel = (s: PlanSprint) => `${s.name} ・ ${shortDate(s.startDate)}〜${shortDate(s.finishDate)}${TIMING_LABELS[s.timing]}`;

/** 別のスプリントのタスクは数えない(チェックできず、このスプリントの作業でないため。D7) */
const counted = (t: PlanTask) => t.planned || t.locked === null;

/**
 * 右のペインの「スプリント計画」(画面イメージのバックログ画面のスプリント計画タブ。計画 sprint-planning-tab)。
 * どのタスクがチェックできるか・数えるかはサーバーが返した planned と locked で決まり、画面はチェックの見た目を足すだけにする
 */
export function PlanPane({
  plan,
  dragging,
  onSelectSprint,
  onOpenPbi,
  onDropped,
  onDragDone,
}: {
  plan: Plan;
  dragging: PlanDragging;
  onSelectSprint: (id: string) => void;
  onOpenPbi: (id: number) => void;
  /** 落としたあと(どの結果でも)。一覧を読み直す */
  onDropped: () => void;
  /** 落としたとき。ドラッグの様子を戻す */
  onDragDone: () => void;
}) {
  const changes = usePlanChanges();
  const goals = useGoalEdits();
  const [notice, setNotice] = useState<Notice>(null);
  const [over, setOver] = useState(false);
  const selected = plan.selected;
  if (selected === null) {
    return (
      <div className="plan-pane">
        <div className="notice is-info" role="status">
          計画できるスプリントがありません。チーム管理者にスプリントを作ってもらってください
        </div>
      </div>
    );
  }
  const view = (t: PlanTask) => changes.planned(t.id, t.planned);
  const toggle = (tasks: readonly PlanTask[], planned: boolean) =>
    changes.set(
      selected.id,
      tasks.map((t) => ({ id: t.id, server: t.planned, planned })),
    );
  const checkedOf = (tasks: readonly PlanTask[]) => tasks.filter((t) => view(t)).length;
  const cardChecked = plan.cards.map((c) => checkedOf(c.tasks));
  const teamChecked = checkedOf(plan.teamTasks);
  const total = cardChecked.reduce((a, b) => a + b, 0) + teamChecked;
  const pbiCount = cardChecked.filter((n) => n > 0).length;

  const drop = async (target: NonNullable<PlanDragging>) => {
    setNotice(null);
    let next: Notice;
    try {
      next = target.kind === 'pbi' ? await sendPbi(selected, target.id) : await sendTeamTask(selected, target.id);
    } catch (err) {
      const failure: Failure = err instanceof ApiFailure ? err.failure : { kind: 'failed' };
      next = { kind: 'error', message: saveFailureMessage(failure) };
    }
    setNotice(next);
    onDropped();
  };

  return (
    <div className="plan-pane">
      <div className="plan-sprint">
        <label htmlFor="plan-sprint">計画するスプリント</label>
        <select
          id="plan-sprint"
          value={selected.id}
          onChange={(e) => {
            // 待っている変更は、前のスプリントの分としてすぐ送る(計画の 3-2 の画面のチェックの表)
            changes.flush();
            // 書きかけのゴールも、前のスプリントの分としてすぐ送る(計画 sprint-goal の D7)
            goals.leave(selected.id, 'goal');
            onSelectSprint(e.target.value);
          }}
        >
          {plan.sprints.map((s) => (
            <option key={s.id} value={s.id}>
              {sprintLabel(s)}
            </option>
          ))}
        </select>
      </div>
      <PlanGoal key={selected.id} sprintId={selected.id} goal={plan.goal} />
      {plan.previous !== null && (
        <div className="notice is-warning" role="status">
          {`前のスプリント(${plan.previous.name})に未完了のタスクが ${plan.previous.openCount} 件残っています`}
        </div>
      )}
      {notice !== null && (
        <div className={notice.kind === 'done' ? 'notice is-info' : 'notice is-error'} role={notice.kind === 'done' ? 'status' : 'alert'}>
          {notice.message}
        </div>
      )}
      {changes.notices().map((message) => (
        <div key={message} className="notice is-error" role="alert">
          {message}
        </div>
      ))}
      {plan.cards.map((card, i) => (
        <CardView
          key={card.pbi.id}
          card={card}
          checked={cardChecked[i] ?? 0}
          view={view}
          onToggle={toggle}
          onOpen={() => onOpenPbi(card.pbi.id)}
        />
      ))}
      {plan.teamTasks.length > 0 && (
        <section className="plan-card" aria-label="チームタスク(PBIなし)">
          <div className="plan-card-head">
            <div className="plan-card-title">チームタスク(PBIなし)</div>
          </div>
          <TaskList tasks={plan.teamTasks} view={view} onToggle={toggle} />
        </section>
      )}
      <div
        className={['plan-drop', dragging !== null ? 'is-dragging' : '', over ? 'is-over' : ''].filter((c) => c !== '').join(' ')}
        data-testid="plan-drop"
        onDragOver={(e: DragEvent) => {
          if (dragging === null) return;
          e.preventDefault();
          if (!over) setOver(true);
        }}
        onDragLeave={(e: DragEvent) => {
          if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
          setOver(false);
        }}
        onDrop={(e: DragEvent) => {
          e.preventDefault();
          setOver(false);
          const target = dragging;
          onDragDone();
          if (target !== null) void drop(target);
        }}
      >
        PBI、またはチームタスクをここへドラッグ
        <span className="plan-drop-sub">未完了でスプリント未設定のタスクが、チェック済みで入ります</span>
      </div>
      <div className="plan-total" data-testid="plan-total">
        <span>{`${selected.name} に入るタスク`}</span>
        <span className="spacer" />
        <b>{total}</b>
        <span>件</span>
        <span className="plan-total-sub">{`(PBI ${pbiCount}件分${teamChecked > 0 ? `、チームタスク ${teamChecked}件` : ''})`}</span>
      </div>
      <ul className="plan-notes">
        <li>チェックしたタスクだけがスプリントに入ります(タスクのIteration Pathを設定)</li>
        <li>完了済みのタスクは表示しません(終わったスプリントのまま)</li>
        <li>タスクが0件のPBIを入れると、「タスク分解」タスクを自動で作ります</li>
        <li>前スプリントの未完了タスクは、レトロでスプリントから外してある前提です</li>
      </ul>
    </div>
  );
}

function CardView({
  card,
  checked,
  view,
  onToggle,
  onOpen,
}: {
  card: PlanCard;
  checked: number;
  view: (t: PlanTask) => boolean;
  onToggle: (tasks: readonly PlanTask[], planned: boolean) => void;
  onOpen: () => void;
}) {
  const name = `#${card.pbi.id} ${card.pbi.title}`;
  const shown = card.tasks.filter(counted).length;
  const removable = card.tasks.filter((t) => t.locked === null && view(t));
  return (
    <section className="plan-card" aria-label={name}>
      <div className="plan-card-head">
        <div className="plan-card-title">
          <button type="button" className="link-button" onClick={onOpen}>
            {name}
          </button>
          <div className="plan-card-note" data-testid="note">
            {card.decomposeOnly
              ? 'タスクがないため「タスク分解」を自動で作りました'
              : `${checked} / ${shown} 件を今回やる${card.doneCount > 0 ? `・完了 ${card.doneCount} 件` : ''}`}
          </div>
        </div>
        <button
          type="button"
          className="plan-card-remove"
          aria-label={`#${card.pbi.id} をスプリントから外す`}
          disabled={removable.length === 0}
          onClick={() => onToggle(removable, false)}
        >
          ×
        </button>
      </div>
      <TaskList tasks={card.tasks} view={view} onToggle={onToggle} />
      <div className="plan-card-hint">タスクの追加は左の一覧で(このPBIのタスクは自動でチェックされます)</div>
    </section>
  );
}

function TaskList({
  tasks,
  view,
  onToggle,
}: {
  tasks: readonly PlanTask[];
  view: (t: PlanTask) => boolean;
  onToggle: (tasks: readonly PlanTask[], planned: boolean) => void;
}) {
  return (
    <ul className="plan-tasks">
      {tasks.map((t) => (
        <li key={t.id}>
          <label className={t.locked === null ? 'plan-task' : 'plan-task is-locked'}>
            <input type="checkbox" checked={view(t)} disabled={t.locked !== null} onChange={(e) => onToggle([t], e.target.checked)} />
            <span className="plan-task-title">{`#${t.id} ${t.title}`}</span>
            {t.isDecompose && <span className="badge">自動生成</span>}
            {t.locked !== null && <span className="plan-task-hint">{t.locked}</span>}
          </label>
        </li>
      ))}
    </ul>
  );
}

async function sendPbi(sprint: { id: string; name: string }, pbiId: number): Promise<Notice> {
  const result = await dropPbi(sprint.id, pbiId);
  switch (result.kind) {
    case 'saved':
      if (result.added === 0 && result.skipped === 0) {
        return { kind: 'error', message: `#${pbiId} には、スプリント未設定の未完了のタスクがありません。左の一覧でタスクを足してください` };
      }
      return {
        kind: result.skipped === 0 ? 'done' : 'error',
        message:
          `#${pbiId} のタスクを ${result.added} 件、${sprint.name} に入れました` +
          (result.skipped === 0 ? '' : `。${result.skipped} 件は他の人が先に動かしたため入れていません`),
      };
    case 'decomposed':
      return { kind: 'done', message: `#${pbiId} にはタスクが無いため、「タスク分解」を作って${sprint.name} に入れました` };
    case 'parentNotFound':
      return { kind: 'error', message: `#${pbiId} が見つかりません。DevOps で完了・取り下げにされたか、消された可能性があります` };
    case 'sprintNotFound':
      return { kind: 'error', message: 'スプリントが見つかりません。画面を開き直してください' };
    case 'notConfigured':
      return null;
  }
}

async function sendTeamTask(sprint: { id: string; name: string }, taskId: number): Promise<Notice> {
  const result = await dropTeamTask(sprint.id, taskId);
  switch (result.kind) {
    case 'saved':
      return { kind: 'done', message: `#${taskId} を${sprint.name} に入れました` };
    case 'otherSprint':
      return { kind: 'error', message: `#${taskId} は${result.sprintName} に入っています` };
    case 'notTeamTask':
      return { kind: 'error', message: `#${taskId} は他の人が先に動かしました` };
    case 'notFound':
      return { kind: 'error', message: `#${taskId} が見つかりません。DevOps で消されたか取り下げられた可能性があります` };
    case 'busy':
      return { kind: 'error', message: `#${taskId} は他の更新と重なって保存できませんでした。もう一度試してください` };
    case 'sprintNotFound':
      return { kind: 'error', message: 'スプリントが見つかりません。画面を開き直してください' };
    case 'notConfigured':
      return null;
  }
}
