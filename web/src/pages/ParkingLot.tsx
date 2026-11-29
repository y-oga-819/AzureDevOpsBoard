import { useState, type DragEvent } from 'react';
import { ApiFailure, type Failure } from '../api/connection';
import type { BacklogRow, TeamTask } from '../api/backlog';
import { attachTask, removeTask } from '../api/tasks';
import { AddTask } from './AddTask';
import { saveFailureMessage } from './load-failure';

export type ParkingNotice = { kind: 'done' | 'error'; message: string } | null;

/**
 * バックログ画面のチームタスクの操作(計画 task-parking)。チームタスクを PBI の行へドラッグして親を付けることと、× で取り下げること。
 * ドラッグの受け口は一覧の PBI の行なので、バックログ画面が持ち、行に渡す。
 * - 受けるのはチームタスクのドラッグだけ(dragging が null なら受けない。計画の D10)
 * - 送っている間のタスクは、ドラッグも × もできない
 * - 結果は一覧の上に出す(読み直すと行が消えるので、行の中には出さない)
 */
export function useParking({ onChanged, onAttached }: { onChanged: () => void; onAttached: (pbiId: number) => void }) {
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<number>>(new Set());
  const [notice, setNotice] = useState<ParkingNotice>(null);

  const run = async (taskId: number, send: () => Promise<ParkingNotice>) => {
    setBusy((current) => new Set(current).add(taskId));
    setNotice(null);
    let next: ParkingNotice;
    try {
      next = await send();
    } catch (err) {
      const failure: Failure = err instanceof ApiFailure ? err.failure : { kind: 'failed' };
      next = { kind: 'error', message: saveFailureMessage(failure) };
    }
    setBusy((current) => {
      const rest = new Set(current);
      rest.delete(taskId);
      return rest;
    });
    setNotice(next);
    // 保存できたか分からない失敗もあるので、どの結果でも DevOps の今に合わせて読み直す
    onChanged();
  };

  const endDrag = () => {
    setDragging(null);
    setOver(null);
  };

  const attach = (taskId: number, pbi: BacklogRow) =>
    run(taskId, async () => {
      const result = await attachTask(taskId, pbi.id, pbi.newTaskSprint?.id ?? null);
      switch (result.kind) {
        case 'saved':
          // 落とした場所で移ったことが見えるよう、PBI を開く(計画の D7)
          onAttached(pbi.id);
          return { kind: 'done', message: `#${taskId} を #${pbi.id} のタスクにしました` };
        case 'notTeamTask':
          return { kind: 'error', message: `#${taskId} は他の人が先に動かしました` };
        case 'notFound':
          return { kind: 'error', message: `#${taskId} が見つかりません。DevOps で消されたか取り下げられた可能性があります` };
        case 'parentNotFound':
          return { kind: 'error', message: `#${pbi.id} が見つかりません。DevOps で完了・取り下げにされたか、消された可能性があります` };
        case 'sprintNotFound':
          return { kind: 'error', message: 'スプリントが見つかりません。画面を開き直してください' };
        case 'notConfigured':
          return null;
      }
    });

  return {
    notice,
    busy,
    dragging,
    startDrag: (taskId: number) => setDragging(taskId),
    endDrag,
    remove: (taskId: number) =>
      run(taskId, async () => {
        const result = await removeTask(taskId);
        switch (result.kind) {
          case 'removed':
            return { kind: 'done', message: `#${taskId} を取り下げました` };
          case 'notTeamTask':
            return { kind: 'error', message: `#${taskId} は他の人が先に動かしました` };
          case 'notFound':
            return { kind: 'error', message: `#${taskId} が見つかりません。DevOps で消されたか取り下げられた可能性があります` };
          case 'notConfigured':
            return null;
        }
      }),
    /** PBI の行に渡す、ドラッグの受け口 */
    dropTarget: (pbi: BacklogRow) => ({
      isOver: dragging !== null && over === pbi.id,
      onDragOver: (e: DragEvent) => {
        if (dragging === null) return;
        e.preventDefault();
        if (over !== pbi.id) setOver(pbi.id);
      },
      onDragLeave: (e: DragEvent) => {
        // 行の中の子要素へ移っただけなら、見た目を戻さない
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
        if (over === pbi.id) setOver(null);
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        const taskId = dragging;
        endDrag();
        if (taskId !== null) void attach(taskId, pbi);
      },
    }),
  };
}

export type Parking = ReturnType<typeof useParking>;

/** チームタスクの操作の結果。一覧の上に出す */
export function ParkingNoticeBar({ notice }: { notice: ParkingNotice }) {
  if (notice === null) return null;
  return (
    <div
      className={notice.kind === 'done' ? 'notice is-info' : 'notice is-error'}
      role={notice.kind === 'done' ? 'status' : 'alert'}
      data-testid="parking-notice"
    >
      {notice.message}
    </div>
  );
}

/**
 * チームタスク(画面イメージのバックログ画面の、一覧の下の破線の枠)。
 * スプリントに入っているものも出し、行の右に入っているスプリントを出す(プロダクトバックログに無い作業がスプリントにあることを見えるようにする。計画の D14)
 */
export function ParkingLot({ tasks, parking, onChanged }: { tasks: TeamTask[]; parking: Parking; onChanged: () => void }) {
  return (
    <section className="parking" aria-labelledby="parking-title">
      <div className="parking-head">
        <h2 id="parking-title">チームタスク</h2>
        {/* 「右の計画へドラッグでチームタスク、」は #17 で足す(計画の D1) */}
        <span className="parking-sub">PBIにしないチームのタスク。PBIへドラッグでそのPBIのタスクになります</span>
      </div>
      {tasks.length === 0 ? (
        <div className="parking-empty">未完了のチームタスクはありません</div>
      ) : (
        <ul className="parking-list" aria-label="チームタスクの一覧">
          {tasks.map((task) => {
            const name = `#${task.id} ${task.title}`;
            const sending = parking.busy.has(task.id);
            return (
              <li
                key={task.id}
                aria-label={name}
                className={sending ? 'parking-task is-saving' : 'parking-task'}
                draggable={!sending}
                onDragStart={(e) => {
                  e.dataTransfer?.setData('text/plain', String(task.id));
                  parking.startDrag(task.id);
                }}
                onDragEnd={parking.endDrag}
              >
                <span className="parking-grip" aria-hidden="true">
                  ⋮⋮
                </span>
                <span className="parking-title">{name}</span>
                <span className={task.sprint?.isPlanning ? 'backlog-task-sprint is-planning' : 'backlog-task-sprint'} data-testid="sprint">
                  {task.sprint?.name ?? '未設定'}
                </span>
                <button
                  type="button"
                  className="parking-remove"
                  aria-label={`#${task.id} を取り下げる`}
                  disabled={sending}
                  onClick={() => void parking.remove(task.id)}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="parking-add">
        <AddTask
          inline
          parentId={null}
          sprintId={null}
          inputLabel="スプリント未設定のチームタスクを追加"
          placeholder="＋ 思いついたタスクを置いておく(Enterで登録)"
          listName="チームタスクの一覧"
          onChanged={onChanged}
        />
      </div>
    </section>
  );
}
