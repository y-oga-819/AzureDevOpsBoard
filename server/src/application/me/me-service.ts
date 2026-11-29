import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';

/**
 * ヘッダーに出す自分(計画 header-me)。DevOps の利用者の ID は内部の値なので、表示名だけを返す(D3)。
 * 接続設定がまだ無ければ notConfigured。スプリント画面の API と同じ扱いにする。
 */
export type MeView = { kind: 'found'; displayName: string } | { kind: 'notConfigured' };

export function createMeService(data: DataSource, settings: SettingsStore) {
  return {
    getMe: async (): Promise<MeView> => {
      const load = await settings.load();
      if (load.kind !== 'saved') return { kind: 'notConfigured' };
      try {
        const me = await data.query.whoAmI();
        return { kind: 'found', displayName: me.displayName };
      } catch (err) {
        // 読んでいる途中で接続設定が消された(DevOps 版は要求のたびに接続設定を読む)
        if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
        throw err;
      }
    },
  };
}
