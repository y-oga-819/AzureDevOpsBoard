import { describe, expect, it } from 'vitest';
import { must } from '../support/must.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed } from '../../src/ports/mock/sample-seed.js';
import { createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { sampleConnectionSeed, sampleSettings } from '../../src/ports/mock/sample-connection-seed.js';

describe('モック版のサンプルデータは、渡した今日を含むスプリントを持つ', () => {
  it.each([
    { id: 'MOCK-DATA-1 今日が金曜なら、その週の水曜に始まる', 今日: '2026-11-27', 開始日: '2026-11-25', 終了日: '2026-12-08' },
    { id: 'MOCK-DATA-2 今日が水曜なら、今日に始まる', 今日: '2026-12-09', 開始日: '2026-12-09', 終了日: '2026-12-22' },
    { id: 'MOCK-DATA-3 今日が火曜なら、6 日前の水曜に始まる', 今日: '2026-12-08', 開始日: '2026-12-02', 終了日: '2026-12-15' },
  ])('$id', ({ 今日, 開始日, 終了日 }) => {
    // why: 日付を固定すると、日が経つと今日を含むスプリントが無くなり、開発中にスプリント画面が空になるため(計画の Q7)
    const スプリント12 = sampleSeed(今日).sprints.find((s) => s.name === 'スプリント 12');
    expect({ 開始日: スプリント12?.startDate, 終了日: スプリント12?.finishDate }).toEqual({ 開始日, 終了日 });
  });
});

describe('モック版はインスタンスごとにデータを持つ', () => {
  it('MOCK-DATA-4 別に作ったモック版どうしは、保存した変更が混ざらない', async () => {
    // why: テストどうしや、開発中の再起動の前後で、変更が残って結果が変わらないようにするため
    const seed = sampleSeed('2026-11-27');
    const now = () => new Date('2026-11-27T01:00:00.000Z');
    const a = createMockDataSource({ seed, now });
    const b = createMockDataSource({ seed, now });
    const id = must(seed.tasks[0]).id;
    await a.tasks.save(must(await a.tasks.get(id)).rename('a で変えた題名'));
    expect(must(await b.tasks.get(id)).fields.title).toBe(must(seed.tasks[0]).title);
  });
});

describe('モック版は取り下げたタスクを読み取りに返さない', () => {
  it('MOCK-DATA-5 取り下げたタスクは、スプリントのタスク、バックログ、PBI の子タスク、タスク詳細のどれにも返さない', async () => {
    // why: DevOps 版の読み取りは取り下げたタスクを除く(ポートの約束)。モック版も同じにしないと、取り下げたタスクが画面に残り、PBI の状態の計算も変わるため(計画 task-parking)
    const seed = sampleSeed('2026-11-27');
    const data = createMockDataSource({ seed, now: () => new Date('2026-11-27T01:00:00.000Z') });
    await data.tasks.save(must(await data.tasks.get(137)).remove());
    await data.tasks.save(must(await data.tasks.get(160)).remove());
    await data.tasks.save(must(await data.tasks.get(172)).remove());
    const スプリント12 = await data.query.listSprintWorkItems('スクラムアプリ\\スプリント 12');
    const バックログ = await data.query.listBacklog();
    const ids = (tasks: { id: number }[]) => tasks.map((t) => t.id);
    expect({
      スプリント12に137: ids(スプリント12.tasks).includes(137),
      バックログの子に160: ids(バックログ.tasks).includes(160),
      チームタスクに172: ids(バックログ.teamTasks).includes(172),
      '#122の子タスク': ids(await data.query.listChildTasks(122)),
      '#172の詳細': await data.query.getTask(172),
    }).toEqual({
      スプリント12に137: false,
      バックログの子に160: false,
      チームタスクに172: false,
      '#122の子タスク': [135, 136],
      '#172の詳細': null,
    });
  });
});

describe('モック版のサンプルデータの Epic と Feature', () => {
  it('MOCK-DATA-6 サンプルデータの PBI の親の Feature、Feature の親の Epic と依存の先は、どれもサンプルデータの中にある', () => {
    // why: 番号の書き間違いで親や依存の先が無いと、線表の画面をモック版で作るときに、画面の不具合とデータの誤りを見分けられないため(計画 epic-feature-read)
    // サンプルデータ全体の参照を確かめるテストなので、期待値を書き写さず、参照の欠けを集めて空であることを見る(書き写すとサンプルデータと二重になるため)
    const seed = sampleSeed('2026-11-27');
    const featureIds = new Set((seed.features ?? []).map((f) => f.id));
    const epicIds = new Set((seed.epics ?? []).map((e) => e.id));
    const 無い = [
      ...seed.pbis.flatMap((p) => (p.featureId == null || featureIds.has(p.featureId) ? [] : [`PBI ${p.id} の親 ${p.featureId}`])),
      ...(seed.features ?? []).flatMap((f) => [
        ...(f.epicId === null || epicIds.has(f.epicId) ? [] : [`Feature ${f.id} の親 ${f.epicId}`]),
        ...f.predecessorIds.filter((id) => !featureIds.has(id)).map((id) => `Feature ${f.id} の依存の先 ${id}`),
      ]),
    ];
    expect({ 無い, Featureがある: featureIds.size > 0 }).toEqual({ 無い: [], Featureがある: true });
  });
});

describe('モック版の接続設定の Epic の候補', () => {
  it('MOCK-DATA-7 モック版の接続設定の Epic の候補は、サンプルデータのチームの範囲の Epic と同じ', async () => {
    // why: モック版で接続設定の Epic を選んだときに、バックログの絞り込みがサンプルデータの Epic と食い違わないようにするため(計画 epic-select)
    const data = createMockDataSource({ seed: sampleSeed('2026-11-27'), now: () => new Date('2026-11-27T01:00:00.000Z') });
    const { epics } = await data.query.listEpicsAndFeatures();
    const connection = createMockConnection(sampleConnectionSeed(new Date('2026-11-27T01:00:00.000Z')));
    const { organization, project, team } = sampleSettings;
    const 候補 = await connection.listEpics({ organization, projectId: project.id, teamId: team.id });
    expect(候補).toEqual({
      kind: 'found',
      epics: epics.filter((e) => e.inTeamScope).map((e) => ({ id: e.id, name: e.title, state: e.state })),
    });
  });
});
