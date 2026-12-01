import { describe, expect, it } from 'vitest';
import {
  chooseApp,
  featureTimeline,
  looseStories,
  storiesAsInBacklog,
  type TimelineFeature,
} from '../../src/domain/timeline/feature-timeline.js';
import type { EpicDto, FeatureDto, PbiDto, PbiState, PortfolioState, SprintDto, TaskDto } from '../../src/ports/types.js';

const アプリ = 100;
const 別のアプリ = 300;

const epic = (id: number, title: string, state: PortfolioState = 'inProgress', inTeamScope = true): EpicDto => ({
  id,
  title,
  state,
  inTeamScope,
});
const feature = (id: number, 先: number[] = [], 追加: Partial<FeatureDto> = {}): FeatureDto => ({
  id,
  title: `Feature ${id}`,
  state: 'new',
  epicId: アプリ,
  predecessorIds: 先,
  inTeamScope: true,
  ...追加,
});
const 完了した = (id: number, 先: number[] = []) => feature(id, 先, { state: 'done' });
const story = (id: number, featureId: number | null, state: PbiState = 'new', iterationPath = 'P'): PbiDto => ({
  id,
  rev: 1,
  changedAt: '2026-11-27T00:00:00.000Z',
  featureId,
  title: `Story ${id}`,
  state,
  iterationPath,
  description: '',
  acceptanceCriteria: '',
});
const sprint = (n: number): SprintDto => ({
  id: `s${n}`,
  name: `スプリント ${n}`,
  path: `P\\スプリント ${n}`,
  startDate: null,
  finishDate: null,
});
const スプリント一覧 = [sprint(11), sprint(12), sprint(13)];
const タスク = (id: number, parentId: number, iterationPath: string, state: TaskDto['state'] = 'todo'): TaskDto => ({
  id,
  rev: 1,
  changedAt: '2026-11-27T00:00:00.000Z',
  title: `タスク ${id}`,
  state,
  assignedTo: null,
  description: '',
  iterationPath,
  parentId,
  predecessorIds: [],
  tags: [],
});

const アプリ一覧 = [epic(アプリ, '案件管理アプリ'), epic(別のアプリ, '共通基盤', 'inProgress', false)];

const 線表 = (features: FeatureDto[], stories: PbiDto[] = []) =>
  featureTimeline({ epics: アプリ一覧, features, selected: アプリ, stories, sprints: スプリント一覧 });
const 列 = (features: FeatureDto[], stories: PbiDto[] = []) =>
  Object.fromEntries(線表(features, stories).features.map((f) => [f.id, f.column]));
const 件数 = (features: FeatureDto[]) => Object.fromEntries(線表(features).features.map((f) => [f.id, f.afterCount]));
const 一件 = (features: TimelineFeature[], id: number) => {
  const found = features.find((f) => f.id === id);
  if (found === undefined) throw new Error(`Feature ${id} がありません`);
  return found;
};

describe('線表は Feature を依存の順に列へ並べる', () => {
  it('TIMELINE-1 未完了の先の Feature が無い Feature は 1 列目に並ぶ', () => {
    // why: 先に終わるべきものが無ければ、いつでも取りかかれるので一番左に置く
    expect(列([feature(1), feature(2)])).toEqual({ 1: 1, 2: 1 });
  });

  it('TIMELINE-2 先の Feature のうち一番後ろの列の次の列に並ぶ', () => {
    // why: 先の Feature が全部終わってから進むものなので、一番遅い先の Feature の後ろに置く
    expect(列([feature(1), feature(2, [1]), feature(3, [1, 2])])).toEqual({ 1: 1, 2: 2, 3: 3 });
  });

  it('TIMELINE-3 完了した Feature は完了の列に置き、それを通っては列も件数もたどらない', () => {
    // why: 完了した Feature の後ろは、もう前の Feature を待っていないので、鎖はそこで切れる
    const result = 線表([feature(1), 完了した(2, [1]), feature(3, [2])]);

    expect(result.features.map((f) => [f.id, f.column, f.done, f.afterCount])).toEqual([
      [1, 1, false, 0],
      [2, 0, true, 0],
      [3, 1, false, 0],
    ]);
  });

  it.each([
    { id: 'TIMELINE-4 状態が完了なら Story に未完了があっても完了', 状態: 'done' as const, Story: [story(1, 10, 'committed')], 完了: true },
    {
      id: 'TIMELINE-5 状態が新規でも Story が全部完了なら完了',
      状態: 'new' as const,
      Story: [story(1, 10, 'done'), story(2, 10, 'done')],
      完了: true,
    },
    {
      id: 'TIMELINE-6 Story の一部が未完了なら未完了',
      状態: 'inProgress' as const,
      Story: [story(1, 10, 'done'), story(2, 10, 'new')],
      完了: false,
    },
    { id: 'TIMELINE-7 Story が 0 件で状態が完了でなければ未完了', 状態: 'new' as const, Story: [], 完了: false },
  ])('$id', ({ 状態, Story, 完了 }) => {
    // why: Feature の状態は人が付ける値で、Story が全部終わっても新規のままのことがある。それではボトルネックが消えない
    const [result] = 線表([feature(10, [], { state: 状態 })], Story).features;

    expect(result?.done).toBe(完了);
  });

  it('TIMELINE-8 同じ列の中はバックログの順に並ぶ', () => {
    // why: 同じ列の中で迷ったら、PO が決めた優先順で見られるようにする
    expect(線表([feature(3), feature(1), feature(2)]).features.map((f) => f.id)).toEqual([3, 1, 2]);
  });
});

