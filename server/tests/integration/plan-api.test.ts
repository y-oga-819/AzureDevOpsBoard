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
import { startDevOpsApp } from '../support/devops-app.js';
import { must } from '../support/must.js';
import { PROJECT, TEAM_A, connectionSeed } from '../support/connection-seed.js';

const PORT = 4870;
const TOKEN = 'test-session-token';
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}`, 'content-type': 'application/json' };
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };
const ルート = 'スクラムアプリ';
const スプリント12 = 'スクラムアプリ\\スプリント 12';
const スプリント13 = 'スクラムアプリ\\スプリント 13';
const S11 = sprintId(11);
const S12 = sprintId(12);
const S13 = sprintId(13);

type PlanTask = { id: number; title: string; planned: boolean; locked: string | null; isDecompose: boolean };
type Plan = {
  sprints: { id: string; name: string; startDate: string; finishDate: string; timing: string }[];
  selected: { id: string; name: string } | null;
  cards: { pbi: { id: number; title: string }; tasks: PlanTask[]; doneCount: number; decomposeOnly: boolean }[];
  teamTasks: PlanTask[];
  previous: { name: string; openCount: number } | null;
};
type Backlog = {
  kind: string;
  pbis: { id: number; sprints: { label: string; isPlanning: boolean }[]; newTaskSprint: { id: string; name: string } | null }[];
  teamTasks: { id: number; sprint: { name: string; isPlanning: boolean } | null }[];
  plan: Plan;
};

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
    const res = await app.request(path, { method, headers, body: body === undefined ? null : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return {
    data,
    読む: async (sprint?: string) =>
      (await 呼ぶ('GET', sprint === undefined ? '/api/backlog' : `/api/backlog?sprint=${encodeURIComponent(sprint)}`))
        .body as unknown as Backlog,
    PBIを落とす: (sprint: string, pbiId: number | string) => 呼ぶ('POST', `/api/plan/${sprint}/pbis/${pbiId}`),
    チームタスクを落とす: (sprint: string, taskId: number | string) => 呼ぶ('POST', `/api/plan/${sprint}/team-tasks/${taskId}`),
    まとめて送る: (sprint: string, body: unknown) => 呼ぶ('PUT', `/api/plan/${sprint}/tasks`, body),
  };
}

const 場所 = async (data: DataSource, id: number) => must(await data.tasks.get(id)).fields.iterationPath;
const PBI = async (data: DataSource, id: number) => {
  const pbi = must(await data.pbis.get(id));
  return { state: pbi.fields.state, iterationPath: pbi.fields.iterationPath };
};

describe('計画のペインを読む', () => {
  it('PLAN-API-1 バックログは、選べるスプリントと既定の計画するスプリント、そのスプリントの PBI のカードとチームタスクのカードとゴールを返す', async () => {
    // why: バックログ画面の右で、今のスプリントに何が入っているかを PBI ごとに見ながら計画するため(画面イメージのスプリント計画タブ)。終わったスプリント 11 は選べない(計画 sprint-planning-tab の D5)。rev などの内部の値は出さない(CLAUDE.md)
    const { 読む } = 準備();
    const { plan } = await 読む();
    expect(plan).toEqual({
      sprints: [
        { id: S12, name: 'スプリント 12', startDate: '2026-11-25', finishDate: '2026-12-08', timing: 'current' },
        { id: S13, name: 'スプリント 13', startDate: '2026-12-09', finishDate: '2026-12-22', timing: 'next' },
      ],
      selected: { id: S12, name: 'スプリント 12' },
      cards: [
        {
          pbi: { id: 121, title: 'SAMLでログインできる' },
          doneCount: 2,
          decomposeOnly: false,
          tasks: [
            { id: 133, title: 'ACSでアサーションを検証する', planned: true, locked: '進行中', isDecompose: false },
            { id: 134, title: 'ログイン失敗時のエラー画面', planned: true, locked: null, isDecompose: false },
          ],
        },
        {
          pbi: { id: 122, title: '案件一覧を表示できる' },
          doneCount: 0,
          decomposeOnly: false,
          tasks: [
            { id: 135, title: '一覧APIをWIQLで実装', planned: true, locked: '進行中', isDecompose: false },
            { id: 136, title: '一覧画面のテーブル', planned: true, locked: null, isDecompose: false },
            { id: 137, title: '並べ替えAPIの呼び出し', planned: true, locked: null, isDecompose: false },
          ],
        },
        {
          pbi: { id: 123, title: 'デモ用のサンプルデータを用意する' },
          doneCount: 0,
          decomposeOnly: true,
          tasks: [{ id: 138, title: 'タスク分解', planned: true, locked: null, isDecompose: true }],
        },
      ],
      teamTasks: [
        { id: 141, title: 'PIM申請の手順をWikiに書く', planned: true, locked: '進行中', isDecompose: false },
        { id: 142, title: '依存ライブラリの脆弱性対応', planned: true, locked: null, isDecompose: false },
      ],
      previous: null,
      goal: 'ログインから案件一覧の表示までを、顧客デモで動かして見せられる状態にする',
    });
  });

  it('PLAN-API-2 スプリントを選んで読むと、計画とバッジの青と足す先がそのスプリントになる', async () => {
    // why: 次のスプリントを計画するとき、左の一覧でも次のスプリントのものが目立ち、足したタスクが次のスプリントに入るようにするため(docs/design/screens.md の「右のペインで選べるようになったら、選んだスプリントにする」)
    const { 読む, PBIを落とす } = 準備();
    await PBIを落とす(S13, 124);
    const backlog = await 読む(S13);
    const pbi = (id: number) => must(backlog.pbis.find((p) => p.id === id));
    expect({
      選んだ: backlog.plan.selected,
      カード: backlog.plan.cards.map((c) => c.pbi.id),
      青いバッジ_124: pbi(124)
        .sprints.filter((b) => b.isPlanning)
        .map((b) => b.label),
      青いバッジ_122: pbi(122)
        .sprints.filter((b) => b.isPlanning)
        .map((b) => b.label),
      足す先_124: pbi(124).newTaskSprint,
      足す先_122: pbi(122).newTaskSprint,
      チームタスクの青: backlog.teamTasks.filter((t) => t.sprint?.isPlanning === true).map((t) => t.id),
    }).toEqual({
      選んだ: { id: S13, name: 'スプリント 13' },
      カード: [124],
      青いバッジ_124: ['13'],
      青いバッジ_122: [],
      足す先_124: { id: S13, name: 'スプリント 13' },
      足す先_122: null,
      チームタスクの青: [],
    });
  });

  it('PLAN-API-3 選べないスプリントを渡して読むと、既定の計画するスプリントで返す', async () => {
    // why: 画面を開いたままスプリントが終わったり消されたりしても、計画のペインが空にならず今のスプリントで続けられるようにするため
    const { 読む } = 準備();
    expect([(await 読む(S11)).plan.selected?.id, (await 読む('どこにも無い')).plan.selected?.id]).toEqual([S12, S12]);
  });
});

describe('PBI を計画に落とす', () => {
  it('PLAN-API-4 PBI を落とすと、未完了でスプリント未設定のタスクが全部そのスプリントに入り、PBI の状態とスプリントが書き戻される', async () => {
    // why: 計画で選んだ PBI のタスクを 1 件ずつ開かずに、まとめてスプリントに入れるため(画面イメージの「未完了でスプリント未設定のタスクが、チェック済みで入ります」)。PBI の状態とスプリントは子タスクから決まる(データ設計書)
    const { data, PBIを落とす } = 準備();
    const res = await PBIを落とす(S13, 124);
    expect({
      結果: res.body,
      場所: [await 場所(data, 150), await 場所(data, 151), await 場所(data, 152)],
      PBI: await PBI(data, 124),
    }).toEqual({
      結果: { kind: 'saved', added: 3, skipped: 0 },
      場所: [スプリント13, スプリント13, スプリント13],
      PBI: { state: 'committed', iterationPath: スプリント13 },
    });
  });

  it('PLAN-API-5 入れられるタスクの無い PBI を落とすと、何も保存せずに 0 件と返す', async () => {
    // why: 未完了のタスク分解が別のスプリントにある PBI(#123)や、もう全部入っている PBI を落としたときに、黙って何も起きないように見えないよう、画面が知らせられるようにするため(D13)。タスク分解は作り足さない(計画 decompose-task の D1)
    const { data, PBIを落とす } = 準備();
    const 前 = [must(await data.tasks.get(136)).rev, must(await data.tasks.get(138)).rev];
    expect([
      (await PBIを落とす(S13, 123)).body,
      (await PBIを落とす(S12, 122)).body,
      [must(await data.tasks.get(136)).rev, must(await data.tasks.get(138)).rev],
      (await data.query.listChildTasks(123)).length,
    ]).toEqual([{ kind: 'saved', added: 0, skipped: 0 }, { kind: 'saved', added: 0, skipped: 0 }, 前, 1]);
  });

  it('PLAN-API-6 落とした PBI が無いか完了・取り下げなら、PBI が見つからないと返す', async () => {
    // why: 一覧に出ない PBI(他の人が完了・取り下げにした)のタスクを、黙ってスプリントに入れないため
    const { data, PBIを落とす } = 準備();
    await data.pbis.save(must(await data.pbis.get(125)).remove());
    expect([
      (await PBIを落とす(S13, 999)).body.kind,
      (await PBIを落とす(S13, 120)).body.kind,
      (await PBIを落とす(S13, 125)).body.kind,
    ]).toEqual(['parentNotFound', 'parentNotFound', 'parentNotFound']);
  });

  it('PLAN-API-15 PBI を落とすとき、子タスクを読んでから保存するまでに他の人が別のスプリントへ動かしたタスクは入れず、入れなかった件数を返す', async () => {
    // why: 画面で見たあとに他の人が動かしたタスクを、黙ってこのスプリントへ引き戻さないため。入らなかった分があることを画面が知らせられるようにする
    let 割り込んだ = false;
    const { data, PBIを落とす } = 準備({
      包む: (d) => ({
        ...d,
        query: {
          ...d.query,
          listChildTasks: async (pbiId) => {
            const children = await d.query.listChildTasks(pbiId);
            if (!割り込んだ) {
              割り込んだ = true;
              await d.tasks.save(must(await d.tasks.get(160)).moveToIteration(スプリント12));
            }
            return children;
          },
        },
      }),
    });
    const res = await PBIを落とす(S13, 125);
    expect({ 結果: res.body, 場所: [await 場所(data, 160), await 場所(data, 161)] }).toEqual({
      結果: { kind: 'saved', added: 1, skipped: 1 },
      場所: [スプリント12, スプリント13],
    });
  });
});

describe('タスクの無い PBI を計画に落とす', () => {
  it('PLAN-API-17 タスクの無い PBI を落とすと、タスク分解を作ってそのスプリントに入れ、PBI は新規のままスプリントが書き戻される', async () => {
    // why: タスクに分けていない PBI をスプリントに入れたとき、分解の作業を手で作らずに済み、スプリントで分解を忘れないようにするため(#18)。分解が終わるまで PBI は新規のまま(データ設計書)
    const { data, PBIを落とす } = 準備();
    const res = await PBIを落とす(S13, 127);
    const 子タスク = await data.query.listChildTasks(127);
    expect({
      結果: res.body,
      子タスク: 子タスク.map((t) => ({
        title: t.title,
        state: t.state,
        iterationPath: t.iterationPath,
        assignedTo: t.assignedTo,
        tags: t.tags,
      })),
      PBI: await PBI(data, 127),
    }).toEqual({
      結果: { kind: 'decomposed' },
      子タスク: [{ title: 'タスク分解', state: 'todo', iterationPath: スプリント13, assignedTo: null, tags: ['app-decompose'] }],
      PBI: { state: 'new', iterationPath: スプリント13 },
    });
  });

  it('PLAN-API-18 タスクの無い同じ PBI を続けて 2 回落としても、タスク分解は 1 件だけ作る', async () => {
    // why: 落とす操作を素早く 2 回したり、2 つのタブで落としたりしたときに、タスク分解が 2 件できないようにするため(計画 decompose-task の D7)
    const { data, PBIを落とす } = 準備();
    const 結果 = await Promise.all([PBIを落とす(S13, 127), PBIを落とす(S13, 127)]);
    // どちらの要求が先に作るかは問わない
    expect({
      結果: 結果.map((r) => JSON.stringify(r.body)).sort(),
      件数: (await data.query.listChildTasks(127)).length,
    }).toEqual({
      結果: [JSON.stringify({ kind: 'decomposed' }), JSON.stringify({ kind: 'saved', added: 0, skipped: 0 })].sort(),
      件数: 1,
    });
  });

  it('PLAN-API-19 タスク分解を作るのに失敗しても、同じ PBI をもう一度落とすと作る', async () => {
    // why: 同じ PBI のドロップを順に行う待ち合わせが、失敗した 1 回目で止まったままになり、アプリを開き直すまでその PBI を落とせなくなるのを防ぐため(計画 decompose-task の D7)
    let 失敗させる = true;
    const { data, PBIを落とす } = 準備({
      包む: (d) => ({
        ...d,
        tasks: {
          ...d.tasks,
          create: async (input) => {
            if (失敗させる) {
              失敗させる = false;
              throw new Error('DevOps に届かない');
            }
            return d.tasks.create(input);
          },
        },
      }),
    });
    const 最初 = await PBIを落とす(S13, 127);
    const 次 = await PBIを落とす(S13, 127);
    expect({ 最初: 最初.status, 次: 次.body, 件数: (await data.query.listChildTasks(127)).length }).toEqual({
      最初: 500,
      次: { kind: 'decomposed' },
      件数: 1,
    });
  });
});

describe('チームタスクを計画に落とす', () => {
  it('PLAN-API-7 チームタスクを落とすと、親の無いままそのスプリントに入る', async () => {
    // why: PBI にしないチームの作業も、計画でスプリントに入れられるようにするため(#15 から移した「計画へドラッグ」)
    const { data, チームタスクを落とす } = 準備();
    const res = await チームタスクを落とす(S13, 170);
    const task = must(await data.tasks.get(170));
    expect({ 結果: res.body, 場所: task.fields.iterationPath, 親: task.fields.parentId }).toEqual({
      結果: { kind: 'saved' },
      場所: スプリント13,
      親: null,
    });
  });

  it('PLAN-API-8 別のスプリントに入っているチームタスクを落とすと、そのスプリントの名前を返して何も保存しない', async () => {
    // why: 前のスプリントの残りを、締めずに黙って次のスプリントへ移さないため(D3)
    const { data, チームタスクを落とす } = 準備();
    expect({ 結果: (await チームタスクを落とす(S13, 142)).body, 場所: await 場所(data, 142) }).toEqual({
      結果: { kind: 'otherSprint', sprintName: 'スプリント 12' },
      場所: スプリント12,
    });
  });

  it('PLAN-API-16 親のあるタスクや無いタスクをチームタスクとして落とすと、理由を返して何も保存しない', async () => {
    // why: 画面で見たあとに他の人が PBI に付けたタスクや消したタスクを、チームタスクとしてスプリントに入れないため
    const { data, チームタスクを落とす } = 準備();
    expect([
      (await チームタスクを落とす(S13, 150)).body.kind,
      (await チームタスクを落とす(S13, 999)).body.kind,
      await 場所(data, 150),
    ]).toEqual(['notTeamTask', 'notFound', ルート]);
  });
});

describe('チェックの変更をまとめて保存する', () => {
  it('PLAN-API-9 チェックの変更をまとめて送ると、入れるものはそのスプリントに、外すものはスプリント未設定にして、1 件ずつの結果を返し、親の PBI を書き戻す', async () => {
    // why: チェックの付け外しを 1 件ずつ送らず、1.5 秒まとめて送るため(docs/design/sync.md)。まとめて送っても 1 つのトランザクションではないので、結果は 1 件ずつ返す
    const { data, まとめて送る } = 準備();
    const res = await まとめて送る(S12, {
      changes: [
        { id: 150, planned: true },
        { id: 137, planned: false },
        { id: 142, planned: false },
      ],
    });
    expect({
      結果: res.body,
      場所: [await 場所(data, 150), await 場所(data, 137), await 場所(data, 142)],
      PBI: await PBI(data, 124),
    }).toEqual({
      結果: {
        kind: 'done',
        results: [
          { id: 150, kind: 'saved' },
          { id: 137, kind: 'saved' },
          { id: 142, kind: 'saved' },
        ],
      },
      場所: [スプリント12, ルート, ルート],
      PBI: { state: 'committed', iterationPath: スプリント12 },
    });
  });

  it('PLAN-API-10 まとめて送った中に、別のスプリントのタスクや完了したタスクや無いタスクや進行中で外せないタスクがあれば、その分だけ理由を返し、ほかは保存する', async () => {
    // why: まとめた保存の一部が失敗しても、ほかの変更は残し、失敗した分だけ画面を戻して理由を出せるようにするため(docs/design/sync.md)
    const { data, まとめて送る } = 準備();
    const res = await まとめて送る(S13, {
      changes: [
        { id: 136, planned: true },
        { id: 131, planned: true },
        { id: 999, planned: true },
        { id: 151, planned: true },
      ],
    });
    const 外す = await まとめて送る(S12, { changes: [{ id: 135, planned: false }] });
    expect({ 結果: res.body, 外す: 外す.body, 場所_151: await 場所(data, 151), 場所_135: await 場所(data, 135) }).toEqual({
      結果: {
        kind: 'done',
        results: [
          { id: 136, kind: 'otherSprint' },
          { id: 131, kind: 'done' },
          { id: 999, kind: 'notFound' },
          { id: 151, kind: 'saved' },
        ],
      },
      外す: { kind: 'done', results: [{ id: 135, kind: 'inProgress' }] },
      場所_151: スプリント13,
      場所_135: スプリント12,
    });
  });

  it('PLAN-API-11 読んでから保存するまでに他の人がタイトルを変えても、読み直して保存する', async () => {
    // why: タイトルなど別の項目の変更で、計画の保存を失敗させないため。読み直した最新に決まりをもう一度当ててから保存する(D16)
    let 割り込んだ = false;
    const { data, まとめて送る } = 準備({
      包む: (d) => ({
        ...d,
        tasks: {
          ...d.tasks,
          save: async (task) => {
            if (!割り込んだ) {
              割り込んだ = true;
              await d.tasks.save(must(await d.tasks.get(task.id)).rename('他の人が変えた題名'));
            }
            return d.tasks.save(task);
          },
        },
      }),
    });
    const res = await まとめて送る(S13, { changes: [{ id: 160, planned: true }] });
    const task = must(await data.tasks.get(160));
    expect({ 結果: res.body, 場所: task.fields.iterationPath, 題名: task.fields.title }).toEqual({
      結果: { kind: 'done', results: [{ id: 160, kind: 'saved' }] },
      場所: スプリント13,
      題名: '他の人が変えた題名',
    });
  });

  it('PLAN-API-12 選べないスプリントへの保存とドロップは、スプリントが見つからないと返して何も保存しない', async () => {
    // why: 画面を開いたまま終わったスプリントや、チームのスプリントでない Iteration に、タスクを入れないため。PBI を確かめる前に断る
    const { data, まとめて送る, PBIを落とす, チームタスクを落とす } = 準備();
    expect([
      (await まとめて送る(S11, { changes: [{ id: 150, planned: true }] })).body.kind,
      (await PBIを落とす(S11, 999)).body.kind,
      (await チームタスクを落とす('どこにも無い', 170)).body.kind,
      await 場所(data, 150),
      await 場所(data, 170),
    ]).toEqual(['sprintNotFound', 'sprintNotFound', 'sprintNotFound', ルート, ルート]);
  });

  it('PLAN-API-13 id やスプリントや変更の形が誤っているか、変更が 0 件か 200 件を超えるか、同じタスクが重なれば、要求の誤りと返す', async () => {
    // why: 画面以外から届いた形の誤った値や大きすぎる要求で、DevOps を読みにいかないため。200 件は DevOps のまとめた保存の上限(D16)
    const { まとめて送る, PBIを落とす, チームタスクを落とす } = 準備();
    const 多すぎ = Array.from({ length: 201 }, (_, i) => ({ id: i + 1, planned: true }));
    const statuses = [
      (await まとめて送る(S13, { changes: [] })).status,
      (await まとめて送る(S13, { changes: 多すぎ })).status,
      (
        await まとめて送る(S13, {
          changes: [
            { id: 150, planned: true },
            { id: 150, planned: false },
          ],
        })
      ).status,
      (await まとめて送る(S13, { changes: [{ id: '150', planned: true }] })).status,
      (await まとめて送る(S13, { changes: [{ id: 150, planned: 'yes' }] })).status,
      (await まとめて送る(S13, {})).status,
      (await PBIを落とす(S13, 'abc')).status,
      (await チームタスクを落とす(S13, '1e3')).status,
    ];
    expect(statuses).toEqual([400, 400, 400, 400, 400, 400, 400, 400]);
  });

  it('PLAN-API-20 まとめて保存する途中で混み合いの失敗が起きたら、後のタスクは送らず、保存できたタスクの親の PBI を書き戻してから混み合いを返す', async () => {
    // why: 混み合いや権限切れは後のタスクでも同じ失敗になるので、DevOps をそれ以上叩かないため。親の PBI の状態とスプリントは子タスクから決まるので、保存できた分は書き戻して DevOps の PBI をずらしたままにしない(計画 devops-plan-save の D3)
    const 送った: number[] = [];
    const { data, まとめて送る } = 準備({
      包む: (d) => ({
        ...d,
        tasks: {
          ...d.tasks,
          save: async (task) => {
            送った.push(task.id);
            if (task.id === 150) throw new DataSourceError('throttled', '混み合っています', 30);
            // 失敗が先に返るよう、ほかの保存は少し待たせる
            await new Promise((resolve) => setTimeout(resolve, 20));
            return d.tasks.save(task);
          },
        },
      }),
    });
    const res = await まとめて送る(S13, { changes: [150, 151, 152, 160, 161, 170].map((id) => ({ id, planned: true })) });
    expect({
      status: res.status,
      送った: [...送った].sort(),
      場所: await Promise.all([150, 151, 152, 160, 161, 170].map((id) => 場所(data, id))),
      PBI124: await PBI(data, 124),
      PBI125のスプリント: (await PBI(data, 125)).iterationPath,
    }).toEqual({
      status: 429,
      送った: [150, 151, 152, 160],
      場所: [ルート, スプリント13, スプリント13, スプリント13, ルート, ルート],
      PBI124: { state: 'committed', iterationPath: スプリント13 },
      PBI125のスプリント: スプリント13,
    });
  });

  it('PLAN-API-21 まとめて保存するとき、同時に DevOps に送るのは 4 件まで', async () => {
    // why: 1 件ずつ順に送ると子タスクの多い PBI のドロップで待ちが延び、全部同時に送ると DevOps のスロットリングに近づくため(計画 devops-plan-save の D4)
    let 送っている = 0;
    let 最大 = 0;
    const { data, まとめて送る } = 準備({
      包む: (d) => ({
        ...d,
        tasks: {
          ...d.tasks,
          save: async (task) => {
            送っている++;
            最大 = Math.max(最大, 送っている);
            await new Promise((resolve) => setTimeout(resolve, 10));
            送っている--;
            return d.tasks.save(task);
          },
        },
      }),
    });
    const ids = [150, 151, 152, 160, 161, 170, 171, 172];
    const res = await まとめて送る(S13, { changes: ids.map((id) => ({ id, planned: true })) });
    expect({
      保存した: (res.body.results as { kind: string }[]).filter((r) => r.kind === 'saved').length,
      最大,
      場所: await Promise.all(ids.map((id) => 場所(data, id))),
    }).toEqual({ 保存した: 8, 最大: 4, 場所: ids.map(() => スプリント13) });
  });

  it('PLAN-API-22 DevOps 版でも、チェックの変更をまとめて送ると DevOps に保存され、親の PBI が書き戻される', async () => {
    // why: 計画のペインのまとめての保存はモック版で作ったので、DevOps 版に切り替えても同じ流れで本物の DevOps に書くことを、API で確かめるため(計画 devops-plan-save)
    const now = new Date('2026-11-27T01:10:00.000Z');
    const { data, 呼ぶ, close } = await startDevOpsApp({ port: PORT, staticRoot, today: TODAY, now: () => now, data: sampleSeed(TODAY) });
    try {
      const res = await 呼ぶ('PUT', `/api/plan/${S12}/tasks`, {
        changes: [
          { id: 150, planned: true },
          { id: 137, planned: false },
          { id: 142, planned: false },
        ],
      });
      expect({
        結果: res.body,
        場所: [await 場所(data, 150), await 場所(data, 137), await 場所(data, 142)],
        PBI: await PBI(data, 124),
      }).toEqual({
        結果: {
          kind: 'done',
          results: [
            { id: 150, kind: 'saved' },
            { id: 137, kind: 'saved' },
            { id: 142, kind: 'saved' },
          ],
        },
        場所: [スプリント12, ルート, ルート],
        PBI: { state: 'committed', iterationPath: スプリント12 },
      });
    } finally {
      await close();
    }
  });

  it('PLAN-API-14 接続設定が無ければ、接続設定が無いと返す', async () => {
    // why: 接続設定が無いときは、画面を接続設定へ案内するため(ほかの API と同じ)
    const { まとめて送る, PBIを落とす, チームタスクを落とす } = 準備({ settings: null });
    expect([
      (await まとめて送る(S13, { changes: [{ id: 150, planned: true }] })).body.kind,
      (await PBIを落とす(S13, 124)).body.kind,
      (await チームタスクを落とす(S13, 170)).body.kind,
    ]).toEqual(['notConfigured', 'notConfigured', 'notConfigured']);
  });
});
