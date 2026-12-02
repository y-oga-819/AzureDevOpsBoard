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
import { sampleSeed, sprintId } from '../../src/ports/mock/sample-seed.js';
import { FakeAz } from '../support/fake-az.js';
import { startFakeDevOps } from '../support/fake-devops.js';
import { must } from '../support/must.js';
import { PROJECT, TEAM_A, connectionSeed, signedIn } from '../support/connection-seed.js';

const PORT = 4871;
const TOKEN = 'test-session-token';
/** サンプルデータのスプリント 12 は 2026-11-25(水)から 2026-12-08 まで */
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}`, 'content-type': 'application/json' };
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };
const S11 = sprintId(11);
const S12 = sprintId(12);
const S13 = sprintId(13);
const パス12 = 'スクラムアプリ\\スプリント 12';
const パス13 = 'スクラムアプリ\\スプリント 13';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** アプリ。包むでデータソースの呼び出しに割り込める */
function アプリ(data: DataSource, settings: ConnectionSettings | null = チームAの設定) {
  const app = createApp({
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
  const 呼ぶ = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers,
      body: body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return {
    ボード: async (sprint: string) => (await 呼ぶ('GET', `/api/sprint-board?sprint=${encodeURIComponent(sprint)}`)).body,
    メモ: async (sprint: string) =>
      (await 呼ぶ('GET', `/api/sprint-board?sprint=${encodeURIComponent(sprint)}`)).body.notes as Record<string, unknown> | null,
    計画のゴール: async (sprint: string) =>
      ((await 呼ぶ('GET', `/api/backlog?sprint=${encodeURIComponent(sprint)}`)).body.plan as { goal: string | null }).goal,
    議題を送る: (sprint: string, body: unknown) => 呼ぶ('POST', `/api/sprint-notes/${sprint}/items`, body),
    議事録を送る: (sprint: string, date: string, body: unknown) => 呼ぶ('PUT', `/api/sprint-notes/${sprint}/minutes/${date}`, body),
    ゴールを送る: (sprint: string, body: unknown) => 呼ぶ('PUT', `/api/plan/${sprint}/goal`, body),
  };
}

const モック = () => createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z') });

/** そのスプリントのメモ用のタスク(番号・rev・説明欄) */
const メモ用のタスク = async (data: DataSource, path: string) => {
  const found = await data.query.findSprintNotes(path);
  return found === null ? null : { id: found.id, rev: found.rev, description: found.description };
};

const 議題12 = ['ACSでのアサーション検証で詰まっている点(dev1)', '#134 の担当決め', '顧客デモの日程確認'];
const 説明欄12 = [
  '<h2>ゴール</h2><div>ログインから案件一覧の表示までを、顧客デモで動かして見せられる状態にする</div>',
  '<h2>朝会アジェンダ</h2><ul><li>ACSでのアサーション検証で詰まっている点(dev1)</li><li>#134 の担当決め</li><li>顧客デモの日程確認</li></ul>',
  '<h2>NextAction</h2><ul><li>[x] PRは半日以内に誰かがレビューする</li><li>[ ] 朝会は15分で終える</li><li>[ ] テスト環境の作り直し手順を書く</li></ul>',
  '<h2>議事録</h2>',
  '<h3>2026-11-25</h3><div>・スプリントプランニングの続き。#124 は次スプリントへ</div>',
  '<h3>2026-11-27</h3><div>・ACSの署名検証はライブラリ側の設定漏れ。dev1が午前中に対応</div><div>・#142 は次スプリントへ回す</div>',
].join('');

describe('スプリント画面でメモを読む', () => {
  it('SPRINT-NOTES-API-1 スプリント画面は、メモ用のタスクのゴール・議題・NextAction・議事録の日を返す', async () => {
    // why: 朝会でスプリント画面を映したまま、ゴール・議題・NextAction・その日の議事録を見られるようにするため(#20、ADR-0024)
    const { メモ } = アプリ(モック());
    expect(await メモ(S12)).toEqual({
      goal: 'ログインから案件一覧の表示までを、顧客デモで動かして見せられる状態にする',
      agenda: 議題12,
      agendaFrom: null,
      nextActions: [
        { text: 'PRは半日以内に誰かがレビューする', done: true },
        { text: '朝会は15分で終える', done: false },
        { text: 'テスト環境の作り直し手順を書く', done: false },
      ],
      minutes: [
        { date: '2026-11-25', text: '・スプリントプランニングの続き。#124 は次スプリントへ' },
        { date: '2026-11-27', text: '・ACSの署名検証はライブラリ側の設定漏れ。dev1が午前中に対応\n・#142 は次スプリントへ回す' },
      ],
      today: TODAY,
      taskTitle: 'スプリント 12 のメモ',
    });
  });

  it('SPRINT-NOTES-API-2 議題の節が無いスプリントは、前のスプリントの議題を引き継ぎの印付きで返し、見るだけではメモ用のタスクを作らない', async () => {
    // why: 話し切れなかった議題を、新しいスプリントの朝会でも続けて話せるようにし、眺めるだけでタスクを増やさないため(ADR-0024、計画 sprint-notes の D7)
    const data = モック();
    const { メモ } = アプリ(data);
    expect({ メモ: await メモ(S13), タスク: await メモ用のタスク(data, パス13) }).toEqual({
      メモ: {
        goal: '',
        agenda: 議題12,
        agendaFrom: 'スプリント 12',
        nextActions: [],
        minutes: [],
        today: null,
        taskTitle: 'スプリント 13 のメモ',
      },
      タスク: null,
    });
  });

  it('SPRINT-NOTES-API-10 メモ用のタスクは、スプリント画面のレーン・チームタスク・進捗に数えない', async () => {
    // why: メモ用のタスクはアプリが使う置き場所で、チームの作業ではないため(ADR-0024)
    const { ボード } = アプリ(モック());
    const { notes, ...board } = await ボード(S12);
    expect({ メモがある: notes !== null, ボードに出る: JSON.stringify(board).includes('スプリント 12 のメモ') }).toEqual({
      メモがある: true,
      ボードに出る: false,
    });
  });
});

describe('スプリント画面で議題と NextAction を保存する', () => {
  it('SPRINT-NOTES-API-3 議題を書くと、メモ用のタスクが無ければ、タグ・題名・スプリント付きで前の議題を写して作る', async () => {
    // why: 画面で見ていた引き継ぎの議題を消したり足したりした結果が、新しいスプリントのメモ用のタスクに残り、DevOps でもどのタスクか分かるようにするため(ADR-0024)
    const data = モック();
    const { 議題を送る, メモ } = アプリ(data);
    const res = await 議題を送る(S13, {
      changes: [
        { list: 'agenda', op: 'remove', text: '#134 の担当決め' },
        { list: 'agenda', op: 'add', text: ' 次の議題 & 確認 ' },
      ],
    });
    const 残り = ['ACSでのアサーション検証で詰まっている点(dev1)', '顧客デモの日程確認', '次の議題 & 確認'];
    const タスク = must(await data.query.findSprintNotes(パス13));
    expect({
      結果: res.body,
      タスク: {
        title: タスク.title,
        tags: タスク.tags,
        iterationPath: タスク.iterationPath,
        parentId: タスク.parentId,
        state: タスク.state,
        description: タスク.description,
      },
      画面: (await メモ(S13))?.agendaFrom,
    }).toEqual({
      結果: { kind: 'saved', agenda: 残り, nextActions: [] },
      タスク: {
        title: 'スプリント 13 のメモ',
        tags: ['app-sprint-notes'],
        iterationPath: パス13,
        parentId: null,
        state: 'todo',
        description:
          '<h2>朝会アジェンダ</h2><ul><li>ACSでのアサーション検証で詰まっている点(dev1)</li><li>顧客デモの日程確認</li><li>次の議題 &amp; 確認</li></ul>',
      },
      画面: null,
    });
  });

  it('SPRINT-NOTES-API-4 他の人が保存の直前に別の議題を足していても、読み直して自分の操作も当てる', async () => {
    // why: 朝会で 2 人が同時に議題を足したり NextAction にチェックを付けたりしても、比較パネルを出さずに両方を残すため(計画 sprint-notes の D7)
    const data = モック();
    let 割り込む = true;
    const 包んだ: DataSource = {
      ...data,
      tasks: {
        ...data.tasks,
        save: async (task) => {
          if (割り込む) {
            割り込む = false;
            const 他の人 = must(await data.tasks.get(task.id));
            await data.tasks.save(
              他の人.editMemo(
                他の人.fields.description.replace('</li></ul><h2>NextAction', '</li><li>他の人の議題</li></ul><h2>NextAction'),
              ),
            );
          }
          return data.tasks.save(task);
        },
      },
    };
    const { 議題を送る } = アプリ(包んだ);
    const res = await 議題を送る(S12, {
      changes: [
        { list: 'agenda', op: 'add', text: '自分の議題' },
        { list: 'nextActions', op: 'check', text: '朝会は15分で終える', done: true },
      ],
    });
    expect(res.body).toEqual({
      kind: 'saved',
      agenda: [...議題12, '他の人の議題', '自分の議題'],
      nextActions: [
        { text: 'PRは半日以内に誰かがレビューする', done: true },
        { text: '朝会は15分で終える', done: true },
        { text: 'テスト環境の作り直し手順を書く', done: false },
      ],
    });
  });

  it('SPRINT-NOTES-API-8 変える内容が無い操作は保存しない', async () => {
    // why: 他の人が先に消した項目への操作だけのときに、DevOps の履歴を増やさないため(計画 sprint-notes の D7)
    const data = モック();
    const { 議題を送る } = アプリ(data);
    const 前 = await メモ用のタスク(data, パス12);
    const res = await 議題を送る(S12, { changes: [{ list: 'agenda', op: 'remove', text: '無い議題' }] });
    expect({ kind: res.body.kind, 後: await メモ用のタスク(data, パス12) }).toEqual({ kind: 'saved', 後: 前 });
  });

  it('SPRINT-NOTES-API-11 同時に初めて書いて、番号の小さい別のメモ用のタスクができていたら、そちらに当て直す', async () => {
    // why: 2 人が同時に新しいスプリントの最初の議題を書いても、全員が読む方(番号の小さい方)に両方の議題が残り、黙って見えなくならないようにするため(ADR-0024、計画 sprint-notes の D4)
    const data = モック();
    let 割り込む = true;
    const 包んだ: DataSource = {
      ...data,
      tasks: {
        ...data.tasks,
        create: async (input) => {
          if (割り込む) {
            割り込む = false;
            await data.tasks.create({ ...input, description: '<h2>朝会アジェンダ</h2><ul><li>他の人の議題</li></ul>' });
          }
          return data.tasks.create(input);
        },
      },
    };
    const { 議題を送る } = アプリ(包んだ);
    const res = await 議題を送る(S13, { changes: [{ list: 'agenda', op: 'add', text: '自分の議題' }] });
    expect({ 結果: res.body, 読む方: must(await data.query.findSprintNotes(パス13)).description }).toEqual({
      結果: { kind: 'saved', agenda: ['他の人の議題', '自分の議題'], nextActions: [] },
      読む方: '<h2>朝会アジェンダ</h2><ul><li>他の人の議題</li><li>自分の議題</li></ul>',
    });
  });
});

describe('スプリント画面で議事録を保存する', () => {
  it('SPRINT-NOTES-API-5 議事録を保存すると、その日の欄だけが変わる', async () => {
    // why: 朝会の議事録を書いても、ほかの日の議事録や、ほかの節を変えないため(計画 sprint-notes の D7)
    const data = モック();
    const { 議事録を送る } = アプリ(data);
    const base = '・ACSの署名検証はライブラリ側の設定漏れ。dev1が午前中に対応\n・#142 は次スプリントへ回す';
    const res = await 議事録を送る(S12, TODAY, { base, text: `${base}\n・<デモ> は金曜 ` });
    expect({ 結果: res.body, 説明欄: must(await メモ用のタスク(data, パス12)).description }).toEqual({
      結果: { kind: 'saved', text: `${base}\n・<デモ> は金曜` },
      説明欄: 説明欄12.replace('次スプリントへ回す</div>', '次スプリントへ回す</div><div>・&lt;デモ&gt; は金曜</div>'),
    });
  });

  it('SPRINT-NOTES-API-6 他の人が先に同じ日の議事録を変えていたら、保存せずに最新と両方を残した内容を返す', async () => {
    // why: 会議中に別の人が同じ日の議事録を直していたら、黙って上書きせず、どちらを残すか選べるようにするため(ADR-0024)
    const data = モック();
    const { 議事録を送る } = アプリ(data);
    await 議事録を送る(S12, '2026-11-25', { base: '・スプリントプランニングの続き。#124 は次スプリントへ', text: '先に直した' });
    const 前 = await メモ用のタスク(data, パス12);
    const res = await 議事録を送る(S12, '2026-11-25', {
      base: '・スプリントプランニングの続き。#124 は次スプリントへ',
      text: '後で直した',
    });
    expect({ 結果: res.body.kind, latest: res.body.latest, 後: await メモ用のタスク(data, パス12) }).toEqual({
      結果: 'conflict',
      latest: '先に直した',
      後: 前,
    });
  });

  it('SPRINT-NOTES-API-7 選べない日・見つからないスプリント・形の違う本文は保存せず、接続設定が無ければそう返す', async () => {
    // why: 議事録の無い過去の日やスプリントの外の日に欄を作らず、画面の誤りで DevOps を書き換えないため(計画 sprint-notes の D7)
    const data = モック();
    const { 議事録を送る, 議題を送る } = アプリ(data);
    const 前 = await メモ用のタスク(data, パス12);
    expect({
      選べない日: (await 議事録を送る(S12, '2026-11-26', { base: '', text: 'x' })).body,
      スプリントが無い: (await 議事録を送る('ffffffff-0000-4000-8000-000000000000', TODAY, { base: '', text: 'x' })).body,
      日付の形: (await 議事録を送る(S12, '11-27', { base: '', text: 'x' })).status,
      本文の形: (await 議事録を送る(S12, TODAY, { text: 'x' })).status,
      空の議題: (await 議題を送る(S12, { changes: [{ list: 'agenda', op: 'add', text: ' ' }] })).status,
      議題にチェック: (await 議題を送る(S12, { changes: [{ list: 'agenda', op: 'check', text: 'a', done: true }] })).status,
      接続設定が無い: (await アプリ(data, null).議事録を送る(S12, TODAY, { base: '', text: 'x' })).body,
      変わっていない: await メモ用のタスク(data, パス12),
    }).toEqual({
      選べない日: { kind: 'dayNotFound' },
      スプリントが無い: { kind: 'sprintNotFound' },
      日付の形: 400,
      本文の形: 400,
      空の議題: 400,
      議題にチェック: 400,
      接続設定が無い: { kind: 'notConfigured' },
      変わっていない: 前,
    });
  });
});

describe('計画のペインでゴールを保存する', () => {
  it('SPRINT-GOAL-API-1 計画のペインのゴールは、メモ用のタスクが無ければ空で、保存するとゴールの節だけが変わり、無ければ作る', async () => {
    // why: プランニングで仮置きしたゴールが、スプリント画面にも DevOps のメモ用のタスクにも残るようにするため(#19、ADR-0024)
    const data = モック();
    const { ゴールを送る, 計画のゴール } = アプリ(data);
    const 作る前 = await 計画のゴール(S13);
    const 直す = await ゴールを送る(S12, {
      base: 'ログインから案件一覧の表示までを、顧客デモで動かして見せられる状態にする',
      goal: '顧客デモ',
    });
    const 作る = await ゴールを送る(S13, { base: '', goal: ' 案件詳細を見せる ' });
    expect({
      作る前,
      直す: 直す.body,
      説明欄12: must(await メモ用のタスク(data, パス12)).description,
      作る: 作る.body,
      説明欄13: must(await メモ用のタスク(data, パス13)).description,
      計画のペイン: await 計画のゴール(S13),
    }).toEqual({
      作る前: '',
      直す: { kind: 'saved', goal: '顧客デモ' },
      説明欄12: 説明欄12.replace(
        '<div>ログインから案件一覧の表示までを、顧客デモで動かして見せられる状態にする</div>',
        '<div>顧客デモ</div>',
      ),
      作る: { kind: 'saved', goal: '案件詳細を見せる' },
      説明欄13: '<h2>ゴール</h2><div>案件詳細を見せる</div>',
      計画のペイン: '案件詳細を見せる',
    });
  });

  it('SPRINT-GOAL-API-2 他の人が先にゴールを変えていたら、保存せずに最新と両方を残した内容を返す', async () => {
    // why: プランニング中に 2 人がゴールを直しても、黙って上書きしないため(conflict-resolution)
    const data = モック();
    const { ゴールを送る } = アプリ(data);
    await ゴールを送る(S13, { base: '', goal: '先のゴール' });
    const res = await ゴールを送る(S13, { base: '', goal: '後のゴール' });
    expect(res.body).toEqual({ kind: 'conflict', latest: '先のゴール', both: expect.stringContaining('後のゴール') as unknown });
  });

  it('SPRINT-GOAL-API-3 計画できないスプリントのゴールは保存しない', async () => {
    // why: 計画のペインで選べない終わったスプリントのゴールを、画面の誤りで書き換えないため(計画 sprint-planning-tab の D5)
    const data = モック();
    const { ゴールを送る } = アプリ(data);
    expect({ 結果: (await ゴールを送る(S11, { base: '', goal: 'x' })).body, 形: (await ゴールを送る(S12, { goal: 'x' })).status }).toEqual({
      結果: { kind: 'sprintNotFound' },
      形: 400,
    });
  });
});

describe('DevOps 版のスプリントのメモ', () => {
  it('SPRINT-NOTES-API-9 DevOps 版でも、議題とゴールを保存するとモック版と同じ結果を返し、無いスプリントではメモ用のタスクを 1 件だけ作って次から保存し、ボードには出さず、入力は HTML にしない', async () => {
    // why: DevOps 版の接続でも、会議で書いた議題やゴールを DevOps のメモ用のタスクに残し、作ったメモ用のタスクを次の保存で見つけて増やさず、カンバンに混ぜず、利用者の入力を DevOps の説明欄に HTML として書かないため(#157、ADR-0024、docs/design/security.md、計画 devops-sprint-notes-save)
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
    const 送る = async (app: ReturnType<typeof アプリ>) => ({
      // スプリント 12 はメモ用のタスクがあるので保存し、13 は無いので作る
      議題: (await app.議題を送る(S12, { changes: [{ list: 'agenda', op: 'add', text: '<b>会議室</b>&"予約"' }] })).body,
      ゴール: (await app.ゴールを送る(S13, { base: '', goal: '案件の一覧' })).body,
      // 2 回目は作ったメモ用のタスクを見つけて保存する
      ゴール2回目: (await app.ゴールを送る(S13, { base: '案件の一覧', goal: '案件詳細を見せる' })).body,
      メモ12: await app.メモ(S12),
      メモ13: await app.メモ(S13),
      計画のゴール13: await app.計画のゴール(S13),
    });
    const DevOps版 = await 送る(アプリ(data));
    const モック版 = await 送る(アプリ(モック()));
    const 作った = must(await data.query.findSprintNotes(パス13));
    expect({
      ...DevOps版,
      作った: devops.workItemCreates().length,
      書いた: devops.workItemPatches().map((p) => p.id),
      議題の説明欄: (await data.query.findSprintNotes(パス12))?.description.includes(
        '<li>&lt;b&gt;会議室&lt;/b&gt;&amp;&quot;予約&quot;</li>',
      ),
      作ったメモ: { title: 作った.title, tags: 作った.tags, description: 作った.description },
      ボードに出る: (await data.query.listSprintWorkItems(パス13)).tasks.some((t) => t.id === 作った.id),
    }).toEqual({
      ...モック版,
      作った: 1,
      書いた: [must(await data.query.findSprintNotes(パス12)).id, 作った.id],
      議題の説明欄: true,
      作ったメモ: { title: 'スプリント 13 のメモ', tags: ['app-sprint-notes'], description: '<h2>ゴール</h2><div>案件詳細を見せる</div>' },
      ボードに出る: false,
    });
  });
});
