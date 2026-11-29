import { mergeField } from '../../domain/work-item/field-merge.js';
import { pbiIteration, pbiState } from '../../domain/work-item/pbi-rollup.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import type { TaskState } from '../../ports/types.js';
import { saveField } from './save-field.js';

export type ChangeTaskStateResult =
  | { kind: 'saved'; task: { id: number; rev: number; state: TaskState } }
  /** 他の人が先に状態を変えていた。何も保存せず、今の状態を返す */
  | { kind: 'conflict'; latest: { state: TaskState } }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/** PBI の書き戻しで、競合したときに読み直して当て直す回数(計画 task-state の書き戻しの表) */
const WRITE_BACK_ATTEMPTS = 2;

/**
 * タスクの状態を変えるユースケース(計画 task-state)。
 * タスクの状態だけを、画面が読んだ rev 付きで保存し、そのあと親の PBI の状態とスプリントを計算し直して、変わったときだけ書き戻す。
 */
export function createTaskStateService(data: DataSource, settings: SettingsStore, log: (line: string) => void) {
  /**
   * 親の PBI を書き戻す。失敗してもタスクの保存の結果は変えない(計画の D4)。
   * 競合したら読み直して計算し直し、1 回だけ当て直す。最新がもう正しければ止める。
   */
  const writeBackParent = async (pbiId: number): Promise<void> => {
    try {
      const { sprints, rootPath } = await data.query.listSprints();
      for (let attempt = 0; attempt < WRITE_BACK_ATTEMPTS; attempt++) {
        // 当て直すときは、子タスクも読み直して計算し直す(競合の間に他のタスクも変わりうるため)
        const [pbi, children] = await Promise.all([data.pbis.get(pbiId), data.query.listChildTasks(pbiId)]);
        if (pbi === null) return;
        const computed = {
          state: pbiState({ current: pbi.fields.state, tasks: children, sprints }),
          iterationPath: pbiIteration({ tasks: children, sprints, rootPath }),
        };
        const updated = pbi.applyComputed(computed);
        if (Object.keys(updated.changedFields()).length === 0) return;
        const result = await data.pbis.save(updated);
        if (result.kind !== 'conflict') return;
      }
      log('親の PBI の書き戻しが競合し続けたので、あきらめました');
    } catch (err) {
      if (!(err instanceof DataSourceError)) throw err;
      log(`親の PBI の書き戻しに失敗しました(${err.kind})`);
    }
  };

  return {
    /** base は画面で見た状態。最新と比べ、他の人が先に状態を変えていたときだけ競合にする(計画 conflict-resolution) */
    changeState: async (id: number, base: TaskState, state: TaskState): Promise<ChangeTaskStateResult> => {
      const load = await settings.load();
      if (load.kind !== 'saved') return { kind: 'notConfigured' };
      try {
        const outcome = await saveField(
          data,
          id,
          (latest) => mergeField({ base, mine: state, latest: latest.fields.state }),
          (latest) => latest.changeState(state),
        );
        if (outcome.kind === 'notFound') return outcome;
        if (outcome.kind === 'conflict') return { kind: 'conflict', latest: { state: outcome.latest.fields.state } };
        const saved = outcome.task;
        // 書き戻すのは、この操作で保存したときと、最新が見た状態と違っていたとき(他の人が DevOps の画面で変えていれば、PBI はまだ書き戻されていない)
        const recompute = outcome.written || saved.fields.state !== base;
        if (saved.fields.parentId !== null && recompute) await writeBackParent(saved.fields.parentId);
        return { kind: 'saved', task: { id: saved.id, rev: saved.rev, state: saved.fields.state } };
      } catch (err) {
        // 読んでいる途中で接続設定が消された(DevOps 版は要求のたびに接続設定を読む)
        if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
        throw err;
      }
    },
  };
}
