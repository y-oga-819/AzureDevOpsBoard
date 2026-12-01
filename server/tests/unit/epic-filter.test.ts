import { describe, expect, it } from 'vitest';
import { epicChoices, featureChoices, storiesInEpic } from '../../src/domain/backlog/epic-filter.js';

// 案件管理アプリ(#100)と、次に始める請求管理アプリ(#140)。#99 は Epic の無い Feature
const features = [
  { id: 110, epicId: 100 },
  { id: 111, epicId: 100 },
  { id: 141, epicId: 140 },
  { id: 99, epicId: null },
];
const story = (id: number, featureId: number | null) => ({ id, featureId });
const ids = (stories: readonly { id: number }[]) => stories.map((s) => s.id);

describe('Epic で一覧のストーリーを絞る', () => {
  it('EPIC-FILTER-1 Epic を選ばなければ、ストーリーを全部残す', () => {
    // why: Epic を選ばない(すべて)ことも許し、そのときは今までどおりチームのストーリーを全部出すため(ADR-0020)
    const stories = [story(121, 110), story(142, 141), story(123, null), story(150, 99)];
    expect(ids(storiesInEpic(stories, features, null))).toEqual([121, 142, 123, 150]);
  });

  it('EPIC-FILTER-2 Epic を選ぶと、その Epic の下の Feature のストーリーと、Feature の無いストーリー(読んだ一覧に無い Feature のものも)を、順を変えずに残す', () => {
    // why: Feature の無いストーリーは別の Epic の残りではなく、アプリで足したばかりのストーリーもここに入るので、絞っても消さないため(計画 epic-select の Q1)。
    // 親の Feature が取り下げられて読めないストーリーも、線表と同じく Feature の無いものとして扱う
    const stories = [story(123, null), story(122, 111), story(142, 141), story(130, 106), story(121, 110)];
    expect(ids(storiesInEpic(stories, features, 100))).toEqual([123, 122, 130, 121]);
  });

  it('EPIC-FILTER-3 別の Epic の Feature と、Epic の無い Feature のストーリーは残さない', () => {
    // why: 前の Epic の残りが、次の Epic のリファインメントや計画の一覧に混ざらないようにするため(ADR-0020)
    const stories = [story(142, 141), story(150, 99), story(121, 110)];
    expect(ids(storiesInEpic(stories, features, 140))).toEqual([142]);
  });
});

describe('接続設定で選べる Epic の候補', () => {
  it('EPIC-CHOICES-1 Epic の候補は、終わっていない Epic をバックログの順に返し、終わった Epic は返さない', () => {
    // why: バックログは未完了のストーリーしか出さないので、終わった Epic を選んでもほとんど何も出ず、候補が増えるだけになるため(計画 epic-select の Q4)
    const epics = [
      { id: 90, name: '申請フォーム', state: 'done' as const },
      { id: 100, name: '案件管理アプリ', state: 'inProgress' as const },
      { id: 140, name: '請求管理アプリ', state: 'new' as const },
    ];
    expect(epicChoices(epics)).toEqual([
      { id: 100, name: '案件管理アプリ' },
      { id: 140, name: '請求管理アプリ' },
    ]);
  });
});

describe('ストーリーを作るときの親の Feature の候補', () => {
  // 配列の順番がバックログの順番。#300 は別のチームの Epic(依存の先の親として読んだだけ)
  const epics = [
    { id: 140, title: '請求管理アプリ', state: 'new' as const, inTeamScope: true },
    { id: 100, title: '案件管理アプリ', state: 'inProgress' as const, inTeamScope: true },
    { id: 90, title: '申請フォーム', state: 'done' as const, inTeamScope: true },
    { id: 300, title: '共通基盤', state: 'inProgress' as const, inTeamScope: false },
  ];
  const feature = (id: number, title: string, epicId: number | null, state: 'new' | 'inProgress' | 'done' = 'new', inTeamScope = true) => ({
    id,
    title,
    state,
    epicId,
    predecessorIds: [],
    inTeamScope,
  });
  const 候補 = [
    feature(111, '案件一覧', 100),
    feature(99, 'Epic の無い機能', null),
    feature(141, '請求書の発行', 140, 'inProgress'),
    feature(110, 'ログイン', 100, 'inProgress'),
  ];

  it('FEATURE-CHOICES-1 Epic を選んでいなければ、チームの範囲の終わっていない Feature を Epic ごとにバックログの順でまとめ、Epic の無い Feature は最後にまとめる', () => {
    // why: 複数の Epic の Feature が混ざっても、どの Epic(アプリ)の Feature かを見分けて選べるようにするため(計画 story-feature-on-create の Q3)
    expect(featureChoices(epics, 候補, null)).toEqual([
      { epic: { id: 140, name: '請求管理アプリ' }, features: [{ id: 141, name: '請求書の発行' }] },
      {
        epic: { id: 100, name: '案件管理アプリ' },
        features: [
          { id: 111, name: '案件一覧' },
          { id: 110, name: 'ログイン' },
        ],
      },
      { epic: null, features: [{ id: 99, name: 'Epic の無い機能' }] },
    ]);
  });

  it('FEATURE-CHOICES-2 Epic を選ぶと、その Epic の Feature だけを返し、別の Epic と Epic の無い Feature は返さない', () => {
    // why: 別の Epic や Epic の無い Feature に付けると、作ったストーリーが Epic で絞った一覧から消えるため(ADR-0021、計画 story-feature-on-create の 3-2)
    expect(featureChoices(epics, 候補, 100)).toEqual([
      {
        epic: { id: 100, name: '案件管理アプリ' },
        features: [
          { id: 111, name: '案件一覧' },
          { id: 110, name: 'ログイン' },
        ],
      },
    ]);
  });

  it('FEATURE-CHOICES-3 終わった Feature と、チームの範囲の外の Feature は返さず、Feature の残らない Epic のまとまりも出さない', () => {
    // why: 終わった Feature はもうストーリーを足す先ではなく、範囲の外の Feature は別のチームのものなので、選べないようにするため(計画 story-feature-on-create の 3-2)
    const features = [
      feature(109, '開発環境', 100, 'done'),
      feature(91, '申請の入力', 90, 'new'),
      feature(305, '監査ログの保存先を用意する', 300, 'new', false),
      feature(112, '案件詳細', 100),
    ];
    expect(featureChoices(epics, features, null)).toEqual([
      { epic: { id: 100, name: '案件管理アプリ' }, features: [{ id: 112, name: '案件詳細' }] },
      { epic: { id: 90, name: '申請フォーム' }, features: [{ id: 91, name: '申請の入力' }] },
    ]);
  });
});
