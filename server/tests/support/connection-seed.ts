import type { ConnectionSeed } from '../../src/ports/connection.js';
import type { DataSourceSeed } from '../../src/ports/seed.js';
import type { FakeBoardOptions } from './fake-devops-board.js';

/** 接続の確認のテストで使う値。ID は GUID の形にする(ドメインの検査を通るように) */
export const TENANT = '72f988bf-86f1-41af-91ab-2d7cd011db47';
export const OTHER_TENANT = '11111111-2222-4333-8444-555555555555';
export const PROJECT = { id: '6ce954b1-ce1f-45d1-b94d-e6bf2464ba2c', name: 'スクラムアプリ' };
export const OTHER_PROJECT = { id: '0d6e8a1c-3b5f-4f7a-9c2e-1a3b5c7d9e0f', name: 'インフラ' };
export const TEAM_A = { id: '9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', name: 'チームA' };
/** 書き込めない(PIM の writer が切れている)チーム */
export const TEAM_READ_ONLY = { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', name: 'チームB' };
/** 作業項目を読めないチーム */
export const TEAM_NO_ACCESS = { id: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e', name: 'チームC' };
export const UNKNOWN_PROJECT_ID = 'ffffffff-ffff-4fff-bfff-ffffffffffff';

export const signedIn = { account: 'dev1@contoso.onmicrosoft.com', tenantId: TENANT, expiresAt: '2030-11-28T04:02:00.000Z' };

export const connectionSeed = (change: Partial<ConnectionSeed> = {}): ConnectionSeed => ({
  signedIn,
  organizations: [
    {
      name: 'my-org',
      tenantId: TENANT,
      projects: [
        { ...PROJECT, teams: [TEAM_A, TEAM_READ_ONLY, TEAM_NO_ACCESS] },
        { ...OTHER_PROJECT, teams: [] },
      ],
    },
  ],
  permissions: [
    { teamId: TEAM_A.id, read: true, write: true },
    { teamId: TEAM_READ_ONLY.id, read: true, write: false },
    { teamId: TEAM_NO_ACCESS.id, read: false, write: false },
  ],
  ...change,
});

/**
 * 接続の確認の seed の Epic を、偽の DevOps サーバーのチーム A の Boards の作業項目にする(計画 devops-epic-choices の D4)。
 * チーム A の Epic はチーム A のエリアに、別のチームの Epic はチームの外のエリアに置く。配列の順番が並び順になる。
 * 偽のサーバーは Boards を 1 チームにしか持たないので、契約テストで候補を読むのはチーム A だけにする
 */
export function epicBoard(epics: NonNullable<ConnectionSeed['epics']>): FakeBoardOptions & { data: DataSourceSeed } {
  const me = { id: 'dev1', displayName: 'dev1' };
  return {
    teamId: TEAM_A.id,
    data: {
      me,
      members: [me],
      rootPath: PROJECT.name,
      sprints: [],
      workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
      teamDaysOff: [],
      pbis: [],
      tasks: [],
      wikiPages: [],
      epics: epics.map(({ teamId, id, name, state }) => ({ id, title: name, state, inTeamScope: teamId === TEAM_A.id })),
    },
  };
}
