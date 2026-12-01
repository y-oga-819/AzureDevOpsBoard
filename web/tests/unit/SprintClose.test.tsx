import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import type { ClosePreview } from '../../src/api/sprint-close';
import { signedInRoutes, stubApi, type Route } from '../support/fake-api';
import { sprintBoard } from '../support/sprint-board';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const 確認の中身: ClosePreview = {
  kind: 'found',
  sprint: { id: 's12', name: 'スプリント 12', finishDate: '2026-12-08' },
  beforeLastDay: true,
  storyTasks: [
    { id: 133, title: 'ACSでアサーションを検証する', state: 'inProgress', parentId: 121 },
    { id: 134, title: 'ログイン失敗時のエラー画面', state: 'todo', parentId: 121 },
  ],
  teamTasks: [{ id: 142, title: '依存ライブラリの脆弱性対応', state: 'todo', parentId: null }],
};

/** スプリント画面を開く。routes で締める API の応答を決める */
const 開く = (board = sprintBoard(), routes: Record<string, Route> = {}) => {
  stubApi({
    ...signedInRoutes(),
    'GET /api/sprint-board': { status: 200, body: board },
    'GET /api/sprint-close/s12': { status: 200, body: 確認の中身 },
    ...routes,
  });
  window.history.pushState({}, '', '/');
  render(<App />);
};
const 見出し = () => screen.findByRole('heading', { level: 1, name: 'スプリント 12' });
const 締めるボタン = () => screen.queryByRole('button', { name: 'スプリントを締める' });
const ダイアログを開く = async () => {
  await 見出し();
  fireEvent.click(must(締めるボタン()));
  const dialog = await screen.findByRole('dialog', { name: 'スプリント 12 を締めます' });
  await within(dialog).findByText(/未完了のタスク 3件/);
  return dialog;
};
const 送った = (method: string, path: string) =>
  vi.mocked(fetch).mock.calls.filter(([input, init]) => String(input) === path && (init?.method ?? 'GET') === method);
function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('見つかりません');
  return value;
}

describe('スプリントを締めるボタン', () => {
  it('SPRINT-SCREEN-61 締めるボタンは、サーバーが出すと言ったときだけ出し、締めたスプリントには「締めました」と出す', async () => {
    // why: 締められるか(始まったか、締めたか、未完了が残っているか)はサーバーが決める。締めたことが見出しで分かるようにする(計画 sprint-close)
    開く(sprintBoard({ close: { closed: true, canClose: false } }));
    await 見出し();
    expect({ ボタン: 締めるボタン(), 締めた: screen.queryByText('締めました') !== null }).toEqual({ ボタン: null, 締めた: true });
    cleanup();
    開く(sprintBoard({ close: null }));
    await 見出し();
    expect({ ボタン: 締めるボタン(), 締めた: screen.queryByText('締めました') }).toEqual({ ボタン: null, 締めた: null });
  });
});

describe('スプリントを締める確認ダイアログ', () => {
  it('SPRINT-SCREEN-62 締めるボタンで確認ダイアログが開き、外すタスクを 2 つの欄に分け、最終日前の一言と件数入りのボタンを出す', async () => {
    // why: 押す前に、どのタスクがどこへ移るかを見て確かめられるようにする。最終日前でも止めないが、気づけるようにする(画面イメージ)
    開く();
    const dialog = await ダイアログを開く();
    const 行 = (name: string) =>
      within(within(dialog).getByRole('list', { name }))
        .getAllByRole('listitem')
        .map((li) => li.textContent);
    expect({
      説明: within(dialog).getByText(/未完了のタスク/).textContent,
      一言: within(dialog).getByText(/最終日/).textContent,
      ストーリーのタスク: 行('スプリント未設定に戻るタスク 2件'),
      チームタスク: 行('タスク置き場へ移るタスク 1件'),
      ボタン: within(dialog).getByRole('button', { name: '3件を外して締める' }) !== null,
    }).toEqual({
      説明: '未完了のタスク 3件をスプリント 12から外します。完了したタスクはスプリント 12に残ります。',
      一言: 'まだ最終日(12/8)前です。このまま締めることもできます。',
      ストーリーのタスク: ['進行中#133 ACSでアサーションを検証する#121', '未着手#134 ログイン失敗時のエラー画面#121'],
      チームタスク: ['未着手#142 依存ライブラリの脆弱性対応'],
      ボタン: true,
    });
  });

  it('SPRINT-SCREEN-63 キャンセルでは何も保存せずに閉じる', async () => {
    // why: 確認ダイアログは見るだけで、締めるかは利用者が決めるため
    開く();
    const dialog = await ダイアログを開く();
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
    expect({ ダイアログ: screen.queryByRole('dialog'), 送った: 送った('POST', '/api/sprint-close/s12').length }).toEqual({
      ダイアログ: null,
      送った: 0,
    });
  });
});

