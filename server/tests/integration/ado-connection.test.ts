import { afterEach, describe, expect, it } from 'vitest';
import { createAdoConnection, type AdoConnectionOptions } from '../../src/ports/ado/ado-connection.js';
import type { ConnectionSeed } from '../../src/ports/connection.js';
import { DataSourceError } from '../../src/ports/data-source.js';
import { createAdoDataSource } from '../../src/ports/ado/ado-data-source.js';
import { createMemorySettingsStore } from '../../src/ports/mock/mock-connection.js';
import type { DataSourceSeed } from '../../src/ports/seed.js';
import { FakeAz } from '../support/fake-az.js';
import { backlogConfigurationJson, type FakeBoardOptions } from '../support/fake-devops-board.js';
import { startFakeDevOps } from '../support/fake-devops.js';
import { OTHER_TENANT, PROJECT, TEAM_A, TENANT, connectionSeed, signedIn } from '../support/connection-seed.js';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup(seed: ConnectionSeed = connectionSeed(), options: Partial<AdoConnectionOptions> & { pageSize?: number } = {}) {
  const { pageSize, ...adoOptions } = options;
  const devops = await startFakeDevOps({ seed, ...(pageSize === undefined ? {} : { pageSize }) });
  const az = new FakeAz();
  az.set('ok', seed.signedIn === null ? [] : [seed.signedIn]);
  cleanups.push(
    () => devops.close(),
    () => az.restore(),
  );
  const port = createAdoConnection({ organizationBaseUrl: devops.organizationBaseUrl, checkWriteByValidateOnly: true, ...adoOptions });
  return { devops, az, port };
}

const failureOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  return error instanceof DataSourceError ? { kind: error.kind, retryAfterSeconds: error.retryAfterSeconds } : error;
};

describe('DevOps 版は DevOps の失敗を種類ごとに扱う', () => {
  it('DEVOPS-CONNECTION-1 DevOps がサインイン画面(203)かリダイレクトを返したら、認証切れとして扱う', async () => {
    // why: DevOps はトークンが通らないとき 401 ではなくサインイン画面を返すことがあり、HTML を一覧として読んだり、リダイレクト先にトークンを送ったりしないため
    const signInPage = await setup();
    signInPage.devops.respond('_apis/projects', { status: 203, body: '<html>Sign in</html>' });
    const redirect = await setup();
    redirect.devops.respond('_apis/projects', { status: 302, headers: { location: 'https://login.microsoftonline.com/' } });
    expect([await failureOf(signInPage.port.listProjects('my-org')), await failureOf(redirect.port.listProjects('my-org'))]).toEqual([
      { kind: 'unauthorized', retryAfterSeconds: undefined },
      { kind: 'unauthorized', retryAfterSeconds: undefined },
    ]);
  });

  it('DEVOPS-CONNECTION-2 DevOps が 429 を返したら、待つ秒数付きでスロットリングとして扱う', async () => {
    // why: 待たずにやり直すと、さらにスロットリングが長くなるため
    const { devops, port } = await setup();
    devops.respond('_apis/projects', { status: 429, headers: { 'retry-after': '7' } });
    expect(await failureOf(port.listProjects('my-org'))).toEqual({ kind: 'throttled', retryAfterSeconds: 7 });
  });

  it('DEVOPS-CONNECTION-3 DevOps に届かなければ、届かないとして扱う', async () => {
    // why: ネットワークや DevOps の障害を、ログインや権限の問題と区別して伝えるため
    const { devops, port } = await setup();
    devops.respond('_apis/projects', 'destroy');
    expect(await failureOf(port.listProjects('my-org'))).toEqual({ kind: 'unavailable', retryAfterSeconds: undefined });
  });
});

