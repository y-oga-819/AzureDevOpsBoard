import { pbiIteration, pbiState } from '../../domain/work-item/pbi-rollup.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';

/** PBI の書き戻しで、競合したときに読み直して当て直す回数(計画 task-state の書き戻しの表) */
const WRITE_BACK_ATTEMPTS = 2;

/**
 * 親の PBI の状態とスプリントを子タスクから計算し直し、変わったときだけ書き戻す(計画 task-state、task-create)。
 * タスクの状態を変えたときと、タスクを作ったときに使う。失敗してもタスクの保存の結果は変えない(計画 task-state の D4)。
 * 競合したら読み直して計算し直し、1 回だけ当て直す。最新がもう正しければ止める。
 */
export async function writeBackParent(data: DataSource, pbiId: number, log: (line: string) => void): Promise<void> {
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
}
