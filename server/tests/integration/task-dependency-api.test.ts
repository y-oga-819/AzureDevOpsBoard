import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/domain/connection/settings.js';
import { createApp } from '../../src/http/app.js';
import type { DataSource } from '../../src/ports/data-source.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed } from '../../src/ports/mock/sample-seed.js';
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

async function 呼ぶ(data: DataSource, method: string, path: string, body?: unknown, settings?: ConnectionSettings | null) {
  const init = body === undefined ? { method, headers } : { method, headers, body: JSON.stringify(body) };
  const res = await アプリ(data, settings).request(path, init);
  return { status: res.status, body: (await res.json()) as unknown };
}
const 足す = (data: DataSource, id: number | string, body: unknown, settings?: ConnectionSettings | null) =>
  呼ぶ(data, 'POST', `/api/tasks/${id}/predecessors`, body, settings);
const 外す = (data: DataSource, id: number | string, predecessorId: number | string, settings?: ConnectionSettings | null) =>
  呼ぶ(data, 'DELETE', `/api/tasks/${id}/predecessors/${predecessorId}`, undefined, settings);
const 候補 = (data: DataSource, id: number | string, settings?: ConnectionSettings | null) =>
  呼ぶ(data, 'GET', `/api/tasks/${id}/predecessor-choices`, undefined, settings);
const 依存 = async (data: DataSource, id: number) => {
  const task = must(await data.tasks.get(id));
  return { rev: task.rev, 依存の先: task.fields.predecessorIds };
};
/** 番号のタスクの依存の先を、集約を使って直接書き換える(DevOps の画面で変えた場合の代わり) */
const 依存を書く = async (data: DataSource, id: number, predecessorIds: number[]) => {
  const task = must(await data.tasks.get(id));
  let next = task;
  for (const p of predecessorIds) next = next.dependOn(p);
  must(await data.tasks.save(next));
};

