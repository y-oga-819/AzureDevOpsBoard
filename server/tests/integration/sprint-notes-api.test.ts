import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createApp } from '../../src/http/app.js';
import { type DataSource } from '../../src/ports/data-source.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed, sprintId } from '../../src/ports/mock/sample-seed.js';
import { must } from '../support/must.js';
import { PROJECT, TEAM_A, connectionSeed, signedIn } from '../support/connection-seed.js';
import { createAdoDataSource } from '../../src/ports/ado/ado-data-source.js';
import { FakeAz } from '../support/fake-az.js';
import { startFakeDevOps } from '../support/fake-devops.js';

const PORT = 4871;
const TOKEN = 'test-session-token';
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}`, 'content-type': 'application/json' };
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };
const S12 = sprintId(12);
const S13 = sprintId(13);
const ページ12 = '/スプリント/チームA/スプリント 12';
const ページ13 = '/スプリント/チームA/スプリント 13';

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
    画面: async (sprint: string) =>
      (await 呼ぶ('GET', `/api/sprint-board?sprint=${encodeURIComponent(sprint)}`)).body.notes as Record<string, unknown>,
    議題を送る: (sprint: string, body: unknown) => 呼ぶ('POST', `/api/sprint-notes/${sprint}/items`, body),
    議事録を送る: (sprint: string, date: string, body: unknown) => 呼ぶ('PUT', `/api/sprint-notes/${sprint}/minutes/${date}`, body),
  };
}

const 本文 = async (data: DataSource, path: string) => (await data.wikiPages.get(path))?.content ?? null;
const 議題12 = ['ACSでのアサーション検証で詰まっている点(dev1)', '#134 の担当決め', '顧客デモの日程確認'];
const 議事録12 = '・ACSの署名検証はライブラリ側の設定漏れ。dev1が午前中に対応\n・#142 は次スプリントへ回す';

describe('スプリント画面で朝会アジェンダ・NextAction・議事録を読む', () => {
  it('SPRINT-NOTES-API-1 スプリント画面は、ページの議題・NextAction・議事録の日を返す', async () => {
    // why: 朝会でスプリント画面を映したまま、Wiki のスプリントページの議題・NextAction・その日の議事録を見られるようにするため(#20、ADR-0005)
    const { 画面 } = 準備();
    expect(await 画面(S12)).toEqual({
      agenda: 議題12,
      agendaFrom: null,
      nextActions: [
        { text: 'PRは半日以内に誰かがレビューする', done: true },
        { text: '朝会は15分で終える', done: false },
        { text: 'テスト環境の作り直し手順を書く', done: false },
      ],
      minutes: [{ date: TODAY, text: 議事録12 }],
      today: TODAY,
    });
  });

  it('SPRINT-NOTES-API-2 議題の節が無いスプリントは、前のスプリントのページの議題を引き継ぎの印付きで返す', async () => {
    // why: 話し切れなかった議題を、新しいスプリントの朝会でも続けて話せるようにするため。見るだけではページを作らない(計画 sprint-notes の D1)
    const { data, 画面 } = 準備();
    const notes = await 画面(S13);
    expect({ notes, ページ: await 本文(data, ページ13) }).toEqual({
      notes: { agenda: 議題12, agendaFrom: 'スプリント 12', nextActions: [], minutes: [], today: null },
      ページ: null,
    });
  });
});

describe('スプリント画面で議題と NextAction を保存する', () => {
  it('SPRINT-NOTES-API-3 議題を書くと、引き継いだ議題を写してから当て、ページが無ければ作る', async () => {
    // why: 画面で見ていた引き継ぎの議題を消したり足したりした結果が、そのまま新しいスプリントのページに残るようにするため(計画 sprint-notes の D1)
    const { data, 議題を送る, 画面 } = 準備();
    const res = await 議題を送る(S13, {
      changes: [
        { list: 'agenda', op: 'remove', text: '#134 の担当決め' },
        { list: 'agenda', op: 'add', text: ' 次の議題 ' },
      ],
    });
    const 残り = ['ACSでのアサーション検証で詰まっている点(dev1)', '顧客デモの日程確認', '次の議題'];
    expect({ 結果: res.body, 本文: await 本文(data, ページ13), 画面: (await 画面(S13)).agendaFrom }).toEqual({
      結果: { kind: 'saved', agenda: 残り, nextActions: [] },
      本文: ['<!-- app: {"v":1,"closedAt":null} -->', '## アジェンダ', ...残り.map((t) => `- ${t}`), ''].join('\n'),
      画面: null,
    });
  });

  it('SPRINT-NOTES-API-4 他の人が先に別の議題を足していても、保存の直前に変えられても、自分の操作を当てる', async () => {
    // why: 朝会で 2 人が同時に議題を足したり NextAction にチェックを付けたりしても、比較パネルを出さずに両方を残すため(計画 sprint-notes の D2)
    let 割り込む = true;
    const { data, 議題を送る } = 準備({
      包む: (d) => ({
        ...d,
        wikiPages: {
          ...d.wikiPages,
          save: async (page) => {
            if (割り込む) {
              // 読んだあと、保存の直前に他の人が NextAction を足した
              割り込む = false;
              const 最新 = must(await d.wikiPages.get(page.path));
              await d.wikiPages.save(最新.replaceContent(最新.content.replace('## 議事録', '- [ ] 他の人の NextAction\n## 議事録')));
            }
            return d.wikiPages.save(page);
          },
        },
      }),
    });
    const 先 = must(await data.wikiPages.get(ページ12));
    await data.wikiPages.save(先.replaceContent(先.content.replace('- 顧客デモの日程確認\n', '- 顧客デモの日程確認\n- 他の人の議題\n')));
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
        { text: '他の人の NextAction', done: false },
      ],
    });
  });
});

describe('スプリント画面で議事録を保存する', () => {
  it('SPRINT-NOTES-API-5 議事録を保存すると、その日の欄だけが変わり、ページが無ければ作る', async () => {
    // why: 朝会で書いた議事録を Wiki に日付ごとに残し、議題やゴールなどほかの節を消さないため(ADR-0005、計画 sprint-notes の D4)
    const { data, 議事録を送る } = 準備();
    const 前 = must(await 本文(data, ページ12));
    const 更新 = await 議事録を送る(S12, TODAY, { base: 議事録12, text: '  直した議事録\n' });
    // ページの無いチーム(チーム B)の今日のスプリントに書く
    const 別のチーム = 準備({ settings: { ...チームAの設定, team: { id: 'team-b', name: 'チームB' } } });
    const 作成 = await 別のチーム.議事録を送る(S12, TODAY, { base: '', text: '最初の議事録' });
    expect({
      結果: [更新.body, 作成.body],
      本文: await 本文(data, ページ12),
      作った: await 本文(別のチーム.data, '/スプリント/チームB/スプリント 12'),
    }).toEqual({
      結果: [
        { kind: 'saved', text: '直した議事録' },
        { kind: 'saved', text: '最初の議事録' },
      ],
      本文: 前.replace(議事録12, '直した議事録'),
      作った: `<!-- app: {"v":1,"closedAt":null} -->\n## 議事録\n### ${TODAY}\n最初の議事録\n`,
    });
  });

  it('SPRINT-NOTES-API-6 他の人が先に同じ日の議事録を変えていたら、保存せずに最新と両方を残した内容を返す', async () => {
    // why: 他の人が書いた議事録を黙って上書きせず、画面の比較パネルで残す内容を選べるようにするため(ゴールと同じ。計画 sprint-notes の D4)
    const { data, 議事録を送る } = 準備();
    const 先 = must(await data.wikiPages.get(ページ12));
    await data.wikiPages.save(先.replaceContent(先.content.replace(議事録12, '他の人のメモ')));
    const 前 = await 本文(data, ページ12);
    const res = await 議事録を送る(S12, TODAY, { base: 議事録12, text: '自分のメモ' });
    expect({ 結果: res.body, 本文: await 本文(data, ページ12) }).toEqual({
      結果: { kind: 'conflict', latest: '他の人のメモ', both: '自分のメモ\n他の人のメモ' },
      本文: 前,
    });
  });

  it('SPRINT-NOTES-API-7 選べない日・見つからないスプリント・形の違う本文は保存せず、接続設定が無ければそう返す', async () => {
    // why: 画面以外から壊れた要求が来ても Wiki に書かず、議事録の無い先の日に欄を作らないため。受け取った id は一覧と照らし、ページの場所に使わない(計画 sprint-navigation の D9)
    const { data, 議事録を送る, 議題を送る } = 準備();
    const 設定なし = 準備({ settings: null });
    const 前 = await 本文(data, ページ12);
    expect({
      結果: [
        (await 議事録を送る(S12, '2026-11-28', { base: '', text: '先の日' })).body,
        (await 議事録を送る(S13, TODAY, { base: '', text: '始まる前' })).body,
        (await 議事録を送る(S12, TODAY, { base: 議事録12, text: 'メモ\n### 2026-11-28' })).body,
        (await 議題を送る(encodeURIComponent('スプリント 12'), { changes: [{ list: 'agenda', op: 'add', text: '議題' }] })).body,
        (await 設定なし.議題を送る(S12, { changes: [{ list: 'agenda', op: 'add', text: '議題' }] })).body,
        (await 設定なし.議事録を送る(S12, TODAY, { base: '', text: 'メモ' })).body,
      ],
      形: [
        (await 議事録を送る(S12, '11-27', { base: '', text: 'メモ' })).status,
        (await 議事録を送る(S12, TODAY, { text: 'メモ' })).status,
        (await 議題を送る(S12, { changes: [] })).status,
        (await 議題を送る(S12, { changes: [{ list: 'agenda', op: 'add', text: '1 行目\n2 行目' }] })).status,
        (await 議題を送る(S12, { changes: [{ list: 'agenda', op: 'add', text: '  ' }] })).status,
        (await 議題を送る(S12, { changes: [{ list: 'agenda', op: 'check', text: '#134 の担当決め', done: true }] })).status,
        (await 議題を送る(S12, { changes: [{ list: 'goal', op: 'add', text: '議題' }] })).status,
        (await 議題を送る(S12, '壊れた JSON')).status,
      ],
      本文: await 本文(data, ページ12),
      ページ13: await 本文(data, ページ13),
    }).toEqual({
      結果: [
        { kind: 'dayNotFound' },
        { kind: 'dayNotFound' },
        { kind: 'invalidMinutes', reason: 'heading' },
        { kind: 'sprintNotFound' },
        { kind: 'notConfigured' },
        { kind: 'notConfigured' },
      ],
      形: [400, 400, 400, 400, 400, 400, 400, 400],
      本文: 前,
      ページ13: null,
    });
  });
});

