import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createApp } from '../../src/http/app.js';
import { createAdoDataSource } from '../../src/ports/ado/ado-data-source.js';
import type { DataSource } from '../../src/ports/data-source.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed } from '../../src/ports/mock/sample-seed.js';
import { FakeAz } from '../support/fake-az.js';
import { startFakeDevOps } from '../support/fake-devops.js';
import { must } from '../support/must.js';
import { PROJECT, TEAM_A, connectionSeed, signedIn } from '../support/connection-seed.js';

const PORT = 4870;
const TOKEN = 'test-session-token';
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}`, 'content-type': 'application/json' };
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };
const ルート = 'スクラムアプリ';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const mockData = () => createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z') });

const アプリ = (data: DataSource, settings: ConnectionSettings | null) =>
  createApp({
    port: PORT,
    sessionToken: TOKEN,
    staticRoot,
    dataSource: 'mock',
    data,
    connection: createMockConnection(connectionSeed()),
    settings: createMemorySettingsStore(settings),
    today: () => TODAY,
    log: () => {},
  });

/** API を呼ぶ。body が undefined なら本文を送らない */
async function 呼ぶ(
  data: DataSource,
  method: 'POST' | 'PATCH',
  path: string,
  body?: unknown,
  settings: ConnectionSettings | null = チームAの設定,
) {
  const res = await アプリ(data, settings).request(`/api/pbis${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as unknown };
}

const PBI = async (data: DataSource, id: number) => {
  const pbi = must(await data.pbis.get(id));
  const { title, state, iterationPath, description, acceptanceCriteria } = pbi.fields;
  return { rev: pbi.rev, title, state, iterationPath, description, acceptanceCriteria };
};
/** バックログの一覧に出る PBI の番号(優先順) */
const 一覧の番号 = async (data: DataSource) => (await data.query.listBacklog()).pbis.map((p) => p.id);
/** 他の人が DevOps の画面で PBI を変えた */
const 他の人が変える = async (
  data: DataSource,
  id: number,
  change: (p: NonNullable<Awaited<ReturnType<DataSource['pbis']['get']>>>) => typeof p,
) => {
  await data.pbis.save(change(must(await data.pbis.get(id))));
};

const 説明 = '顧客デモでは、ログイン直後にこの一覧を見せる。\n営業担当が自分の案件をすぐ探せるようにしたい。';
const 完了条件 =
  '・ログイン後、自分が見られる案件だけが一覧に出る\n・50件を超えるときはページで切り替えられる\n・一覧はバックログの優先順に並ぶ';

