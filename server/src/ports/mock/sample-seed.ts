import { SPRINT_NOTES_TAG } from '../../domain/sprint-notes/sprint-notes.js';
import type { DataSourceSeed } from '../seed.js';
import type { Person, TaskFields } from '../types.js';

const ROOT = 'スクラムアプリ';
const sprintPath = (n: number) => `${ROOT}\\スプリント ${n}`;
/** スプリントの ID。DevOps の Iteration の ID と同じく GUID の形にする(計画 sprint-board の D14) */
export const sprintId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const dev1: Person = { id: 'dev1', displayName: 'dev1' };
const dev2: Person = { id: 'dev2', displayName: 'dev2' };

const task = (id: number, title: string, fields: Partial<TaskFields> & Pick<TaskFields, 'iterationPath' | 'parentId'>) => ({
  id,
  title,
  state: 'todo' as const,
  assignedTo: null,
  description: '',
  predecessorIds: [],
  tags: [],
  ...fields,
});

/**
 * モック版のサンプルデータ。画面イメージの中身(題名、メンバー)を参考にした、1 つの整合したデータ。
 * スプリント 12 が必ず today を含むよう、日付は today から決める(計画の Q7)。today は YYYY-MM-DD。
 */
export function sampleSeed(today: string): DataSourceSeed {
  const start12 = latestWednesdayOnOrBefore(today);
  const sprint = (n: number) => {
    const start = addDays(start12, (n - 12) * 14);
    return { id: sprintId(n), name: `スプリント ${n}`, path: sprintPath(n), startDate: start, finishDate: addDays(start, 13) };
  };
  const s11 = sprintPath(11);
  const s12 = sprintPath(12);

  return {
    me: dev1,
    members: [dev1, dev2],
    rootPath: ROOT,
    sprints: [sprint(11), sprint(12), sprint(13)],
    workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
    teamDaysOff: [],
    // Epic → Feature → PBI の階層(ADR-0020)。線表の画面イメージ(#103)を参考にした 1 組。配列の順番がバックログの順番(計画 epic-feature-read)
    epics: [
      { id: 90, title: '申請フォーム', state: 'done' },
      { id: 100, title: '案件管理アプリ', state: 'inProgress' },
      // 別のチームの Epic。依存の先の Feature(#305)の親として読む
      { id: 300, title: '共通基盤', state: 'inProgress', inTeamScope: false },
    ],
    features: [
      { id: 110, title: 'ログイン', state: 'inProgress', epicId: 100, predecessorIds: [] },
      { id: 114, title: '案件データの取り込み', state: 'new', epicId: 100, predecessorIds: [] },
      // Story(#122)は進行中だが、Feature の状態は人が付けるので新規のまま
      { id: 111, title: '案件一覧', state: 'new', epicId: 100, predecessorIds: [110, 114] },
      { id: 113, title: '監査', state: 'new', epicId: 100, predecessorIds: [110, 305] },
      { id: 112, title: '案件詳細', state: 'new', epicId: 100, predecessorIds: [111] },
      { id: 108, title: '通知', state: 'new', epicId: 100, predecessorIds: [111] },
      { id: 106, title: '帳票の出力', state: 'removed', epicId: 100, predecessorIds: [] },
      { id: 109, title: '開発環境', state: 'done', epicId: 100, predecessorIds: [] },
      { id: 91, title: '申請の入力', state: 'done', epicId: 90, predecessorIds: [] },
      { id: 305, title: '監査ログの保存先を用意する', state: 'new', epicId: 300, predecessorIds: [], inTeamScope: false },
    ],
    // 配列の順番がバックログの順番。#123 は Feature の無い PBI
    pbis: [
      {
        id: 121,
        featureId: 110,
        title: 'SAMLでログインできる',
        state: 'committed',
        iterationPath: s12,
        description: '',
        acceptanceCriteria: '',
      },
      {
        id: 122,
        featureId: 111,
        title: '案件一覧を表示できる',
        state: 'committed',
        iterationPath: s12,
        description: '顧客デモでは、ログイン直後にこの一覧を見せる。\n営業担当が自分の案件をすぐ探せるようにしたい。',
        acceptanceCriteria:
          '・ログイン後、自分が見られる案件だけが一覧に出る\n・50件を超えるときはページで切り替えられる\n・一覧はバックログの優先順に並ぶ',
      },
      { id: 120, featureId: 109, title: '開発環境を用意する', state: 'done', iterationPath: s12, description: '', acceptanceCriteria: '' },
      { id: 123, title: 'デモ用のサンプルデータを用意する', state: 'new', iterationPath: s12, description: '', acceptanceCriteria: '' },
      {
        id: 126,
        featureId: 111,
        title: '担当者で案件を絞り込む',
        state: 'new',
        iterationPath: ROOT,
        description: '',
        acceptanceCriteria: '',
      },
      {
        id: 124,
        featureId: 112,
        title: '案件の詳細画面',
        state: 'approved',
        iterationPath: ROOT,
        // DevOps の画面で書いた形の HTML(計画 html-field-view)
        description:
          '<div>案件の<b>詳細</b>を 1 画面で見られるようにする。</div><div>参考: <a href="https://learn.microsoft.com/azure/devops/boards/">Azure Boards のドキュメント</a></div>',
        acceptanceCriteria: '<ul><li>案件名・顧客・担当が出る</li><li>編集履歴が新しい順に出る</li></ul>',
      },
      {
        id: 125,
        featureId: 111,
        title: '案件一覧をCSVで書き出す',
        state: 'approved',
        iterationPath: ROOT,
        description: '',
        acceptanceCriteria: '',
      },
      { id: 127, featureId: 110, title: 'ログアウトできる', state: 'new', iterationPath: ROOT, description: '', acceptanceCriteria: '' },
      { id: 128, featureId: 113, title: '操作ログを記録する', state: 'new', iterationPath: ROOT, description: '', acceptanceCriteria: '' },
      {
        id: 119,
        featureId: 109,
        title: 'プロジェクトの雛形を作る',
        state: 'done',
        iterationPath: s11,
        description: '',
        acceptanceCriteria: '',
      },
    ],
    tasks: [
      // スプリントのタスクが全部完了した PBI(カンバンでは「完了した PBI」に畳む)
      task(115, '開発用のDevOps組織を作る', { parentId: 120, iterationPath: s12, state: 'done', assignedTo: dev2 }),
      task(116, 'ローカルの起動手順を書く', { parentId: 120, iterationPath: s12, state: 'done', assignedTo: dev1 }),
      task(117, 'テスト用のデータを入れる', { parentId: 120, iterationPath: s12, state: 'done', assignedTo: dev2 }),
      task(131, 'IdPの設定値を環境変数に移す', { parentId: 121, iterationPath: s12, state: 'done', assignedTo: dev1 }),
      task(132, '/auth/login のリダイレクトを実装', { parentId: 121, iterationPath: s12, state: 'done', assignedTo: dev1 }),
      task(133, 'ACSでアサーションを検証する', {
        parentId: 121,
        iterationPath: s12,
        state: 'inProgress',
        assignedTo: dev1,
        predecessorIds: [132],
        description: '署名検証はライブラリの設定で有効化する。\n証明書はKey Vaultから読む。',
      }),
      task(134, 'ログイン失敗時のエラー画面', { parentId: 121, iterationPath: s12 }),
      task(135, '一覧APIをWIQLで実装', { parentId: 122, iterationPath: s12, state: 'inProgress', assignedTo: dev2 }),
      task(136, '一覧画面のテーブル', { parentId: 122, iterationPath: s12, predecessorIds: [135] }),
      task(137, '並べ替えAPIの呼び出し', { parentId: 122, iterationPath: s12, predecessorIds: [136] }),
      task(138, 'タスク分解', { parentId: 123, iterationPath: s12, tags: ['app-decompose'] }),
      task(150, '詳細APIを作る', { parentId: 124, iterationPath: ROOT }),
      task(151, '詳細画面のレイアウト', { parentId: 124, iterationPath: ROOT }),
      task(152, '編集履歴の表示', { parentId: 124, iterationPath: ROOT }),
      task(160, 'CSV生成APIを作る', { parentId: 125, iterationPath: ROOT }),
      task(161, 'Excel向けの文字コード対応', { parentId: 125, iterationPath: ROOT }),
      task(118, 'リポジトリと CI を用意する', { parentId: 119, iterationPath: s11, state: 'done', assignedTo: dev2 }),
      // チームタスク(親なし。スプリントに入っているもの)
      task(140, 'CIのNode.jsを更新', { parentId: null, iterationPath: s12, state: 'done', assignedTo: dev2 }),
      task(141, 'PIM申請の手順をWikiに書く', { parentId: null, iterationPath: s12, state: 'inProgress', assignedTo: dev1 }),
      task(142, '依存ライブラリの脆弱性対応', { parentId: null, iterationPath: s12 }),
      // チームタスク(親なし。スプリント未設定のもの)
      task(170, 'READMEのセットアップ手順を直す', { parentId: null, iterationPath: ROOT }),
      task(171, '開発用の証明書を更新する', { parentId: null, iterationPath: ROOT }),
      task(172, 'Lintのルールを見直す', { parentId: null, iterationPath: ROOT }),
      // メモ用のタスク(ADR-0024)。アプリのほかの読み取りには出ない
      task(180, 'スプリント 11 のメモ', {
        parentId: null,
        iterationPath: s11,
        state: 'done',
        tags: [SPRINT_NOTES_TAG],
        description: [
          '<h2>ゴール</h2><div>リポジトリと CI を整え、毎日デプロイできる状態にする</div>',
          '<h2>朝会アジェンダ</h2><ul><li>顧客デモの日程確認</li></ul>',
          '<h2>NextAction</h2><ul><li>[x] PRは半日以内に誰かがレビューする</li></ul>',
          '<h2>議事録</h2>',
        ].join(''),
      }),
      task(181, 'スプリント 12 のメモ', {
        parentId: null,
        iterationPath: s12,
        tags: [SPRINT_NOTES_TAG],
        description: [
          '<h2>ゴール</h2><div>ログインから案件一覧の表示までを、顧客デモで動かして見せられる状態にする</div>',
          '<h2>朝会アジェンダ</h2><ul><li>ACSでのアサーション検証で詰まっている点(dev1)</li><li>#134 の担当決め</li><li>顧客デモの日程確認</li></ul>',
          '<h2>NextAction</h2><ul><li>[x] PRは半日以内に誰かがレビューする</li><li>[ ] 朝会は15分で終える</li><li>[ ] テスト環境の作り直し手順を書く</li></ul>',
          '<h2>議事録</h2>',
          // スプリントの初日(今日と違えば)と今日の議事録
          start12 === today ? '' : `<h3>${start12}</h3><div>・スプリントプランニングの続き。#124 は次スプリントへ</div>`,
          `<h3>${today}</h3><div>・ACSの署名検証はライブラリ側の設定漏れ。dev1が午前中に対応</div><div>・#142 は次スプリントへ回す</div>`,
        ].join(''),
      }),
    ],
  };
}

/** today 以前の直近の水曜日(today が水曜なら today) */
function latestWednesdayOnOrBefore(today: string): string {
  const WEDNESDAY = 3;
  const day = new Date(`${today}T00:00:00Z`).getUTCDay();
  return addDays(today, -((day - WEDNESDAY + 7) % 7));
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
