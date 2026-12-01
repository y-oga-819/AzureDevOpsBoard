import { mergeAssignee, type SeenAssignee } from '../../domain/work-item/assignee-merge.js';
import { mergeField } from '../../domain/work-item/field-merge.js';
import { keepBoth } from '../../domain/work-item/keep-both.js';
import { Task } from '../../domain/work-item/task.js';
import { MEMO_MAX_LENGTH, TITLE_MAX_LENGTH, memoOf, titleOf } from '../../domain/work-item/task-text.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import type { Person, TaskState } from '../../ports/types.js';
import { saveField } from '../work-item/save-field.js';
import { liveTasks } from './live-tasks.js';
import { predecessorViews, type PredecessorView } from './task-dependency-service.js';

/**
 * タスク詳細のリードモデル(計画 task-assignee)。DevOps の利用者の ID は出さず、表示名と「担当が自分か」だけを返す(D10)。
 * rev は画面が担当や状態を変えるときに送り返すだけで、出さない。
 */
export interface TaskDetail {
  id: number;
  rev: number;
  title: string;
  state: TaskState;
  /** チームのスプリントの id。入っていなければ null。画面がスプリントを変えるときに、見た値として送り返す(計画 task-move の D2) */
  sprintId: string | null;
  /** チームのスプリントに入っていなければ null */
  sprintName: string | null;
  assignee: { displayName: string } | null;
  assignedToMe: boolean;
  /** 親 PBI。親の PBI が読めなければ title は null */
  parent: { id: number; title: string | null } | null;
  /** メモ(DevOps の説明)。テキストとして扱い、画面は HTML として出さない(計画 task-text-autosave の D7) */
  memo: string;
  /** 依存するタスク(依存の先)。依存の順に、番号・題名・状態。読めなければ題名と状態は null(計画 task-dependency) */
  predecessors: PredecessorView[];
  /**
   * 最後に変えた人と時刻(計画 external-change-notice)。by は表示名(読めなければ null)、byMe はそれが自分か(ID で比べる)、at は ISO 8601。
   * 画面は開いている間の読み直しで、他の人の変更を「外部で更新」で知らせるのに使う
   */
  lastChange: { by: string | null; byMe: boolean; at: string };
}

export type TaskDetailView = { kind: 'found'; task: TaskDetail } | { kind: 'notFound' } | { kind: 'notConfigured' };

export type ChangeAssigneeResult =
  | { kind: 'saved'; task: { id: number; rev: number; assignee: { displayName: string } | null; assignedToMe: boolean } }
  /** 他の人が先に担当を変えていた、または他の人の担当を外そうとした。何も保存せず、今の担当を返す */
  | { kind: 'conflict'; latest: { assignee: { displayName: string } | null; assignedToMe: boolean } }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

export type ChangeTitleResult =
  | { kind: 'saved'; task: { id: number; rev: number; title: string } }
  | { kind: 'invalidTitle'; reason: 'empty' }
  | { kind: 'invalidTitle'; reason: 'tooLong'; maxLength: number }
  /** 他の人が同じ項目を先に変えていた。何も保存していない */
  /** changedBy は最新を書いた人の表示名。読めないか、読む前にさらに変わったら null */
  | { kind: 'conflict'; latest: { rev: number; title: string; changedBy: string | null } }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

