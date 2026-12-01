import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import { signedInRoutes, stubApi, type ApiResponse, type Route } from '../support/fake-api';
import { S12_ID, backlog, backlogRows } from '../support/backlog';
import { sprintBoard } from '../support/sprint-board';

const 作れた: ApiResponse = { status: 200, body: { kind: 'created', task: { id: 200 } } };

/** バックログ画面を開く。タスクを作る API の応答は create(既定は #200 を作れた) */
const 開く = async (create: Route = 作れた) => {
  stubApi({
    ...signedInRoutes(),
    'GET /api/sprint-board': { status: 200, body: sprintBoard() },
    'GET /api/backlog': { status: 200, body: backlog() },
    'POST /api/tasks': create,
  });
  window.history.pushState({}, '', '/backlog');
  render(<App />);
  await screen.findByRole('list', { name: 'ストーリーの一覧' });
};
const 行 = (name: string) => screen.getByRole('listitem', { name });
const 開く_PBI = (name: string) => fireEvent.click(within(行(name)).getByRole('button', { name: 'タスクを表示' }));
const 入力欄 = (id: number) => screen.queryByRole('textbox', { name: `#${id} にタスクを追加` });
const 入力欄を取る = (id: number) => screen.getByRole('textbox', { name: `#${id} にタスクを追加` });
const 入れて送る = (input: HTMLElement, title: string) => {
  fireEvent.change(input, { target: { value: title } });
  fireEvent.keyDown(input, { key: 'Enter' });
};
/** タスクを作る API に送った本文 */
const 送った = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([input, init]) => String(input) === '/api/tasks' && init?.method === 'POST')
    .map(([, init]) => JSON.parse(String(init?.body)) as unknown);
const 読んだ回数 = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input) === '/api/backlog').length;
const 失敗 = (status: number, body: unknown): ApiResponse => ({ status, body });