describe('後に続く Feature の件数からボトルネックを決める', () => {
  it('TIMELINE-9 後に続く未完了の Feature を間接も合わせて重ねずに数える', () => {
    // why: 遅れると待たせる Feature の数で、ボトルネックかを話せるようにする。ひし形で同じ Feature を 2 回数えない
    expect(件数([feature(1), feature(2, [1]), feature(3, [1]), feature(4, [2, 3])])).toEqual({ 1: 3, 2: 1, 3: 1, 4: 0 });
  });

  it('TIMELINE-10 後に続く件数がいちばん多い未完了の Feature をボトルネックにし、同じ数なら全部', () => {
    // why: 「ここを早めに設計しよう」と話す相手を 1 つに絞れないときは、同じ重さのものを全部見せる
    const result = 線表([feature(1), feature(2), feature(3, [1]), feature(4, [1]), feature(5, [2]), feature(6, [2])]);

    expect(result.features.filter((f) => f.isBottleneck).map((f) => f.id)).toEqual([1, 2]);
    expect(result.dependency).toBe('bottleneck');
  });

  it('TIMELINE-11 依存はあっても後に続く件数が 1 件以下なら、ボトルネックなしと返す', () => {
    // why: 1 件しか待たせない Feature まで目立たせると、どれもボトルネックに見えて話のきっかけにならない
    const result = 線表([feature(1), feature(2, [1])]);

    expect(result.features.some((f) => f.isBottleneck)).toBe(false);
    expect(result.dependency).toBe('noBottleneck');
  });

  it('TIMELINE-12 同じアプリの Feature どうしの依存が 1 本も無いときは、依存が無いと返す', () => {
    // why: 依存が張られていないのか、張られていてボトルネックが無いのかで、話すことが違う
    expect(線表([feature(1), feature(2)]).dependency).toBe('none');
  });
});

describe('線表に並べない依存の先', () => {
  it('TIMELINE-13 別のアプリの Feature への依存は列に数えず、未完了のものだけをアプリの名前と一緒に返す', () => {
    // why: 別のチームの Feature を自分のアプリの列に混ぜると、ボトルネックの件数が別のチームの事情で変わる。待っていることは書いておく
    const 別のアプリの未完了 = feature(305, [], { epicId: 別のアプリ, inTeamScope: false, title: '監査ログの保存先を用意する' });
    const 別のアプリの完了 = feature(306, [], { epicId: 別のアプリ, inTeamScope: false, state: 'done' });
    const アプリの無い = feature(307, [], { epicId: null, inTeamScope: false, title: '共通の部品' });

    const result = 線表([feature(1, [305, 306, 307]), 別のアプリの未完了, 別のアプリの完了, アプリの無い]);

    expect(result.features.map((f) => f.id)).toEqual([1]);
    expect(一件(result.features, 1)).toMatchObject({
      column: 1,
      predecessorIds: [],
      external: [
        { id: 305, title: '監査ログの保存先を用意する', appTitle: '共通基盤' },
        { id: 307, title: '共通の部品', appTitle: null },
      ],
    });
  });

  it('TIMELINE-14 一覧に無い Feature への依存は無視する', () => {
    // why: 取り下げた Feature へのリンクは DevOps に残ることがあるが、もう待つものは無い
    const result = 線表([feature(1, [999])]);

    expect(一件(result.features, 1)).toMatchObject({ column: 1, predecessorIds: [], external: [] });
    expect(result.dependency).toBe('none');
  });

  it('TIMELINE-15 選んだアプリの Feature は、チームの範囲の外でも列に置く', () => {
    // why: 同じアプリの中の依存なら、別のチームの Feature でも矢印でつないだ方が、何を待っているかが分かる
    const result = 線表([feature(1, [], { inTeamScope: false }), feature(2, [1])]);

    expect(result.features.map((f) => [f.id, f.column, f.predecessorIds])).toEqual([
      [1, 1, []],
      [2, 2, [1]],
    ]);
  });
});

