import { describe, expect, it } from 'vitest';
import { settingsDirectory } from '../../src/domain/connection/settings-location.js';

describe('設定ファイルは OS ごとの決まったフォルダに置く', () => {
  it.each([
    {
      id: 'SETTINGS-LOCATION-1 BOARD_SETTINGS_DIR があれば、OS に関係なくそのフォルダに置く',
      platform: 'win32' as const,
      env: { BOARD_SETTINGS_DIR: '/tmp/board', APPDATA: 'C:\\Users\\dev1\\AppData\\Roaming' },
      homeDir: 'C:\\Users\\dev1',
      フォルダ: '/tmp/board',
    },
    {
      id: 'SETTINGS-LOCATION-2 Windows では APPDATA の下に置く',
      platform: 'win32' as const,
      env: { APPDATA: 'C:\\Users\\dev1\\AppData\\Roaming' },
      homeDir: 'C:\\Users\\dev1',
      フォルダ: 'C:\\Users\\dev1\\AppData\\Roaming\\AzureDevOpsBoard',
    },
    {
      id: 'SETTINGS-LOCATION-3 macOS ではアプリケーションサポートの下に置く',
      platform: 'darwin' as const,
      env: {},
      homeDir: '/Users/dev1',
      フォルダ: '/Users/dev1/Library/Application Support/AzureDevOpsBoard',
    },
    {
      id: 'SETTINGS-LOCATION-4 Linux では XDG_CONFIG_HOME があればその下に置く',
      platform: 'linux' as const,
      env: { XDG_CONFIG_HOME: '/home/dev1/.cfg' },
      homeDir: '/home/dev1',
      フォルダ: '/home/dev1/.cfg/azure-devops-board',
    },
    {
      id: 'SETTINGS-LOCATION-5 Linux では XDG_CONFIG_HOME が無ければホームの .config の下に置く',
      platform: 'linux' as const,
      env: {},
      homeDir: '/home/dev1',
      フォルダ: '/home/dev1/.config/azure-devops-board',
    },
  ])('$id', ({ platform, env, homeDir, フォルダ }) => {
    // why: アプリのフォルダ(リポジトリ)の外に置き、アプリを取り直しても設定が消えないようにするため(ADR-0012)。利用者の PC は Windows と macOS が多い
    expect(settingsDirectory({ platform, env, homeDir })).toBe(フォルダ);
  });
});
