import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createApp } from '../../src/http/app.js';
import { WikiPage } from '../../src/domain/wiki/wiki-page.js';
import { DataSourceError, type DataSource } from '../../src/ports/data-source.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed, sprintId } from '../../src/ports/mock/sample-seed.js';
import { must } from '../support/must.js';
import { PROJECT, TEAM_A, connectionSeed, signedIn } from '../support/connection-seed.js';
import { createAdoDataSource } from '../../src/ports/ado/ado-data-source.js';
import { FakeAz } from '../support/fake-az.js';
import { startFakeDevOps } from '../support/fake-devops.js';

const PORT = 4870;
const TOKEN = 'test-session-token';
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}`, 'content-type': 'application/json' };
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };
const S11 = sprintId(11);
const S12 = sprintId(12);
const S13 = sprintId(13);
const ページ12 = '/スプリント/チームA/スプリント 12';
const ページ13 = '/スプリント/チームA/スプリント 13';
const ゴール12 = 'ログインから案件一覧の表示までを、顧客デモで動かして見せられる状態にする';

/** モック版とアプリ。包むでデータソースの呼び出しに割り込める */
function 準備({
  settings = チームAの設定,
  包む = (d: DataSource) => d,
}: { settings?: ConnectionSettings | null; 包む?: (data: DataSource) => DataSource } = {}) {
  const data = createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z') });
  const app = createApp({
    port: PORT,
    sessionToken: TOKEN,
    staticRoot,
    dataSource: 'mock',
    data: 包む(data),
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
    data,
    ゴールを読む: async (sprint?: string) => {
      const { body } = await 呼ぶ('GET', sprint === undefined ? '/api/backlog' : `/api/backlog?sprint=${encodeURIComponent(sprint)}`);
      return (body.plan as { goal: string }).goal;
    },
    スプリント画面のゴール: async (sprint: string) =>
      (await 呼ぶ('GET', `/api/sprint-board?sprint=${encodeURIComponent(sprint)}`)).body.goal,
    保存する: (sprint: string, body: unknown) => 呼ぶ('PUT', `/api/plan/${sprint}/goal`, body),
    読み取り: () => 呼ぶ('GET', '/api/backlog'),
  };
}

const 本文 = async (data: DataSource, path: string) => (await data.wikiPages.get(path))?.content ?? null;

describe('計画のペインでゴールを読む', () => {
  it('SPRINT-GOAL-API-1 バックログは計画のペインに、選んだスプリントのゴールを返し、ページが無ければ空を返す', async () => {
    // why: 計画のペインの入力欄に、Wiki のスプリントページに今書かれているゴールを入れ、その続きから仮置きを直せるようにするため(#19)
    const { ゴールを読む } = 準備();
    expect({ 既定: await ゴールを読む(), スプリント13: await ゴールを読む(S13) }).toEqual({ 既定: ゴール12, スプリント13: '' });
  });
});

describe('計画のペインでゴールを読めないとき', () => {
  it('SPRINT-GOAL-API-10 Wiki を読めなかったら、バックログは出してゴールだけを読めないと返す', async () => {
    // why: Wiki の権限が無いだけで、バックログと計画のペイン全体が使えなくならないようにするため。認証切れなどほかの読み取りも失敗するものは今までどおり全体の失敗(計画 sprint-goal の D11)
    const 失敗させる = (kind: 'forbidden' | 'unavailable' | 'unauthorized') =>
      準備({
        包む: (d) => ({
          ...d,
          query: {
            ...d.query,
            getWikiPage: async () => {
              throw new DataSourceError(kind, 'Wiki を読めない');
            },
          },
        }),
      });
    const 読む = async (kind: 'forbidden' | 'unavailable' | 'unauthorized') => {
      const { status, body } = await 失敗させる(kind).読み取り();
      return status === 200 ? { kind: body.kind, goal: (body.plan as { goal: unknown }).goal } : status;
    };
    expect([await 読む('forbidden'), await 読む('unavailable'), await 読む('unauthorized')]).toEqual([
      { kind: 'found', goal: null },
      { kind: 'found', goal: null },
      401,
    ]);
  });
});

describe('計画のペインでゴールを保存する', () => {
  it('SPRINT-GOAL-API-2 ゴールを保存すると、スプリントページのゴールの節だけが変わり、スプリント画面のゴールにも出る', async () => {
    // why: 計画で仮置きしたゴールを Wiki に残し、デイリーのスプリント画面でもそのまま見られるようにするため(#19、ADR-0005)。アジェンダや議事録は消さない
    const { data, 保存する, スプリント画面のゴール } = 準備();
    const 前 = must(await 本文(data, ページ12));
    const res = await 保存する(S12, { base: ゴール12, goal: '  担当者ごとに絞り込んで顧客デモする\n' });
    expect({
      結果: res.body,
      本文: await 本文(data, ページ12),
      スプリント画面: await スプリント画面のゴール(S12),
    }).toEqual({
      結果: { kind: 'saved', goal: '担当者ごとに絞り込んで顧客デモする' },
      本文: 前.replace(ゴール12, '担当者ごとに絞り込んで顧客デモする'),
      スプリント画面: '担当者ごとに絞り込んで顧客デモする',
    });
  });

  it('SPRINT-GOAL-API-3 ページが無ければゴールの節だけのページを作り、空のまま保存してもページは作らない', async () => {
    // why: 見るだけ・空のまま離れただけで Wiki にページとコミットを増やさず、ゴールを書いたときに初めてページを作るため(計画 sprint-goal の Q1、D4)
    const { data, 保存する } = 準備();
    const 空 = await 保存する(S13, { base: '', goal: '  ' });
    const 空のあと = await 本文(data, ページ13);
    const 書いた = await 保存する(S13, { base: '', goal: '詳細画面まで見せる' });
    expect({ 空: 空.body, 空のあと, 書いた: 書いた.body, 本文: await 本文(data, ページ13) }).toEqual({
      空: { kind: 'saved', goal: '' },
      空のあと: null,
      書いた: { kind: 'saved', goal: '詳細画面まで見せる' },
      本文: '<!-- app: {"v":1,"closedAt":null} -->\n## ゴール\n詳細画面まで見せる\n',
    });
  });

  it('SPRINT-GOAL-API-4 他の人が別の節を変えていても、保存の直前に変えられても、ゴールだけを当てる', async () => {
    // why: 朝会で誰かがアジェンダや議事録を書いているだけで、ゴールを保存できなくならないようにするため(計画 sprint-goal の「判断と捨てた案」)。人の書いた節も残す
    let 割り込む = true;
    const { data, 保存する } = 準備({
      包む: (d) => ({
        ...d,
        wikiPages: {
          ...d.wikiPages,
          save: async (page) => {
            if (割り込む) {
              // 読んだあと、保存の直前に他の人が議事録を書いた
              割り込む = false;
              const 最新 = must(await d.wikiPages.get(page.path));
              await d.wikiPages.save(最新.replaceContent(`${最新.content}### 2026-11-27\n他の人のメモ\n`));
            }
            return d.wikiPages.save(page);
          },
        },
      }),
    });
    // 先に他の人がアジェンダを書き足していた
    const 先 = must(await data.wikiPages.get(ページ12));
    await data.wikiPages.save(先.replaceContent(先.content.replace('## アジェンダ\n', '## アジェンダ\n- 他の人の議題\n')));
    const res = await 保存する(S12, { base: ゴール12, goal: '新しいゴール' });
    const 後 = must(await 本文(data, ページ12));
    expect({
      結果: res.body,
      ゴールの節: 後.includes('## ゴール\n新しいゴール\n## アジェンダ\n'),
      議題: 後.includes('- 他の人の議題'),
      議事録: 後.endsWith('### 2026-11-27\n他の人のメモ\n'),
    }).toEqual({ 結果: { kind: 'saved', goal: '新しいゴール' }, ゴールの節: true, 議題: true, 議事録: true });
  });

  it('SPRINT-GOAL-API-5 他の人が先にゴールを変えていたら、保存せずに最新と両方を残した内容を返す', async () => {
    // why: 他の人が直したゴールを黙って上書きせず、画面の比較パネルで残す内容を選べるようにするため(conflict-resolution と同じ。計画 sprint-goal の D8)
    const { data, 保存する } = 準備();
    const 先 = must(await data.wikiPages.get(ページ12));
    await data.wikiPages.save(先.replaceContent(先.content.replace(ゴール12, '他の人のゴール')));
    const 前 = await 本文(data, ページ12);
    const res = await 保存する(S12, { base: ゴール12, goal: '自分のゴール' });
    expect({ 結果: res.body, 本文: await 本文(data, ページ12) }).toEqual({
      結果: { kind: 'conflict', latest: '他の人のゴール', both: '自分のゴール\n他の人のゴール' },
      本文: 前,
    });
  });

  it('SPRINT-GOAL-API-6 選べないスプリントのゴールは保存しない', async () => {
    // why: 終わったスプリントや、無いスプリントのページを計画のペインから書き換えないため。受け取った id は選べるスプリントの一覧と照らし、ページの場所に使わない(計画 sprint-navigation の D9)
    const { data, 保存する } = 準備();
    const 前 = await 本文(data, '/スプリント/チームA/スプリント 11');
    expect([
      (await 保存する(S11, { base: '', goal: '書き換え' })).body,
      (await 保存する(encodeURIComponent('スプリント 11'), { base: '', goal: '書き換え' })).body,
      await 本文(data, '/スプリント/チームA/スプリント 11'),
    ]).toEqual([{ kind: 'sprintNotFound' }, { kind: 'sprintNotFound' }, 前]);
  });

  it('SPRINT-GOAL-API-7 行の先頭に「##」のあるゴールは保存しない', async () => {
    // why: その行から先が Wiki のページの次の節になり、ゴールが途中で切れ、ページの節も増えてしまうため(計画 sprint-goal の D3)
    const { data, 保存する } = 準備();
    const 前 = await 本文(data, ページ12);
    const res = await 保存する(S12, { base: ゴール12, goal: 'デモ\n## 次の節' });
    expect({ 結果: res.body, 本文: await 本文(data, ページ12) }).toEqual({ 結果: { kind: 'invalidGoal', reason: 'heading' }, 本文: 前 });
  });

  it('SPRINT-GOAL-API-8 本文の形が違えば受け付けず、接続設定が無ければ設定が無いと返す', async () => {
    // why: 画面以外から壊れた要求が来ても Wiki に書かず、接続設定が無いときは画面が接続設定へ案内できるようにするため
    const { 保存する } = 準備();
    const 設定なし = 準備({ settings: null });
    expect([
      (await 保存する(S12, { goal: '基にした値が無い' })).status,
      (await 保存する(S12, { base: ゴール12, goal: 1 })).status,
      (await 保存する(S12, '壊れた JSON')).status,
      (await 設定なし.保存する(S12, { base: '', goal: 'デモ' })).body,
    ]).toEqual([400, 400, 400, { kind: 'notConfigured' }]);
  });

  it('SPRINT-GOAL-API-9 読んだときに無かったページを他の人が先に作っていたら、作り直さずにそのページで比べる', async () => {
    // why: 2 人が同じスプリントのゴールを初めて書いたときに、後の人が先の人のページを新しいページで消さないようにするため(新しいページの保存は競合になる。ポートの契約)
    let 割り込む = true;
    const { data, 保存する } = 準備({
      包む: (d) => ({
        ...d,
        wikiPages: {
          ...d.wikiPages,
          save: async (page) => {
            if (割り込む) {
              割り込む = false;
              await d.wikiPages.save(WikiPage.create(page.path, '## ゴール\n先の人のゴール\n## 先の人の節\n'));
            }
            return d.wikiPages.save(page);
          },
        },
      }),
    });
    const res = await 保存する(S13, { base: '', goal: '後の人のゴール' });
    expect({ 結果: res.body, 本文: await 本文(data, ページ13) }).toEqual({
      結果: { kind: 'conflict', latest: '先の人のゴール', both: '後の人のゴール\n先の人のゴール' },
      本文: '## ゴール\n先の人のゴール\n## 先の人の節\n',
    });
  });
});