describe('タスク詳細の依存するタスク', () => {
  it('TASK-DEPENDENCY-API-1 タスク詳細は依存するタスクを番号・題名・状態で返し、読めないものは題名と状態を空で返す', async () => {
    // why: 依存の先がどこまで進んだかを、タスク詳細を開いたまま確かめられるようにするため。消されたタスクへの依存も、外せるように出す(計画 task-dependency の Q2)
    const data = mockData();
    await 依存を書く(data, 133, [9999]);
    const { body } = await 呼ぶ(data, 'GET', '/api/tasks/133');
    expect((body as { task: { predecessors: unknown } }).task.predecessors).toEqual([
      { id: 132, title: '/auth/login のリダイレクトを実装', state: 'done' },
      { id: 9999, title: null, state: null },
    ]);
  });

  it('TASK-DEPENDENCY-API-2 依存を足すと保存して依存するタスクを返し、もう足してあれば保存しない', async () => {
    // why: 「このタスクは #135 が終わってから」をその場で記録するため。同じ操作を 2 回送っても(二重押し、別のタブ)依存が重ならないようにするため
    const data = mockData();
    const 一回目 = await 足す(data, 134, { predecessorId: 135 });
    const 二回目 = await 足す(data, 134, { predecessorId: 135 });
    const 保存した = {
      status: 200,
      body: { kind: 'saved', task: { id: 134, rev: 2, predecessors: [{ id: 135, title: '一覧APIをWIQLで実装', state: 'inProgress' }] } },
    };
    expect({ 一回目, 二回目, タスク: await 依存(data, 134) }).toEqual({
      一回目: 保存した,
      二回目: 保存した,
      タスク: { rev: 2, 依存の先: [135] },
    });
  });

  it('TASK-DEPENDENCY-API-3 依存を外すと保存し、もう無ければ保存しない', async () => {
    // why: 思い違いで足した依存や、もう要らない依存を外せるようにするため。他の人が先に外していても失敗にしない(計画 task-dependency の D2)
    const data = mockData();
    const 一回目 = await 外す(data, 133, 132);
    const 二回目 = await 外す(data, 133, 132);
    const 保存した = { status: 200, body: { kind: 'saved', task: { id: 133, rev: 2, predecessors: [] } } };
    expect({ 一回目, 二回目, タスク: await 依存(data, 133) }).toEqual({
      一回目: 保存した,
      二回目: 保存した,
      タスク: { rev: 2, 依存の先: [] },
    });
  });

  it('TASK-DEPENDENCY-API-4 自分や、たどると自分に戻るタスクを足そうとすると、何も保存せずに循環を返す', async () => {
    // why: 互いに待ち合うタスクはどれも着手可能にならないため(計画 task-dependency の D3)。サンプルデータでは #137 → #136 → #135 と待つ
    const data = mockData();
    const 自分 = await 足す(data, 133, { predecessorId: 133 });
    const 間接 = await 足す(data, 135, { predecessorId: 137 });
    expect({ 自分, 間接, タスク: [await 依存(data, 133), await 依存(data, 135)] }).toEqual({
      自分: { status: 200, body: { kind: 'cycle' } },
      間接: { status: 200, body: { kind: 'cycle' } },
      タスク: [
        { rev: 1, 依存の先: [132] },
        { rev: 1, 依存の先: [] },
      ],
    });
  });

  it('TASK-DEPENDENCY-API-5 無いか取り下げたタスクを足そうとすると、何も保存せずに見つからないを返す', async () => {
    // why: 候補を読んだ後に消されたり取り下げられたりしたタスクを、黙って依存の先にしないため
    const data = mockData();
    must(await data.tasks.save(must(await data.tasks.get(170)).remove()));
    const 無い = await 足す(data, 134, { predecessorId: 9999 });
    const 取り下げた = await 足す(data, 134, { predecessorId: 170 });
    expect({ 無い, 取り下げた, タスク: await 依存(data, 134) }).toEqual({
      無い: { status: 200, body: { kind: 'predecessorNotFound' } },
      取り下げた: { status: 200, body: { kind: 'predecessorNotFound' } },
      タスク: { rev: 1, 依存の先: [] },
    });
  });

  it('TASK-DEPENDENCY-API-6 候補は同じスプリントと同じストーリーの完了していないタスクで、自分と依存済みとタスク分解と循環になるものを除き、同じストーリーのものを先に返す', async () => {
    // why: 依存の先は同じスプリントか同じストーリーのタスクがほとんどで、全部のタスクから選ぶと選びきれないため(計画 task-dependency の Q3)。終わったタスクを待つ意味は無く、選んでも足せないタスクは出さないため
    const data = mockData();
    const 題名 = (ids: number[]) => ids.map((id) => ({ id, title: must(sampleSeed(TODAY).tasks.find((t) => t.id === id)).title }));
    const [待つ側, 待たれる側, スプリント未設定] = await Promise.all([候補(data, 137), 候補(data, 135), 候補(data, 150)]);
    expect({ 待つ側, 待たれる側, スプリント未設定 }).toEqual({
      // #137 は #136 を待つので #136 を除き、同じストーリーの #135 を先に出す
      待つ側: { status: 200, body: { kind: 'found', tasks: 題名([135, 133, 134, 141, 142]) } },
      // #136 と #137 は #135 を(間接に)待つので、足すと循環になる
      待たれる側: { status: 200, body: { kind: 'found', tasks: 題名([133, 134, 141, 142]) } },
      スプリント未設定: { status: 200, body: { kind: 'found', tasks: 題名([151, 152]) } },
    });
  });

  it('TASK-DEPENDENCY-API-7 タスクが無いか取り下げてあれば見つからない、接続設定が無ければ未設定を返す', async () => {
    // why: DevOps で消されたタスクの詳細から依存を変えようとしたとき、無いと知らせるため。取り下げたタスクを詳細から書き換えないため(計画 task-parking)
    const data = mockData();
    must(await data.tasks.save(must(await data.tasks.get(170)).remove()));
    expect({
      無い: [await 足す(data, 9999, { predecessorId: 135 }), await 外す(data, 9999, 135), await 候補(data, 9999)],
      取り下げた: [await 足す(data, 170, { predecessorId: 135 }), await 外す(data, 170, 135), await 候補(data, 170)],
      未設定: [await 足す(data, 134, { predecessorId: 135 }, null), await 外す(data, 134, 135, null), await 候補(data, 134, null)],
    }).toEqual({
      無い: Array(3).fill({ status: 200, body: { kind: 'notFound' } }),
      取り下げた: Array(3).fill({ status: 200, body: { kind: 'notFound' } }),
      未設定: Array(3).fill({ status: 200, body: { kind: 'notConfigured' } }),
    });
  });

  it('TASK-DEPENDENCY-API-8 番号が正の数字でなければ、何もせずに 400 を返す', async () => {
    // why: 画面以外から壊れた値を送られても、DevOps に送らずに断るため(docs/design/security.md)
    const data = mockData();
    const 断った = { status: 400, body: { error: 'invalidRequest' } };
    expect({
      タスクの番号: [await 足す(data, 'abc', { predecessorId: 135 }), await 外す(data, 'abc', 135), await 候補(data, 'abc')],
      依存の先の番号: [
        await 足す(data, 134, { predecessorId: '135' }),
        await 足す(data, 134, { predecessorId: 0 }),
        await 足す(data, 134, {}),
        await 外す(data, 134, 'abc'),
      ],
      タスク: await 依存(data, 134),
    }).toEqual({
      タスクの番号: Array(3).fill(断った),
      依存の先の番号: Array(4).fill(断った),
      タスク: { rev: 1, 依存の先: [] },
    });
  });

  it('TASK-DEPENDENCY-API-9 DevOps 版でも依存を足し外しでき、読み直したタスク詳細に出る', async () => {
    // why: 本番の DevOps でも、デイリーで気づいた「このタスクは #135 が終わってから」をその場で記録し、要らなくなったら外せるようにするため(#143)
    const { 呼ぶ: 送る, close } = await startDevOpsApp({
      port: PORT,
      staticRoot,
      today: TODAY,
      now: () => new Date('2026-11-27T01:00:00.000Z'),
      data: sampleSeed(TODAY),
    });
    try {
      const 足した = await 送る('POST', '/api/tasks/134/predecessors', { predecessorId: 135 });
      const 外した = await 送る('DELETE', '/api/tasks/133/predecessors/132');
      const 依存の先 = async (id: number) =>
        ((await 送る('GET', `/api/tasks/${id}`)).body as { task: { predecessors: { id: number }[] } }).task.predecessors.map((p) => p.id);
      expect({
        足した: [足した.status, 足した.body.kind],
        外した: [外した.status, 外した.body.kind],
        '134': await 依存の先(134),
        '133': await 依存の先(133),
      }).toEqual({ 足した: [200, 'saved'], 外した: [200, 'saved'], '134': [135], '133': [] });
    } finally {
      await close();
    }
  });
});