describe('PBI を作る API', () => {
  it('PBI-EDIT-API-1 PBI を作ると、整えたタイトルで新規の状態でバックログの最後に入り、番号を返す(Feature を省くと Feature なし)', async () => {
    // why: リファインメントで出た新しい PBI を、DevOps に切り替えずに足すため。並べ替えは後で行うので、まずは最後に入れる(計画 pbi-detail の Q3)
    const data = mockData();
    const res = await 呼ぶ(data, 'POST', '', { title: '  CSV を\n書き出す ' });
    const id = (res.body as { pbi: { id: number } }).pbi.id;
    expect({
      res,
      作った: await PBI(data, id),
      Feature: must(await data.pbis.get(id)).featureId,
      一覧の最後: (await 一覧の番号(data)).at(-1),
    }).toEqual({
      res: { status: 200, body: { kind: 'created', pbi: { id } } },
      作った: { rev: 1, title: 'CSV を 書き出す', state: 'new', iterationPath: ルート, description: '', acceptanceCriteria: '' },
      Feature: null,
      一覧の最後: id,
    });
  });

  it('PBI-EDIT-API-2 空か長すぎるタイトルでは PBI を作らず、理由を返す', async () => {
    // why: DevOps が受け付けないタイトルを送らず、画面が入力を残したまま理由を出せるようにするため(タスクのタイトルと同じ決まり)
    const data = mockData();
    const before = await 一覧の番号(data);
    const results = [await 呼ぶ(data, 'POST', '', { title: ' \n ' }), await 呼ぶ(data, 'POST', '', { title: 'あ'.repeat(256) })];
    expect({ results, 一覧: await 一覧の番号(data) }).toEqual({
      results: [
        { status: 200, body: { kind: 'invalidTitle', reason: 'empty' } },
        { status: 200, body: { kind: 'invalidTitle', reason: 'tooLong', maxLength: 255 } },
      ],
      一覧: before,
    });
  });

  it('PBI-EDIT-API-14 Feature を選んで作ると、その Feature の下に作る', async () => {
    // why: リファインメントで足すストーリーを、その場で選んだ Feature(Epic)に属させ、DevOps の画面で親を付け直さなくて済むようにするため(ADR-0020、計画 story-feature-on-create)
    const data = mockData();
    const res = await 呼ぶ(data, 'POST', '', { title: 'CSV を書き出す', featureId: 111 });
    const id = (res.body as { pbi: { id: number } }).pbi.id;
    expect({ res, Feature: must(await data.pbis.get(id)).featureId }).toEqual({
      res: { status: 200, body: { kind: 'created', pbi: { id } } },
      Feature: 111,
    });
  });

  it('PBI-EDIT-API-15 候補に無い Feature(終わった、接続設定の Epic と別の Epic)を選ぶと、作らずに Feature が見つからないを返す', async () => {
    // why: 画面の候補は開いたときに読んだものなので、その後に終わった Feature の下や、絞った一覧から見えない所にストーリーを作らないため(計画 story-feature-on-create の Q4、D2)
    const data = mockData();
    const before = await 一覧の番号(data);
    const results = [
      // #109 は終わった Feature
      await 呼ぶ(data, 'POST', '', { title: '題名', featureId: 109 }),
      // #111 は案件管理アプリ(#100)の Feature。接続設定では申請フォーム(#90)を選んでいる
      await 呼ぶ(data, 'POST', '', { title: '題名', featureId: 111 }, { ...チームAの設定, epic: { id: 90, name: '申請フォーム' } }),
    ];
    expect({ results, 一覧: await 一覧の番号(data) }).toEqual({
      results: [
        { status: 200, body: { kind: 'featureNotFound' } },
        { status: 200, body: { kind: 'featureNotFound' } },
      ],
      一覧: before,
    });
  });

  it('PBI-EDIT-API-16 Feature の候補は接続設定の Epic で絞って返し、接続設定が無ければ notConfigured を返す', async () => {
    // why: 作る欄で選べる Feature を、作ったストーリーが一覧に出る範囲にそろえるため(計画 story-feature-on-create の D1、D2)
    const 候補 = async (settings: ConnectionSettings | null) => {
      const res = await アプリ(mockData(), settings).request('/api/pbis/feature-choices', { headers });
      return { status: res.status, body: (await res.json()) as unknown };
    };
    const 案件管理アプリ = {
      epic: { id: 100, name: '案件管理アプリ' },
      features: [
        { id: 110, name: 'ログイン' },
        { id: 114, name: '案件データの取り込み' },
        { id: 111, name: '案件一覧' },
        { id: 113, name: '監査' },
        { id: 112, name: '案件詳細' },
        { id: 108, name: '通知' },
      ],
    };
    expect({
      すべて: await 候補(チームAの設定),
      申請フォーム: await 候補({ ...チームAの設定, epic: { id: 90, name: '申請フォーム' } }),
      接続設定なし: await 候補(null),
    }).toEqual({
      すべて: { status: 200, body: { kind: 'found', groups: [案件管理アプリ] } },
      申請フォーム: { status: 200, body: { kind: 'found', groups: [] } },
      接続設定なし: { status: 200, body: { kind: 'notConfigured' } },
    });
  });

  it('PBI-EDIT-API-17 Feature の番号が正の整数でも null でもなければ、作らずに 400 を返す', async () => {
    // why: 形の合わない値を受け付けず、ほかの API の番号と同じく正の整数だけをデータソースに渡すため
    const data = mockData();
    const before = await 一覧の番号(data);
    const results = await Promise.all(
      ['111', 0, -1, 1.5].map(async (featureId) => (await 呼ぶ(data, 'POST', '', { title: '題名', featureId })).status),
    );
    expect({ results, 一覧: await 一覧の番号(data) }).toEqual({ results: [400, 400, 400, 400], 一覧: before });
  });
});

