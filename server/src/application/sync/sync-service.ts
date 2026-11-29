import { freshCursor, isStale, takeChanges, type Cursor } from '../../domain/sync/external-changes.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import type { OwnSaves } from './own-saves.js';

/** 取り込みの結果(GET /api/sync)。changedCount が null なら、起点が古すぎるので数えずに全部読み直す */
export type SyncResult =
  { kind: 'synced'; cursor: Cursor; changedCount: number | null; intervalSeconds: number } | { kind: 'notConfigured' };

/** 外の変更を取り込むユースケース(計画 external-changes-sync)。起点より後に他の人が変えた作業項目を数える */
export function createSyncService(data: DataSource, settings: SettingsStore, ownSaves: OwnSaves, now: () => Date) {
  return {
    /** cursor が null なら、起点を作り直す(開いたとき、接続設定を保存したとき) */
    sync: async (given: Cursor | null): Promise<SyncResult> => {
      const load = await settings.load();
      if (load.kind !== 'saved') return { kind: 'notConfigured' };
      const intervalSeconds = load.settings.pollIntervalSeconds;
      try {
        const at = now();
        if (given !== null && isStale(given, at)) return { kind: 'synced', cursor: freshCursor(at), changedCount: null, intervalSeconds };
        const cursor = given ?? freshCursor(at);
        // 起点の時刻ちょうどの版も取る(同じ時刻の取りこぼしを防ぐ。もう数えた版は seen で除く)
        const { tasks, pbis } = await data.query.listChangedSince(new Date(Date.parse(cursor.at) - 1));
        const changed = [...tasks, ...pbis].map(({ id, rev, changedAt, iterationPath }) => ({ id, rev, changedAt, iterationPath }));
        // チームの範囲を知るための読み取りは、変わった作業項目があるときだけにする(D1)
        const teamRootPath = changed.length === 0 ? '' : (await data.query.listSprints()).rootPath;
        const taken = takeChanges({ cursor, changed, ownSaves: ownSaves.list(), teamRootPath });
        return { kind: 'synced', cursor: taken.cursor, changedCount: taken.count, intervalSeconds };
      } catch (err) {
        if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
        throw err;
      }
    },
  };
}
