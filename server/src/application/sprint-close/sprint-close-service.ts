import { beforeLastDay, closeLeavers, isClosed, releaseChange } from '../../domain/sprint/sprint-close.js';
import { planChange } from '../../domain/sprint/sprint-plan.js';
import { sprintOrder } from '../../domain/sprint/sprint-navigation.js';
import { SPRINT_NOTES_TAG, isSprintNotesTask, sprintNotesTitle } from '../../domain/sprint-notes/sprint-notes.js';
import type { Task } from '../../domain/work-item/task.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import type { MovableTaskState, TaskState } from '../../ports/types.js';
import { writeBackParent } from '../task/parent-write-back.js';
import { saveLatestIterations, savedParents } from '../task/save-latest.js';

/** メモ用のタスクを完了にするとき、競合したら読み直して当て直す回数 */
const NOTES_ATTEMPTS = 2;

/** 確認ダイアログの 1 行 */
export interface CloseTask {
  id: number;
  title: string;
  state: 'todo' | 'inProgress';
  parentId: number | null;
}

export type ClosePreview =
  | {
      kind: 'found';
      sprint: { id: string; name: string; finishDate: string };
      /** 最終日より前か(一言添える。止めない) */
      beforeLastDay: boolean;
      /** スプリント未設定に戻るタスク(親のあるタスク) */
      storyTasks: CloseTask[];
      /** タスク置き場へ移るタスク(チームタスク) */
      teamTasks: CloseTask[];
    }
  | { kind: 'sprintNotFound' }
  | { kind: 'notStarted' }
  | { kind: 'notConfigured' };

export type CloseResult =
  /** 締めた。released は外したタスクの番号(元に戻すに使う)。reopenTo はメモ用のタスクを元に戻すときの状態(締める前から完了なら null) */
  | { kind: 'closed'; released: number[]; reopenTo: MovableTaskState | null }
  /** 他の更新と重なり続けて外せなかったタスクが残った。メモ用のタスクは完了にしていない */
  | { kind: 'incomplete'; released: number[]; remaining: number }
  | { kind: 'sprintNotFound' }
  | { kind: 'notStarted' }
  | { kind: 'notConfigured' };

export type UndoResult =
  | { kind: 'undone'; restored: number[] }
  /** 締めていない(メモ用のタスクが完了でない)ので戻さない */
  | { kind: 'notClosed' }
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

const toCloseTask = (t: { id: number; title: string; state: TaskState; parentId: number | null }): CloseTask => ({
  id: t.id,
  title: t.title,
  state: t.state === 'inProgress' ? 'inProgress' : 'todo',
  parentId: t.parentId,
});

/**
 * スプリントを締める・元に戻すユースケース(計画 sprint-close)。動かすのはタスクの Iteration Path と、メモ用のタスクの状態だけ。
 * 締めた記録はメモ用のタスクを完了にすること(ADR-0024)。アプリは締めた記録を別に持たない(ADR-0004)
 */
