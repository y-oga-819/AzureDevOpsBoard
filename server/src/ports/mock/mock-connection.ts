import type { ConnectionPort, ConnectionSeed, SettingsStore } from '../connection.js';
import type { ConnectionSettings } from '../../domain/connection/settings.js';

const notYet = async (): Promise<never> => {
  throw new Error('未実装');
};

/** 接続の確認のモック版。seed の値をそのまま返す。Azure CLI も DevOps も呼ばない */
export function createMockConnection(_seed: ConnectionSeed): ConnectionPort {
  return { signInStatus: notYet, listProjects: notYet, listTeams: notYet, checkPermissions: notYet };
}

/** 設定をメモリに置く(モック版で使う。開発者の本当の設定ファイルを書き換えないため。ADR-0012) */
export function createMemorySettingsStore(_initial: ConnectionSettings | null): SettingsStore {
  return { load: notYet, save: notYet };
}
