import { describe, expect, it } from 'vitest';
import { validateSettingsInput, type ConnectionSettingsInput } from '../../src/domain/connection/settings.js';

const project = { id: '6ce954b1-ce1f-45d1-b94d-e6bf2464ba2c', name: 'スクラムアプリ' };
const team = { id: '9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', name: 'チームA' };
const input = (change: Partial<ConnectionSettingsInput> = {}): ConnectionSettingsInput => ({
  organizationUrl: 'https://my-org.visualstudio.com/',
  project,
  team,
  pollIntervalSeconds: 30,
  ...change,
});

describe('保存する接続設定を検査する', () => {
  it('SETTINGS-INPUT-1 正しい設定を受け付け、組織名にして持つ', () => {
    // why: トークンを送る先をファイルの URL で決めないよう、組織は名前だけを持つため(ADR-0012)
    expect(validateSettingsInput(input())).toEqual({
      kind: 'valid',
      settings: { organization: 'my-org', project, team, pollIntervalSeconds: 30 },
    });
  });

  it('SETTINGS-INPUT-2 取り込みの間隔は 30 秒と 60 秒を受け付ける', () => {
    // why: 画面イメージの選択肢が 30 秒と 60 秒のため
    const results = [30, 60].map((s) => validateSettingsInput(input({ pollIntervalSeconds: s })).kind);
    expect(results).toEqual(['valid', 'valid']);
  });

  it.each([
    { id: 'SETTINGS-INPUT-3 取り込みの間隔が 30 秒と 60 秒以外なら拒否する', 変更: { pollIntervalSeconds: 10 }, 理由の欄: 'pollInterval' },
    {
      id: 'SETTINGS-INPUT-4 組織の URL が正しくなければ、組織の欄を理由にして拒否する',
      変更: { organizationUrl: 'https://example.com/my-org' },
      理由の欄: 'organization',
    },
    { id: 'SETTINGS-INPUT-5 プロジェクトかチームが無ければ、その欄を理由にして拒否する', 変更: { team: null }, 理由の欄: 'team' },
    {
      id: 'SETTINGS-INPUT-6 プロジェクトかチームの ID が GUID の形でなければ、その欄を理由にして拒否する',
      変更: { project: { id: '../other-org', name: 'x' } },
      理由の欄: 'project',
    },
  ])('$id', ({ 変更, 理由の欄 }) => {
    // why: 間隔が短すぎると DevOps のスロットリングに当たり、ID は DevOps の URL のパスに入るので、別の組織や API に向く値を通さないため
    expect(validateSettingsInput(input(変更))).toEqual({ kind: 'invalid', field: 理由の欄 });
  });

  it('SETTINGS-INPUT-7 Epic は選ばない(すべて)か、番号と名前で受け付ける', () => {
    // why: Epic は選ばないことも許し(ADR-0020)、選んだときは名前を一覧の上の表示にだけ使い、絞り込みは番号で行うため
    const results = [undefined, null, { id: 100, name: '案件管理アプリ' }].map((epic) => validateSettingsInput(input({ epic })));
    expect(results).toEqual([
      { kind: 'valid', settings: { organization: 'my-org', project, team, pollIntervalSeconds: 30 } },
      { kind: 'valid', settings: { organization: 'my-org', project, team, pollIntervalSeconds: 30 } },
      {
        kind: 'valid',
        settings: { organization: 'my-org', project, team, pollIntervalSeconds: 30, epic: { id: 100, name: '案件管理アプリ' } },
      },
    ]);
  });

  it('SETTINGS-INPUT-8 Epic の番号が正の整数でないか名前が空なら、Epic の欄で拒否する', () => {
    // why: Epic の番号は DevOps の問い合わせ(WIQL)の条件に入るので、番号の形でない値を通さないため
    const epics = [{ id: 1.5, name: 'x' }, { id: 0, name: 'x' }, { id: '100 OR 1=1', name: 'x' }, { id: 100, name: ' ' }, 'x'];
    const results = epics.map((epic) => validateSettingsInput(input({ epic: epic as never })));
    expect(results).toEqual(epics.map(() => ({ kind: 'invalid', field: 'epic' })));
  });
});
