import type { SprintNotes } from '../../src/api/sprint-notes';
import type { SprintBoard, TaskCard, TaskState } from '../../src/api/sprint-board';

/**
 * スプリント画面の API の応答(GET /api/sprint-board)。画面イメージのスプリント 12 に、全部完了した PBI #120 を足した 1 組のデータ。
 * 件数と割合は、サーバーが計算したものとして書く(画面は計算し直さない)。
 */
const dev1 = { id: 'dev1', displayName: 'dev1' };
const dev2 = { id: 'dev2', displayName: 'dev2' };

/** rev は画面がサーバーに送り返すだけの値。送り返したことが分かるよう、タスクごとに違う値にする */
const card = (
  id: number,
  title: string,
  state: TaskState,
  assignee: typeof dev1 | null,
  isDecompose = false,
  readiness: TaskCard['readiness'] = null,
): TaskCard => ({
  id,
  rev: id - 130,
  title,
  state,
  assignee,
  isDecompose,
  readiness,
});
/** 着手可能(依存の先が全部終わった未着手のタスク)と、依存待ち(終わっていない依存の先の番号)。サーバーが決める(計画 task-dependency) */
const ready: TaskCard['readiness'] = { kind: 'ready' };
const waiting = (...on: number[]): TaskCard['readiness'] => ({ kind: 'waiting', on });
const columnsOf = (tasks: TaskCard[]) => ({
  todo: tasks.filter((t) => t.state === 'todo'),
  inProgress: tasks.filter((t) => t.state === 'inProgress'),
  done: tasks.filter((t) => t.state === 'done'),
});
const countOf = (tasks: TaskCard[]) => {
  const doneCount = tasks.filter((t) => t.state === 'done').length;
  return { doneCount, totalCount: tasks.length, doneRatio: tasks.length === 0 ? 0 : doneCount / tasks.length };
};
const lane = (id: number, title: string | null, tasks: TaskCard[]) => ({
  pbi: { id, title },
  tasks,
  columns: columnsOf(tasks),
  ...countOf(tasks),
});

const lane121 = [
  card(131, 'IdPの設定値を環境変数に移す', 'done', dev1),
  card(132, '/auth/login のリダイレクトを実装', 'done', dev1),
  card(133, 'ACSでアサーションを検証する', 'inProgress', dev1),
  card(134, 'ログイン失敗時のエラー画面', 'todo', null, false, ready),
];
const lane122 = [
  card(135, '一覧APIをWIQLで実装', 'inProgress', dev2),
  card(136, '一覧画面のテーブル', 'todo', null, false, waiting(135)),
  card(137, '並べ替えAPIの呼び出し', 'todo', null, false, waiting(136)),
];
const lane123 = [card(138, 'タスク分解', 'todo', null, true)];
const teamTasks = [
  card(140, 'CIのNode.jsを更新', 'done', dev2),
  card(141, 'PIM申請の手順をWikiに書く', 'inProgress', dev1),
  card(142, '依存ライブラリの脆弱性対応', 'todo', null, false, ready),
];

/** スプリント 12 の朝会アジェンダ・NextAction・議事録(画面イメージと同じ。今日は 11/27) */
export const sprintNotes = (change: Partial<SprintNotes> = {}): SprintNotes => ({
  goal: 'ログインから案件一覧の表示までを、顧客デモで動かして見せられる状態にする',
  agenda: ['ACSでのアサーション検証で詰まっている点(dev1)', '#134 の担当決め', '顧客デモの日程確認'],
  agendaFrom: null,
  nextActions: [
    { text: 'PRは半日以内に誰かがレビューする', done: true },
    { text: '朝会は15分で終える', done: false },
    { text: 'テスト環境の作り直し手順を書く', done: false },
  ],
  minutes: [
    { date: '2026-11-26', text: '・デモの環境は dev2 が用意する' },
    { date: '2026-11-27', text: '・ACSの署名検証はライブラリ側の設定漏れ。dev1が午前中に対応\n・#142 は次スプリントへ回す' },
  ],
  today: '2026-11-27',
  taskTitle: 'スプリント 12 のメモ',
  ...change,
});

export const sprintBoard = (change: Partial<Extract<SprintBoard, { kind: 'found' }>> = {}): SprintBoard => ({
  kind: 'found',
  sprint: { id: 's12', name: 'スプリント 12', startDate: '2026-11-25', finishDate: '2026-12-08', businessDays: { elapsed: 3, total: 10 } },
  notes: sprintNotes(),
  progress: {
    planned: { done: 5, total: 11, doneRatio: 5 / 11, totalRatio: 1 },
    unplanned: { done: 1, total: 3, doneRatio: 1 / 11, totalRatio: 3 / 11 },
    todayRatio: 0.3,
  },
  people: [dev1, dev2],
  lanes: [
    lane(121, 'SAMLでログインできる', lane121),
    lane(122, '案件一覧を表示できる', lane122),
    lane(123, 'デモ用のサンプルデータを用意する', lane123),
  ],
  teamLane: { tasks: teamTasks, columns: columnsOf(teamTasks), ...countOf(teamTasks) },
  completedPbis: [{ id: 120, title: '開発環境を用意する', doneCount: 3, totalCount: 3 }],
  previous: { id: 's11' },
  next: { id: 's13' },
  isCurrent: true,
  planNext: { id: 's13', name: 'スプリント 13' },
  close: { closed: false, canClose: true },
  // DevOps のタスクボードの URL(サーバーが組み立てる。計画 devops-links)
  devOpsUrl: 'https://dev.azure.com/my-org/project/_sprints/taskboard/team/project/s12',
  ...change,
});
