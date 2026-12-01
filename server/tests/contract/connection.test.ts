import { afterEach, describe, expect, it } from 'vitest';
import type { ConnectionPort, ConnectionSeed } from '../../src/ports/connection.js';
import { createAdoConnection } from '../../src/ports/ado/ado-connection.js';
import { createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { FakeAz } from '../support/fake-az.js';
import { startFakeDevOps } from '../support/fake-devops.js';
import {
  PROJECT,
  OTHER_PROJECT,
  TEAM_A,
  TEAM_NO_ACCESS,
  TEAM_READ_ONLY,
  TENANT,
  UNKNOWN_PROJECT_ID,
  connectionSeed,
  epicBoard,
  signedIn,
} from '../support/connection-seed.js';

/**
 * 接続の確認のポートの契約テスト(ADR-0011)。同じテストを、モック版と DevOps 版(偽の DevOps サーバーと偽の az)に流す。
 * テストは実装の詳細に触れず、ポートのメソッドの結果だけを見る。
 */
type CreateConnection = (seed: ConnectionSeed) => Promise<ConnectionPort>;

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const implementations: { name: string; create: CreateConnection }[] = [
  { name: 'モック版', create: async (seed) => createMockConnection(seed) },
  {
    name: 'DevOps 版',
    create: async (seed) => {
      // seed の Epic は、チーム A の Boards の作業項目として偽の DevOps サーバーに入れる(計画 devops-epic-choices の D4)
      const devops = await startFakeDevOps({ seed, ...(seed.epics === undefined ? {} : { board: epicBoard(seed.epics) }) });
      const az = new FakeAz();
      az.set('ok', seed.signedIn === null ? [] : [seed.signedIn]);
      cleanups.push(
        () => devops.close(),
        () => az.restore(),
      );
      return createAdoConnection({ organizationBaseUrl: devops.organizationBaseUrl, checkWriteByValidateOnly: true });
    },
  },
];

const sortedById = (refs: readonly { id: string; name: string }[]) => [...refs].sort((a, b) => a.id.localeCompare(b.id));
const target = (teamId: string) => ({ organization: 'my-org', projectId: PROJECT.id, teamId });

// 仕様一覧で describe の名前が読めるよう、名前は文字列のまま書く。実装の名前は implementations の name で区別する
for (const { create } of implementations) {
  describe('接続の確認のポート', () => {
    it('CONNECTION-CONTRACT-1 ログインしていれば、アカウントとトークンの有効期限を返す', async () => {
      // why: 接続設定の画面で、どのアカウントでログインしているかと、いつまで使えるかを見せるため
      const port = await create(connectionSeed());
      expect(await port.signInStatus('my-org')).toEqual({ kind: 'signedIn', account: signedIn.account, expiresAt: signedIn.expiresAt });
    });

    it('CONNECTION-CONTRACT-2 ログインしていなければ、組織のテナント付きで未ログインを返す', async () => {
      // why: 組織のテナントを入れたログインのコマンドを出し、利用者がテナント ID を調べずに済むようにするため
      const port = await create(connectionSeed({ signedIn: null }));
      expect(await port.signInStatus('my-org')).toEqual({ kind: 'notSignedIn', tenantId: TENANT });
    });

    it('CONNECTION-CONTRACT-3 組織のプロジェクトを返す', async () => {
      // why: 利用者がプロジェクトを名前を打たずに一覧から選べるようにするため
      const port = await create(connectionSeed());
      const result = await port.listProjects('my-org');
      expect(result.kind === 'found' ? sortedById(result.projects) : result).toEqual(sortedById([PROJECT, OTHER_PROJECT]));
    });

    it('CONNECTION-CONTRACT-4 無い組織なら、組織が見つからないを返す', async () => {
      // why: 組織の URL の打ち間違いを、認証切れなどと区別して利用者に伝えるため
      const port = await create(connectionSeed());
      expect(await port.listProjects('no-such-org')).toEqual({ kind: 'organizationNotFound' });
    });

    it('CONNECTION-CONTRACT-5 プロジェクトのチームを返す', async () => {
      // why: スプリントとバックログはチームごとなので、利用者がチームを一覧から選べるようにするため
      const port = await create(connectionSeed());
      const result = await port.listTeams('my-org', PROJECT.id);
      expect(result.kind === 'found' ? sortedById(result.teams) : result).toEqual(sortedById([TEAM_A, TEAM_READ_ONLY, TEAM_NO_ACCESS]));
    });

    it('CONNECTION-CONTRACT-6 無いプロジェクトなら、プロジェクトが見つからないを返す', async () => {
      // why: 一覧を出した後にプロジェクトが消えたことを、他の失敗と区別して伝えるため
      const port = await create(connectionSeed());
      expect(await port.listTeams('my-org', UNKNOWN_PROJECT_ID)).toEqual({ kind: 'projectNotFound' });
    });

    it('CONNECTION-CONTRACT-7 書き込みの権限があれば、読み取りと書き込みをできるで返す', async () => {
      // why: PIM で writer を有効にしていれば、アプリから書き込めることを先に確かめられるようにするため
      const port = await create(connectionSeed());
      expect(await port.checkPermissions(target(TEAM_A.id))).toEqual({ read: 'allowed', write: 'allowed' });
    });

    it('CONNECTION-CONTRACT-8 書き込みの権限が無ければ、書き込みをできないで返す', async () => {
      // why: PIM の writer が切れているときに、書き込みが失敗する前に読み取り専用で動くと分かるようにするため
      const port = await create(connectionSeed());
      expect(await port.checkPermissions(target(TEAM_READ_ONLY.id))).toEqual({ read: 'allowed', write: 'denied' });
    });

    it('CONNECTION-CONTRACT-9 チームの作業項目を読めなければ、読み取りをできないで返す', async () => {
      // why: 組織とプロジェクトが読めても、チームのスプリントや作業項目が読めないと、他の画面が空になるため
      const port = await create(connectionSeed());
      expect((await port.checkPermissions(target(TEAM_NO_ACCESS.id))).read).toBe('denied');
    });
  });
}

for (const { create } of implementations) {
  describe('接続の確認のポートの Epic の候補', () => {
    it('CONNECTION-CONTRACT-10 チームの範囲の Epic を、状態とともにバックログの順で返す', async () => {
      // why: 接続設定の画面で、選んだチームの Epic を、保存する前に候補として出すため(計画 epic-select)。範囲は listEpicsAndFeatures の inTeamScope と同じ
      const port = await create(
        connectionSeed({
          epics: [
            { teamId: TEAM_A.id, id: 90, name: '申請フォーム', state: 'done' },
            { teamId: TEAM_READ_ONLY.id, id: 200, name: '別のチームの Epic', state: 'inProgress' },
            { teamId: TEAM_A.id, id: 100, name: '案件管理アプリ', state: 'inProgress' },
          ],
        }),
      );
      expect(await port.listEpics(target(TEAM_A.id))).toEqual({
        kind: 'found',
        epics: [
          { id: 90, name: '申請フォーム', state: 'done' },
          { id: 100, name: '案件管理アプリ', state: 'inProgress' },
        ],
      });
    });

    it('CONNECTION-CONTRACT-11 無いチームなら、チームが見つからないを返す', async () => {
      // why: 選んだあとにチームが消された・見られなくなったことを、ログインや権限の失敗と区別して知らせるため
      const port = await create(connectionSeed());
      expect(await port.listEpics(target('ffffffff-ffff-4fff-bfff-fffffffffff0'))).toEqual({ kind: 'teamNotFound' });
    });
  });
}
