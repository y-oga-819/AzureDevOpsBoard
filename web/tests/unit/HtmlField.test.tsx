import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import type { BacklogRow } from '../../src/api/backlog';
import { backlog, backlogRows } from '../support/backlog';
import { signedInRoutes, stubApi, type Route } from '../support/fake-api';
import { sprintBoard } from '../support/sprint-board';
import { 準備, 詳細, 詳細を開く, 読み終わる, 開く as スプリント画面を開く } from '../support/task-detail';

/** DevOps の画面で書いた形の説明と完了条件 */
const 説明 = '<div>顧客デモで<b>最初に</b>見せる。</div><div>営業担当が探せるように</div>';
const 完了条件 = '<ul><li>自分の案件だけ出る</li></ul>';
/** #122 の説明と完了条件を、DevOps の画面で書いた形にした一覧 */
const HTMLの一覧 = (): BacklogRow[] =>
  backlogRows().map((r) => (r.id === 122 ? { ...r, description: 説明, acceptanceCriteria: 完了条件 } : r));

/** バックログ画面を開く。routes で API の応答を足す・差し替える */
const 開く = (rows: BacklogRow[] = HTMLの一覧(), routes: Record<string, Route> = {}) => {
  stubApi({
    ...signedInRoutes(),
    'GET /api/sprint-board': { status: 200, body: sprintBoard() },
    'GET /api/backlog': { status: 200, body: backlog(rows) },
    ...routes,
  });
  window.history.pushState({}, '', '/backlog');
  render(<App />);
};
const ペイン = () => screen.getByRole('tabpanel', { name: '詳細' });
/** 一覧の PBI のタイトルを押して、詳細を開く */
const 選ぶ = async (name: string) => {
  await screen.findByRole('list', { name: 'ストーリーの一覧' });
  fireEvent.click(within(screen.getByRole('listitem', { name })).getByRole('button', { name }));
  return ペイン();
};
const 表示 = (el: HTMLElement, name: string) => within(el).queryByRole('region', { name });
const 欄 = (el: HTMLElement, name: string) => within(el).queryByRole<HTMLTextAreaElement>('textbox', { name });
const 押す = (el: HTMLElement, name: string) => fireEvent.click(within(el).getByRole('button', { name }));
const 送った = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === 'PATCH')
    .map(([input, init]) => ({ path: String(input), body: JSON.parse(String(init?.body)) as unknown }));

