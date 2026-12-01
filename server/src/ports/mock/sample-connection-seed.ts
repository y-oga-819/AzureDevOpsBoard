import type { ConnectionSettings } from '../../domain/connection/settings.js';
import type { ConnectionSeed } from '../connection.js';
import { sampleSeed } from './sample-seed.js';

/**
 * モック版の接続設定のサンプル。ログイン済みで、読み書きできる。
 * 名前はサンプルデータ(sample-seed.ts)と画面イメージに合わせる。ID は GUID の形にする(ドメインの検査を通るように)。
 */
const project = { id: '3f2b6c1e-8d4a-4e9b-a7c5-2d1e0f9a8b7c', name: 'スクラムアプリ' };
const team = { id: '5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d', name: 'チームA' };

export function sampleConnectionSeed(now: Date): ConnectionSeed {
  // トークンの有効期限は、起動した時刻の 1 時間後(本物の az のトークンと同じくらい)
  const expiresAt = new Date(Math.floor(now.getTime() / 1000) * 1000 + 60 * 60 * 1000).toISOString();
  return {
    signedIn: { account: 'dev1@contoso.onmicrosoft.com', tenantId: '72f988bf-86f1-41af-91ab-2d7cd011db47', expiresAt },
    organizations: [{ name: 'my-org', tenantId: '72f988bf-86f1-41af-91ab-2d7cd011db47', projects: [{ ...project, teams: [team] }] }],
    permissions: [],
    // チームの Epic の候補は、サンプルデータ(sample-seed.ts)のチームの範囲の Epic と同じにする。取り下げと別のチームのものは除く(MOCK-DATA-7)
    epics: (sampleSeed(now.toLocaleDateString('sv-SE')).epics ?? []).flatMap((e) =>
      e.state === 'removed' || e.inTeamScope === false ? [] : [{ teamId: team.id, id: e.id, name: e.title, state: e.state }],
    ),
  };
}

/** モック版で最初から保存されている設定 */
export const sampleSettings: ConnectionSettings = { organization: 'my-org', project, team, pollIntervalSeconds: 30 };
