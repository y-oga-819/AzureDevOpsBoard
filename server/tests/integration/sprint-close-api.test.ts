import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createApp } from '../../src/http/app.js';
import { DataSourceError, type DataSource } from '../../src/ports/data-source.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed, sprintId } from '../../src/ports/mock/sample-seed.js';
import type { DataSourceSeed } from '../../src/ports/seed.js';
import { startDevOpsApp } from '../support/devops-app.js';
import { must } from '../support/must.js';
import { PROJECT, TEAM_A, connectionSeed } from '../support/connection-seed.js';

const PORT = 4871;
const TOKEN = 'test-session-token';
/** サンプルデータのスプリント 12 は 2026-11-25(水)から 2026-12-08 まで。スプリント 11 は終わっていて締めてある */
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}`, 'content-type': 'application/json' };
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };
const S11 = sprintId(11);
const S12 = sprintId(12);
const S13 = sprintId(13);
const ルート = 'スクラムアプリ';
const スプリント12 = 'スクラムアプリ\\スプリント 12';
const スプリント13 = 'スクラムアプリ\\スプリント 13';
/** スプリント 12 の未完了のタスク(ストーリーのタスクとチームタスク) */
const 未完了12 = [133, 134, 135, 136, 137, 138, 141, 142];

/** 準備。包むでデータソースの呼び出しに割り込める。種で seed を変えられる */
function 準備(
  options: {
    包む?: (data: DataSource) => DataSource;
    種?: (seed: DataSourceSeed) => DataSourceSeed;
  } = {},
) {
  const seed = (options.種 ?? ((s) => s))(sampleSeed(TODAY));
  const data = createMockDataSource({ seed, now: () => new Date('2026-11-27T01:00:00.000Z') });
  const app = createApp({
    port: PORT,
    sessionToken: TOKEN,
    staticRoot,
    dataSource: 'mock',
    data: options.包む?.(data) ?? data,
    connection: createMockConnection(connectionSeed()),
    settings: createMemorySettingsStore(チームAの設定),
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
    呼ぶ,
    確認: (sprint: string) => 呼ぶ('GET', `/api/sprint-close/${sprint}`),
    締める: (sprint: string) => 呼ぶ('POST', `/api/sprint-close/${sprint}`),
    戻す: (sprint: string, body: unknown) => 呼ぶ('POST', `/api/sprint-close/${sprint}/undo`, body),
    ボード: async (sprint: string) => (await 呼ぶ('GET', `/api/sprint-board?sprint=${encodeURIComponent(sprint)}`)).body,
  };
}

const 場所 = async (data: DataSource, id: number) => must(await data.tasks.get(id)).fields.iterationPath;
const 状態 = async (data: DataSource, id: number) => must(await data.tasks.get(id)).fields.state;
const 場所たち = (data: DataSource, ids: number[]) => Promise.all(ids.map((id) => 場所(data, id)));
const PBI = async (data: DataSource, id: number) => {
  const pbi = must(await data.pbis.get(id));
  return { state: pbi.fields.state, iterationPath: pbi.fields.iterationPath };
};
const メモの状態 = async (data: DataSource, path: string) => (await data.query.findSprintNotes(path))?.state ?? null;
/** メモ用のタスクを除いた seed(締めるでメモ用のタスクを作る場合) */
const メモ無し = (seed: DataSourceSeed): DataSourceSeed => ({ ...seed, tasks: seed.tasks.filter((t) => t.id !== 181) });

describe('スプリントを締める確認', () => {
  it('SPRINT-CLOSE-API-1 確認の中身は、外すタスクをストーリーのタスクとチームタスクに分け、親の番号と状態を返す', async () => {
    // why: 押す前に、どのタスクがどこへ移るかを見て、外してよいかをチームで確かめられるようにするため(画面イメージの確認ダイアログ)
    const { 確認 } = 準備();
    expect(await 確認(S12)).toEqual({
      status: 200,
      body: {
        kind: 'found',
        sprint: { id: S12, name: 'スプリント 12', finishDate: '2026-12-08' },
        beforeLastDay: true,
        storyTasks: [
          { id: 133, title: 'ACSでアサーションを検証する', state: 'inProgress', parentId: 121 },
          { id: 134, title: 'ログイン失敗時のエラー画面', state: 'todo', parentId: 121 },
          { id: 135, title: '一覧APIをWIQLで実装', state: 'inProgress', parentId: 122 },
          { id: 136, title: '一覧画面のテーブル', state: 'todo', parentId: 122 },
          { id: 137, title: '並べ替えAPIの呼び出し', state: 'todo', parentId: 122 },
          { id: 138, title: 'タスク分解', state: 'todo', parentId: 123 },
        ],
        teamTasks: [
          { id: 141, title: 'PIM申請の手順をWikiに書く', state: 'inProgress', parentId: null },
          { id: 142, title: '依存ライブラリの脆弱性対応', state: 'todo', parentId: null },
        ],
      },
    });
  });
});

describe('スプリントを締める', () => {
  it('SPRINT-CLOSE-API-2 締めると未完了のタスクがスプリント未設定に戻り、状態は変わらず、完了したタスクは残り、メモ用のタスクが完了になる', async () => {
    // why: 終わらなかったタスクを次の計画で選び直せるようにし、終わったタスクの記録はそのスプリントに残す。締めたことはメモ用のタスクを完了にして DevOps に残す(ADR-0024)
    const { data, 締める } = 準備();
    const res = await 締める(S12);
    expect({
      res,
      未完了の場所: await 場所たち(data, 未完了12),
      進行中のまま: await Promise.all([133, 135, 141].map((id) => 状態(data, id))),
      完了の場所: await 場所たち(data, [115, 131, 140]),
      メモ: await メモの状態(data, スプリント12),
    }).toEqual({
      res: { status: 200, body: { kind: 'closed', released: 未完了12, reopenTo: 'todo' } },
      未完了の場所: 未完了12.map(() => ルート),
      進行中のまま: ['inProgress', 'inProgress', 'inProgress'],
      完了の場所: [スプリント12, スプリント12, スプリント12],
      メモ: 'done',
    });
  });

  it('SPRINT-CLOSE-API-3 締めると親のストーリーの状態とスプリントが決まり直す', async () => {
    // why: ストーリーの状態とスプリントはタスクから決まる値なので、タスクを外したら DevOps のストーリーもずらさない(計画 task-state)
    const { data, 締める } = 準備();
    await 締める(S12);
    expect({ 121: await PBI(data, 121), 122: await PBI(data, 122), 123: await PBI(data, 123) }).toEqual({
      121: { state: 'committed', iterationPath: スプリント12 },
      122: { state: 'approved', iterationPath: ルート },
      123: { state: 'new', iterationPath: ルート },
    });
  });

  it('SPRINT-CLOSE-API-4 メモ用のタスクが無いスプリントを締めると、メモ用のタスクを作って完了にする', async () => {
    // why: 締めた日時はメモ用のタスクを完了にした日時なので、メモを書かずに終わったスプリントでも締めた記録を残すため(ADR-0024)
    const { data, 締める } = 準備({ 種: メモ無し });
    const res = await 締める(S12);
    const notes = must(await data.query.findSprintNotes(スプリント12));
    expect({ kind: res.body.kind, title: notes.title, state: notes.state, parentId: notes.parentId, tags: notes.tags }).toEqual({
      kind: 'closed',
      title: 'スプリント 12 のメモ',
      state: 'done',
      parentId: null,
      tags: ['app-sprint-notes'],
    });
  });

  it('SPRINT-CLOSE-API-5 終わったスプリントは締められ、始まる前のスプリントと一覧に無いスプリントは締めない', async () => {
    // why: レトロは最終日の後に開くこともあるので、終わったスプリントも締められるようにする。未来のスプリントを締めると計画したタスクが全部外れる
    const { data, 確認, 締める } = 準備({
      種: (seed) => ({ ...seed, tasks: seed.tasks.map((t) => (t.id === 160 ? { ...t, iterationPath: スプリント13 } : t)) }),
    });
    expect({
      終わった: (await 締める(S11)).body,
      始まる前: (await 締める(S13)).body,
      始まる前の確認: (await 確認(S13)).body,
      無い: (await 締める('00000000-0000-4000-8000-000000000099')).body,
      次のスプリントのタスク: await 場所(data, 160),
    }).toEqual({
      終わった: { kind: 'closed', released: [], reopenTo: null },
      始まる前: { kind: 'notStarted' },
      始まる前の確認: { kind: 'notStarted' },
      無い: { kind: 'sprintNotFound' },
      次のスプリントのタスク: スプリント13,
    });
  });

  it('SPRINT-CLOSE-API-6 確認の後に足されたタスクも、締めるときに外す', async () => {
    // why: 外すタスクは締めるときにサーバーが最新から決める。ダイアログを開いた後に足されたタスクが、締めたスプリントに残らないようにするため(計画 sprint-close の D4)
    const { data, 確認, 締める } = 準備();
    await 確認(S12);
    const added = await data.tasks.create({ title: '後から足した', parentId: null, iterationPath: スプリント12 });
    const res = await 締める(S12);
    expect({ released: res.body.released, 場所: await 場所(data, added.id) }).toEqual({ released: [...未完了12, added.id], 場所: ルート });
  });

  it('SPRINT-CLOSE-API-7 続けて 2 回締めても、2 回目は何も外さず、メモ用のタスクは完了のまま', async () => {
    // why: 押し間違いや通信のやり直しで 2 回届いても、壊れずに同じ結果になるため(冪等)
    const { data, 締める } = 準備();
    await 締める(S12);
    const rev = must(await data.query.findSprintNotes(スプリント12)).rev;
    const second = await 締める(S12);
    expect({ second: second.body, rev: must(await data.query.findSprintNotes(スプリント12)).rev }).toEqual({
      second: { kind: 'closed', released: [], reopenTo: null },
      rev,
    });
  });

  it('SPRINT-CLOSE-API-8 他の更新と重なり続けて外せなかったタスクが残ったら、メモ用のタスクを完了にせず件数を返す', async () => {
    // why: 未完了が残ったまま「締めました」と出すと、残ったタスクが次の計画で選べないまま見えなくなる。もう一度締めれば続きから外せる(計画 sprint-close の D2)
    const { data, 締める } = 準備({
      包む: (d) => ({
        ...d,
        tasks: {
          ...d.tasks,
          save: async (task) => {
            if (task.id === 142) return { kind: 'conflict', latest: must(await d.tasks.get(142)) };
            return d.tasks.save(task);
          },
        },
      }),
    });
    const res = await 締める(S12);
    expect({ body: res.body, 残り: await 場所(data, 142), メモ: await メモの状態(data, スプリント12) }).toEqual({
      body: { kind: 'incomplete', released: 未完了12.filter((id) => id !== 142), remaining: 1 },
      残り: スプリント12,
      メモ: 'todo',
    });
  });

  it('SPRINT-CLOSE-API-9 外す途中で混み合いの失敗が起きたら、メモ用のタスクを完了にせず失敗を返し、もう一度締めると残りを外して締まる', async () => {
    // why: 混み合いの後は DevOps をそれ以上叩かない(計画 devops-plan-save の D3)。締めるは繰り返しても壊れないので、もう一度押せば続きから締まる
    let 混む = true;
    const { data, 締める } = 準備({
      包む: (d) => ({
        ...d,
        tasks: {
          ...d.tasks,
          save: async (task) => {
            if (混む && task.id === 134) throw new DataSourceError('throttled', '混み合っています', 30);
            return d.tasks.save(task);
          },
        },
      }),
    });
    const first = await 締める(S12);
    const メモ1 = await メモの状態(data, スプリント12);
    混む = false;
    const second = await 締める(S12);
    expect({
      first: first.status,
      メモ1,
      second: second.body.kind,
      場所: await 場所たち(data, 未完了12),
      メモ2: await メモの状態(data, スプリント12),
    }).toEqual({ first: 429, メモ1: 'todo', second: 'closed', 場所: 未完了12.map(() => ルート), メモ2: 'done' });
  });

  it('SPRINT-CLOSE-API-10 メモ用のタスクを完了にするときに他の更新と重なり続けたら、締めたと返さない', async () => {
    // why: 締めた記録が残らないのに「締めました」と出すと、画面とチームの認識がずれる。外したタスクはそのままで、もう一度締めれば記録できる
    const { data, 締める } = 準備({
      包む: (d) => ({
        ...d,
        tasks: {
          ...d.tasks,
          save: async (task) => {
            if (task.id === 181) return { kind: 'conflict', latest: must(await d.tasks.get(181)) };
            return d.tasks.save(task);
          },
        },
      }),
    });
    const res = await 締める(S12);
    expect({ status: res.status, メモ: await メモの状態(data, スプリント12), 外した: await 場所(data, 134) }).toEqual({
      status: 502,
      メモ: 'todo',
      外した: ルート,
    });
  });

  it('SPRINT-CLOSE-API-11 2 人が同時に初めて締めてメモ用のタスクが 2 件できても、番号の小さい方を完了にする', async () => {
    // why: ADR-0024 で、同じスプリントのメモ用のタスクは番号の小さい方を使う。大きい方を完了にすると、画面では締めていないと出るため
    const { data, 締める } = 準備({
      種: メモ無し,
      包む: (d) => ({
        ...d,
        tasks: {
          ...d.tasks,
          // 自分が作る直前に、もう 1 人がメモ用のタスクを作った
          create: async (input) => {
            const other = await d.tasks.create(input);
            await d.tasks.create(input);
            return other;
          },
        },
      }),
    });
    const res = await 締める(S12);
    expect({ kind: res.body.kind, メモ: await メモの状態(data, スプリント12) }).toEqual({ kind: 'closed', メモ: 'done' });
  });

  it('SPRINT-CLOSE-API-19 メモ用のタスクを作った直後に検索で見つからなくても、作ったメモ用のタスクを完了にして締める', async () => {
    // why: DevOps の検索(WIQL)が作った直後の作業項目をまだ返さないときに、タスクを動かす前に失敗にせず、作ったものを使うため(計画 devops-sprint-close の D3)
    const { data, 締める } = 準備({
      種: メモ無し,
      包む: (d) => ({ ...d, query: { ...d.query, findSprintNotes: async () => null } }),
    });
    const res = await 締める(S12);
    expect({ kind: res.body.kind, メモ: await メモの状態(data, スプリント12), 場所: await 場所たち(data, 未完了12) }).toEqual({
      kind: 'closed',
      メモ: 'done',
      場所: 未完了12.map(() => ルート),
    });
  });
});

describe('締めた直後に元に戻す', () => {
  it('SPRINT-CLOSE-API-13 元に戻すと、外したタスクがスプリントに戻り、親のストーリーと、メモ用のタスクが締める前の状態に戻る', async () => {
    // why: 押し間違えたときに、DevOps で 1 件ずつ直さずに済むようにするため(画面イメージの「元に戻す」)
    const { data, 締める, 戻す } = 準備();
    const closed = await 締める(S12);
    const res = await 戻す(S12, { ids: closed.body.released, reopenTo: closed.body.reopenTo });
    expect({
      res: res.body,
      場所: await 場所たち(data, 未完了12),
      PBI122: await PBI(data, 122),
      メモ: await メモの状態(data, スプリント12),
    }).toEqual({
      res: { kind: 'undone', restored: 未完了12 },
      場所: 未完了12.map(() => スプリント12),
      PBI122: { state: 'committed', iterationPath: スプリント12 },
      メモ: 'todo',
    });
  });

  it('SPRINT-CLOSE-API-14 元に戻すとき、締めた後に別のスプリントへ移したタスクと完了にしたタスクは戻さない', async () => {
    // why: 締めた後に他の人が次の計画に入れたり終わらせたりした変更を、元に戻すで上書きしないため
    const { data, 締める, 戻す } = 準備();
    const closed = await 締める(S12);
    await data.tasks.save(must(await data.tasks.get(136)).moveToIteration(スプリント13));
    await data.tasks.save(must(await data.tasks.get(137)).changeState('done'));
    const res = await 戻す(S12, { ids: closed.body.released, reopenTo: 'todo' });
    expect({ restored: res.body.restored, 136: await 場所(data, 136), 137: await 場所(data, 137) }).toEqual({
      restored: [133, 134, 135, 138, 141, 142],
      136: スプリント13,
      137: ルート,
    });
  });

  it('SPRINT-CLOSE-API-15 締めていないスプリントと、メモ用のタスクの番号は、元に戻すで動かさない', async () => {
    // why: 元に戻すは画面から受け取った番号で書き込むので、締めていないスプリントへタスクを入れる口や、メモ用のタスクを動かす口にしない
    const { data, 締める, 戻す } = 準備();
    const 締めていない = await 戻す(S12, { ids: [170], reopenTo: 'todo' });
    await 締める(S12);
    const メモ11 = await 戻す(S12, { ids: [180], reopenTo: null });
    expect({ 締めていない: 締めていない.body, メモ11: メモ11.body, 170: await 場所(data, 170) }).toEqual({
      締めていない: { kind: 'notClosed' },
      メモ11: { kind: 'undone', restored: [] },
      170: ルート,
    });
  });

  it('SPRINT-CLOSE-API-16 元に戻すの番号の一覧と前の状態の形が正しくなければ断る', async () => {
    // why: 画面から受け取る値で DevOps に書くので、形の違う値は何も読まずに断る(docs/design/security.md)
    const { 戻す } = 準備();
    const statuses = await Promise.all(
      [
        {},
        { ids: '134', reopenTo: 'todo' },
        { ids: [0], reopenTo: 'todo' },
        { ids: [1.5], reopenTo: 'todo' },
        { ids: [134, 134], reopenTo: 'todo' },
        { ids: Array.from({ length: 201 }, (_, i) => i + 1), reopenTo: 'todo' },
        { ids: [134], reopenTo: 'done' },
        { ids: [134] },
        'not json',
      ].map(async (body) => (await 戻す(S12, body)).status),
    );
    expect(statuses).toEqual([400, 400, 400, 400, 400, 400, 400, 400, 400]);
  });
});

describe('スプリント画面の締める', () => {
  it('SPRINT-BOARD-API-21 スプリント画面は、締めたかと締めるボタンを出すかを返し、メモを読めない接続では返さない', async () => {
    // why: 締めるボタンを出すかはサーバーが決める(画面に業務ルールを書かない)。締めたかはメモ用のタスクで決まるので、メモを読めないときは締めたスプリントにボタンを出さないよう返さない(計画 devops-sprint-close の D2)
    const { ボード, 締める } = 準備();
    const メモを読めない = 準備({
      包む: (d) => ({
        ...d,
        query: {
          ...d.query,
          findSprintNotes: async () => {
            throw new DataSourceError('notImplemented', 'メモを読めない');
          },
        },
      }),
    });
    const 前 = (await ボード(S12)).close;
    await 締める(S12);
    expect({
      前,
      後: (await ボード(S12)).close,
      締めたスプリント11: (await ボード(S11)).close,
      始まる前: (await ボード(S13)).close,
      メモを読めない: (await メモを読めない.ボード(S12)).close,
    }).toEqual({
      前: { closed: false, canClose: true },
      後: { closed: true, canClose: false },
      締めたスプリント11: { closed: true, canClose: false },
      始まる前: { closed: false, canClose: false },
      メモを読めない: null,
    });
  });
});

describe('DevOps 版でスプリントを締める', () => {
  const NOW = () => new Date('2026-11-27T01:10:00.000Z');
  type 呼ぶ = (method: string, path: string, body?: unknown) => Promise<{ status: number; body: Record<string, unknown> }>;
  /** 項目の書き込み(番号と、送った項目のパス。rev の確かめは除く) */
  type 書き込み = { id: number; ops: { op: string; path: string; value?: unknown }[] };
  const 送った項目 = (patches: 書き込み[], id: number) => [
    ...new Set(patches.filter((p) => p.id === id).flatMap((p) => p.ops.filter((op) => op.path !== '/rev').map((op) => op.path))),
  ];
  const 送った状態 = (patches: 書き込み[], id: number) =>
    patches.filter((p) => p.id === id).flatMap((p) => p.ops.filter((op) => op.path === '/fields/System.State').map((op) => op.value));

  /** 確認 → 締める → 元に戻す を流し、各段の応答と DevOps のタスク・親・メモ用のタスクの様子を集める */
  const 締めて戻す = async (呼ぶ: 呼ぶ, data: DataSource) => {
    const 様子 = async () => ({
      場所: await 場所たち(data, 未完了12),
      状態: await Promise.all(未完了12.map((id) => 状態(data, id))),
      // DevOps 版は PBI の新規と未着手を同じ状態の分類で書くので、読むと新規になる(work-item-process)。比べるときはそろえる
      PBI122: await PBI(data, 122).then((p) => ({ ...p, state: p.state === 'approved' ? 'new' : p.state })),
      メモ: await メモの状態(data, スプリント12),
      ボード: (await 呼ぶ('GET', `/api/sprint-board?sprint=${encodeURIComponent(S12)}`)).body.close,
    });
    const 確認 = (await 呼ぶ('GET', `/api/sprint-close/${S12}`)).body;
    const 締めた = (await 呼ぶ('POST', `/api/sprint-close/${S12}`)).body;
    const 締めた後 = await 様子();
    const 戻した = (await 呼ぶ('POST', `/api/sprint-close/${S12}/undo`, { ids: 締めた.released, reopenTo: 締めた.reopenTo })).body;
    return { 確認, 締めた, 締めた後, 戻した, 戻した後: await 様子() };
  };

  it('SPRINT-CLOSE-API-12 DevOps 版でも、確認・締める・元に戻すがモック版と同じ結果を返し、DevOps に書くのは外したタスクの Iteration Path と親のストーリーとメモ用のタスクだけ', async () => {
    // why: モック版で作った締めるを DevOps 版の接続でも使い、終わらなかったタスクを DevOps で 1 件ずつ外さずに済むようにする。DevOps のタスクをまとめて動かすので、外したタスクの状態や関係の無い作業項目に書かないことも確かめる(#163、計画 devops-sprint-close)
    const モック = 準備();
    const モック版 = await 締めて戻す(モック.呼ぶ, モック.data);
    const app = await startDevOpsApp({ port: PORT, staticRoot, today: TODAY, now: NOW, data: sampleSeed(TODAY) });
    try {
      const 親 = [...new Set((await app.data.query.listTasks(未完了12)).flatMap((t) => (t.parentId === null ? [] : [t.parentId])))];
      const メモ = must(await app.data.query.findSprintNotes(スプリント12)).id;
      const DevOps版 = await 締めて戻す(app.呼ぶ, app.data);
      const patches = app.devops.workItemPatches();
      expect({
        ...DevOps版,
        外したタスクに送った項目: [...new Set(未完了12.flatMap((id) => 送った項目(patches, id)))],
        ほかに書いた: [...new Set(patches.map((p) => p.id))].filter((id) => !未完了12.includes(id) && !親.includes(id) && id !== メモ),
        作った: app.devops.workItemCreates().length,
      }).toEqual({
        ...モック版,
        外したタスクに送った項目: ['/fields/System.IterationPath'],
        ほかに書いた: [],
        作った: 0,
      });
      // 締める前と後で、モック版と同じに動いたことを確かめる(上の比べ方が、両方とも何もしない場合に通らないため)
      expect([DevOps版.締めた後.メモ, DevOps版.戻した後.メモ, DevOps版.締めた後.場所[0]]).toEqual(['done', 'todo', ルート]);
    } finally {
      await app.close();
    }
  });

  it('SPRINT-CLOSE-API-17 DevOps 版で、メモ用のタスクが無いスプリントを締めると、メモ用のタスクを 1 件作り、タスクを外し、作ったメモ用のタスクを完了にする', async () => {
    // why: メモを書いていないスプリントでも締められ、締めた記録(完了の日時)を DevOps に残すため(ADR-0024)
    const app = await startDevOpsApp({ port: PORT, staticRoot, today: TODAY, now: NOW, data: メモ無し(sampleSeed(TODAY)) });
    try {
      const res = await app.呼ぶ('POST', `/api/sprint-close/${S12}`);
      const 作った = must(await app.data.query.findSprintNotes(スプリント12));
      expect({
        kind: res.body.kind,
        作った: app.devops.workItemCreates().length,
        メモ: { title: 作った.title, tags: 作った.tags, state: 作った.state },
        場所: await 場所たち(app.data, 未完了12),
      }).toEqual({
        kind: 'closed',
        作った: 1,
        メモ: { title: 'スプリント 12 のメモ', tags: ['app-sprint-notes'], state: 'done' },
        場所: 未完了12.map(() => ルート),
      });
    } finally {
      await app.close();
    }
  });

  it('SPRINT-CLOSE-API-18 DevOps 版の Agile のプロセスでも、締める・元に戻すがモック版と同じ結果になり、メモ用のタスクには Closed と New を送り、外したタスクの状態は送らない', async () => {
    // why: 本番は Agile なので、タスクの行き先と親のストーリーの書き戻しが Agile の状態の名前でも同じに動き、締めた記録をプロセスの完了の状態(Closed)で残して DevOps に完了の日時を記録させるため(ADR-0020、ADR-0024)
    const モック = 準備();
    const モック版 = await 締めて戻す(モック.呼ぶ, モック.data);
    const app = await startDevOpsApp({
      port: PORT,
      staticRoot,
      today: TODAY,
      now: NOW,
      data: sampleSeed(TODAY),
      board: { process: 'agile' },
    });
    try {
      const メモ = must(await app.data.query.findSprintNotes(スプリント12)).id;
      const Agile版 = await 締めて戻す(app.呼ぶ, app.data);
      const patches = app.devops.workItemPatches();
      expect({
        ...Agile版,
        メモに送った状態: 送った状態(patches, メモ),
        外したタスクに送った状態: 未完了12.flatMap((id) => 送った状態(patches, id)),
      }).toEqual({ ...モック版, メモに送った状態: ['Closed', 'New'], 外したタスクに送った状態: [] });
    } finally {
      await app.close();
    }
  });
});