describe('DevOps 版は Azure CLI の状態を見分ける', () => {
  it('DEVOPS-CONNECTION-4 Azure CLI が入っていなければ、Azure CLI が無いを返す', async () => {
    // why: az login のコマンドを出しても実行できないので、先に Azure CLI を入れる案内を出すため
    const { az, port } = await setup();
    az.uninstall();
    expect(await port.signInStatus('my-org')).toEqual({ kind: 'cliMissing' });
  });

  it('DEVOPS-CONNECTION-5 Azure CLI が時間内に応答しなければ、確認に失敗したを返す', async () => {
    // why: az が止まると、画面が確認中のまま動かなくなるため
    const { az, port } = await setup(connectionSeed(), { cliTimeoutMs: 500 });
    az.set('hang', []);
    expect(await port.signInStatus('my-org')).toEqual({ kind: 'cliFailed' });
  });

  it('DEVOPS-CONNECTION-6 複数のテナントにログインしていても、組織のテナントで受け付けられるトークンを使う', async () => {
    // why: 既定のテナントのトークンを使うと、別のテナントの組織からは認証切れと同じ応答が返り、利用者には原因が分からないため
    const { az, port } = await setup();
    az.set('ok', [{ account: 'dev1@other.example', tenantId: OTHER_TENANT, expiresAt: signedIn.expiresAt }, signedIn]);
    const result = await port.listProjects('my-org');
    expect(result.kind).toBe('found');
  });

  it('DEVOPS-CONNECTION-8 組織のテナントが分からなくても、ログイン状態を確かめられる', async () => {
    // why: 組織の URL を入れる前に、まずログインしているかを見せるため
    const { port } = await setup();
    expect(await port.signInStatus(null)).toEqual({ kind: 'signedIn', account: signedIn.account, expiresAt: signedIn.expiresAt });
  });

  it('DEVOPS-CONNECTION-9 別のテナントにだけログインしていれば、組織のテナント付きで未ログインを返す', async () => {
    // why: ログイン済みに見えても組織のテナントのトークンが取れないので、組織のテナントでログインし直すコマンドを出すため
    const { az, port } = await setup();
    az.set('ok', [{ account: 'dev1@other.example', tenantId: OTHER_TENANT, expiresAt: signedIn.expiresAt }]);
    expect(await port.signInStatus('my-org')).toEqual({ kind: 'notSignedIn', tenantId: TENANT });
  });

  it('DEVOPS-CONNECTION-11 再確認すると、再利用していたトークンを捨てて新しいログイン状態を返す', async () => {
    // why: az の起動は遅いのでトークンを再利用するが、利用者が az login し直した後の「再確認」では、取り直した結果を見せるため
    const { az, port } = await setup(connectionSeed(), { now: () => new Date('2030-11-28T03:00:00.000Z') });
    const first = await port.signInStatus('my-org');
    az.set('notLoggedIn', []);
    const reused = await port.signInStatus('my-org');
    const refreshed = await port.signInStatus('my-org', { refresh: true });
    expect([first.kind, reused.kind, refreshed.kind]).toEqual(['signedIn', 'signedIn', 'notSignedIn']);
  });
});

describe('DevOps 版の一覧と権限の確認', () => {
  it('DEVOPS-CONNECTION-7 書き込みの権限を確かめても、作業項目は作られない', async () => {
    // why: 確かめるたびにチームにタスクが増えると、DevOps にごみが残るため(検証だけの作成で送る。計画の Q3)
    const { devops, port } = await setup();
    const result = await port.checkPermissions({ organization: 'my-org', projectId: PROJECT.id, teamId: TEAM_A.id });
    expect({ write: result.write, created: devops.createdWorkItems() }).toEqual({ write: 'allowed', created: 0 });
  });

  it('DEVOPS-CONNECTION-10 プロジェクトとチームの一覧が複数のページに分かれていても、全部を返す', async () => {
    // why: 大きな組織では一覧が分けて返り、最初のページだけを読むとプロジェクトやチームが黙って欠けるため
    const { port } = await setup(connectionSeed(), { pageSize: 1 });
    const projects = await port.listProjects('my-org');
    const teams = await port.listTeams('my-org', PROJECT.id);
    expect({
      projects: projects.kind === 'found' ? projects.projects.length : projects.kind,
      teams: teams.kind === 'found' ? teams.teams.length : teams.kind,
    }).toEqual({ projects: 2, teams: 3 });
  });

  it('DEVOPS-CONNECTION-12 書き込みの検証が権限以外の理由(400 の他の TF コード)で失敗したら、書き込みを確かめられないで返す', async () => {
    // why: 必須の項目などのルール違反を「書けない」と出すと、PIM を有効にしても直らない案内になるため
    const { devops, port } = await setup();
    devops.respond('wit/workitems', { status: 400, body: JSON.stringify({ message: 'TF401320: Rule Error for field Remaining Work.' }) });
    const result = await port.checkPermissions({ organization: 'my-org', projectId: PROJECT.id, teamId: TEAM_A.id });
    expect(result.write).toBe('unknown');
  });
});

