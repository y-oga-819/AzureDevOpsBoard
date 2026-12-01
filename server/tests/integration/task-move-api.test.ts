import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createApp } from '../../src/http/app.js';
import type { DataSource } from '../../src/ports/data-source.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed, sprintId } from '../../src/ports/mock/sample-seed.js';
import { must } from '../support/must.js';
import { PROJECT, TEAM_A, connectionSeed } from '../support/connection-seed.js';
import { startDevOpsApp } from '../support/devops-app.js';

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

const mockData = () => createMockDataSource({ seed: sampleSeed(TODAY), now: () => new Date('2026-11-27T01:00:00.000Z') });

const アプリ = (data: DataSource, settings: ConnectionSettings | null = チームAの設定) =>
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

async function 送る(data: DataSource, path: string, body: unknown, settings: ConnectionSettings | null = チームAの設定) {
  const res = await アプリ(data, settings).request(path, { method: 'PATCH', headers, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as unknown };
}
const スプリントを変える = (data: DataSource, id: number | string, body: unknown, settings?: ConnectionSettings | null) =>
  送る(data, `/api/tasks/${id}/sprint`, body, settings);
const 親を変える = (data: DataSource, id: number | string, body: unknown, settings?: ConnectionSettings | null) =>
  送る(data, `/api/tasks/${id}/parent-story`, body, settings);

async function 候補を読む(data: DataSource, settings: ConnectionSettings | null = チームAの設定) {
  const res = await アプリ(data, settings).request('/api/tasks/choices', { headers });
  return { status: res.status, body: (await res.json()) as unknown };
}

const タスク = async (data: DataSource, id: number) => {
  const task = must(await data.tasks.get(id));
  return { rev: task.rev, スプリント: task.fields.iterationPath, 親: task.fields.parentId, タイトル: task.fields.title };
};
const ストーリーのスプリント = async (data: DataSource, id: number) => must(await data.pbis.get(id)).fields.iterationPath;

describe('タスク詳細でスプリントを変える API', () => {
  it('TASK-MOVE-API-1 スプリントを変えると、そのスプリントに入れ、親のストーリーのスプリントを計算し直して書き戻す', async () => {
    // why: スプリント中に「このタスクは次のスプリントでやる」と決めたとき、DevOps の画面に切り替えずに移し、ストーリーのスプリントもずれないようにするため(計画 task-move)
    const data = mockData();
    // #150 は #124 のタスクで、#124 のタスクはどれもスプリント未設定
    const result = await スプリントを変える(data, 150, { base: null, sprintId: sprintId(13) });
    expect({
      結果: result,
      タスクのスプリント: (await タスク(data, 150)).スプリント,
      ストーリーのスプリント: await ストーリーのスプリント(data, 124),
    }).toEqual({
      結果: { status: 200, body: { kind: 'saved', task: { id: 150, rev: 2, sprintId: sprintId(13), sprintName: 'スプリント 13' } } },
      タスクのスプリント: スプリント13,
      ストーリーのスプリント: スプリント13,
    });
  });

  it('TASK-MOVE-API-2 スプリントを未設定にすると、スプリント未設定にし、親のストーリーを書き戻す', async () => {
    // why: 今回のスプリントではやらないと決めたタスクを外し、ストーリーもスプリント未設定に戻すため
    const data = mockData();
    // #138 は #123 のただ 1 つのタスク
    const result = await スプリントを変える(data, 138, { base: sprintId(12), sprintId: null });
    expect({
      結果: result,
      タスクのスプリント: (await タスク(data, 138)).スプリント,
      ストーリーのスプリント: await ストーリーのスプリント(data, 123),
    }).toEqual({
      結果: { status: 200, body: { kind: 'saved', task: { id: 138, rev: 2, sprintId: null, sprintName: null } } },
      タスクのスプリント: ルート,
      ストーリーのスプリント: ルート,
    });
  });

  it('TASK-MOVE-API-3 先に他の人がスプリントを変えていたら、何も保存せずに今のスプリントを返す。別の項目だけが変わっていれば当てる', async () => {
    // why: 他の人がスプリントを決めたことを黙って上書きせず、関係の無い項目の変更では止めないため(ADR-0009)
    const data = mockData();
    await data.tasks.save(must(await data.tasks.get(150)).moveToIteration(スプリント12));
    const 競合 = await スプリントを変える(data, 150, { base: null, sprintId: sprintId(13) });
    const 競合のあと = (await タスク(data, 150)).スプリント;
    await data.tasks.save(must(await data.tasks.get(151)).rename('詳細画面の枠'));
    const 当てた = await スプリントを変える(data, 151, { base: null, sprintId: sprintId(13) });
    expect({ 競合, 競合のあと, 当てた: 当てた.body, 当てたあと: await タスク(data, 151) }).toEqual({
      競合: { status: 200, body: { kind: 'conflict', latest: { sprintName: 'スプリント 12' } } },
      競合のあと: スプリント12,
      当てた: { kind: 'saved', task: { id: 151, rev: 3, sprintId: sprintId(13), sprintName: 'スプリント 13' } },
      当てたあと: { rev: 3, スプリント: スプリント13, 親: 124, タイトル: '詳細画面の枠' },
    });
  });

  it('TASK-MOVE-API-4 チームのスプリントに無いスプリントを選ぶと、何も保存せずにスプリントが見つからないを返す', async () => {
    // why: 受け取った値をそのまま Iteration Path にせず、チームのスプリントだけに入れるため(計画 sprint-navigation の D9)
    const data = mockData();
    expect({
      結果: await スプリントを変える(data, 150, { base: null, sprintId: 'no-such-sprint' }),
      タスク: await タスク(data, 150),
    }).toEqual({
      結果: { status: 200, body: { kind: 'sprintNotFound' } },
      タスク: { rev: 1, スプリント: ルート, 親: 124, タイトル: '詳細APIを作る' },
    });
  });
});

describe('タスク詳細で親を変える API', () => {
  it('TASK-MOVE-API-5 親を別のストーリーに変えると、前の親と新しい親の両方を書き戻す', async () => {
    // why: 別のストーリーの作業だったと分かったタスクを移し、両方のストーリーのスプリントと状態をタスクに合わせるため(計画 task-move)
    const data = mockData();
    // #138 はスプリント 12 にある #123 のただ 1 つのタスク。#127 はタスクが無くスプリント未設定
    const result = await 親を変える(data, 138, { base: 123, parentId: 127 });
    expect({
      結果: result,
      タスクの親: (await タスク(data, 138)).親,
      前の親: await ストーリーのスプリント(data, 123),
      新しい親: await ストーリーのスプリント(data, 127),
    }).toEqual({
      結果: { status: 200, body: { kind: 'saved', task: { id: 138, rev: 2, parent: { id: 127, title: 'ログアウトできる' } } } },
      タスクの親: 127,
      前の親: ルート,
      新しい親: スプリント12,
    });
  });

  it('TASK-MOVE-API-6 親をなしにすると、チームタスクになり、前の親を書き戻す', async () => {
    // why: ストーリーの作業ではなかったタスクを、チームタスクとして残すため
    const data = mockData();
    const result = await 親を変える(data, 138, { base: 123, parentId: null });
    expect({ 結果: result, タスクの親: (await タスク(data, 138)).親, 前の親: await ストーリーのスプリント(data, 123) }).toEqual({
      結果: { status: 200, body: { kind: 'saved', task: { id: 138, rev: 2, parent: null } } },
      タスクの親: null,
      前の親: ルート,
    });
  });

  it('TASK-MOVE-API-17 DevOps 版でも、親をなしにすると DevOps でチームタスクになり、前のストーリーを書き戻す', async () => {
    // why: 親を外す流れはモック版で作ったので、DevOps 版に切り替えても同じ流れで本物の DevOps の親のリンクを外すことを、API で確かめるため(計画 devops-task-detach)
    const now = new Date('2026-11-27T01:10:00.000Z');
    const { data, 呼ぶ, close } = await startDevOpsApp({ port: PORT, staticRoot, today: TODAY, now: () => now, data: sampleSeed(TODAY) });
    try {
      // #138 はスプリント 12 にある #123 のただ 1 つのタスク
      const res = await 呼ぶ('PATCH', '/api/tasks/138/parent-story', { base: 123, parentId: null });
      const { teamTasks } = await data.query.listBacklog();
      expect({
        結果: res.body,
        前の親の子タスク: (await data.query.listChildTasks(123)).map((t) => t.id),
        チームタスク: teamTasks.some((t) => t.id === 138),
        前の親のスプリント: must(await data.pbis.get(123)).fields.iterationPath,
      }).toEqual({
        結果: { kind: 'saved', task: { id: 138, rev: expect.any(Number), parent: null } },
        前の親の子タスク: [],
        チームタスク: true,
        前の親のスプリント: ルート,
      });
    } finally {
      await close();
    }
  });

  it('TASK-MOVE-API-7 先に他の人が親を変えていたら、何も保存せずに今の親を返す', async () => {
    // why: 他の人が決めた親を黙って上書きしないため
    const data = mockData();
    await data.tasks.save(must(await data.tasks.get(138)).attachTo(126));
    expect({ 結果: await 親を変える(data, 138, { base: 123, parentId: 127 }), タスクの親: (await タスク(data, 138)).親 }).toEqual({
      結果: { status: 200, body: { kind: 'conflict', latest: { parent: { id: 126, title: '担当者で案件を絞り込む' } } } },
      タスクの親: 126,
    });
  });

  it('TASK-MOVE-API-8 無い・完了・取り下げのストーリーを親にしようとすると、何も保存せずに親が見つからないを返す', async () => {
    // why: 完了のストーリーに未完了のタスクを足すと、ストーリーの状態が黙って戻るため(計画 task-parking と同じ)
    const data = mockData();
    await data.pbis.save(must(await data.pbis.get(128)).remove());
    const 結果 = {
      無い: (await 親を変える(data, 138, { base: 123, parentId: 9999 })).body,
      完了: (await 親を変える(data, 138, { base: 123, parentId: 120 })).body,
      取り下げ: (await 親を変える(data, 138, { base: 123, parentId: 128 })).body,
    };
    expect({ 結果, タスク: await タスク(data, 138) }).toEqual({
      結果: { 無い: { kind: 'parentNotFound' }, 完了: { kind: 'parentNotFound' }, 取り下げ: { kind: 'parentNotFound' } },
      タスク: { rev: 1, スプリント: スプリント12, 親: 123, タイトル: 'タスク分解' },
    });
  });
});

describe('タスク詳細の候補と、共通の失敗', () => {
  it('TASK-MOVE-API-9 候補は実施中とこれからのスプリントと、未完了のストーリーを優先順に返す', async () => {
    // why: 終わったスプリントへ入れてストーリーのスプリントが過去に戻ることを防ぎ、移す先のストーリーをバックログの順で探せるようにするため(計画 task-move の Q1、Q2)
    const { status, body } = await 候補を読む(mockData());
    const found = body as { kind: string; sprints: unknown[]; parents: { id: number }[] };
    expect({ status, kind: found.kind, sprints: found.sprints, parents: found.parents.map((p) => p.id) }).toEqual({
      status: 200,
      kind: 'found',
      sprints: [
        { id: sprintId(12), name: 'スプリント 12' },
        { id: sprintId(13), name: 'スプリント 13' },
      ],
      parents: [121, 122, 123, 126, 124, 125, 127, 128],
    });
  });

  it('TASK-MOVE-API-10 タスクが無いか取り下げてあれば見つからない、接続設定が無ければ未設定を返す', async () => {
    // why: 取り下げたタスクを詳細から黙って書き換えないため(計画 task-parking の D13)
    const data = mockData();
    await data.tasks.save(must(await data.tasks.get(170)).remove());
    expect({
      無いスプリント: (await スプリントを変える(data, 9999, { base: null, sprintId: null })).body,
      取り下げたスプリント: (await スプリントを変える(data, 170, { base: null, sprintId: sprintId(12) })).body,
      無い親: (await 親を変える(data, 9999, { base: null, parentId: 121 })).body,
      取り下げた親: (await 親を変える(data, 170, { base: null, parentId: 121 })).body,
      未設定スプリント: (await スプリントを変える(data, 150, { base: null, sprintId: null }, null)).body,
      未設定親: (await 親を変える(data, 150, { base: 124, parentId: null }, null)).body,
      未設定候補: (await 候補を読む(data, null)).body,
    }).toEqual({
      無いスプリント: { kind: 'notFound' },
      取り下げたスプリント: { kind: 'notFound' },
      無い親: { kind: 'notFound' },
      取り下げた親: { kind: 'notFound' },
      未設定スプリント: { kind: 'notConfigured' },
      未設定親: { kind: 'notConfigured' },
      未設定候補: { kind: 'notConfigured' },
    });
  });

  it.each([
    {
      id: 'TASK-MOVE-API-11 スプリントを変えるとき、タスクの番号が数字でなければ、何もせずに 400 を返す',
      パス: '/api/tasks/abc/sprint',
      本文: { base: null, sprintId: null },
    },
    {
      id: 'TASK-MOVE-API-12 スプリントを変えるとき、見たスプリントが無ければ、何もせずに 400 を返す',
      パス: '/api/tasks/150/sprint',
      本文: { sprintId: null },
    },
    {
      id: 'TASK-MOVE-API-13 スプリントを変えるとき、選んだスプリントが文字でも null でもなければ、何もせずに 400 を返す',
      パス: '/api/tasks/150/sprint',
      本文: { base: null, sprintId: 13 },
    },
    {
      id: 'TASK-MOVE-API-14 親を変えるとき、タスクの番号が数字でなければ、何もせずに 400 を返す',
      パス: '/api/tasks/abc/parent-story',
      本文: { base: null, parentId: 121 },
    },
    {
      id: 'TASK-MOVE-API-15 親を変えるとき、見た親が番号でも null でもなければ、何もせずに 400 を返す',
      パス: '/api/tasks/150/parent-story',
      本文: { base: '124', parentId: 121 },
    },
    {
      id: 'TASK-MOVE-API-16 親を変えるとき、選んだ親が正の番号でも null でもなければ、何もせずに 400 を返す',
      パス: '/api/tasks/150/parent-story',
      本文: { base: 124, parentId: 0 },
    },
  ])('$id', async ({ パス, 本文 }) => {
    // why: 画面以外から届いた形の違う値で、DevOps に書き込まないため(docs/design/security.md)
    const data = mockData();
    expect({ 結果: await 送る(data, パス, 本文), タスク: await タスク(data, 150) }).toEqual({
      結果: { status: 400, body: { error: 'invalidRequest' } },
      タスク: { rev: 1, スプリント: ルート, 親: 124, タイトル: '詳細APIを作る' },
    });
  });
});
