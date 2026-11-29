import { attachDecision, removeDecision } from '../../domain/work-item/parking.js';
import { Task } from '../../domain/work-item/task.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import { writeBackParent } from './parent-write-back.js';

export type AttachTaskResult =
  | { kind: 'saved'; task: { id: number } }
  /** タスクが無いか、取り下げてある */
  | { kind: 'notFound' }
  /** 置き場にもう無い(他の人が別の PBI に付けたか、スプリントに入れた) */
  | { kind: 'notParked' }
  /** PBI が無いか、完了か取り下げてある(一覧に無い PBI。完了の PBI に未完了のタスクを足すと、状態が黙って戻るため) */
  | { kind: 'parentNotFound' }
  /** スプリントがチームのスプリントに無い */
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

/** notFound はタスクが無いとき。もう取り下げてあれば removed を返す(二重に届いたとき) */
export type RemoveTaskResult = { kind: 'removed' } | { kind: 'notFound' } | { kind: 'notParked' } | { kind: 'notConfigured' };

/** 保存の直前に他の更新が入ったとき、読み直して確かめ直す回数(計画 task-parking の D6) */
const SAVE_ATTEMPTS = 2;

/**
 * タスク置き場のタスクを動かすユースケース(計画 task-parking)。
 * どちらの操作も、最新のタスクがまだ置き場にあるときだけ行う。画面で見たあとに他の人が動かしたタスクは、黙って変えない(D4)
 */
export function createTaskParkingService(data: DataSource, settings: SettingsStore, log: (line: string) => void) {
  /**
   * 最新を読み、decide が返した変更を保存する。保存の直前に他の更新が入ったら、読み直して decide からやり直す。
   * decide は保存しないときの結果か、保存する集約を返す
   */
  const saveLatest = async <R>(id: number, decide: (latest: Task | null) => R | Task, done: (saved: Task) => R): Promise<R> => {
    for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
      const next = decide(await data.tasks.get(id));
      if (!(next instanceof Task)) return next;
      const saved = await data.tasks.save(next);
      if (saved.kind === 'saved') return done(saved.value);
      if (saved.kind === 'notFound') return decide(null) as R;
    }
    throw new DataSourceError('unavailable', '保存の直前に他の更新が続きました');
  };

  const configured = async () => (await settings.load()).kind === 'saved';

  return {
    /** 置き場のタスクに親の PBI を付け、sprintId があればそのスプリントに入れる。付けたら親の PBI を書き戻す */
    attach: async (id: number, parentId: number, sprintId: string | null): Promise<AttachTaskResult> => {
      if (!(await configured())) return { kind: 'notConfigured' };
      try {
        const { sprints, rootPath } = await data.query.listSprints();
        let iterationPath = rootPath;
        if (sprintId !== null) {
          // 受け取った id は一覧と照らし、見つけたスプリントのパスだけを使う(計画 sprint-navigation の D9)
          const sprint = sprints.find((s) => s.id === sprintId);
          if (sprint === undefined) return { kind: 'sprintNotFound' };
          iterationPath = sprint.path;
        }
        const parent = await data.pbis.get(parentId);
        if (parent === null || parent.fields.state === 'removed' || parent.fields.state === 'done') return { kind: 'parentNotFound' };
        const result = await saveLatest<AttachTaskResult>(
          id,
          (latest) => {
            const decision = attachDecision(latest?.fields ?? null, parentId, rootPath);
            if (latest === null || decision.kind === 'notFound') return { kind: 'notFound' };
            if (decision.kind === 'notParked') return { kind: 'notParked' };
            // 二重に届いたときは、失敗に見せずに付けたと返す(D5)
            if (decision.kind === 'alreadyAttached') return { kind: 'saved', task: { id } };
            return latest.attachTo(parentId).moveToIteration(iterationPath);
          },
          (saved) => ({ kind: 'saved', task: { id: saved.id } }),
        );
        // 二重に届いたときも書き戻す(1 回目の書き戻しが失敗していても直るように。変わらなければ書かない)
        if (result.kind === 'saved') await writeBackParent(data, parentId, log);
        return result;
      } catch (err) {
        // 読んでいる途中で接続設定が消された(DevOps 版は要求のたびに接続設定を読む)
        if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
        throw err;
      }
    },

    /** 置き場のタスクを取り下げる。親が無いので、書き戻す PBI は無い */
    remove: async (id: number): Promise<RemoveTaskResult> => {
      if (!(await configured())) return { kind: 'notConfigured' };
      try {
        const { rootPath } = await data.query.listSprints();
        return await saveLatest<RemoveTaskResult>(
          id,
          (latest) => {
            const decision = removeDecision(latest?.fields ?? null, rootPath);
            if (latest === null || decision.kind === 'notFound') return { kind: 'notFound' };
            if (decision.kind === 'alreadyRemoved') return { kind: 'removed' };
            if (decision.kind === 'notParked') return { kind: 'notParked' };
            return latest.remove();
          },
          () => ({ kind: 'removed' }),
        );
      } catch (err) {
        if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
        throw err;
      }
    },
  };
}