describe('DevOps 版の Epic の候補', () => {
  const OTHER = 'スクラムアプリ\\チームB';
  const story = (id: number, featureId: number, state: 'committed' | 'done' = 'committed') => ({
    id,
    title: `ストーリー ${id}`,
    state,
    iterationPath: 'スクラムアプリ',
    description: '',
    acceptanceCriteria: '',
    featureId,
  });
  const feature = (id: number, epicId: number | null, predecessorIds: number[] = []) => ({
    id,
    title: `Feature ${id}`,
    state: 'inProgress' as const,
    epicId,
    predecessorIds,
  });
  const epic = (id: number, state: 'inProgress' | 'done' | 'removed' = 'inProgress') => ({ id, title: `Epic ${id}`, state });
  const boardData = (change: Partial<DataSourceSeed>): DataSourceSeed => ({
    me: { id: 'dev1', displayName: 'dev1' },
    members: [],
    rootPath: 'スクラムアプリ',
    sprints: [],
    workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
    teamDaysOff: [],
    pbis: [],
    tasks: [],
    wikiPages: [],
    ...change,
  });

  /** 同じ偽の DevOps サーバーに、接続の確認と、チーム A を保存したデータの取り口をつなぐ */
  async function setupWithBoard(board: FakeBoardOptions & { data: DataSourceSeed }) {
    const devops = await startFakeDevOps({ seed: connectionSeed(), board });
    const az = new FakeAz();
    az.set('ok', [signedIn]);
    cleanups.push(
      () => devops.close(),
      () => az.restore(),
    );
    const port = createAdoConnection({ organizationBaseUrl: devops.organizationBaseUrl });
    const settings = createMemorySettingsStore({ organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 });
    const ds = createAdoDataSource({ settings, organizationBaseUrl: devops.organizationBaseUrl });
    return { devops, port, ds };
  }
  const teamA = { organization: 'my-org', projectId: PROJECT.id, teamId: TEAM_A.id };

  it('DEVOPS-CONNECTION-14 Epic の候補は、データの取り口がチームの範囲とする Epic と同じものを同じ順で返す', async () => {
    // why: 接続設定で選べる Epic と、バックログを絞るときに使う Epic の範囲がずれると、選んだ Epic でストーリーが出なかったり、別のチームの Epic を選べたりするため(計画 devops-epic-choices の D1)
    const { port, ds } = await setupWithBoard({
      teamId: TEAM_A.id,
      data: boardData({
        pbis: [story(121, 411), story(122, 412), story(123, 413, 'done')],
        features: [feature(411, 501, [415]), feature(412, 504), feature(413, 505), feature(415, 503)],
        epics: [epic(505, 'done'), epic(501), epic(502), epic(503), epic(504), epic(506, 'removed')],
      }),
      // チームのエリアにあるのは、ストーリー 121・123 と Epic 502・505・506 だけ。
      // 501 はチームのストーリーの Feature の親、503 は依存の先の Feature の親だけ、504 はエリアの外のストーリーの Feature の親だけ
      areaPaths: { 122: OTHER, 411: OTHER, 412: OTHER, 413: OTHER, 415: OTHER, 501: OTHER, 503: OTHER, 504: OTHER },
    });
    const { epics } = await ds.query.listEpicsAndFeatures();
    const result = await port.listEpics(teamA);
    expect({
      候補: result,
      データの取り口の範囲: epics.filter((e) => e.inTeamScope).map((e) => ({ id: e.id, name: e.title, state: e.state })),
    }).toEqual({
      候補: {
        kind: 'found',
        epics: [
          { id: 505, name: 'Epic 505', state: 'done' },
          { id: 501, name: 'Epic 501', state: 'inProgress' },
          { id: 502, name: 'Epic 502', state: 'inProgress' },
        ],
      },
      データの取り口の範囲: [
        { id: 505, name: 'Epic 505', state: 'done' },
        { id: 501, name: 'Epic 501', state: 'inProgress' },
        { id: 502, name: 'Epic 502', state: 'inProgress' },
      ],
    });
  });

  it('DEVOPS-CONNECTION-15 プロセスに Epic のレベルが無ければ、候補を空で返す', async () => {
    // why: Epic を使わない(Feature より上のレベルが無い)プロセスのチームでも、接続設定を「すべて」で保存できるようにするため(計画 devops-epic-choices の Q1)
    const { devops, port } = await setupWithBoard({
      teamId: TEAM_A.id,
      data: boardData({ pbis: [story(121, 411)], features: [feature(411, 501)], epics: [epic(501)] }),
    });
    const config = backlogConfigurationJson('scrum');
    devops.respond('work/backlogconfiguration', {
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...config, portfolioBacklogs: config.portfolioBacklogs.filter((b) => b.rank === 2) }),
    });
    expect(await port.listEpics(teamA)).toEqual({ kind: 'found', epics: [] });
  });

  it('DEVOPS-CONNECTION-16 Epic の候補は、読むたびにプロセスの設定を読み直す', async () => {
    // why: 接続設定の画面は、管理者が DevOps の設定を直した後に確かめ直す場所なので、アプリを起動し直さなくても新しい設定で候補を出すため(計画 devops-epic-choices の D1)
    const { devops, port } = await setupWithBoard({
      teamId: TEAM_A.id,
      data: boardData({ pbis: [story(121, 411)], features: [feature(411, 501)], epics: [epic(501)] }),
    });
    const config = backlogConfigurationJson('scrum');
    devops.respond('work/backlogconfiguration', {
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...config, portfolioBacklogs: config.portfolioBacklogs.filter((b) => b.rank === 2) }),
    });
    const before = await port.listEpics(teamA);
    devops.clearResponses();
    expect({ 直す前: before, 直した後: await port.listEpics(teamA) }).toEqual({
      直す前: { kind: 'found', epics: [] },
      直した後: { kind: 'found', epics: [{ id: 501, name: 'Epic 501', state: 'inProgress' }] },
    });
  });
});