describe('依存の循環', () => {
  it('TIMELINE-16 循環している Feature は循環の外の列の最後の次の列に置き、循環ごとに番号を返す', () => {
    // why: DevOps では循環したリンクを張れてしまう。1 本の誤りで画面全部を使えなくせず、どこが循環しているかを知らせる
    const A = 1;
    const B = 2;
    const C = 3;
    const D = 4;
    const E = 5;
    const result = 線表([feature(A, [B, C]), feature(B, [A]), feature(C), feature(D, [A]), feature(E, [E])]);

    expect(result.features.map((f) => [f.id, f.column, f.afterCount])).toEqual([
      [A, 2, 2],
      [B, 2, 2],
      [C, 1, 3],
      [D, 1, 0],
      [E, 1, 0],
    ]);
    expect(result.cycles).toEqual([[A, B], [E]]);
  });
});

describe('Feature のカードの Story', () => {
  it('TIMELINE-17 Story の件数と一覧を、状態とスプリントのバッジ付きでバックログの順に返す', () => {
    // why: どの Feature が進んでいて、どこで止まっているかを、Story の進み具合で話せるようにする
    const stories = [
      story(21, 10, 'new'),
      story(22, 10, 'approved', 'P\\スプリント 13'),
      story(23, 10, 'committed', 'P\\スプリント 12'),
      story(24, 10, 'done', 'P\\スプリント 11'),
      story(25, 99, 'new'),
    ];

    const [result] = 線表([feature(10)], stories).features;

    expect(result?.storyCounts).toEqual({ total: 4, done: 1, inProgress: 1 });
    expect(result?.stories).toEqual([
      { id: 21, title: 'Story 21', state: 'new', sprint: null },
      { id: 22, title: 'Story 22', state: 'approved', sprint: { label: '13', name: 'スプリント 13' } },
      { id: 23, title: 'Story 23', state: 'committed', sprint: { label: '12', name: 'スプリント 12' } },
      { id: 24, title: 'Story 24', state: 'done', sprint: { label: '11', name: 'スプリント 11' } },
    ]);
  });

  it('TIMELINE-18 Feature の無い Story は、親が無いか一覧に無い親を持つ未完了の Story', () => {
    // why: どの Feature にも入っていない Story は、どのアプリの線表にも出ないので、表の下にまとめて見せる
    const features = [feature(10), feature(20, [], { epicId: null })];
    const backlog = [story(1, null), story(2, 999), story(3, 20), story(4, 10)];

    expect(looseStories({ pbis: backlog, tasks: [] }, features, スプリント一覧).map((s) => s.id)).toEqual([1, 2]);
  });

  it('TIMELINE-27 バックログにある Story の状態とスプリントは子タスクから計算し、バックログに無い Story は自身の値を使う', () => {
    // why: DevOps 版は Story の未着手を読まないので、自身の値のままだと線表に未着手が出ず、子タスクから計算するバックログ画面と食い違う
    // 自身のスプリントは計算した値と違うものにして、計算した値を使っていることを見分ける
    const 未着手になる = story(1, 10, 'new', 'P\\スプリント 12');
    const 進行中になる = story(2, 10, 'new', 'P');
    const バックログに無い = story(3, 10, 'done', 'P\\スプリント 11');
    const backlog = {
      pbis: [未着手になる, 進行中になる],
      tasks: [タスク(41, 1, 'P'), タスク(42, 2, 'P\\スプリント 12'), タスク(43, 2, 'P')],
    };

    const stories = storiesAsInBacklog([未着手になる, 進行中になる, バックログに無い], backlog, スプリント一覧);
    const [result] = 線表([feature(10)], stories).features;

    expect(result?.stories.map((s) => [s.id, s.state, s.sprint?.label ?? null])).toEqual([
      [1, 'approved', null],
      [2, 'committed', '12'],
      [3, 'done', '11'],
    ]);
  });

  it('TIMELINE-28 子タスクが全部完了した Story だけの Feature は、Story 自身が完了でなくても完了になり、そこで鎖が切れる', () => {
    // why: バックログ画面で完了と出る Story の Feature を、線表で未完了のまま数えると、ボトルネックが画面どうしで食い違う
    const 終わった = story(1, 10, 'committed', 'P\\スプリント 12');
    const backlog = { pbis: [終わった], tasks: [タスク(41, 1, 'P\\スプリント 12', 'done')] };

    const result = 線表([feature(10), feature(20, [10]), feature(30, [20])], storiesAsInBacklog([終わった], backlog, スプリント一覧));

    expect(result.features.map((f) => [f.id, f.done, f.column, f.afterCount])).toEqual([
      [10, true, 0, 0],
      [20, false, 1, 1],
      [30, false, 2, 0],
    ]);
  });

  it('TIMELINE-29 Feature の無い Story は、子タスクが全部完了なら完了として表の下に残す', () => {
    // why: バックログ画面はこの Story を完了として一覧に残すので、線表の表の下からも消さない
    const backlog = { pbis: [story(1, null, 'committed', 'P\\スプリント 12')], tasks: [タスク(41, 1, 'P\\スプリント 12', 'done')] };

    expect(looseStories(backlog, [], スプリント一覧).map((s) => [s.id, s.state, s.sprint?.label ?? null])).toEqual([[1, 'done', '12']]);
  });
});

