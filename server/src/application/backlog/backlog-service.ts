import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import { backlogList, type BacklogRow } from '../../domain/backlog/backlog-list.js';
import { planningSprint } from '../../domain/sprint/planning-sprint.js';
import { isParked } from '../../domain/work-item/parking.js';

/** バックログ画面のリードモデル(ADR-0011)。画面はこれを出すだけにする */
/** タスク置き場のタスク(親の PBI が無く、スプリントにも入っていない。計画 task-parking) */
export interface ParkedTask {
  id: number;
  title: string;
}

export type BacklogView = { kind: 'found'; pbis: BacklogRow[]; parked: ParkedTask[] } | { kind: 'notConfigured' };

/**
 * バックログ画面のクエリサービス(計画 backlog-list)。読むだけで、DevOps には書き込まない。
 * 保存されている PBI の状態がタスクとずれていても、計算した状態を返すだけにする(2026-11-29 Yuki が決めた。計画の Q1)
 */
export function createBacklogService(data: DataSource, settings: SettingsStore) {
  return {
    /** today は利用者の PC の日付(YYYY-MM-DD)。計画するスプリントを決めるのに使う */
    getBacklog: async (today: string): Promise<BacklogView> => {
      const load = await settings.load();
      if (load.kind !== 'saved') return { kind: 'notConfigured' };
      try {
        const [backlog, { sprints, rootPath }] = await Promise.all([data.query.listBacklog(), data.query.listSprints()]);
        const planning = planningSprint(sprints, today);
        return {
          kind: 'found',
          pbis: backlogList({ pbis: backlog.pbis, tasks: backlog.tasks, sprints, rootPath, planningSprintPath: planning?.path ?? null }),
          parked: backlog.parkedTasks.filter((t) => isParked(t, rootPath)).map((t) => ({ id: t.id, title: t.title })),
        };
      } catch (err) {
        // 読んでいる途中で接続設定が消された(DevOps 版は要求のたびに接続設定を読む)
        if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
        throw err;
      }
    },
  };
}
