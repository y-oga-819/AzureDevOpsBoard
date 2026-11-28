import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseSettingsFile, serializeSettings } from '../../domain/connection/settings.js';
import { SETTINGS_FILE_NAME } from '../../domain/connection/settings-location.js';
import type { SettingsStore } from '../connection.js';

/** 設定をフォルダの settings.json に置く(ADR-0012)。一時ファイルに書いてから置き換える */
export function createFileSettingsStore(directory: string): SettingsStore {
  const file = join(directory, SETTINGS_FILE_NAME);
  return {
    load: async () => {
      let text: string;
      try {
        text = await readFile(file, 'utf8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'none' };
        return { kind: 'unreadable' };
      }
      return parseSettingsFile(text);
    },
    save: async (settings) => {
      await mkdir(directory, { recursive: true });
      const temp = `${file}.${process.pid}.tmp`;
      await writeFile(temp, serializeSettings(settings), 'utf8');
      await rename(temp, file);
    },
  };
}