describe('説明・完了条件・メモは、書式付きの表示と HTML の入力欄を切り替えられる', () => {
  it('HTML-VIEW-SCREEN-1 タグのある説明と完了条件は、開くと書式付きで出し、「編集」で HTML のまま入力欄に切り替える', async () => {
    // why: DevOps の画面で書いた説明をタグの間から拾わずに読めるようにするため。直すときは今までどおり HTML のまま直す(ADR-0018、ADR-0022)
    開く();
    const pane = await 選ぶ('#122 案件一覧を表示できる');
    const 開いたとき = {
      説明: 表示(pane, '説明(なぜ・誰のため)')?.innerHTML,
      完了条件: 表示(pane, '完了条件')?.innerHTML,
      説明の入力欄: 欄(pane, '説明(なぜ・誰のため)'),
    };
    押す(pane, '説明を編集');
    expect({
      開いたとき,
      編集: {
        入力欄: 欄(pane, '説明(なぜ・誰のため)')?.value,
        表示: 表示(pane, '説明(なぜ・誰のため)'),
        完了条件: 表示(pane, '完了条件')?.innerHTML,
      },
    }).toEqual({
      開いたとき: {
        説明: '<div>顧客デモで<b>最初に</b>見せる。</div><div>営業担当が探せるように</div>',
        完了条件: '<ul><li>自分の案件だけ出る</li></ul>',
        説明の入力欄: null,
      },
      編集: { 入力欄: 説明, 表示: null, 完了条件: '<ul><li>自分の案件だけ出る</li></ul>' },
    });
  });

  it('HTML-VIEW-SCREEN-2 タグの無い説明は今までどおり入力欄で開き、「表示」で書式付きに切り替えられる', async () => {
    // why: タグの無い文字は書式付きにしても見た目が変わらないので、すぐ書けるよう入力欄で開く。DevOps でどう見えるかは「表示」で確かめられる
    開く(backlogRows());
    const pane = await 選ぶ('#122 案件一覧を表示できる');
    const 開いたとき = { 入力欄: 欄(pane, '説明(なぜ・誰のため)')?.value, 表示: 表示(pane, '説明(なぜ・誰のため)') };
    押す(pane, '説明を表示');
    expect({ 開いたとき, 表示: 表示(pane, '説明(なぜ・誰のため)')?.textContent, 入力欄: 欄(pane, '説明(なぜ・誰のため)') }).toEqual({
      開いたとき: { 入力欄: '顧客デモでは、ログイン直後にこの一覧を見せる。\n営業担当が自分の案件をすぐ探せるようにしたい。', 表示: null },
      表示: '顧客デモでは、ログイン直後にこの一覧を見せる。\n営業担当が自分の案件をすぐ探せるようにしたい。',
      入力欄: null,
    });
  });

  it('HTML-VIEW-SCREEN-3 入力欄で直して「表示」を押すと、保存して直した値で書式付きに出す', async () => {
    // why: 直した HTML が DevOps でどう見えるかを、その場で確かめられるようにするため。保存は入力欄から離れたとき(今までどおり)
    開く(HTMLの一覧(), {
      'PATCH /api/pbis/122/description': { status: 200, body: { kind: 'saved', pbi: { id: 122, description: '<p>直した</p>' } } },
    });
    const pane = await 選ぶ('#122 案件一覧を表示できる');
    押す(pane, '説明を編集');
    const field = 欄(pane, '説明(なぜ・誰のため)') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: '<p>直した</p>' } });
    // ボタンを押すと、入力欄から離れる(ブラウザではボタンにフォーカスが移る)
    fireEvent.blur(field);
    押す(pane, '説明を表示');
    await within(pane).findByText(/保存済み/);
    expect({ 表示: 表示(pane, '説明(なぜ・誰のため)')?.innerHTML, 送った: 送った() }).toEqual({
      表示: '<p>直した</p>',
      送った: [{ path: '/api/pbis/122/description', body: { base: 説明, description: '<p>直した</p>' } }],
    });
  });

  it('HTML-VIEW-SCREEN-4 保存が競合したら入力欄に切り替え、「両方を残して編集」で入力欄に移れる', async () => {
    // why: 比較パネルの「両方を残して編集」は入力欄で続きを直すためのもの。表示に切り替えた直後に競合が分かっても、直す場所が無くならないようにする
    開く(HTMLの一覧(), {
      'PATCH /api/pbis/122/description': {
        status: 200,
        body: { kind: 'conflict', latest: { description: '<div>他の人</div>' }, both: '<div>自分</div><div>他の人</div>' },
      },
    });
    const pane = await 選ぶ('#122 案件一覧を表示できる');
    押す(pane, '説明を編集');
    const field = 欄(pane, '説明(なぜ・誰のため)') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: '<div>自分</div>' } });
    fireEvent.blur(field);
    押す(pane, '説明を表示');
    const panel = await within(pane).findByRole('group', { name: '説明が競合しています' });
    const 競合したとき = { 入力欄: 欄(pane, '説明(なぜ・誰のため)')?.value, 表示: 表示(pane, '説明(なぜ・誰のため)') };
    fireEvent.click(within(panel).getByRole('button', { name: '両方を残して編集' }));
    await waitFor(() => expect(欄(pane, '説明(なぜ・誰のため)')).toHaveFocus());
    expect({ 競合したとき, 両方: 欄(pane, '説明(なぜ・誰のため)')?.value }).toEqual({
      競合したとき: { 入力欄: '<div>自分</div>', 表示: null },
      両方: '<div>自分</div><div>他の人</div>',
    });
  });

  it('HTML-VIEW-SCREEN-5 別の PBI に移ると、移った先の値で表示か入力欄かを決め直す', async () => {
    // why: 前の PBI で入力欄に切り替えたことを、別の PBI に持ち越さない。PBI ごとに読みやすい形で開くため
    開く();
    const pane = await 選ぶ('#122 案件一覧を表示できる');
    押す(pane, '説明を編集');
    押す(pane, '次のストーリー');
    const 次 = { 入力欄: 欄(pane, '説明(なぜ・誰のため)')?.value, 表示: 表示(pane, '説明(なぜ・誰のため)') };
    押す(pane, '前のストーリー');
    expect({ 次, 戻った: { 表示: 表示(pane, '説明(なぜ・誰のため)')?.innerHTML, 入力欄: 欄(pane, '説明(なぜ・誰のため)') } }).toEqual({
      次: { 入力欄: '', 表示: null },
      戻った: { 表示: '<div>顧客デモで<b>最初に</b>見せる。</div><div>営業担当が探せるように</div>', 入力欄: null },
    });
  });

  it('HTML-VIEW-SCREEN-6 タスクのメモも、タグがあれば書式付きで開き、「編集」と「表示」で切り替える', async () => {
    // why: タスクのメモも DevOps では HTML の説明の項目なので、PBI の説明と同じに読めるようにするため
    const メモ = '<div>手順:</div><ol><li>設定を読む</li></ol>';
    スプリント画面を開く({ 'GET /api/tasks/134': 詳細({ memo: メモ }) });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    const 開いたとき = 表示(drawer, 'メモ')?.innerHTML;
    押す(drawer, 'メモを編集');
    const 編集 = 欄(drawer, 'メモ')?.value;
    押す(drawer, 'メモを表示');
    expect({ 開いたとき, 編集, 戻した: 表示(drawer, 'メモ')?.innerHTML }).toEqual({
      開いたとき: '<div>手順:</div><ol><li>設定を読む</li></ol>',
      編集: メモ,
      戻した: '<div>手順:</div><ol><li>設定を読む</li></ol>',
    });
  });
});
