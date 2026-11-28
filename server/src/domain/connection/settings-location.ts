import { posix, win32 } from 'node:path';

export interface SettingsLocationInput {
  platform: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  homeDir: string;
}

/** 設定ファイルを置くフォルダ(ADR-0012)。OS ごとの決まった場所。BOARD_SETTINGS_DIR があればそれを使う */
export function settingsDirectory({ platform, env, homeDir }: SettingsLocationInput): string {
  const override = env.BOARD_SETTINGS_DIR;
  if (override !== undefined && override !== '') return override;
  if (platform === 'win32') {
    return win32.join(env.APPDATA ?? win32.join(homeDir, 'AppData', 'Roaming'), 'AzureDevOpsBoard');
  }
  if (platform === 'darwin') {
    return posix.join(homeDir, 'Library', 'Application Support', 'AzureDevOpsBoard');
  }
  const configHome = env.XDG_CONFIG_HOME !== undefined && env.XDG_CONFIG_HOME !== '' ? env.XDG_CONFIG_HOME : posix.join(homeDir, '.config');
  return posix.join(configHome, 'azure-devops-board');
}

export const SETTINGS_FILE_NAME = 'settings.json';