export function createSprintCloseService(
  data: DataSource,
  settings: SettingsStore,
  today: () => string,
  log: (line: string) => void,
  /** 締めるを使える接続か。DevOps 版は試用環境で確かめるまで使わない(計画 sprint-close の D7) */
  ready: boolean,
) {
  const notReady = () => new DataSourceError('notImplemented', 'スプリントを締めるは、DevOps 版ではまだ使えません');

  /** 受け取った id はスプリントの一覧と照らし、見つけたスプリントの値だけを使う(計画 sprint-navigation の D9) */
  const target = async (sprintId: string) => {
    const { sprints, rootPath } = await data.query.listSprints();
    const sprint = sprintOrder(sprints).find((s) => s.id === sprintId);
    if (sprint === undefined) return { kind: 'sprintNotFound' as const };
    return { kind: 'found' as const, sprint, rootPath };
  };

  const guard = async <R>(run: () => Promise<R>): Promise<R | { kind: 'notConfigured' }> => {
    if ((await settings.load()).kind !== 'saved') return { kind: 'notConfigured' };
    try {
      return await run();
    } catch (err) {
      if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
      throw err;
    }
  };

  /** 外した・戻したタスクの親の PBI を書き戻す */
  const writeBackParents = async (outcomes: Parameters<typeof savedParents>[0]) => {
    for (const parentId of savedParents(outcomes)) await writeBackParent(data, parentId, log);
  };

  /** メモ用のタスクの状態を変える。競合したら読み直して 1 回だけ当て直す。change が null を返したら何もしない */
  const changeNotes = async (id: number, change: (task: Task) => Task | null): Promise<void> => {
    for (let attempt = 0; attempt < NOTES_ATTEMPTS; attempt++) {
      const task = await data.tasks.get(id);
      // 誰かが取り下げたか消した。締めたと返さない
      if (task === null || task.fields.state === 'removed')
        throw new DataSourceError('unavailable', 'メモ用のタスクが見つかりませんでした');
      const next = change(task);
      if (next === null) return;
      const saved = await data.tasks.save(next);
      if (saved.kind !== 'conflict') return;
    }
    throw new DataSourceError('unavailable', 'メモ用のタスクの保存の直前に他の更新が続きました');
  };

  return {
    /** 確認ダイアログの中身。締めるときは、これを送り返さずに最新から決め直す(計画 sprint-close の D4) */
    preview: (sprintId: string): Promise<ClosePreview> =>
      guard(async () => {
        if (!ready) throw notReady();
        const found = await target(sprintId);
        if (found.kind !== 'found') return found;
        const { sprint } = found;
        if (today() < sprint.startDate) return { kind: 'notStarted' as const };
        const { tasks } = await data.query.listSprintWorkItems(sprint.path);
        const leavers = closeLeavers(tasks);
        return {
          kind: 'found' as const,
          sprint: { id: sprint.id, name: sprint.name, finishDate: sprint.finishDate },
          beforeLastDay: beforeLastDay(sprint, today()),
          storyTasks: leavers.storyTasks.map(toCloseTask),
          teamTasks: leavers.teamTasks.map(toCloseTask),
        };
      }),

    /**
     * 締める。メモ用のタスクを用意 → 未完了のタスクを外す → 親の書き戻し → メモ用のタスクを完了、の順(計画 sprint-close の D3)。
     * 締めるを使えない接続(DevOps 版は試用環境で確かめるまで)では、何も書かずに失敗する
     */
    close: (sprintId: string): Promise<CloseResult> =>
      guard(async () => {
        if (!ready) throw notReady();
        const found = await target(sprintId);
        if (found.kind !== 'found') return found;
        const { sprint, rootPath } = found;
        if (today() < sprint.startDate) return { kind: 'notStarted' as const };

        // 締めた記録の置き場所を先に用意する。作れない接続では、タスクを動かす前に止まる(D3、D7)
        let notes = await data.query.findSprintNotes(sprint.path);
        if (notes === null) {
          await data.tasks.create({
            title: sprintNotesTitle(sprint.name),
            parentId: null,
            iterationPath: sprint.path,
            tags: [SPRINT_NOTES_TAG],
          });
          // 2 人が同時に締めて 2 件できたら、番号の小さい方を使う(ADR-0024)
          notes = await data.query.findSprintNotes(sprint.path);
          if (notes === null) throw new DataSourceError('unavailable', 'メモ用のタスクを作った直後に見つかりませんでした');
        }
        const notesId = notes.id;
        const notesBefore = notes.state;

        const { tasks } = await data.query.listSprintWorkItems(sprint.path);
        const leavers = closeLeavers(tasks);
        const ids = [...leavers.storyTasks, ...leavers.teamTasks].map((t) => t.id);
        const outcomes = await saveLatestIterations(
          data,
          ids,
          (_id, latest) => releaseChange(latest?.fields ?? null, sprint.path, rootPath),
          writeBackParents,
        );
        const released = ids.filter((id) => {
          const o = outcomes.get(id);
          return o?.kind === 'saved' && (o as { task: Task | null }).task !== null;
        });
        const remaining = ids.filter((id) => outcomes.get(id)?.kind === 'busy').length;
        if (remaining > 0) return { kind: 'incomplete' as const, released, remaining };

        await changeNotes(notesId, (task) => (isClosed(task.fields) ? null : task.changeState('done')));
        const reopenTo: MovableTaskState | null = notesBefore === 'inProgress' ? 'inProgress' : notesBefore === 'done' ? null : 'todo';
        return { kind: 'closed' as const, released, reopenTo };
      }),

    /**
     * 締めた直後の元に戻す。ids は画面が覚えた外したタスクで、最新がスプリント未設定で未完了のものだけ戻す(計画 sprint-close の D5)。
     * reopenTo があれば、メモ用のタスクが今も完了のときだけその状態に戻す
     */
    undo: (sprintId: string, ids: readonly number[], reopenTo: MovableTaskState | null): Promise<UndoResult> =>
      guard(async () => {
        if (!ready) throw notReady();
        const found = await target(sprintId);
        if (found.kind !== 'found') return found;
        const { sprint, rootPath } = found;
        // 締めていないスプリントには戻さない(画面から受け取った番号で、締めていないスプリントへ入れる口にしない。計画 sprint-close の D5)
        const notes = await data.query.findSprintNotes(sprint.path);
        if (notes === null || !isClosed(notes)) return { kind: 'notClosed' as const };
        // メモ用のタスクを先に戻す。途中で失敗しても「締めました」のまま未完了が戻っている、にしない
        if (reopenTo !== null) await changeNotes(notes.id, (task) => (isClosed(task.fields) ? task.changeState(reopenTo) : null));
        const outcomes = await saveLatestIterations(
          data,
          ids,
          // メモ用のタスクは戻さない(タスクとして画面に出ないので、受け取っても動かさない)
          (_id, latest) =>
            latest !== null && isSprintNotesTask(latest.fields.tags)
              ? { kind: 'notFound' as const }
              : planChange(latest?.fields ?? null, true, sprint.path, rootPath),
          writeBackParents,
        );
        const restored = ids.filter((id) => {
          const o = outcomes.get(id);
          return o?.kind === 'saved' && (o as { task: Task | null }).task !== null;
        });
        return { kind: 'undone' as const, restored };
      }),
  };
}
