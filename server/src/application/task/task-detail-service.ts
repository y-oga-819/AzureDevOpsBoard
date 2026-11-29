import { mergeField } from '../../domain/work-item/field-merge.js';
import { Task } from '../../domain/work-item/task.js';
import { MEMO_MAX_LENGTH, TITLE_MAX_LENGTH, memoOf, titleOf } from '../../domain/work-item/task-text.js';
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
  /** メモ(DevOps の説明)。テキストとして扱い、画面は HTML として出さない(計画 task-text-autosave の D7) */
  memo: string;
}

export type TaskDetailView = { kind: 'found'; task: TaskDetail } | { kind: 'notFound' } | { kind: 'notConfigured' };

export type ChangeAssigneeResult =
  | { kind: 'saved'; task: { id: number; rev: number; assignee: { displayName: string } | null; assignedToMe: boolean } }
  /** 画面が読んだ後に他の更新が入った、または他の人の担当を外そうとした。何も保存していない */
  | { kind: 'conflict' }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

export type ChangeTitleResult =
  | { kind: 'saved'; task: { id: number; rev: number; title: string } }
  | { kind: 'invalidTitle'; reason: 'empty' }
  | { kind: 'invalidTitle'; reason: 'tooLong'; maxLength: number }
  /** 他の人が同じ項目を先に変えていた。何も保存していない */
  | { kind: 'conflict'; latest: { rev: number; title: string } }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

export type ChangeMemoResult =
  | { kind: 'saved'; task: { id: number; rev: number; memo: string } }
  | { kind: 'invalidMemo'; reason: 'tooLong'; maxLength: number }
  | { kind: 'conflict'; latest: { rev: number; memo: string } }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

type TextOutcome = { kind: 'saved'; task: Task } | { kind: 'conflict'; latest: Task } | { kind: 'notFound' };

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

  /**
   * タイトルかメモを、元にした値(base)と自分の値と最新の値で比べて保存する(ADR-0009、計画 task-text-autosave の D9)。
   * 他の人が別の項目だけを変えていれば、最新の rev で自分の項目だけを当てる。保存の直前に他の更新が入ったら、比べ直して 1 回だけ当て直す
   */
  const saveText = async (id: number, base: string, mine: string, valueOf: (task: Task) => string, apply: (task: Task) => Task) => {
    const attempt = async (retry: boolean): Promise<TextOutcome> => {
      const latest = await data.tasks.get(id);
      if (latest === null) return { kind: 'notFound' };
      const merge = mergeField({ base, mine, latest: valueOf(latest) });
      if (merge === 'unchanged') return { kind: 'saved', task: latest };
      if (merge === 'conflict') return { kind: 'conflict', latest };
      const result = await data.tasks.save(apply(latest));
      if (result.kind === 'saved') return { kind: 'saved', task: result.value };
      if (result.kind === 'notFound') return { kind: 'notFound' };
      return retry ? attempt(false) : { kind: 'conflict', latest: result.latest };
    };
    return attempt(true);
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
            memo: task.description,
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

    /** タイトルを変える。決まり(空と長さ)はドメインが決め、整えたタイトルを返す */
    changeTitle: (id: number, base: string, input: string): Promise<ChangeTitleResult> =>
      withSettings(async () => {
        if ((await data.tasks.get(id)) === null) return { kind: 'notFound' as const };
        const check = titleOf(input);
        if (check.kind === 'empty') return { kind: 'invalidTitle' as const, reason: 'empty' as const };
        if (check.kind === 'tooLong') return { kind: 'invalidTitle' as const, reason: 'tooLong' as const, maxLength: TITLE_MAX_LENGTH };
        const outcome = await saveText(
          id,
          base,
          check.title,
          (t) => t.fields.title,
          (t) => t.rename(check.title),
        );
        switch (outcome.kind) {
          case 'saved':
            return { kind: 'saved' as const, task: { id: outcome.task.id, rev: outcome.task.rev, title: outcome.task.fields.title } };
          case 'conflict':
            return { kind: 'conflict' as const, latest: { rev: outcome.latest.rev, title: outcome.latest.fields.title } };
          case 'notFound':
            return outcome;
        }
      }),

    /** メモを変える。前後の空白も改行もそのまま残す */
    changeMemo: (id: number, base: string, input: string): Promise<ChangeMemoResult> =>
      withSettings(async () => {
        if ((await data.tasks.get(id)) === null) return { kind: 'notFound' as const };
        const check = memoOf(input);
        if (check.kind === 'tooLong') return { kind: 'invalidMemo' as const, reason: 'tooLong' as const, maxLength: MEMO_MAX_LENGTH };
        const outcome = await saveText(
          id,
          base,
          check.memo,
          (t) => t.fields.description,
          (t) => t.editMemo(check.memo),
        );
        switch (outcome.kind) {
          case 'saved':
            return { kind: 'saved' as const, task: { id: outcome.task.id, rev: outcome.task.rev, memo: outcome.task.fields.description } };
          case 'conflict':
            return { kind: 'conflict' as const, latest: { rev: outcome.latest.rev, memo: outcome.latest.fields.description } };
          case 'notFound':
            return outcome;
        }
      }),
  };
}
