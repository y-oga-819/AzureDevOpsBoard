import { Task } from '../../domain/work-item/task.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import type { Person, TaskState } from '../../ports/types.js';

/**
 * タスク詳細のリードモデル(計画 task-assignee)。DevOps の利用者の ID は出さず、表示名と「担当が自分か」だけを返す(D10)。
 * rev は画面が担当や状態を変えるときに送り返すだけで、出さない。
 */
export interface TaskDetail {
  id: number;
  rev: number;
  title: string;
  state: TaskState;
  /** チームのスプリントに入っていなければ null */
  sprintName: string | null;
  assignee: { displayName: string } | null;
  assignedToMe: boolean;
  /** 親 PBI。親の PBI が読めなければ title は null */
  parent: { id: number; title: string | null } | null;
}

export type TaskDetailView = { kind: 'found'; task: TaskDetail } | { kind: 'notFound' } | { kind: 'notConfigured' };

export type ChangeAssigneeResult =
  | { kind: 'saved'; task: { id: number; rev: number; assignee: { displayName: string } | null; assignedToMe: boolean } }
  /** 画面が読んだ後に他の更新が入った、または他の人の担当を外そうとした。何も保存していない */
  | { kind: 'conflict' }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

const displayOf = (person: Person | null) => (person === null ? null : { displayName: person.displayName });

/** タスク詳細を読む・担当を自分にする / 外すユースケース(計画 task-assignee) */
export function createTaskDetailService(data: DataSource, settings: SettingsStore) {
  /** 接続設定を確かめてから処理する。読んでいる途中で接続設定が消されたら notConfigured(DevOps 版は要求のたびに接続設定を読む) */
  const withSettings = async <T>(run: () => Promise<T>): Promise<T | { kind: 'notConfigured' }> => {
    const load = await settings.load();
    if (load.kind !== 'saved') return { kind: 'notConfigured' };
    try {
      return await run();
    } catch (err) {
      if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
      throw err;
    }
  };

  return {
    getDetail: (id: number): Promise<TaskDetailView> =>
      withSettings(async () => {
        const found = await data.query.getTask(id);
        if (found === null) return { kind: 'notFound' as const };
        const [me, { sprints }] = await Promise.all([data.query.whoAmI(), data.query.listSprints()]);
        const { task, parent } = found;
        return {
          kind: 'found' as const,
          task: {
            id: task.id,
            rev: task.rev,
            title: task.title,
            state: task.state,
            sprintName: sprints.find((s) => s.path === task.iterationPath)?.name ?? null,
            assignee: displayOf(task.assignedTo),
            assignedToMe: Task.fromDto(task).isAssignedTo(me),
            parent: task.parentId === null ? null : { id: task.parentId, title: parent?.title ?? null },
          },
        };
      }),

    /** assignee が 'me' なら自分を担当にし、null なら自分の担当を外す。他の人の担当は外さない(D11) */
    changeAssignee: (id: number, rev: number, assignee: 'me' | null): Promise<ChangeAssigneeResult> =>
      withSettings(async () => {
        const task = await data.tasks.get(id);
        if (task === null) return { kind: 'notFound' as const };
        // 画面が読んだ rev と比べる。今の値で保存すると、画面が見ていない他の人の変更の上に重ねてしまう(ADR-0009)
        if (task.rev !== rev) return { kind: 'conflict' as const };
        const me = await data.query.whoAmI();
        let updated: Task;
        if (assignee === 'me') updated = task.assignToMe(me);
        else if (task.fields.assignedTo === null || task.isAssignedTo(me)) updated = task.unassign();
        else return { kind: 'conflict' as const };
        const result = await data.tasks.save(updated);
        if (result.kind !== 'saved') return { kind: result.kind };
        const saved = result.value;
        return {
          kind: 'saved' as const,
          task: { id: saved.id, rev: saved.rev, assignee: displayOf(saved.fields.assignedTo), assignedToMe: saved.isAssignedTo(me) },
        };
      }),
  };
}
