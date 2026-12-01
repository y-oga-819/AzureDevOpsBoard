import { describe, expect, it } from 'vitest';
import { epicChoices, storiesInEpic } from '../../src/domain/backlog/epic-filter.js';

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
