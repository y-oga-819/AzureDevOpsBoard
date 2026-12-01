import type { Timeline, TimelineFeature } from '../../src/api/timeline';

/** 線表の Feature。指定しない項目は、未完了で依存なし・Story なし */
export const feature = (id: number, title: string, rest: Partial<TimelineFeature> = {}): TimelineFeature => ({
  id,
  title,
  column: 1,
  done: false,
  predecessorIds: [],
  afterCount: 0,
  isBottleneck: false,
  external: [],
  stories: [],
  storyCounts: { total: 0, done: 0, inProgress: 0 },
  ...rest,
});

/** 線表の API の応答(サーバーのサンプルデータの案件管理アプリと同じ 1 組) */
export const timeline = (rest: Partial<Extract<Timeline, { kind: 'found' }>> = {}): Timeline => ({
  kind: 'found',
  epics: [
    { id: 90, title: '申請フォーム', done: true },
    { id: 100, title: '案件管理アプリ', done: false },
  ],
  selected: 100,
  features: [
    feature(110, 'ログイン', {
      afterCount: 4,
      isBottleneck: true,
      stories: [
        { id: 121, title: 'SAMLでログインできる', state: 'committed', sprint: { label: '12', name: 'スプリント 12' } },
        { id: 127, title: 'ログアウトできる', state: 'new', sprint: null },
      ],
      storyCounts: { total: 2, done: 0, inProgress: 1 },
    }),
    feature(114, '案件データの取り込み', { afterCount: 3 }),
    feature(111, '案件一覧', {
      column: 2,
      predecessorIds: [110, 114],
      afterCount: 2,
      stories: [
        { id: 122, title: '案件一覧を表示できる', state: 'committed', sprint: { label: '12', name: 'スプリント 12' } },
        { id: 126, title: '担当者で案件を絞り込む', state: 'new', sprint: null },
        { id: 125, title: '案件一覧をCSVで書き出す', state: 'approved', sprint: null },
      ],
      storyCounts: { total: 3, done: 0, inProgress: 1 },
    }),
    feature(113, '監査', {
      column: 2,
      predecessorIds: [110],
      external: [{ id: 305, title: '監査ログの保存先を用意する', appTitle: '共通基盤' }],
      stories: [{ id: 128, title: '操作ログを記録する', state: 'new', sprint: null }],
      storyCounts: { total: 1, done: 0, inProgress: 0 },
    }),
    feature(112, '案件詳細', {
      column: 3,
      predecessorIds: [111],
      stories: [{ id: 124, title: '案件の詳細画面', state: 'approved', sprint: null }],
      storyCounts: { total: 1, done: 0, inProgress: 0 },
    }),
    feature(108, '通知', { column: 3, predecessorIds: [111] }),
    feature(109, '開発環境', {
      column: 0,
      done: true,
      stories: [
        { id: 120, title: '開発環境を用意する', state: 'done', sprint: { label: '12', name: 'スプリント 12' } },
        { id: 119, title: 'プロジェクトの雛形を作る', state: 'done', sprint: { label: '11', name: 'スプリント 11' } },
      ],
      storyCounts: { total: 2, done: 2, inProgress: 0 },
    }),
  ],
  cycles: [],
  dependency: 'bottleneck',
  looseStories: [{ id: 123, title: 'デモ用のサンプルデータを用意する', state: 'new', sprint: { label: '12', name: 'スプリント 12' } }],
  ...rest,
});