describe('線表で見るアプリ(Epic)を選ぶ', () => {
  const 完了したアプリ = epic(90, '申請フォーム', 'done');
  const 進行中のアプリ = epic(100, '案件管理アプリ');
  const 次のアプリ = epic(110, '在庫アプリ', 'new');
  const 範囲の外のアプリ = epic(300, '共通基盤', 'inProgress', false);
  const アプリの無いFeature = feature(50, [], { epicId: null });

  it.each([
    { id: 'TIMELINE-19 指定が候補にあれば完了したアプリでもそれを選ぶ', 指定: '90', アプリ: [完了したアプリ, 進行中のアプリ], 期待: 90 },
    {
      id: 'TIMELINE-20 指定が無ければ未完了のアプリのうちバックログの順で最初',
      指定: null,
      アプリ: [完了したアプリ, 進行中のアプリ, 次のアプリ],
      期待: 100,
    },
    {
      id: 'TIMELINE-21 指定が候補に無ければ未完了のアプリの最初',
      指定: '300',
      アプリ: [完了したアプリ, 進行中のアプリ, 範囲の外のアプリ],
      期待: 100,
    },
    { id: 'TIMELINE-22 数字でない指定は無いのと同じ', 指定: 'abc', アプリ: [完了したアプリ, 進行中のアプリ], 期待: 100 },
    { id: 'TIMELINE-23 全部完了なら候補の最初', 指定: null, アプリ: [完了したアプリ, epic(91, '受付アプリ', 'done')], 期待: 90 },
    { id: 'TIMELINE-24 候補が 0 件なら選ばない', 指定: null, アプリ: [範囲の外のアプリ], 期待: null },
  ])('$id', ({ 指定, アプリ, 期待 }) => {
    // why: 開いたときは今進めているアプリを見たい。開き直しても見ていたアプリのままにする(#102 で設定の Epic を既定にする)
    expect(chooseApp(アプリ, [], 指定).selected).toBe(期待);
  });

  it('TIMELINE-25 アプリの無い Feature を指定すると、それを選ぶ', () => {
    // why: 親のアプリが無い Feature も、どこかの線表で見られるようにする
    expect(chooseApp([進行中のアプリ], [アプリの無いFeature], 'none').selected).toBe('none');
  });

  it('TIMELINE-26 アプリの候補はチームの範囲のものだけで、完了したものも含み、アプリの無い Feature があれば最後に足す', () => {
    // why: 別のチームのアプリは依存の先として読んだだけで、線表で選ぶものではない。終わったアプリも振り返りで見られるようにする
    const 範囲の外のアプリのFeature = feature(60, [], { epicId: 300, inTeamScope: false });

    const result = chooseApp([完了したアプリ, 進行中のアプリ, 範囲の外のアプリ], [アプリの無いFeature, 範囲の外のアプリのFeature], null);

    expect(result.options).toEqual([
      { id: 90, title: '申請フォーム', done: true },
      { id: 100, title: '案件管理アプリ', done: false },
      { id: 'none', title: null, done: false },
    ]);
  });
});
