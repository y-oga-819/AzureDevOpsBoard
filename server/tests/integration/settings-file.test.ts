import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createFileSettingsStore } from '../../src/ports/settings/file-settings-store.js';
import { PROJECT, TEAM_A } from '../support/connection-seed.js';

const settings: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 60 };
const emptyDir = () => mkdtempSync(join(tmpdir(), 'board-settings-'));
const dirWithFile = (content: string) => {
  const dir = emptyDir();
  writeFileSync(join(dir, 'settings.json'), content);
  return dir;
};

describe('接続設定は利用者の PC のファイルに保存する', () => {
  it('SETTINGS-FILE-1 保存した設定を、別に作った読み手でも読める', async () => {
    // why: アプリを再起動しても、接続設定を選び直さずに済むようにするため(ADR-0012)
    const dir = emptyDir();
    await createFileSettingsStore(dir).save(settings);
    expect(await createFileSettingsStore(dir).load()).toEqual({ kind: 'saved', settings });
  });

  it('SETTINGS-FILE-2 ファイルが無ければ未設定を返す', async () => {
    // why: 初めて起動したときに、接続設定の画面で設定してもらうため
    expect(await createFileSettingsStore(emptyDir()).load()).toEqual({ kind: 'none' });
  });

  it.each([
    { id: 'SETTINGS-FILE-3 中身が壊れていれば読めなかったを返す', 中身: '{"version": 1, "organization": ' },
    {
      id: 'SETTINGS-FILE-4 知らない版のファイルは読めなかったを返す',
      中身: JSON.stringify({ version: 99, organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 }),
    },
    {
      id: 'SETTINGS-FILE-6 組織名や ID が検査に通らないファイルは読めなかったを返す',
      中身: JSON.stringify({
        version: 1,
        organization: 'evil.example/x',
        project: { id: '../x', name: 'x' },
        team: TEAM_A,
        pollIntervalSeconds: 30,
      }),
    },
  ])('$id', async ({ 中身 }) => {
    // why: ファイルは手でも他のプロセスでも書き換えられ、値はトークンを送る先と DevOps の URL のパスに使われるため。起動は止めず、画面で設定し直してもらう
    expect(await createFileSettingsStore(dirWithFile(中身)).load()).toEqual({ kind: 'unreadable' });
  });

  it('SETTINGS-FILE-5 保存先のフォルダが無ければ作ってから保存する', async () => {
    // why: 初めて保存するときは、OS の設定フォルダの下にアプリのフォルダがまだ無いため
    const dir = join(emptyDir(), 'AzureDevOpsBoard');
    await createFileSettingsStore(dir).save(settings);
    expect(readdirSync(dir)).toEqual(['settings.json']);
  });

  it('SETTINGS-FILE-7 Epic を選んだ設定を保存すると、別に作った読み手でも Epic を読める', async () => {
    // why: Epic はめったに変えないので、再起動しても選び直さずに済むようにするため(ADR-0020)
    const dir = emptyDir();
    const withEpic: ConnectionSettings = { ...settings, epic: { id: 100, name: '案件管理アプリ' } };
    await createFileSettingsStore(dir).save(withEpic);
    expect(await createFileSettingsStore(dir).load()).toEqual({ kind: 'saved', settings: withEpic });
  });

  it('SETTINGS-FILE-8 版 1 の設定ファイルは、Epic を選ばない設定として読む', async () => {
    // why: アプリを更新した利用者に、接続設定をやり直させないため。版 1 には Epic が無いので、今までどおり絞らない(計画 epic-select の Q3)
    const 版1 = JSON.stringify({ version: 1, organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 60 });
    expect(await createFileSettingsStore(dirWithFile(版1)).load()).toEqual({ kind: 'saved', settings });
  });

  it('SETTINGS-FILE-9 Epic が検査に通らないファイルは読めなかったを返す', async () => {
    // why: Epic の番号は DevOps の問い合わせの条件に入るので、手で書き換えられたファイルの値にも、画面から保存するときと同じ検査を掛けるため(ADR-0012)
    const 中身 = JSON.stringify({
      version: 2,
      organization: 'my-org',
      project: PROJECT,
      team: TEAM_A,
      pollIntervalSeconds: 60,
      epic: { id: '1 OR 1=1', name: 'x' },
    });
    expect(await createFileSettingsStore(dirWithFile(中身)).load()).toEqual({ kind: 'unreadable' });
  });
});
