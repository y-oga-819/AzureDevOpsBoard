import { mergeField } from '../../domain/work-item/field-merge.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import type { MovableTaskState, TaskState } from '../../ports/types.js';
import { writeBackParent } from './parent-write-back.js';
import { saveField } from '../work-item/save-field.js';
import { liveTasks } from './live-tasks.js';

export type ChangeTaskStateResult =
  | { kind: 'saved'; task: { id: number; rev: number; state: TaskState } }
  /** 他の人が先に状態を変えていた。何も保存せず、今の状態を返す */
  | { kind: 'conflict'; latest: { state: TaskState } }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/**
 * タスクの状態を変えるユースケース(計画 task-state)。
 * タスクの状態だけを、画面が読んだ rev 付きで保存し、そのあと親の PBI の状態とスプリントを計算し直して、変わったときだけ書き戻す。
 */
export function createTaskStateService(data: DataSource, settings: SettingsStore, log: (line: string) => void) {
  return {
    /** base は画面で見た状態。最新と比べ、他の人が先に状態を変えていたときだけ競合にする(計画 conflict-resolution) */
    changeState: async (id: number, base: MovableTaskState, state: MovableTaskState): Promise<ChangeTaskStateResult> => {
      const load = await settings.load();
      if (load.kind !== 'saved') return { kind: 'notConfigured' };
      try {
        const outcome = await saveField(
          liveTasks(data.tasks),
          id,
          (latest) => mergeField({ base, mine: state, latest: latest.fields.state }),
          (latest) => latest.changeState(state),
        );
        if (outcome.kind === 'notFound') return outcome;
        if (outcome.kind === 'conflict') return { kind: 'conflict', latest: { state: outcome.latest.fields.state } };
        const saved = outcome.value;
        // 書き戻すのは、この操作で保存したときと、最新が見た状態と違っていたとき(他の人が DevOps の画面で変えていれば、PBI はまだ書き戻されていない)
        const recompute = outcome.written || saved.fields.state !== base;
        if (saved.fields.parentId !== null && recompute) await writeBackParent(data, saved.fields.parentId, log);
        return { kind: 'saved', task: { id: saved.id, rev: saved.rev, state: saved.fields.state } };
      } catch (err) {
        // 読んでいる途中で接続設定が消された(DevOps 版は要求のたびに接続設定を読む)
        if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
        throw err;
      }
    },
  };
}