describe('PBI のタイトル・説明・完了条件を変える API', () => {
  it('PBI-EDIT-API-3 タイトルを変えると、整えたタイトルを保存して返し、空や長すぎるタイトルは保存しない', async () => {
    // why: 右のペインでタイトルを直した結果を DevOps に残すため。DevOps が受け付けないタイトルは送らない
    const data = mockData();
    const saved = await 呼ぶ(data, 'PATCH', '/125/title', { base: '案件一覧をCSVで書き出す', title: ' 案件一覧を\nCSVで保存する ' });
    const empty = await 呼ぶ(data, 'PATCH', '/125/title', { base: '案件一覧を CSVで保存する', title: '  ' });
    const tooLong = await 呼ぶ(data, 'PATCH', '/125/title', { base: '案件一覧を CSVで保存する', title: 'あ'.repeat(256) });
    expect({ saved, empty, tooLong, 保存後: await PBI(data, 125) }).toEqual({
      saved: { status: 200, body: { kind: 'saved', pbi: { id: 125, title: '案件一覧を CSVで保存する' } } },
      empty: { status: 200, body: { kind: 'invalidTitle', reason: 'empty' } },
      tooLong: { status: 200, body: { kind: 'invalidTitle', reason: 'tooLong', maxLength: 255 } },
      保存後: {
        rev: 2,
        title: '案件一覧を CSVで保存する',
        state: 'approved',
        iterationPath: ルート,
        description: '',
        acceptanceCriteria: '',
      },
    });
  });

  it('PBI-EDIT-API-4 説明と完了条件は書いたとおりに保存し、上限を超えたら保存しない', async () => {
    // why: リファインメントで話した「なぜ・誰のため」と完了条件を、改行や空白も含めて書いたとおりに残すため。大きすぎる要求は送らない(計画 pbi-detail の Q4)
    const data = mockData();
    const description = await 呼ぶ(data, 'PATCH', '/125/description', {
      base: '',
      description: ' 営業部から要望あり。\n週次の会議で使う\n',
    });
    const criteria = await 呼ぶ(data, 'PATCH', '/125/acceptance-criteria', { base: '', acceptanceCriteria: '・CSVで保存できる' });
    const tooLong = await 呼ぶ(data, 'PATCH', '/125/acceptance-criteria', {
      base: '・CSVで保存できる',
      acceptanceCriteria: 'あ'.repeat(32001),
    });
    expect({ description, criteria, tooLong, 保存後: await PBI(data, 125) }).toEqual({
      description: { status: 200, body: { kind: 'saved', pbi: { id: 125, description: ' 営業部から要望あり。\n週次の会議で使う\n' } } },
      criteria: { status: 200, body: { kind: 'saved', pbi: { id: 125, acceptanceCriteria: '・CSVで保存できる' } } },
      tooLong: { status: 200, body: { kind: 'invalidText', reason: 'tooLong', maxLength: 32000 } },
      保存後: {
        rev: 3,
        title: '案件一覧をCSVで書き出す',
        state: 'approved',
        iterationPath: ルート,
        description: ' 営業部から要望あり。\n週次の会議で使う\n',
        acceptanceCriteria: '・CSVで保存できる',
      },
    });
  });

  it('PBI-EDIT-API-5 他の人が別の項目だけを変えていれば、最新に自分の項目を当てて保存する', async () => {
    // why: 同じ PBI でも別の項目なら、どちらの変更も消さずに残すため(ADR-0009。タスクと同じ 3 者比較)
    const data = mockData();
    await 他の人が変える(data, 122, (p) => p.rename('案件一覧を見られる'));
    const res = await 呼ぶ(data, 'PATCH', '/122/description', { base: 説明, description: `${説明}\n追記` });
    expect({ res, 保存後: await PBI(data, 122) }).toEqual({
      res: { status: 200, body: { kind: 'saved', pbi: { id: 122, description: `${説明}\n追記` } } },
      保存後: {
        rev: 3,
        title: '案件一覧を見られる',
        state: 'committed',
        iterationPath: `${ルート}\\スプリント 12`,
        description: `${説明}\n追記`,
        acceptanceCriteria: 完了条件,
      },
    });
  });

  it('PBI-EDIT-API-6 同じ項目を他の人が先に変えていたら保存せず、最新と、説明と完了条件では両方を残した内容を返す', async () => {
    // why: 他の人が先に書いた内容を黙って上書きしないため。画面の比較パネルで、どちらを残すかを利用者が選ぶ(計画 conflict-resolution)
    const data = mockData();
    await 他の人が変える(data, 122, (p) => p.rename('他の人のタイトル').editAcceptanceCriteria('・他の人の条件'));
    const title = await 呼ぶ(data, 'PATCH', '/122/title', { base: '案件一覧を表示できる', title: '自分のタイトル' });
    const criteria = await 呼ぶ(data, 'PATCH', '/122/acceptance-criteria', { base: 完了条件, acceptanceCriteria: '・自分の条件' });
    expect({ title, criteria, 保存後: await PBI(data, 122) }).toEqual({
      title: { status: 200, body: { kind: 'conflict', latest: { title: '他の人のタイトル' } } },
      criteria: {
        status: 200,
        body: {
          kind: 'conflict',
          latest: { acceptanceCriteria: '・他の人の条件' },
          both: '・自分の条件\n・他の人の条件',
        },
      },
      保存後: {
        rev: 2,
        title: '他の人のタイトル',
        state: 'committed',
        iterationPath: `${ルート}\\スプリント 12`,
        description: 説明,
        acceptanceCriteria: '・他の人の条件',
      },
    });
  });
});