export type ChangeMemoResult =
  | { kind: 'saved'; task: { id: number; rev: number; memo: string } }
  | { kind: 'invalidMemo'; reason: 'tooLong'; maxLength: number }
  /** both は「両方を残して編集」の内容(計画 conflict-resolution) */
  | { kind: 'conflict'; latest: { rev: number; memo: string; changedBy: string | null }; both: string }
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

  /** タイトルかメモを、元にした値(base)と自分の値と最新の値で比べて保存する(計画 task-text-autosave の D9) */
  const saveText = (id: number, base: string, mine: string, valueOf: (task: Task) => string, apply: (task: Task) => Task) =>
    saveField(liveTasks(data.tasks), id, (latest) => mergeField({ base, mine, latest: valueOf(latest) }), apply);

  /**
   * 競合した最新を書いた人の表示名。集約は変えた人を持たないので、クエリで読み直す(計画 external-change-notice)。
   * 読み直すまでにさらに変わっていたら、競合した最新を書いた人ではないので null
   */
  const editorOf = async (latest: Task): Promise<string | null> => {
    const found = await data.query.getTask(latest.id);
    return found !== null && found.task.rev === latest.rev ? (found.changedBy?.displayName ?? null) : null;
  };

  return {
    getDetail: (id: number): Promise<TaskDetailView> =>
      withSettings(async () => {
        const found = await data.query.getTask(id);
        if (found === null) return { kind: 'notFound' as const };
        const { task, parent, changedBy } = found;
        const [me, { sprints }, predecessors] = await Promise.all([
          data.query.whoAmI(),
          data.query.listSprints(),
          predecessorViews(data, task.predecessorIds),
        ]);
        return {
          kind: 'found' as const,
          task: {
            id: task.id,
            rev: task.rev,
            title: task.title,
            state: task.state,
            sprintId: sprints.find((s) => s.path === task.iterationPath)?.id ?? null,
            sprintName: sprints.find((s) => s.path === task.iterationPath)?.name ?? null,
            assignee: displayOf(task.assignedTo),
            assignedToMe: Task.fromDto(task).isAssignedTo(me),
            parent: task.parentId === null ? null : { id: task.parentId, title: parent?.title ?? null },
            memo: task.description,
            predecessors,
            lastChange: { by: changedBy?.displayName ?? null, byMe: changedBy?.id === me.id, at: task.changedAt },
          },
        };
      }),

    /**
     * assignee が 'me' なら自分を担当にし、null なら自分の担当を外す。他の人の担当は外さない(D11)。
     * base は画面で見た担当。最新と比べ、他の人が先に担当を変えていたときだけ競合にする(計画 conflict-resolution)
     */
    changeAssignee: (id: number, base: SeenAssignee, assignee: 'me' | null): Promise<ChangeAssigneeResult> =>
      withSettings(async () => {
        if ((await data.tasks.get(id)) === null) return { kind: 'notFound' as const };
        const me = await data.query.whoAmI();
        const mine = assignee === 'me' ? 'me' : 'none';
        const outcome = await saveField(
          liveTasks(data.tasks),
          id,
          (latest) => mergeAssignee({ base, mine, latest: latest.fields.assignedTo, me }),
          (latest) => (assignee === 'me' ? latest.assignToMe(me) : latest.unassign()),
        );
        const view = (task: Task) => ({ assignee: displayOf(task.fields.assignedTo), assignedToMe: task.isAssignedTo(me) });
        switch (outcome.kind) {
          case 'saved':
            return { kind: 'saved' as const, task: { id: outcome.value.id, rev: outcome.value.rev, ...view(outcome.value) } };
          case 'conflict':
            return { kind: 'conflict' as const, latest: view(outcome.latest) };
          case 'notFound':
            return outcome;
        }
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
            return { kind: 'saved' as const, task: { id: outcome.value.id, rev: outcome.value.rev, title: outcome.value.fields.title } };
          case 'conflict':
            return {
              kind: 'conflict' as const,
              latest: { rev: outcome.latest.rev, title: outcome.latest.fields.title, changedBy: await editorOf(outcome.latest) },
            };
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
            return {
              kind: 'saved' as const,
              task: { id: outcome.value.id, rev: outcome.value.rev, memo: outcome.value.fields.description },
            };
          case 'conflict':
            return {
              kind: 'conflict' as const,
              latest: { rev: outcome.latest.rev, memo: outcome.latest.fields.description, changedBy: await editorOf(outcome.latest) },
              both: keepBoth({ mine: check.memo, latest: outcome.latest.fields.description }),
            };
          case 'notFound':
            return outcome;
        }
      }),
  };
}
