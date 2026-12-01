import type { Backlog, BacklogRow, BacklogTask, Plan, TeamTask } from '../../src/api/backlog';

/**
 * バックログの API の応答(GET /api/backlog)。モック版のサンプルデータ(今日はスプリント 12 の中)と同じ 1 組のデータ。
 * 状態、件数、バッジ、計画するスプリントかは、サーバーが決めたものとして書く(画面は計算し直さない)。
 */
const s12 = { name: 'スプリント 12', isPlanning: true };
const s11 = { name: 'スプリント 11', isPlanning: false };
const badge12 = { label: '12', ...s12 };
/** 計画するスプリント(スプリント 12)の id。足す先として送り返すだけで、画面には出さない */
export const S12_ID = 's12';
const 計画するスプリントへ = { id: S12_ID, name: 'スプリント 12' };
const t = (id: number, title: string, state: BacklogTask['state'], sprint: BacklogTask['sprint'] = null): BacklogTask => ({
  id,
  title,
  state,
  sprint,
});
const row = (
  rank: number,
  id: number,
  title: string,
  state: BacklogRow['state'],
  tasks: BacklogTask[],
  sprints: BacklogRow['sprints'] = [],
  text: Pick<BacklogRow, 'description' | 'acceptanceCriteria'> = { description: '', acceptanceCriteria: '' },
): BacklogRow => ({
  // 足す先は、計画するスプリントのバッジがあればそのスプリント、無ければ未設定(サーバーが決める)
  newTaskSprint: sprints.some((b) => b.isPlanning) ? 計画するスプリントへ : null,
  id,
  title,
  rank,
  ...text,
  state,
  doneCount: tasks.filter((x) => x.state === 'done').length,
  totalCount: tasks.length,
  sprints,
  tasks,
  // 計画のペインへ落としたときに入るもの(サーバーが決める): 未完了でスプリント未設定のタスクの件数と、タスクが無ければタスク分解を作る
  toPlan: { tasks: tasks.filter((x) => x.state !== 'done' && x.sprint === null).length, decompose: tasks.length === 0 },
  // DevOps の作業項目の URL(サーバーが組み立てる。計画 devops-links)
  devOpsUrl: `https://dev.azure.com/my-org/project/_workitems/edit/${id}`,
});

export const backlogRows = (): BacklogRow[] => [
  row(
    1,
    122,
    '案件一覧を表示できる',
    'committed',
    [t(135, '一覧APIをWIQLで実装', 'done', s11), t(136, '一覧画面のテーブル', 'todo', s12), t(137, '並べ替えAPIの呼び出し', 'todo', s12)],
    [{ label: '11', ...s11 }, badge12],
    {
      description: '顧客デモでは、ログイン直後にこの一覧を見せる。\n営業担当が自分の案件をすぐ探せるようにしたい。',
      acceptanceCriteria: '・ログイン後、自分が見られる案件だけが一覧に出る\n・一覧はバックログの優先順に並ぶ',
    },
  ),
  row(2, 126, '担当者で案件を絞り込む', 'new', [t(138, 'タスク分解', 'todo', s12)], [badge12]),
  row(3, 124, '案件の詳細画面', 'approved', [t(150, '詳細APIを作る', 'todo'), t(151, '詳細画面のレイアウト', 'inProgress')]),
  row(4, 127, 'ログアウトできる', 'new', []),
];

/** チームタスク(親の PBI が無い、未完了のタスク)。#141 は計画するスプリントに入っている */
export const teamTasks = (): TeamTask[] => [
  { id: 141, title: 'PIM申請の手順をWikiに書く', sprint: s12 },
  { id: 170, title: 'READMEのセットアップ手順を直す', sprint: null },
  { id: 171, title: '開発用の証明書を更新する', sprint: null },
  { id: 172, title: 'Lintのルールを見直す', sprint: null },
];

/** 次のスプリント(スプリント 13)の id。計画のペインで選ぶ */
export const S13_ID = 's13';

/**
 * 計画のペイン(既定はスプリント 12)。一覧と同じ 1 組のデータ: #122 は完了の #135 がスプリント 11、#136 と #137 がスプリント 12。
 * #126 はタスク分解がスプリント 12。#124 はスプリントにタスクが無いのでカードに出ない
 */
export const plan = (): Plan => ({
  sprints: [
    { id: S12_ID, name: 'スプリント 12', startDate: '2026-11-25', finishDate: '2026-12-08', timing: 'current' },
    { id: S13_ID, name: 'スプリント 13', startDate: '2026-12-09', finishDate: '2026-12-22', timing: 'next' },
  ],
  selected: { id: S12_ID, name: 'スプリント 12' },
  goal: 'ログインから案件一覧の表示までを、顧客デモで動かして見せられる状態にする',
  cards: [
    {
      pbi: { id: 122, title: '案件一覧を表示できる' },
      doneCount: 1,
      decomposeOnly: false,
      tasks: [
        { id: 136, title: '一覧画面のテーブル', planned: true, locked: null, isDecompose: false },
        { id: 137, title: '並べ替えAPIの呼び出し', planned: true, locked: null, isDecompose: false },
      ],
    },
    {
      pbi: { id: 126, title: '担当者で案件を絞り込む' },
      doneCount: 0,
      decomposeOnly: true,
      tasks: [{ id: 138, title: 'タスク分解', planned: true, locked: null, isDecompose: true }],
    },
  ],
  teamTasks: [{ id: 141, title: 'PIM申請の手順をWikiに書く', planned: true, locked: '進行中', isDecompose: false }],
  previous: null,
});

export const backlog = (
  pbis: BacklogRow[] = backlogRows(),
  team: TeamTask[] = teamTasks(),
  planView: Plan = plan(),
  epic: { id: number; name: string } | null = null,
): Backlog => ({
  kind: 'found',
  pbis,
  teamTasks: team,
  plan: planView,
  epic,
});