describe('PBI を取り下げる API', () => {
  it('PBI-EDIT-API-7 取り下げると取り下げの状態を保存し、バックログの一覧から消え、子タスクは変えない', async () => {
    // why: 要らなくなった PBI をリファインメントの場で取り下げるため。状態の中で人が決めるのは取り下げだけ。子タスクを変えると DevOps への書き込みが増え、戻すのも手間になる(計画 pbi-detail の Q2)
    const data = mockData();
    const tasksBefore = await data.query.listChildTasks(122);
    const res = await 呼ぶ(data, 'POST', '/122/remove');
    const again = await 呼ぶ(data, 'POST', '/122/remove');
    expect({
      res,
      again,
      保存後: (await PBI(data, 122)).state,
      rev: (await PBI(data, 122)).rev,
      一覧にある: (await 一覧の番号(data)).includes(122),
      子タスク: await data.query.listChildTasks(122),
    }).toEqual({
      res: { status: 200, body: { kind: 'removed', pbi: { id: 122 } } },
      again: { status: 200, body: { kind: 'removed', pbi: { id: 122 } } },
      保存後: 'removed',
      rev: 2,
      一覧にある: false,
      子タスク: tasksBefore,
    });
  });

  it('PBI-EDIT-API-8 取り下げた PBI の子タスクの状態を変えても、PBI は取り下げのまま', async () => {
    // why: カンバンで子タスクを動かしたときの書き戻しで、人が決めた取り下げを自動の状態で上書きしないため(PBI-STATE-1 の決まりを、書き戻しの経路でも守る)
    const data = mockData();
    await 呼ぶ(data, 'POST', '/122/remove');
    const res = await アプリ(data, チームAの設定).request('/api/tasks/136/state', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ base: 'todo', state: 'inProgress' }),
    });
    expect({ status: res.status, 状態: (await PBI(data, 122)).state, タスク: must(await data.tasks.get(136)).fields.state }).toEqual({
      status: 200,
      状態: 'removed',
      タスク: 'inProgress',
    });
  });
});

