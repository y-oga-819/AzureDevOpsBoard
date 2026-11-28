import type { SettingsStore } from '../connection.js';

/** 設定をフォルダの settings.json に置く(ADR-0012)。一時ファイルに書いてから置き換える */
export function createFileSettingsStore(_directory: string): SettingsStore {
  throw new Error('未実装');
}
