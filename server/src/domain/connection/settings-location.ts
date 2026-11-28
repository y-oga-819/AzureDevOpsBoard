export interface SettingsLocationInput {
  platform: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  homeDir: string;
}

/** 設定ファイルを置くフォルダ(ADR-0012)。OS ごとの決まった場所。BOARD_SETTINGS_DIR があればそれを使う */
export function settingsDirectory(_input: SettingsLocationInput): string {
  throw new Error('未実装');
}

export const SETTINGS_FILE_NAME = 'settings.json';
