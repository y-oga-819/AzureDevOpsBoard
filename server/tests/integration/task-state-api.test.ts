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

const mockData = () => createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z') });

/** タスクの状態を変える API を呼ぶ。body は JSON にして送る */
async function 状態を変える(data: DataSource, id: number | string, body: unknown, settings: ConnectionSettings | null = チームAの設定) {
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
  const res = await app.request(`/api/tasks/${id}/state`, { method: 'PATCH', headers, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as unknown };
}

const タスク = async (data: DataSource, id: number) => {
  const task = must(await data.tasks.get(id));
  return { rev: task.rev, state: task.fields.state, title: task.fields.title };
};
const PBI = async (data: DataSource, id: number) => {
  const pbi = must(await data.pbis.get(id));
  return { rev: pbi.rev, state: pbi.fields.state, title: pbi.fields.title, iterationPath: pbi.fields.iterationPath };
};
/** 他の人が DevOps の画面でタスクを完了にした */
const 他の人が完了にする = async (data: DataSource, id: number) => {
  await data.tasks.save(must(await data.tasks.get(id)).changeState('done'));
};

/** PBI の保存の前に、他の人の変更を差し込む(times 回まで。既定は PBI の題名を変える)。保存の回数も数える */
const 割り込む = (data: DataSource, times: number, 他の人の変更?: (n: number) => Promise<void>) => {
  let left = times;
  const saves = { count: 0 };
  const wrapped: DataSource = {
    ...data,
    pbis: {
      ...data.pbis,
      save: async (pbi) => {
        saves.count += 1;
        if (left > 0) {
          left -= 1;
          const n = times - left;
          if (他の人の変更 === undefined) await data.pbis.save(must(await data.pbis.get(pbi.id)).rename(`他の人が変えた題名 ${n}`));
          else await 他の人の変更(n);
        }
        return data.pbis.save(pbi);
      },
    },
  };
  return { wrapped, saves };
};

describe('タスクの状態を変える API', () => {
  it('TASK-STATE-API-1 rev が合えば状態だけを保存し、新しい rev を返す', async () => {
    // why: デイリースクラムでカードを動かした結果を DevOps に残し、他の項目(題名など)は送らないため(ADR-0009)
    const data = mockData();
    const res = await 状態を変える(data, 134, { rev: 1, state: 'inProgress' });
    expect({ res, 保存後: await タスク(data, 134) }).toEqual({
      res: { status: 200, body: { kind: 'saved', task: { id: 134, rev: 2, state: 'inProgress' } } },
      保存後: { rev: 2, state: 'inProgress', title: 'ログイン失敗時のエラー画面' },
    });
  });

  it('TASK-STATE-API-2 画面が読んだ後に他の更新が入っていれば、何も保存せずに競合と返す', async () => {
    // why: 他の人や AI の変更を、古い画面の操作で黙って上書きしないため(ADR-0009)
    const data = mockData();
    await 他の人が完了にする(data, 134);
    const res = await 状態を変える(data, 134, { rev: 1, state: 'inProgress' });
    expect({ res, 保存後: await タスク(data, 134) }).toEqual({
      res: { status: 200, body: { kind: 'conflict' } },
      保存後: { rev: 2, state: 'done', title: 'ログイン失敗時のエラー画面' },
    });
  });

  it('TASK-STATE-API-3 タスクが無ければ、無いと返す', async () => {
    // why: DevOps で消されたタスクのカードを動かしたときに、エラーではなく、画面を読み直すよう伝えるため
    expect(await 状態を変える(mockData(), 9999, { rev: 1, state: 'done' })).toEqual({ status: 200, body: { kind: 'notFound' } });
  });

  it('TASK-STATE-API-4 要求の形が違えば拒否する', async () => {
    // why: 画面以外から来た形の違う要求で、知らない状態や壊れた値を保存しないため
    const data = mockData();
    const results = await Promise.all([
      状態を変える(data, 'abc', { rev: 1, state: 'done' }),
      状態を変える(data, 134, { state: 'done' }),
      状態を変える(data, 134, { rev: 1, state: 'removed' }),
      状態を変える(data, 134, 'done'),
      状態を変える(data, 134, { rev: -1, state: 'done' }),
      状態を変える(data, 134, { rev: 1.5, state: 'done' }),
      状態を変える(data, '-134', { rev: 1, state: 'done' }),
    ]);
    expect({ results, 保存後: await タスク(data, 134) }).toEqual({
      results: Array(7).fill({ status: 400, body: { error: 'invalidRequest' } }),
      保存後: { rev: 1, state: 'todo', title: 'ログイン失敗時のエラー画面' },
    });
  });

  it('TASK-STATE-API-5 接続設定が無ければ、設定が無いと返す', async () => {
    // why: 接続設定が無いまま書き込まないため。スプリント画面の API と同じ扱いにする
    expect(await 状態を変える(mockData(), 134, { rev: 1, state: 'done' }, null)).toEqual({ status: 200, body: { kind: 'notConfigured' } });
  });

  it('TASK-STATE-API-6 状態が変わらなければ何も保存しない', async () => {
    // why: 同じ列に落としたなど、変わらない操作で DevOps の履歴を増やさないため
    const data = mockData();
    const res = await 状態を変える(data, 134, { rev: 1, state: 'todo' });
    expect({ res, 保存後: await タスク(data, 134) }).toEqual({
      res: { status: 200, body: { kind: 'saved', task: { id: 134, rev: 1, state: 'todo' } } },
      保存後: { rev: 1, state: 'todo', title: 'ログイン失敗時のエラー画面' },
    });
  });
});

describe('タスクの状態を変えたら、親の PBI の状態とスプリントを書き戻す', () => {
  it('TASK-STATE-API-7 最後の実タスクを完了にすると、親の PBI を完了に書き戻す', async () => {
    // why: DevOps の画面や AI が見る PBI の状態を、タスクとずらさないため(データ設計書の「PBI の状態」)
    const data = mockData();
    await 他の人が完了にする(data, 133);
    await 状態を変える(data, 134, { rev: 1, state: 'done' });
    expect(await PBI(data, 121)).toEqual({
      rev: 2,
      state: 'done',
      title: 'SAMLでログインできる',
      iterationPath: 'スクラムアプリ\\スプリント 12',
    });
  });

  it('TASK-STATE-API-8 親の PBI の状態とスプリントが変わらなければ、書き戻さない', async () => {
    // why: 値が同じ書き込みで、DevOps の履歴と呼び出しを増やさないため
    const data = mockData();
    await 状態を変える(data, 134, { rev: 1, state: 'inProgress' });
    expect(await PBI(data, 121)).toEqual({
      rev: 1,
      state: 'committed',
      title: 'SAMLでログインできる',
      iterationPath: 'スクラムアプリ\\スプリント 12',
    });
  });

  it('TASK-STATE-API-9 書き戻しが競合したら、読み直して 1 回だけ当て直す', async () => {
    // why: 他の人が PBI の別の項目を変えていても、その変更を消さずに状態だけを書き戻すため(ADR-0009)
    const data = mockData();
    await 他の人が完了にする(data, 133);
    const { wrapped, saves } = 割り込む(data, 1);
    const res = await 状態を変える(wrapped, 134, { rev: 1, state: 'done' });
    expect({ 結果: (res.body as { kind: string }).kind, PBI: await PBI(data, 121), 保存の回数: saves.count }).toEqual({
      結果: 'saved',
      PBI: { rev: 3, state: 'done', title: '他の人が変えた題名 1', iterationPath: 'スクラムアプリ\\スプリント 12' },
      保存の回数: 2,
    });
  });

  it('TASK-STATE-API-10 書き戻しの競合が続いたら、あきらめてタスクの保存の結果を返す', async () => {
    // why: タスクは保存できたので、画面でカードを戻させないため。PBI は次にタスクを動かしたときに計算し直される(計画 task-state の D4)
    const data = mockData();
    await 他の人が完了にする(data, 133);
    const { wrapped, saves } = 割り込む(data, 2);
    const res = await 状態を変える(wrapped, 134, { rev: 1, state: 'done' });
    expect({ res, PBI: await PBI(data, 121), 保存の回数: saves.count }).toEqual({
      res: { status: 200, body: { kind: 'saved', task: { id: 134, rev: 2, state: 'done' } } },
      PBI: { rev: 3, state: 'committed', title: '他の人が変えた題名 2', iterationPath: 'スクラムアプリ\\スプリント 12' },
      保存の回数: 2,
    });
  });

  it('TASK-STATE-API-11 書き戻しで DevOps の呼び出しに失敗しても、タスクの保存の結果を返す', async () => {
    // why: タスクは保存できたので、画面でカードを戻させないため(計画 task-state の D4)
    const data = mockData();
    const 読めない: DataSource = {
      ...data,
      pbis: {
        ...data.pbis,
        get: async () => {
          throw new DataSourceError('unavailable', '届かない');
        },
      },
    };
    expect(await 状態を変える(読めない, 134, { rev: 1, state: 'done' })).toEqual({
      status: 200,
      body: { kind: 'saved', task: { id: 134, rev: 2, state: 'done' } },
    });
  });

  it('TASK-STATE-API-12 取り下げた PBI には書き戻さない', async () => {
    // why: 取り下げは人が決めた状態なので、タスクを動かしても戻さないため
    const data = mockData();
    await data.pbis.save(must(await data.pbis.get(121)).remove());
    await 他の人が完了にする(data, 133);
    await 状態を変える(data, 134, { rev: 1, state: 'done' });
    expect(await PBI(data, 121)).toEqual({
      rev: 2,
      state: 'removed',
      title: 'SAMLでログインできる',
      iterationPath: 'スクラムアプリ\\スプリント 12',
    });
  });

  it('TASK-STATE-API-13 チームタスクの状態を変えても、どの PBI にも書き戻さない', async () => {
    // why: 親の無いタスクは、どの PBI の状態にも関係しないため
    const { wrapped, saves } = 割り込む(mockData(), 0);
    const res = await 状態を変える(wrapped, 142, { rev: 1, state: 'done' });
    expect({ res, 保存の回数: saves.count }).toEqual({
      res: { status: 200, body: { kind: 'saved', task: { id: 142, rev: 2, state: 'done' } } },
      保存の回数: 0,
    });
  });

  it('TASK-STATE-API-14 書き戻しが競合し、他の人が先に同じ値を書き戻していたら、当て直さない', async () => {
    // why: 外の変更を取り込んだ何人もが同じ値を書き戻しに行くとき、2 人目以降は読み直して「もう正しい」で止め、呼び出しを増やさないため(docs/design/sync.md)
    const data = mockData();
    await 他の人が完了にする(data, 133);
    const { wrapped, saves } = 割り込む(data, 1, async () => {
      await data.pbis.save(must(await data.pbis.get(121)).applyComputed({ state: 'done', iterationPath: 'スクラムアプリ\\スプリント 12' }));
    });
    await 状態を変える(wrapped, 134, { rev: 1, state: 'done' });
    expect({ PBI: await PBI(data, 121), 保存の回数: saves.count }).toEqual({
      PBI: { rev: 2, state: 'done', title: 'SAMLでログインできる', iterationPath: 'スクラムアプリ\\スプリント 12' },
      保存の回数: 1,
    });
  });

  it('TASK-STATE-API-15 書き戻しが競合したら、子タスクも読み直して計算し直す', async () => {
    // why: 競合の原因は、多くの場合ほかの人が別のタスクを動かしたことなので、古い子タスクで計算した値を当て直さないため
    const data = mockData();
    await 他の人が完了にする(data, 133);
    const { wrapped, saves } = 割り込む(data, 1, async () => {
      // 他の人が #133 を進行中に戻し、PBI の題名も変えた
      await data.tasks.save(must(await data.tasks.get(133)).changeState('inProgress'));
      await data.pbis.save(must(await data.pbis.get(121)).rename('他の人が変えた題名'));
    });
    await 状態を変える(wrapped, 134, { rev: 1, state: 'done' });
    expect({ PBI: await PBI(data, 121), 保存の回数: saves.count }).toEqual({
      PBI: { rev: 2, state: 'committed', title: '他の人が変えた題名', iterationPath: 'スクラムアプリ\\スプリント 12' },
      保存の回数: 1,
    });
  });

  it('TASK-STATE-API-16 親の PBI のスプリントが古ければ、状態と一緒にスプリントも書き戻し、他の項目は変えない', async () => {
    // why: DevOps の画面で PBI のスプリントが変えられていても、タスクを動かしたときにタスクから決めた値に戻すため。題名や説明は送らない(ADR-0009)
    const data = mockData();
    await data.pbis.save(must(await data.pbis.get(122)).applyComputed({ state: 'committed', iterationPath: 'スクラムアプリ' }));
    await 状態を変える(data, 136, { rev: 1, state: 'inProgress' });
    const pbi = must(await data.pbis.get(122));
    expect({ rev: pbi.rev, ...pbi.fields }).toEqual({
      rev: 3,
      title: '案件一覧を表示できる',
      state: 'committed',
      iterationPath: 'スクラムアプリ\\スプリント 12',
      description: '顧客デモでは、ログイン直後にこの一覧を見せる。\n営業担当が自分の案件をすぐ探せるようにしたい。',
      acceptanceCriteria:
        '・ログイン後、自分が見られる案件だけが一覧に出る\n・50件を超えるときはページで切り替えられる\n・一覧はバックログの優先順に並ぶ',
    });
  });
});

describe('タスクの状態を変える API は状態だけを受け取る', () => {
  it('TASK-STATE-API-17 状態のほかに担当などを送っても、状態だけを変える', async () => {
    // why: 状態を変える API で、他人への割り当てのような許していない変更を受け付けないため(ADR-0011)
    const data = mockData();
    await 状態を変える(data, 134, { rev: 1, state: 'inProgress', assignedTo: { id: 'dev2', displayName: 'dev2' }, title: '書き換え' });
    const task = must(await data.tasks.get(134));
    expect({ state: task.fields.state, assignedTo: task.fields.assignedTo, title: task.fields.title }).toEqual({
      state: 'inProgress',
      assignedTo: null,
      title: 'ログイン失敗時のエラー画面',
    });
  });
});