describe('DevOps 版でゴールを保存する', () => {
  it('SPRINT-GOAL-API-11 DevOps 版でも、ゴールを保存すると Wiki のスプリントページに保存され、スプリント画面のゴールにも出る', async () => {
    // why: ゴールの保存はモック版で作ったので、DevOps 版に切り替えても同じ流れで本物の Wiki に書くことを、API で確かめるため(計画 devops-wiki-save)
    const devops = await startFakeDevOps({ seed: connectionSeed(), board: { teamId: TEAM_A.id, data: sampleSeed(TODAY) } });
    const az = new FakeAz();
    az.set('ok', [signedIn]);
    try {
      const ado = createAdoDataSource({
        settings: createMemorySettingsStore(チームAの設定),
        organizationBaseUrl: devops.organizationBaseUrl,
      });
      const { 保存する, スプリント画面のゴール } = 準備({ 包む: () => ado });
      const 更新 = await 保存する(S12, { base: ゴール12, goal: '担当者ごとに絞り込んで顧客デモする' });
      const 作成 = await 保存する(S13, { base: '', goal: '詳細画面まで見せる' });
      expect({
        結果: [更新.body, 作成.body],
        送った: devops.wikiWrites().map((w) => ({ path: w.path, 版付き: w.ifMatch !== null })),
        スプリント画面: [await スプリント画面のゴール(S12), await スプリント画面のゴール(S13)],
      }).toEqual({
        結果: [
          { kind: 'saved', goal: '担当者ごとに絞り込んで顧客デモする' },
          { kind: 'saved', goal: '詳細画面まで見せる' },
        ],
        送った: [
          { path: ページ12, 版付き: true },
          { path: ページ13, 版付き: false },
        ],
        スプリント画面: ['担当者ごとに絞り込んで顧客デモする', '詳細画面まで見せる'],
      });
    } finally {
      await devops.close();
      az.restore();
    }
  });
});
