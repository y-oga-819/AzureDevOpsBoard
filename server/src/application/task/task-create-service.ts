import { TITLE_MAX_LENGTH, titleOf } from '../../domain/work-item/task-text.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import { writeBackParent } from './parent-write-back.js';

export interface CreateTaskInput {
  title: string;
  /** 親の PBI。null なら PBI の無いチームタスク */
  parentId: number | null;
  /** 入れるスプリントの id。null ならスプリント未設定(Iteration のルート) */
  sprintId: string | null;
}

export type CreateTaskResult =
  | { kind: 'created'; task: { id: number } }
  | { kind: 'invalidTitle'; reason: 'empty' }
  | { kind: 'invalidTitle'; reason: 'tooLong'; maxLength: number }
  /** 親の PBI が無いか、取り下げてある(計画 task-create の D3) */
  | { kind: 'parentNotFound' }
  /** スプリントがチームのスプリントに無い */
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

/**
 * タスクを作るユースケース(計画 task-create)。スプリント画面のリストと、バックログ画面の一覧(#14)が使う。
 * タイトルを整え、スプリントの id をチームのスプリントの一覧と照らし、親の PBI を確かめてから作る。
 * 作ったあと、親の PBI の状態とスプリントを計算し直して、変わったときだけ書き戻す。
 */
export function createTaskCreateService(data: DataSource, settings: SettingsStore, log: (line: string) => void) {
  return {
    createTask: async (input: CreateTaskInput): Promise<CreateTaskResult> => {
      const load = await settings.load();
      if (load.kind !== 'saved') return { kind: 'notConfigured' };
      // タイトルの誤りは DevOps を読まずに返せるので、先に確かめる
      const title = titleOf(input.title);
      if (title.kind === 'empty') return { kind: 'invalidTitle', reason: 'empty' };
      if (title.kind === 'tooLong') return { kind: 'invalidTitle', reason: 'tooLong', maxLength: TITLE_MAX_LENGTH };
      try {
        const { sprints, rootPath } = await data.query.listSprints();
        // 受け取った id は一覧と照らし、見つけたスプリントのパスだけを使う(計画 sprint-navigation の D9)
        let iterationPath = rootPath;
        if (input.sprintId !== null) {
          const sprint = sprints.find((s) => s.id === input.sprintId);
          if (sprint === undefined) return { kind: 'sprintNotFound' };
          iterationPath = sprint.path;
        }
        if (input.parentId !== null) {
          const parent = await data.pbis.get(input.parentId);
          if (parent === null || parent.fields.state === 'removed') return { kind: 'parentNotFound' };
        }
        const task = await data.tasks.create({ title: title.title, parentId: input.parentId, iterationPath });
        if (input.parentId !== null) await writeBackParent(data, input.parentId, log);
        return { kind: 'created', task: { id: task.id } };
      } catch (err) {
        // 読んでいる途中で接続設定が消された(DevOps 版は要求のたびに接続設定を読む)
        if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
        throw err;
      }
    },
  };
}