describe('PBI の API の失敗', () => {
  it('PBI-EDIT-API-9 無い PBI は見つからないと返し、接続設定が無ければ接続設定が無いと返す', async () => {
    // why: 他の人が DevOps で消した PBI を画面が一覧から外せるようにし、初めて起動した人を接続設定へ案内するため
    const data = mockData();
    expect([
      await 呼ぶ(data, 'PATCH', '/9999/title', { base: 'a', title: 'b' }),
      await 呼ぶ(data, 'PATCH', '/9999/description', { base: 'a', description: 'b' }),
      await 呼ぶ(data, 'POST', '/9999/remove'),
      await 呼ぶ(data, 'POST', '', { title: '新しい PBI' }, null),
      await 呼ぶ(data, 'PATCH', '/125/acceptance-criteria', { base: '', acceptanceCriteria: 'b' }, null),
      await 呼ぶ(data, 'POST', '/125/remove', undefined, null),
    ]).toEqual([
      { status: 200, body: { kind: 'notFound' } },
      { status: 200, body: { kind: 'notFound' } },
      { status: 200, body: { kind: 'notFound' } },
      { status: 200, body: { kind: 'notConfigured' } },
      { status: 200, body: { kind: 'notConfigured' } },
      { status: 200, body: { kind: 'notConfigured' } },
    ]);
  });

  it('PBI-EDIT-API-10 要求の形が違えば、何も保存せず要求の誤りと返す', async () => {
    // why: 画面の不具合や手で送った要求で、意図しない値を DevOps に書かないため
    const data = mockData();
    const results = [
      await 呼ぶ(data, 'POST', '', { title: 1 }),
      await 呼ぶ(data, 'POST', '', 'これは JSON ではない'),
      await 呼ぶ(data, 'PATCH', '/abc/title', { base: 'a', title: 'b' }),
      await 呼ぶ(data, 'PATCH', '/125/title', { title: 'b' }),
      await 呼ぶ(data, 'PATCH', '/125/description', { base: '', description: null }),
      await 呼ぶ(data, 'PATCH', '/125/acceptance-criteria', { base: 1, acceptanceCriteria: 'b' }),
      await 呼ぶ(data, 'POST', '/0/remove'),
    ];
    expect({ results: results.map((r) => r.status), 保存後: (await PBI(data, 125)).rev }).toEqual({
      results: [400, 400, 400, 400, 400, 400, 400],
      保存後: 1,
    });
  });

  it('PBI-EDIT-API-11 DevOps 版では、PBI の追加とタイトルの保存と取り下げを DevOps に保存する', async () => {
    // why: PBI の詳細とバックログの操作が、DevOps 版に切り替えても同じ API で本物の DevOps に書くことを確かめるため(計画 devops-work-item-save、devops-work-item-create)
    const devops = await startFakeDevOps({ seed: connectionSeed(), board: { teamId: TEAM_A.id, data: sampleSeed(TODAY) } });
    const az = new FakeAz();
    az.set('ok', [signedIn]);
    cleanups.push(
      () => devops.close(),
      () => az.restore(),
    );
    const data = createAdoDataSource({
      settings: createMemorySettingsStore(チームAの設定),
      organizationBaseUrl: devops.organizationBaseUrl,
    });
    const statuses = [
      (await 呼ぶ(data, 'POST', '', { title: '新しい PBI' })).status,
      (await 呼ぶ(data, 'PATCH', '/125/title', { base: '案件一覧をCSVで書き出す', title: '新しい題名' })).status,
      (await 呼ぶ(data, 'POST', '/125/remove')).status,
    ];
    const pbi = await data.pbis.get(125);
    const 追加した = (await data.query.listBacklog()).pbis.at(-1);
    expect({ statuses, 追加した: 追加した?.title, title: pbi?.fields.title, state: pbi?.fields.state }).toEqual({
      statuses: [200, 200, 200],
      追加した: '新しい PBI',
      title: '新しい題名',
      state: 'removed',
    });
  });

  it('PBI-EDIT-API-20 DevOps 版でも、Feature を選んでストーリーを追加すると、DevOps でその Feature の子になる', async () => {
    // why: 候補の確かめから作成までを DevOps 版に切り替えても同じ API で通し、選んだ Feature の下に本物の DevOps で作られることを確かめるため(計画 devops-story-feature-link)
    const devops = await startFakeDevOps({ seed: connectionSeed(), board: { teamId: TEAM_A.id, data: sampleSeed(TODAY) } });
    const az = new FakeAz();
    az.set('ok', [signedIn]);
    cleanups.push(
      () => devops.close(),
      () => az.restore(),
    );
    const data = createAdoDataSource({
      settings: createMemorySettingsStore(チームAの設定),
      organizationBaseUrl: devops.organizationBaseUrl,
    });
    const res = await 呼ぶ(data, 'POST', '', { title: 'CSV を書き出す', featureId: 111 });
    const id = (res.body as { pbi: { id: number } }).pbi.id;
    expect({
      res,
      Feature: must(await data.pbis.get(id)).featureId,
      Featureのストーリー: (await data.query.listPbisOfFeatures([111])).some((p) => p.id === id),
    }).toEqual({
      res: { status: 200, body: { kind: 'created', pbi: { id } } },
      Feature: 111,
      Featureのストーリー: true,
    });
  });

  it('PBI-EDIT-API-12 取り下げの保存の直前に他の更新が入ったら、読み直して取り下げる', async () => {
    // why: 取り下げは今の状態がどれでも取り下げる操作なので、他の人の変更と競合したときも、読み直して取り下げを当てるため(他の人の変更は消さない)
    const base = mockData();
    let left = 1;
    const data: DataSource = {
      ...base,
      pbis: {
        ...base.pbis,
        save: async (pbi) => {
          if (left > 0) {
            left -= 1;
            await 他の人が変える(base, 125, (p) => p.rename('他の人のタイトル'));
          }
          return base.pbis.save(pbi);
        },
      },
    };
    const res = await 呼ぶ(data, 'POST', '/125/remove');
    expect({ res, 保存後: await PBI(base, 125) }).toEqual({
      res: { status: 200, body: { kind: 'removed', pbi: { id: 125 } } },
      保存後: { rev: 3, title: '他の人のタイトル', state: 'removed', iterationPath: ルート, description: '', acceptanceCriteria: '' },
    });
  });

  it('PBI-EDIT-API-13 取り下げてある PBI は書き換えず、完了の PBI は取り下げず、見つからないと返す', async () => {
    // why: 一覧から消えた PBI に黙って書き込まないため(タスクを作るときの取り下げてある親と同じ扱い)。完了を取り下げにすると DevOps の過去の集計が変わるため(計画 pbi-detail の D11、D12)
    const data = mockData();
    await 他の人が変える(data, 125, (p) => p.remove());
    expect({
      results: [
        await 呼ぶ(data, 'PATCH', '/125/title', { base: '案件一覧をCSVで書き出す', title: '新しいタイトル' }),
        await 呼ぶ(data, 'PATCH', '/125/description', { base: '', description: '説明' }),
        await 呼ぶ(data, 'POST', '/120/remove'),
      ],
      '#125': await PBI(data, 125),
      '#120': (await PBI(data, 120)).state,
    }).toEqual({
      results: [
        { status: 200, body: { kind: 'notFound' } },
        { status: 200, body: { kind: 'notFound' } },
        { status: 200, body: { kind: 'notFound' } },
      ],
      '#125': {
        rev: 2,
        title: '案件一覧をCSVで書き出す',
        state: 'removed',
        iterationPath: ルート,
        description: '',
        acceptanceCriteria: '',
      },
      '#120': 'done',
    });
  });
});