describe('バックログの一覧でタスクを追加する', () => {
  it('BACKLOG-TASK-ADD-SCREEN-1 開いた PBI のタスクの下に、「#N にタスクを追加」の入力欄と足す先の案内を出し、タスクの無い PBI にも出して、閉じた PBI には出さない', async () => {
    // why: リファインメントで PBI の中のタスクを見ながら、そのまま分解を書き足せるようにするため。どのスプリントに入るかを先に知らせ、思わぬスプリントに入れないようにする(計画の D1)
    await 開く();
    const 閉じているとき = 入力欄(122);
    開く_PBI('#122 案件一覧を表示できる');
    開く_PBI('#124 案件の詳細画面');
    開く_PBI('#127 ログアウトできる');
    const 案内 = (name: string) => within(行(name)).getByTestId('add-hint').textContent;
    const 最後 = (name: string) => {
      const children = within(行(name)).getByTestId('backlog-tasks').children;
      return children[children.length - 1]?.contains(within(行(name)).getByRole('textbox')) ?? false;
    };
    expect({
      閉じているとき,
      入力欄: [122, 124, 127].map((id) => 入力欄(id)?.getAttribute('placeholder')),
      案内: [案内('#122 案件一覧を表示できる'), 案内('#124 案件の詳細画面'), 案内('#127 ログアウトできる')],
      タスクの下: 最後('#122 案件一覧を表示できる'),
      説明: screen.getByText(/^上ほど優先/).textContent,
    }).toEqual({
      閉じているとき: null,
      入力欄: ['＋ タスクを追加(Enterで登録)', '＋ タスクを追加(Enterで登録)', '＋ タスクを追加(Enterで登録)'],
      案内: ['スプリント 12 に入ります', 'スプリント未設定で登録されます', 'スプリント未設定で登録されます'],
      タスクの下: true,
      説明: '上ほど優先。⋮⋮ で並べ替え。▶ でタスクを表示・追加(リファインメントでの分解もここで)',
    });
  });

  it('BACKLOG-TASK-ADD-SCREEN-2 Enter で、その PBI を親に、一覧が示したスプリント(無ければ未設定)でタスクを作り、入力欄を空にして知らせ、一覧を読み直す', async () => {
    // why: Issue のとおり、計画するスプリントに入っている PBI のタスクはそのスプリントに、そうでなければ未設定で作るため。足す先はサーバーが決めた値を送り返すだけにする(計画の D3)。続けて何件も足せるよう、入力欄は空にして残す
    await 開く();
    開く_PBI('#122 案件一覧を表示できる');
    開く_PBI('#124 案件の詳細画面');
    const before = 読んだ回数();
    入れて送る(入力欄を取る(122), '一覧の空の状態を出す');
    expect(await within(行('#122 案件一覧を表示できる')).findByRole('status')).toHaveTextContent('#200 を追加しました');
    入れて送る(入力欄を取る(124), '詳細のエラー表示');
    await waitFor(() => expect(送った()).toHaveLength(2));
    await waitFor(() => expect(読んだ回数()).toBe(before + 2));
    expect({
      送った: 送った(),
      値: (入力欄を取る(122) as HTMLInputElement).value,
      カーソル: document.activeElement === 入力欄を取る(124),
    }).toEqual({
      送った: [
        { title: '一覧の空の状態を出す', parentId: 122, sprintId: S12_ID },
        { title: '詳細のエラー表示', parentId: 124, sprintId: null },
      ],
      値: '',
      カーソル: true,
    });
  });

  it('BACKLOG-TASK-ADD-SCREEN-3 空のまま Enter を押しても離れても作らず、入力欄は出したまま', async () => {
    // why: 出したままの入力欄なので、空で Enter を押したり、ほかを押して離れたりしても、空のタスクを作らず、入力欄も消さないため(計画の D4)
    await 開く();
    開く_PBI('#122 案件一覧を表示できる');
    const input = 入力欄を取る(122);
    入れて送る(input, '   ');
    fireEvent.blur(input);
    fireEvent.change(input, { target: { value: '書きかけ' } });
    fireEvent.blur(input);
    expect({ 送った: 送った(), 値: (入力欄を取る(122) as HTMLInputElement).value }).toEqual({ 送った: [], 値: '書きかけ' });
  });

  it('BACKLOG-TASK-ADD-SCREEN-4 PBI が見つからないと返されたら、入力を残して理由を出し、一覧を読み直して、PBI が消えていれば一覧の上に見つからないと出す', async () => {
    // why: 開いている間に DevOps で消されたか取り下げられた PBI だと分かるようにするため。読み直した一覧から行が消えると、行の中の知らせも消えるので、一覧の上に出す(計画の D8)
    let 消えた = false;
    stubApi({
      ...signedInRoutes(),
      'GET /api/sprint-board': { status: 200, body: sprintBoard() },
      'GET /api/backlog': () => ({ status: 200, body: 消えた ? backlog(backlogRows().filter((r) => r.id !== 124)) : backlog() }),
      'POST /api/tasks': (_url, init) => {
        const { parentId } = JSON.parse(String(init?.body)) as { parentId: number };
        消えた = parentId === 124;
        return { status: 200, body: { kind: 'parentNotFound' } };
      },
    });
    window.history.pushState({}, '', '/backlog');
    render(<App />);
    await screen.findByRole('list', { name: 'ストーリーの一覧' });
    開く_PBI('#122 案件一覧を表示できる');
    開く_PBI('#124 案件の詳細画面');
    // 行が残るとき(読み直した一覧にまだある)
    入れて送る(入力欄を取る(122), '一覧の空の状態を出す');
    const 残る = {
      理由: (await within(行('#122 案件一覧を表示できる')).findByRole('alert')).textContent,
      値: (入力欄を取る(122) as HTMLInputElement).value,
    };
    // 行が消えるとき
    入れて送る(入力欄を取る(124), '詳細のエラー表示');
    await waitFor(() => expect(screen.queryByRole('listitem', { name: '#124 案件の詳細画面' })).toBeNull());
    expect({ 残る, 一覧の上: screen.getByTestId('backlog-notice').textContent }).toEqual({
      残る: { 理由: 'このストーリーが見つかりません。DevOps で消されたか取り下げられた可能性があります', 値: '一覧の空の状態を出す' },
      一覧の上: '#124 が見つかりません。DevOps で消されたか取り下げられた可能性があります',
    });
  });

  it.each([
    {
      id: 'BACKLOG-TASK-ADD-SCREEN-5 作れたか分からないときは、入力を残して一覧を確かめるよう出し、一覧を読み直す',
      応答: 失敗(503, { error: 'unavailable' }),
      文言: 'タスクを追加できたか確かめられませんでした。一覧を確かめてから、もう一度追加してください',
      読み直す: 1,
    },
    {
      id: 'BACKLOG-TASK-ADD-SCREEN-6 タイトルが長すぎるときは、入力を残して上限を出し、読み直さない',
      応答: { status: 200, body: { kind: 'invalidTitle', reason: 'tooLong', maxLength: 255 } },
      文言: 'タイトルは 255 文字までです',
      読み直す: 0,
    },
  ])('$id', async ({ 応答, 文言, 読み直す }) => {
    // why: 書いたタイトルを失わずに送り直せるようにするため。作れたか分からないときは、二重に作らないよう一覧を読み直して確かめてもらう(計画 task-create の D10。バックログ画面には「リスト」が無いので「一覧」と書く。計画の D6)。タイトルの誤りは DevOps を読む前に返るので読み直さない
    await 開く(応答);
    開く_PBI('#122 案件一覧を表示できる');
    const before = 読んだ回数();
    入れて送る(入力欄を取る(122), 'あ'.repeat(256));
    expect(await within(行('#122 案件一覧を表示できる')).findByRole('alert')).toHaveTextContent(文言);
    await waitFor(() => expect(読んだ回数()).toBe(before + 読み直す));
    expect((入力欄を取る(122) as HTMLInputElement).value).toBe('あ'.repeat(256));
  });
});