describe('DevOps 版で議題と議事録を保存する', () => {
  it('SPRINT-NOTES-API-8 DevOps 版でも、議題と議事録を Wiki のスプリントページに保存し、スプリント画面に出る', async () => {
    // why: Wiki の保存は #84 で DevOps 版も作ったので、DevOps 版に切り替えても同じ流れで本物の Wiki に書くことを、API で確かめるため(ADR-0017)
    const devops = await startFakeDevOps({ seed: connectionSeed(), board: { teamId: TEAM_A.id, data: sampleSeed(TODAY) } });
    const az = new FakeAz();
    az.set('ok', [signedIn]);
    try {
      const ado = createAdoDataSource({
        settings: createMemorySettingsStore(チームAの設定),
        organizationBaseUrl: devops.organizationBaseUrl,
      });
      const { 議題を送る, 議事録を送る, 画面 } = 準備({ 包む: () => ado });
      const 議題 = await 議題を送る(S12, { changes: [{ list: 'agenda', op: 'add', text: '自分の議題' }] });
      const 議事録 = await 議事録を送る(S12, TODAY, { base: 議事録12, text: '直した議事録' });
      const notes = await 画面(S12);
      expect({
        結果: [議題.body.kind, 議事録.body],
        送った: devops.wikiWrites().map((w) => ({ path: w.path, 版付き: w.ifMatch !== null })),
        画面: { agenda: notes.agenda, minutes: notes.minutes },
      }).toEqual({
        結果: ['saved', { kind: 'saved', text: '直した議事録' }],
        送った: [
          { path: ページ12, 版付き: true },
          { path: ページ12, 版付き: true },
        ],
        画面: { agenda: [...議題12, '自分の議題'], minutes: [{ date: TODAY, text: '直した議事録' }] },
      });
    } finally {
      await devops.close();
      az.restore();
    }
  });
});