describe('締めた直後の元に戻す', () => {
  it('SPRINT-SCREEN-64 締めると外した件数と「元に戻す」が出て、押すと外したタスクの番号を送って戻す', async () => {
    // why: 押し間違えたときに、DevOps で 1 件ずつ直さずに済むようにする。外したタスクの番号は画面が締めた直後だけ覚える(docs/design/sync.md)
    開く(sprintBoard(), {
      'POST /api/sprint-close/s12': { status: 200, body: { kind: 'closed', released: [133, 134, 142], reopenTo: 'todo' } },
      'POST /api/sprint-close/s12/undo': { status: 200, body: { kind: 'undone', restored: [133, 134, 142] } },
    });
    const dialog = await ダイアログを開く();
    fireEvent.click(within(dialog).getByRole('button', { name: '3件を外して締める' }));
    const toast = await screen.findByText('スプリント 12 を締めました。3件をスプリントから外しました');
    fireEvent.click(within(must(toast.parentElement)).getByRole('button', { name: '元に戻す' }));
    expect(await screen.findByText('元に戻しました')).toBeInTheDocument();
    expect(JSON.parse(String(送った('POST', '/api/sprint-close/s12/undo')[0]?.[1]?.body))).toEqual({
      ids: [133, 134, 142],
      reopenTo: 'todo',
    });
  });

  it('SPRINT-SCREEN-65 「元に戻す」は 8 秒で消える', async () => {
    // why: 画面イメージの「締めた後、数秒間は元に戻すで取り消せます」。出しっぱなしにすると、後から押して他の人の計画を崩すため
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    開く(sprintBoard(), {
      'POST /api/sprint-close/s12': { status: 200, body: { kind: 'closed', released: [133], reopenTo: 'todo' } },
    });
    const dialog = await ダイアログを開く();
    fireEvent.click(within(dialog).getByRole('button', { name: '3件を外して締める' }));
    await screen.findByRole('button', { name: '元に戻す' });
    await act(() => vi.advanceTimersByTimeAsync(7900));
    const 直前 = screen.queryByRole('button', { name: '元に戻す' }) !== null;
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect({ 直前, 後: screen.queryByRole('button', { name: '元に戻す' }) }).toEqual({ 直前: true, 後: null });
  });

  it('SPRINT-SCREEN-66 外せなかったタスクが残ったら、件数ともう一度締める案内を出し、「元に戻す」は出さない', async () => {
    // why: 締めていないのに締めたと思わせないため。締めるは繰り返しても壊れないので、もう一度押せば続きから外せる(計画 sprint-close の D2)
    開く(sprintBoard(), {
      'POST /api/sprint-close/s12': { status: 200, body: { kind: 'incomplete', released: [133, 134], remaining: 1 } },
    });
    const dialog = await ダイアログを開く();
    fireEvent.click(within(dialog).getByRole('button', { name: '3件を外して締める' }));
    expect(await screen.findByText('1件は他の更新と重なってスプリントから外せませんでした。もう一度締めてください')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('button', { name: '元に戻す' })).toBeNull();
  });
});
