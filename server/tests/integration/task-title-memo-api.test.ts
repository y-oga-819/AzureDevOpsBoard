import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createApp } from '../../src/http/app.js';
import { DataSourceError, type DataSource } from '../../src/ports/data-source.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed } from '../../src/ports/mock/sample-seed.js';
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
const dev2 = { id: 'dev2', displayName: 'dev2' };
/** モック版に保存した人として残す人。他の人の変更を作るときだけ dev2 にする */
let 保存する人 = dev1;
/** サンプルデータのモック版。ログインしている人は dev1 */
const mockData = () =>
  createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z'), editor: () => 保存する人 });
/** dev2 として保存する */
async function 他の人として<T>(run: () => Promise<T>): Promise<T> {
  保存する人 = dev2;
  try {
    return await run();
  } finally {
    保存する人 = dev1;
  }
}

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

async function 変える(
  data: DataSource,
  id: number | string,
  項目: 'title' | 'memo',
  body: unknown,
  settings: ConnectionSettings | null = チームAの設定,
) {
  const res = await アプリ(data, settings).request(`/api/tasks/${id}/${項目}`, { method: 'PATCH', headers, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as unknown };
}

const タスク = async (data: DataSource, id: number) => {
  const task = must(await data.tasks.get(id));
  return { rev: task.rev, title: task.fields.title, memo: task.fields.description, state: task.fields.state };
};
/** 他の人が DevOps の画面でタスクを変えた */
const 他の人が = {
  状態を変える: async (data: DataSource, id: number) => {
    await 他の人として(async () => data.tasks.save(must(await data.tasks.get(id)).changeState('done')));
  },
  タイトルを変える: async (data: DataSource, id: number, title: string) => {
    await 他の人として(async () => data.tasks.save(must(await data.tasks.get(id)).rename(title)));
  },
};
/** 保存の直前に、他の人の変更を 1 回だけ差し込む */
const 保存の直前に = (data: DataSource, 他の人の変更: () => Promise<void>): DataSource => {
  let left = 1;
  return {
    ...data,
    tasks: {
      ...data.tasks,
      save: async (task) => {
        if (left > 0) {
          left -= 1;
          await 他の人の変更();
        }
        return data.tasks.save(task);
      },
    },
  };
};

const 元のタイトル = 'ログイン失敗時のエラー画面';

describe('タイトルとメモを変える API', () => {
  it('TASK-TITLE-MEMO-API-1 タイトルを変えると、タイトルだけを保存し、整えたタイトルと新しい rev を返す', async () => {
    // why: タスク詳細でタイトルを直した結果を DevOps に残し、他の項目は送らないため(ADR-0009)
    const data = mockData();
    const res = await 変える(data, 134, 'title', { base: 元のタイトル, title: '  ログイン失敗時の画面 ' });
    expect({ res, 保存後: await タスク(data, 134) }).toEqual({
      res: { status: 200, body: { kind: 'saved', task: { id: 134, rev: 2, title: 'ログイン失敗時の画面' } } },
      保存後: { rev: 2, title: 'ログイン失敗時の画面', memo: '', state: 'todo' },
    });
  });

  it('TASK-TITLE-MEMO-API-2 メモを変えると、メモだけを保存し、新しい rev を返す', async () => {
    // why: 会議で決めたことを、DevOps に切り替えずにタスクのメモに残すため
    const data = mockData();
    const res = await 変える(data, 134, 'memo', { base: '', memo: '画面の文言は\nデザインに合わせる' });
    expect({ res, 保存後: await タスク(data, 134) }).toEqual({
      res: { status: 200, body: { kind: 'saved', task: { id: 134, rev: 2, memo: '画面の文言は\nデザインに合わせる' } } },
      保存後: { rev: 2, title: 元のタイトル, memo: '画面の文言は\nデザインに合わせる', state: 'todo' },
    });
  });

  it('TASK-TITLE-MEMO-API-3 タイトルが空か長すぎれば、何も保存せずに理由と上限を返す', async () => {
    // why: DevOps が受け付けないタイトルを送らず、画面が元に戻すか上限を知らせるかを決められるようにするため(計画 task-text-autosave の D1)
    const data = mockData();
    const results = [
      await 変える(data, 134, 'title', { base: 元のタイトル, title: '  ' }),
      await 変える(data, 134, 'title', { base: 元のタイトル, title: 'あ'.repeat(256) }),
    ];
    expect({ results, 保存後: (await タスク(data, 134)).rev }).toEqual({
      results: [
        { status: 200, body: { kind: 'invalidTitle', reason: 'empty' } },
        { status: 200, body: { kind: 'invalidTitle', reason: 'tooLong', maxLength: 255 } },
      ],
      保存後: 1,
    });
  });

  it('TASK-TITLE-MEMO-API-4 メモが長すぎれば、何も保存せずに上限を返す', async () => {
    // why: 待っても直らない失敗を、利用者が直せる知らせにするため
    const data = mockData();
    const res = await 変える(data, 134, 'memo', { base: '', memo: 'あ'.repeat(32001) });
    expect({ res, 保存後: (await タスク(data, 134)).rev }).toEqual({
      res: { status: 200, body: { kind: 'invalidMemo', reason: 'tooLong', maxLength: 32000 } },
      保存後: 1,
    });
  });

  it('TASK-TITLE-MEMO-API-5 画面が読んだ後に他の人が別の項目を変えていたら、タイトルだけを当てる', async () => {
    // why: 違う項目どうしの同時の変更は、自分の変えた項目だけを当てて自動で解くため(ADR-0009)
    const data = mockData();
    await 他の人が.状態を変える(data, 134);
    const res = await 変える(data, 134, 'title', { base: 元のタイトル, title: '新しいタイトル' });
    expect({ res, 保存後: await タスク(data, 134) }).toEqual({
      res: { status: 200, body: { kind: 'saved', task: { id: 134, rev: 3, title: '新しいタイトル' } } },
      保存後: { rev: 3, title: '新しいタイトル', memo: '', state: 'done' },
    });
  });

  it('TASK-TITLE-MEMO-API-6 画面が読んだ後に他の人が同じ項目を変えていたら、何も保存せずに競合と最新の値を返す', async () => {
    // why: 他の人の変更を黙って上書きせず、画面に最新を見せるため(ADR-0009)
    const data = mockData();
    await 他の人が.タイトルを変える(data, 134, '他の人のタイトル');
    const res = await 変える(data, 134, 'title', { base: 元のタイトル, title: '自分のタイトル' });
    expect({ res, 保存後: await タスク(data, 134) }).toEqual({
      res: { status: 200, body: { kind: 'conflict', latest: { rev: 2, title: '他の人のタイトル', changedBy: 'dev2' } } },
      保存後: { rev: 2, title: '他の人のタイトル', memo: '', state: 'todo' },
    });
  });

  it('TASK-TITLE-MEMO-API-14 メモが競合したら、両方を残した内容も返す', async () => {
    // why: 「両方を残して編集」で、画面が 2 つの内容のまとめ方(業務ルール)を持たずに、入力欄へ入れるだけで済むようにするため(計画 conflict-resolution)
    const data = mockData();
    await 他の人として(async () => data.tasks.save(must(await data.tasks.get(134)).editMemo('共通の行\n他の人の行')));
    const res = await 変える(data, 134, 'memo', { base: '共通の行', memo: '共通の行\n自分の行' });
    expect({ res, 保存後: await タスク(data, 134) }).toEqual({
      res: {
        status: 200,
        body: {
          kind: 'conflict',
          latest: { rev: 2, memo: '共通の行\n他の人の行', changedBy: 'dev2' },
          both: '共通の行\n自分の行\n他の人の行',
        },
      },
      保存後: { rev: 2, title: 元のタイトル, memo: '共通の行\n他の人の行', state: 'todo' },
    });
  });

  it('TASK-TITLE-MEMO-API-15 タイトルかメモが競合したら、最新を書いた人の表示名も返す', async () => {
    // why: 競合パネルの「DevOps の最新(dev2)」で、誰と話して残す内容を決めればよいかが分かるようにするため(計画 external-change-notice)
    const data = mockData();
    await 他の人が.タイトルを変える(data, 134, '他の人のタイトル');
    await 他の人として(async () => data.tasks.save(must(await data.tasks.get(134)).editMemo('他の人のメモ')));
    const タイトル = await 変える(data, 134, 'title', { base: 元のタイトル, title: '自分のタイトル' });
    const メモ = await 変える(data, 134, 'memo', { base: '', memo: '自分のメモ' });
    expect([タイトル.body, メモ.body]).toMatchObject([
      { kind: 'conflict', latest: { changedBy: 'dev2' } },
      { kind: 'conflict', latest: { changedBy: 'dev2' } },
    ]);
  });

  it('TASK-TITLE-MEMO-API-16 名前を読む前にさらに他の更新が入っていたら、名前を返さない', async () => {
    // why: 競合した最新の内容と、それを書いていない人の名前を並べて出さないため(計画 external-change-notice)
    const data = mockData();
    await 他の人が.タイトルを変える(data, 134, '他の人のタイトル');
    let left = 1;
    const 読む直前に変わる: DataSource = {
      ...data,
      query: {
        ...data.query,
        getTask: async (id) => {
          if (left > 0) {
            left -= 1;
            await data.tasks.save(must(await data.tasks.get(id)).changeState('done'));
          }
          return data.query.getTask(id);
        },
      },
    };
    const res = await 変える(読む直前に変わる, 134, 'title', { base: 元のタイトル, title: '自分のタイトル' });
    expect(res.body).toEqual({ kind: 'conflict', latest: { rev: 2, title: '他の人のタイトル', changedBy: null } });
  });

  it('TASK-TITLE-MEMO-API-7 保存の直前に他の人が変えたら、比べ直して、同じ項目なら競合、別の項目なら当てる', async () => {
    // why: 読んでから保存するまでの間の変更も、同じ決まりで扱うため
    const 同じ = mockData();
    const 別 = mockData();
    const 同じ項目 = await 変える(
      保存の直前に(同じ, () => 他の人が.タイトルを変える(同じ, 134, '他の人のタイトル')),
      134,
      'title',
      { base: 元のタイトル, title: '自分のタイトル' },
    );
    const 別の項目 = await 変える(
      保存の直前に(別, () => 他の人が.状態を変える(別, 134)),
      134,
      'title',
      {
        base: 元のタイトル,
        title: '自分のタイトル',
      },
    );
    expect({ 同じ項目: 同じ項目.body, 別の項目: 別の項目.body, 別の保存後: await タスク(別, 134) }).toEqual({
      同じ項目: { kind: 'conflict', latest: { rev: 2, title: '他の人のタイトル', changedBy: 'dev2' } },
      別の項目: { kind: 'saved', task: { id: 134, rev: 3, title: '自分のタイトル' } },
      別の保存後: { rev: 3, title: '自分のタイトル', memo: '', state: 'done' },
    });
  });

  it('TASK-TITLE-MEMO-API-8 変わらなければ何も保存せず、rev も変わらない(前後の空白だけが違うタイトルも)', async () => {
    // why: 変わらない保存で DevOps の履歴を増やさないため
    const data = mockData();
    const res = await 変える(data, 134, 'title', { base: 元のタイトル, title: ` ${元のタイトル} ` });
    expect({ res, 保存後: (await タスク(data, 134)).rev }).toEqual({
      res: { status: 200, body: { kind: 'saved', task: { id: 134, rev: 1, title: 元のタイトル } } },
      保存後: 1,
    });
  });

  it('TASK-TITLE-MEMO-API-9 タスクが無ければ、無いと返す', async () => {
    // why: DevOps で消されたタスクを直そうとしたときに、エラーではなく無いと伝えるため
    expect(await 変える(mockData(), 9999, 'memo', { base: '', memo: 'メモ' })).toEqual({ status: 200, body: { kind: 'notFound' } });
  });

  it('TASK-TITLE-MEMO-API-10 要求の形が違えば拒否する', async () => {
    // why: 画面以外から来た形の違う要求で、壊れた値を保存しないため
    const data = mockData();
    const results = await Promise.all([
      変える(data, 'abc', 'title', { base: 元のタイトル, title: 'x' }),
      変える(data, 134, 'title', { title: 'x' }),
      変える(data, 134, 'title', { base: 元のタイトル }),
      変える(data, 134, 'title', { base: 元のタイトル, title: 1 }),
      変える(data, 134, 'memo', { base: '', memo: null }),
      変える(data, 134, 'memo', 'メモ'),
    ]);
    expect({ results, 保存後: (await タスク(data, 134)).rev }).toEqual({
      results: Array(6).fill({ status: 400, body: { error: 'invalidRequest' } }),
      保存後: 1,
    });
  });

  it('TASK-TITLE-MEMO-API-11 接続設定が無ければ、設定が無いと返す', async () => {
    // why: 接続設定が無いまま書き込まないため。他の API と同じ扱いにする
    expect(await 変える(mockData(), 134, 'memo', { base: '', memo: 'メモ' }, null)).toEqual({
      status: 200,
      body: { kind: 'notConfigured' },
    });
  });

  it('TASK-TITLE-MEMO-API-12 タイトルのほかに状態などを送っても、タイトルだけを変える', async () => {
    // why: 操作ごとに API を分け、タイトルの操作で他の項目を書き換えないため
    const data = mockData();
    await 変える(data, 134, 'title', { base: 元のタイトル, title: '新しいタイトル', state: 'done', memo: '書き換え', rev: 99 });
    expect(await タスク(data, 134)).toEqual({ rev: 2, title: '新しいタイトル', memo: '', state: 'todo' });
  });

  it('TASK-TITLE-MEMO-API-13 DevOps に書き込めなければ、DevOps の失敗として返す', async () => {
    // why: PIM の writer が切れているなど、利用者が直せる失敗を画面に伝えるため
    const data = mockData();
    const 書けない: DataSource = {
      ...data,
      tasks: {
        ...data.tasks,
        save: async () => {
          throw new DataSourceError('forbidden', '権限がありません');
        },
      },
    };
    expect(await 変える(書けない, 134, 'memo', { base: '', memo: 'メモ' })).toEqual({ status: 403, body: { error: 'forbidden' } });
  });
});
