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
import { must } from '../support/must.js';
import { PROJECT, TEAM_A, connectionSeed } from '../support/connection-seed.js';

const PORT = 4870;
const TOKEN = 'test-session-token';
const TODAY = '2026-11-27';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const headers = { host: `127.0.0.1:${PORT}`, cookie: `board_session=${TOKEN}`, 'content-type': 'application/json' };
const チームAの設定: ConnectionSettings = { organization: 'my-org', project: PROJECT, team: TEAM_A, pollIntervalSeconds: 30 };

const dev1 = { id: 'dev1', displayName: 'dev1' };
/** モック版に保存した人として残す人。他の人の変更を作るときだけ dev2 にする */
let 保存する人 = dev1;
/** サンプルデータのモック版。ログインしている人は dev1 */
const mockData = () =>
  createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z'), editor: () => 保存する人 });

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

async function 詳細を読む(data: DataSource, id: number | string, settings: ConnectionSettings | null = チームAの設定) {
  const res = await アプリ(data, settings).request(`/api/tasks/${id}`, { headers });
  return { status: res.status, body: (await res.json()) as unknown };
}

async function 担当を変える(data: DataSource, id: number | string, body: unknown, settings: ConnectionSettings | null = チームAの設定) {
  const res = await アプリ(data, settings).request(`/api/tasks/${id}/assignee`, { method: 'PATCH', headers, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as unknown };
}

const タスク = async (data: DataSource, id: number) => {
  const task = must(await data.tasks.get(id));
  return { rev: task.rev, assignee: task.fields.assignedTo?.id ?? null, state: task.fields.state };
};

const dev2 = { id: 'dev2', displayName: 'dev2' };
/** dev2 として保存する */
async function 他の人として<T>(run: () => Promise<T>): Promise<T> {
  保存する人 = dev2;
  try {
    return await run();
  } finally {
    保存する人 = dev1;
  }
}
/** 他の人が DevOps の画面でタスクの担当を変えた */
const 他の人が担当になる = async (data: DataSource, id: number) => {
  await 他の人として(async () => data.tasks.save(must(await data.tasks.get(id)).assignToMe(dev2)));
};
/** 自分が誰かを読めない(DevOps に届かない) */
const whoAmIが失敗する = (data: DataSource): DataSource => ({
  ...data,
  query: {
    ...data.query,
    whoAmI: async () => {
      throw new DataSourceError('unavailable', '届きません');
    },
  },
});

describe('タスクの詳細を読む API', () => {
  it('TASK-DETAIL-API-1 タスクの番号、タイトル、状態、スプリント名、担当、親 PBI、メモ、依存するタスクを返し、担当が自分かを返す(スプリントの id も返す)', async () => {
    // why: デイリースクラムで、タスクを開いて誰の担当か、どの PBI のタスクかを確かめ、その場で担当を変えられるようにするため(計画 task-assignee)
    expect(await 詳細を読む(mockData(), 133)).toEqual({
      status: 200,
      body: {
        kind: 'found',
        task: {
          id: 133,
          rev: 1,
          title: 'ACSでアサーションを検証する',
          state: 'inProgress',
          sprintId: sprintId(12),
          sprintName: 'スプリント 12',
          assignee: { displayName: 'dev1' },
          assignedToMe: true,
          parent: { id: 121, title: 'SAMLでログインできる' },
          memo: '署名検証はライブラリの設定で有効化する。\n証明書はKey Vaultから読む。',
          predecessors: [{ id: 132, title: '/auth/login のリダイレクトを実装', state: 'done' }],
          // サンプルデータには変えた人の記録が無い
          lastChange: { by: null, byMe: false, at: '2026-11-27T01:00:00.000Z' },
        },
      },
    });
  });

  it('TASK-DETAIL-API-10 最後に変えた人の表示名と、それが自分かと、変えた時刻を返す', async () => {
    // why: 開いている間に他の人が変えたら、誰がいつ変えたかを「外部で更新」で知らせ、自分の変更では知らせないようにするため(計画 external-change-notice)
    let now = new Date('2026-11-27T01:00:00.000Z');
    const data = createMockDataSource({ seed: sampleSeed(TODAY), now: () => now, editor: () => 保存する人 });
    now = new Date('2026-11-27T03:05:00.000Z');
    await 他の人として(async () => data.tasks.save(must(await data.tasks.get(133)).changeState('done')));
    const 他の人 = await 詳細を読む(data, 133);
    now = new Date('2026-11-27T03:06:00.000Z');
    await data.tasks.save(must(await data.tasks.get(134)).changeState('done'));
    const 自分 = await 詳細を読む(data, 134);
    expect([他の人.body, 自分.body]).toMatchObject([
      { kind: 'found', task: { lastChange: { by: 'dev2', byMe: false, at: '2026-11-27T03:05:00.000Z' } } },
      { kind: 'found', task: { lastChange: { by: 'dev1', byMe: true, at: '2026-11-27T03:06:00.000Z' } } },
    ]);
  });

  it('TASK-DETAIL-API-2 担当の無いチームタスクは、担当と親 PBI が無く、自分の担当でないと返す', async () => {
    // why: 画面が「未割当」「なし(チームタスク)」と出し、「自分にする」を出せるようにするため
    const { body } = await 詳細を読む(mockData(), 142);
    expect(body).toMatchObject({ kind: 'found', task: { id: 142, assignee: null, assignedToMe: false, parent: null } });
  });

  it('TASK-DETAIL-API-3 チームのスプリントに入っていないタスクは、スプリント名が無いと返す', async () => {
    // why: バックログ(ルート)にあるタスクを、スプリント「未設定」と出すため
    const { body } = await 詳細を読む(mockData(), 150);
    expect(body).toMatchObject({ kind: 'found', task: { id: 150, sprintName: null, parent: { id: 124 } } });
  });

  it('TASK-DETAIL-API-4 親の PBI が読めなければ、親 PBI は番号だけを返す', async () => {
    // why: 親の PBI が DevOps で消されていても、タスクの詳細は開けるようにするため
    const data = mockData();
    const 親が消えた = await data.tasks.create({ title: '親が消えたタスク', parentId: 999, iterationPath: 'スクラムアプリ' });
    const { body } = await 詳細を読む(data, 親が消えた.id);
    expect(body).toMatchObject({ kind: 'found', task: { parent: { id: 999, title: null } } });
  });

  it('TASK-DETAIL-API-5 タスクが無ければ、無いと返す', async () => {
    // why: DevOps で消されたタスクを開いたときに、エラーではなく、無いと知らせるため
    expect(await 詳細を読む(mockData(), 9999)).toEqual({ status: 200, body: { kind: 'notFound' } });
  });

  it('TASK-DETAIL-API-6 id の形が違えば拒否する', async () => {
    // why: 画面以外から来た形の違う要求で、DevOps に変な値を問い合わせないため
    const data = mockData();
    const results = await Promise.all(['abc', '0', '-133', '1234567890123456'].map((id) => 詳細を読む(data, id)));
    expect(results).toEqual(Array(4).fill({ status: 400, body: { error: 'invalidRequest' } }));
  });

  it('TASK-DETAIL-API-7 接続設定が無ければ、設定が無いと返す', async () => {
    // why: スプリント画面の API と同じく、画面が接続設定へ案内できるようにするため
    expect(await 詳細を読む(mockData(), 133, null)).toEqual({ status: 200, body: { kind: 'notConfigured' } });
  });

  it('TASK-DETAIL-API-8 DevOps の利用者の ID を応答に出さない', async () => {
    // why: 画面に要らない内部の値をブラウザに渡さないため(計画 header-me の D3)。担当が自分か、最後に変えたのが自分かはサーバーが決める
    const data = mockData();
    await 他の人が担当になる(data, 142);
    await data.tasks.save(must(await data.tasks.get(133)).changeState('done'));
    const text = JSON.stringify([(await 詳細を読む(data, 133)).body, (await 詳細を読む(data, 142)).body]);
    expect({ dev1のID: text.includes('"id":"dev1"'), dev2のID: text.includes('"id":"dev2"') }).toEqual({
      dev1のID: false,
      dev2のID: false,
    });
  });

  it('TASK-DETAIL-API-9 自分が誰かを読めなければ、DevOps の失敗として返す', async () => {
    // why: 担当が自分かを決められないまま、間違った「自分にする」「外す」を出さないため
    expect(await 詳細を読む(whoAmIが失敗する(mockData()), 133)).toEqual({ status: 502, body: { error: 'unavailable' } });
  });
});

describe('担当を自分にする・外す API', () => {
  it.each([
    {
      id: 'TASK-ASSIGN-API-1 担当が無いタスクを自分にすると、ログインしている人を担当にして保存し、新しい rev を返す',
      タスク: 142,
      今の担当: null,
      見た担当: 'none',
      操作: 'me',
      結果: 'saved',
      保存後の担当: 'dev1',
      保存後のrev: 2,
    },
    {
      id: 'TASK-ASSIGN-API-2 他の人が担当のタスクも、自分にできる',
      タスク: 135,
      今の担当: 'dev2',
      見た担当: { other: 'dev2' },
      操作: 'me',
      結果: 'saved',
      保存後の担当: 'dev1',
      保存後のrev: 2,
    },
    {
      id: 'TASK-ASSIGN-API-3 既に自分が担当なら、自分にしても何も保存しない',
      タスク: 133,
      今の担当: 'dev1',
      見た担当: 'me',
      操作: 'me',
      結果: 'saved',
      保存後の担当: 'dev1',
      保存後のrev: 1,
    },
    {
      id: 'TASK-ASSIGN-API-4 自分の担当を外すと、担当を無しにして保存する',
      タスク: 133,
      今の担当: 'dev1',
      見た担当: 'me',
      操作: null,
      結果: 'saved',
      保存後の担当: null,
      保存後のrev: 2,
    },
    {
      id: 'TASK-ASSIGN-API-5 他の人の担当は外さず、競合と返す',
      タスク: 135,
      今の担当: 'dev2',
      見た担当: { other: 'dev2' },
      操作: null,
      結果: 'conflict',
      保存後の担当: 'dev2',
      保存後のrev: 1,
    },
    {
      id: 'TASK-ASSIGN-API-6 担当の無いタスクを外しても、何も保存しない',
      タスク: 142,
      今の担当: null,
      見た担当: 'none',
      操作: null,
      結果: 'saved',
      保存後の担当: null,
      保存後のrev: 1,
    },
  ])('$id', async ({ タスク: id, 今の担当, 見た担当, 操作, 結果, 保存後の担当, 保存後のrev }) => {
    // why: 担当は自分にするか、自分の担当を外すかだけにする。他人への割り当ては writer の権限の外で、他の人の担当を外すのも同じ扱いにする(計画 task-assignee の D11)
    const data = mockData();
    const 読んだ = await タスク(data, id);
    const res = await 担当を変える(data, id, { base: 見た担当, assignee: 操作 });
    expect({ 今の担当: 読んだ.assignee, 結果: (res.body as { kind: string }).kind, 保存後: await タスク(data, id) }).toEqual({
      今の担当,
      結果,
      保存後: { rev: 保存後のrev, assignee: 保存後の担当, state: 読んだ.state },
    });
  });

  it('TASK-ASSIGN-API-14 保存できたら、新しい rev と、担当の表示名と、担当が自分かだけを返す', async () => {
    // why: 画面が読み直しを待たずに保存できた担当を出せるようにし、DevOps の利用者の ID を渡さないため
    expect(await 担当を変える(mockData(), 142, { base: 'none', assignee: 'me' })).toEqual({
      status: 200,
      body: { kind: 'saved', task: { id: 142, rev: 2, assignee: { displayName: 'dev1' }, assignedToMe: true } },
    });
  });

  it('TASK-ASSIGN-API-7 他の人が先に担当を変えていたら、何も保存せずに競合と最新の担当を返す', async () => {
    // why: 他の人が取ったタスクを、古い画面の操作で黙って取り直さないため。何に変わっていたかを画面で知らせるため(ADR-0009、計画 conflict-resolution)
    const data = mockData();
    await 他の人が担当になる(data, 142);
    const res = await 担当を変える(data, 142, { base: 'none', assignee: 'me' });
    expect({ res, 保存後: await タスク(data, 142) }).toEqual({
      res: { status: 200, body: { kind: 'conflict', latest: { assignee: { displayName: 'dev2' }, assignedToMe: false } } },
      保存後: { rev: 2, assignee: 'dev2', state: 'todo' },
    });
  });

  it('TASK-ASSIGN-API-15 画面で見た後に他の人が別の項目を変えていたら、担当だけを当てる', async () => {
    // why: 他の人がメモや状態を変えただけで、担当の操作をやり直させないため(ADR-0009)
    const data = mockData();
    await data.tasks.save(must(await data.tasks.get(142)).changeState('inProgress'));
    const res = await 担当を変える(data, 142, { base: 'none', assignee: 'me' });
    expect({ res, 保存後: await タスク(data, 142) }).toEqual({
      res: { status: 200, body: { kind: 'saved', task: { id: 142, rev: 3, assignee: { displayName: 'dev1' }, assignedToMe: true } } },
      保存後: { rev: 3, assignee: 'dev1', state: 'inProgress' },
    });
  });

  it('TASK-ASSIGN-API-16 他の人を見て自分にしようとしたら、別の他の人が担当になっていたとき、競合と返す', async () => {
    // why: dev2 と話して取ろうとしたのに、そのあと担当になった dev3 のタスクを黙って取らないため(ADR-0009、計画 conflict-resolution の Q3)
    const data = mockData();
    await data.tasks.save(must(await data.tasks.get(135)).assignToMe({ id: 'dev3', displayName: 'dev3' }));
    const res = await 担当を変える(data, 135, { base: { other: 'dev2' }, assignee: 'me' });
    expect({ res, 保存後: await タスク(data, 135) }).toEqual({
      res: { status: 200, body: { kind: 'conflict', latest: { assignee: { displayName: 'dev3' }, assignedToMe: false } } },
      保存後: { rev: 2, assignee: 'dev3', state: 'inProgress' },
    });
  });

  it('TASK-ASSIGN-API-8 保存の直前に他の人が変えたら、比べ直して、担当なら競合、別の項目なら当てる', async () => {
    // why: 最新を読んでから保存するまでの間の変更も、上書きせずに比べ直すため(保存は rev 付きで送る)
    const 割り込ませる = (data: DataSource, 他の人の変更: (id: number) => Promise<void>): DataSource => {
      let left = 1;
      return {
        ...data,
        tasks: {
          ...data.tasks,
          save: async (task) => {
            if (left > 0) {
              left -= 1;
              await 他の人の変更(task.id);
            }
            return data.tasks.save(task);
          },
        },
      };
    };
    const 担当 = mockData();
    const 状態 = mockData();
    const 担当のとき = await 担当を変える(
      割り込ませる(担当, (id) => 他の人が担当になる(担当, id)),
      142,
      { base: 'none', assignee: 'me' },
    );
    const 状態のとき = await 担当を変える(
      割り込ませる(状態, async (id) => {
        await 状態.tasks.save(must(await 状態.tasks.get(id)).changeState('inProgress'));
      }),
      142,
      { base: 'none', assignee: 'me' },
    );
    expect({
      担当のとき: { res: 担当のとき, 保存後: await タスク(担当, 142) },
      状態のとき: { res: (状態のとき.body as { kind: string }).kind, 保存後: await タスク(状態, 142) },
    }).toEqual({
      担当のとき: {
        res: { status: 200, body: { kind: 'conflict', latest: { assignee: { displayName: 'dev2' }, assignedToMe: false } } },
        保存後: { rev: 2, assignee: 'dev2', state: 'todo' },
      },
      状態のとき: { res: 'saved', 保存後: { rev: 3, assignee: 'dev1', state: 'inProgress' } },
    });
  });

  it('TASK-ASSIGN-API-9 タスクが無ければ、無いと返す', async () => {
    // why: DevOps で消されたタスクを操作したときに、エラーではなく、画面を読み直すよう伝えるため
    expect(await 担当を変える(mockData(), 9999, { base: 'none', assignee: 'me' })).toEqual({ status: 200, body: { kind: 'notFound' } });
  });

  it('TASK-ASSIGN-API-10 要求の形が違えば拒否する(人を指定しても拒否する)', async () => {
    // why: 画面以外から来た要求で、他人を担当にしたり壊れた値を保存したりしないため(他人への割り当ては権限外)
    const data = mockData();
    const results = await Promise.all([
      担当を変える(data, 'abc', { base: 'none', assignee: 'me' }),
      担当を変える(data, 0, { base: 'none', assignee: 'me' }),
      担当を変える(data, 142, { assignee: 'me' }),
      担当を変える(data, 142, { base: 'dev2', assignee: 'me' }),
      担当を変える(data, 142, { base: null, assignee: 'me' }),
      担当を変える(data, 142, { base: 'other', assignee: 'me' }),
      担当を変える(data, 142, { base: { other: 1 }, assignee: 'me' }),
      担当を変える(data, 142, { base: { other: 'dev2', id: 'dev2' }, assignee: 'me' }),
      担当を変える(data, 142, { rev: 1, assignee: 'me' }),
      担当を変える(data, 142, { base: 'none' }),
      担当を変える(data, 142, { base: 'none', assignee: 'dev2' }),
      担当を変える(data, 142, { base: 'none', assignee: { id: 'dev2', displayName: 'dev2' } }),
      担当を変える(data, 142, 'me'),
    ]);
    expect({ results, 保存後: await タスク(data, 142) }).toEqual({
      results: Array(13).fill({ status: 400, body: { error: 'invalidRequest' } }),
      保存後: { rev: 1, assignee: null, state: 'todo' },
    });
  });

  it('TASK-ASSIGN-API-11 接続設定が無ければ、設定が無いと返す', async () => {
    // why: 接続設定が無いまま書き込まないため。スプリント画面の API と同じ扱いにする
    expect(await 担当を変える(mockData(), 142, { base: 'none', assignee: 'me' }, null)).toEqual({
      status: 200,
      body: { kind: 'notConfigured' },
    });
  });

  it('TASK-ASSIGN-API-12 担当のほかに状態などを送っても、担当だけを変える', async () => {
    // why: 操作ごとに API を分け、担当の操作で他の項目を書き換えないため(計画 task-state の「判断と捨てた案」)
    const data = mockData();
    await 担当を変える(data, 142, { base: 'none', assignee: 'me', state: 'done', title: '書き換え' });
    const task = must(await data.tasks.get(142));
    expect({ 担当: task.fields.assignedTo?.id, 状態: task.fields.state, 題名: task.fields.title }).toEqual({
      担当: 'dev1',
      状態: 'todo',
      題名: '依存ライブラリの脆弱性対応',
    });
  });

  it('TASK-ASSIGN-API-13 自分が誰かを読めなければ、何も保存せずに DevOps の失敗として返す', async () => {
    // why: 誰を担当にするかを決められないまま保存しないため
    const data = mockData();
    const res = await 担当を変える(whoAmIが失敗する(data), 142, { base: 'none', assignee: 'me' });
    expect({ res, 保存後: await タスク(data, 142) }).toEqual({
      res: { status: 502, body: { error: 'unavailable' } },
      保存後: { rev: 1, assignee: null, state: 'todo' },
    });
  });
});
