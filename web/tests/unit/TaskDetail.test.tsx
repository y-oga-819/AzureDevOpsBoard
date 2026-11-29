import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import { signedInRoutes, stubApi, type ApiResponse, type Route } from '../support/fake-api';
import { sprintBoard } from '../support/sprint-board';

type Detail = {
  id: number;
  rev: number;
  title: string;
  state: 'todo' | 'inProgress' | 'done';
  sprintName: string | null;
  assignee: { displayName: string } | null;
  assignedToMe: boolean;
  parent: { id: number; title: string | null } | null;
};
/** タスク詳細の API の応答。既定は #134(担当なし、#121 のタスク、スプリント 12) */
const 詳細 = (change: Partial<Detail> = {}): ApiResponse => ({
  status: 200,
  body: {
    kind: 'found',
    task: {
      id: 134,
      rev: 4,
      title: 'ログイン失敗時のエラー画面',
      state: 'todo',
      sprintName: 'スプリント 12',
      assignee: null,
      assignedToMe: false,
      parent: { id: 121, title: 'SAMLでログインできる' },
      ...change,
    },
  },
});
const 自分にした: ApiResponse = {
  status: 200,
  body: { kind: 'saved', task: { id: 134, rev: 5, assignee: { displayName: 'dev1' }, assignedToMe: true } },
};

/** スプリント画面を開く。routes で API の応答を足す・差し替える */
const 開く = (routes: Record<string, Route> = {}) => {
  stubApi({
    ...signedInRoutes(),
    'GET /api/sprint-board': { status: 200, body: sprintBoard() },
    'GET /api/tasks/134': 詳細(),
    'GET /api/tasks/133': 詳細({
      id: 133,
      rev: 3,
      title: 'ACSでアサーションを検証する',
      state: 'inProgress',
      assignee: { displayName: 'dev1' },
      assignedToMe: true,
    }),
    'PATCH /api/tasks/134/assignee': 自分にした,
    ...routes,
  });
  window.history.pushState({}, '', '/');
  render(<App />);
};
/** 応答を返すまで待たせる。答える() で返す */
const 待たせる = () => {
  const gate: { 答える?: (response: ApiResponse) => void } = {};
  const route: Route = () =>
    new Promise<ApiResponse>((ok) => {
      gate.答える = ok;
    });
  return { gate, route };
};

const 準備 = () => screen.findByRole('heading', { level: 1, name: 'スプリント 12' });
/** タスク名を押してタスク詳細を開き、読み込みが終わるのを待つ */
const 詳細を開く = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name }));
  return screen.findByRole('complementary', { name: 'タスク詳細' });
};
const 読み終わる = (drawer: HTMLElement) => within(drawer).findByRole('heading', { level: 2 });
/** タスク詳細の項目(スプリント、担当、親PBI)に出ている文字 */
const 項目 = (drawer: HTMLElement, name: string) => {
  const dt = within(drawer)
    .getAllByRole('term')
    .find((t) => t.textContent === name);
  return dt?.nextElementSibling?.textContent ?? null;
};
const 送った = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === 'PATCH')
    .map(([input, init]) => ({ path: String(input), body: JSON.parse(String(init?.body)) as unknown }));
const 読んだ回数 = (path: string) => vi.mocked(fetch).mock.calls.filter(([input]) => String(input) === path).length;
const 押せない = (element: HTMLElement) => (element as HTMLButtonElement | HTMLSelectElement).disabled;

afterEach(() => {
  vi.useRealTimers();
});

describe('タスク詳細を開く', () => {
  it('TASK-DETAIL-SCREEN-1 カンバンのカードのタスク名を押すと、タスク詳細が開き、番号、タイトル、状態、スプリント、担当、親 PBI が出る', async () => {
    // why: デイリースクラムで、タスクを開いて誰の担当か、どの PBI のタスクかを、DevOps に切り替えずに確かめるため(計画 task-assignee)
    開く({
      'GET /api/tasks/133': 詳細({
        id: 133,
        rev: 3,
        title: 'ACSでアサーションを検証する',
        state: 'inProgress',
        assignee: { displayName: 'dev1' },
        assignedToMe: true,
      }),
    });
    await 準備();
    const drawer = await 詳細を開く('#133 ACSでアサーションを検証する');
    await 読み終わる(drawer);
    expect({
      番号: within(drawer).getByText('タスク #133') !== null,
      タイトル: within(drawer).getByRole('heading', { level: 2 }).textContent,
      状態: (within(drawer).getByRole('combobox', { name: '状態' }) as HTMLSelectElement).value,
      スプリント: 項目(drawer, 'スプリント'),
      担当: 項目(drawer, '担当'),
      親PBI: 項目(drawer, '親PBI'),
    }).toEqual({
      番号: true,
      タイトル: 'ACSでアサーションを検証する',
      状態: 'inProgress',
      スプリント: 'スプリント 12',
      担当: 'dev1(あなた)外す',
      親PBI: '#121 SAMLでログインできる',
    });
  });

  it('TASK-DETAIL-SCREEN-2 リストの行のタスク名を押しても、タスク詳細が開く', async () => {
    // why: リスト表示でも、担当や状態を変えられるようにするため
    開く();
    await 準備();
    fireEvent.click(screen.getByRole('button', { name: 'リスト' }));
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    expect(await 読み終わる(drawer)).toHaveTextContent('ログイン失敗時のエラー画面');
  });

  it('TASK-DETAIL-SCREEN-3 × で閉じる', async () => {
    // why: 確かめ終わったら、スプリント画面だけに戻るため
    開く();
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    fireEvent.click(within(drawer).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('complementary', { name: 'タスク詳細' })).toBeNull();
  });

  it('TASK-DETAIL-SCREEN-14 チームタスクは親 PBI に「なし(チームタスク)」と出し、親の題名が読めなければ番号だけを出す', async () => {
    // why: 親の無いタスクと、親の PBI が DevOps で消されたタスクを、読めない値で隠さずに見分けられるようにするため
    開く({
      'GET /api/tasks/142': 詳細({ id: 142, title: '依存ライブラリの脆弱性対応', parent: null }),
      'GET /api/tasks/134': 詳細({ parent: { id: 121, title: null } }),
    });
    await 準備();
    const チームタスク = await 詳細を開く('#142 依存ライブラリの脆弱性対応');
    await within(チームタスク).findByText('依存ライブラリの脆弱性対応');
    const なし = 項目(チームタスク, '親PBI');
    fireEvent.click(screen.getByRole('button', { name: '#134 ログイン失敗時のエラー画面' }));
    await within(チームタスク).findByText('ログイン失敗時のエラー画面');
    expect({ なし, 番号だけ: 項目(チームタスク, '親PBI') }).toEqual({ なし: 'なし(チームタスク)', 番号だけ: '#121' });
  });

  it('TASK-DETAIL-SCREEN-15 スプリントに入っていなければ、スプリントに「未設定」と出す', async () => {
    // why: バックログ(ルート)や他のチームの Iteration にあるタスクを、空欄にせず見分けられるようにするため
    開く({ 'GET /api/tasks/134': 詳細({ sprintName: null }) });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    expect(項目(drawer, 'スプリント')).toBe('未設定');
  });

  it('TASK-DETAIL-SCREEN-12 タスクが見つからなければ、消された可能性を知らせる', async () => {
    // why: DevOps で消されたタスクを開いたときに、何が起きたかを伝えるため
    開く({ 'GET /api/tasks/134': { status: 200, body: { kind: 'notFound' } } });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    expect(await within(drawer).findByRole('alert')).toHaveTextContent('このタスクは見つかりません。DevOps で消された可能性があります');
  });

  it('TASK-DETAIL-SCREEN-13 DevOps 版でまだ開けなければ、準備中と知らせる', async () => {
    // why: DevOps 版のタスクの読み取りはまだ無いので、何度開いても失敗する理由を伝えるため(計画 task-assignee の D7)
    開く({ 'GET /api/tasks/134': { status: 501, body: { error: 'notImplemented' } } });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    expect(await within(drawer).findByRole('alert')).toHaveTextContent('この接続では、まだタスクの詳細を開けません(DevOps 版は準備中です)');
  });

  it('TASK-DETAIL-SCREEN-19 詳細を読めなければ、スプリント画面の読み込みと同じ案内を出す', async () => {
    // why: DevOps に届かないときに、何をすれば直るかを、スプリント画面と同じ言葉で伝えるため
    開く({ 'GET /api/tasks/134': { status: 502, body: { error: 'unavailable' } } });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    expect(await within(drawer).findByRole('alert')).toHaveTextContent(
      'DevOps に接続できません。ネットワークを確かめてから画面を開き直してください',
    );
  });
});

describe('タスク詳細で担当を自分にする・外す', () => {
  it('TASK-DETAIL-SCREEN-4 担当が無ければ「未割当」と「自分にする」、自分なら「(あなた)」と「外す」、他の人なら名前と「自分にする」を出す', async () => {
    // why: 担当は自分にするか、自分の担当を外すかだけにし、他人への割り当てや他の人の担当を外す操作は出さないため(計画 task-assignee の D3、D11)
    開く({ 'GET /api/tasks/135': 詳細({ id: 135, title: '一覧APIをWIQLで実装', assignee: { displayName: 'dev2' }, assignedToMe: false }) });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await within(drawer).findByText('タスク #134');
    const 無し = 項目(drawer, '担当');
    fireEvent.click(screen.getByRole('button', { name: '#133 ACSでアサーションを検証する' }));
    await within(drawer).findByText('タスク #133');
    const 自分 = 項目(drawer, '担当');
    fireEvent.click(screen.getByRole('button', { name: '#135 一覧APIをWIQLで実装' }));
    await within(drawer).findByText('タスク #135');
    expect({ 無し, 自分, 他の人: 項目(drawer, '担当') }).toEqual({
      無し: '未割当自分にする',
      自分: 'dev1(あなた)外す',
      他の人: 'dev2自分にする',
    });
  });

  it('TASK-DETAIL-SCREEN-5 「自分にする」を押すと、読んだ rev と自分を送り、保存済みの時刻を出してスプリント画面を読み直す', async () => {
    // why: 押したらすぐ保存し、保存できたことを全画面の約束の形で伝え、カードの担当も変えるため(画面の一覧の全画面の約束)
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 27, 9, 5));
    開く();
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    fireEvent.click(within(drawer).getByRole('button', { name: '自分にする' }));
    await within(drawer).findByText(/09:05 保存済み/);
    await waitFor(() => expect(読んだ回数('/api/sprint-board')).toBe(2));
    expect({ 送った: 送った(), 担当: 項目(drawer, '担当') }).toEqual({
      送った: [{ path: '/api/tasks/134/assignee', body: { rev: 4, assignee: 'me' } }],
      担当: 'dev1(あなた)外す',
    });
  });

  it('TASK-DETAIL-SCREEN-6 「外す」を押すと、担当を無しにして送る', async () => {
    // why: 自分ではやらないと決めたタスクを、DevOps に切り替えずに手放せるようにするため
    開く({
      'GET /api/tasks/134': 詳細({ assignee: { displayName: 'dev1' }, assignedToMe: true }),
      'PATCH /api/tasks/134/assignee': {
        status: 200,
        body: { kind: 'saved', task: { id: 134, rev: 5, assignee: null, assignedToMe: false } },
      },
    });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    fireEvent.click(within(drawer).getByRole('button', { name: '外す' }));
    await within(drawer).findByRole('button', { name: '自分にする' });
    expect(送った()).toEqual([{ path: '/api/tasks/134/assignee', body: { rev: 4, assignee: null } }]);
  });

  it('TASK-DETAIL-SCREEN-7 状態を選ぶと、読んだ rev と新しい状態を送り、保存済みの時刻を出す', async () => {
    // why: リスト表示でもタスクの状態を変えられるようにするため(画面イメージのタスク詳細の「状態」)
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 27, 12, 6));
    開く({ 'PATCH /api/tasks/134/state': { status: 200, body: { kind: 'saved', task: { id: 134, rev: 5, state: 'done' } } } });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    fireEvent.change(within(drawer).getByRole('combobox', { name: '状態' }), { target: { value: 'done' } });
    await within(drawer).findByText(/12:06 保存済み/);
    expect({ 送った: 送った(), 状態: (within(drawer).getByRole('combobox', { name: '状態' }) as HTMLSelectElement).value }).toEqual({
      送った: [{ path: '/api/tasks/134/state', body: { rev: 4, state: 'done' } }],
      状態: 'done',
    });
  });

  it('TASK-DETAIL-SCREEN-8 保存している間は、担当のボタンと状態を押せない', async () => {
    // why: 前の保存の rev のまま次の操作を送り、自分の変更どうしで競合しないようにするため
    const { route } = 待たせる();
    開く({ 'PATCH /api/tasks/134/assignee': route });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    fireEvent.click(within(drawer).getByRole('button', { name: '自分にする' }));
    await within(drawer).findByText(/保存しています/);
    expect({
      担当: 押せない(within(drawer).getByRole('button', { name: '自分にする' })),
      状態: 押せない(within(drawer).getByRole('combobox', { name: '状態' })),
    }).toEqual({ 担当: true, 状態: true });
  });

  it('TASK-DETAIL-SCREEN-9 他の人が先に変えていたら、詳細を読み直し、最新を読み直したと知らせる', async () => {
    // why: 他の人の変更を上書きせず、最新の内容を見てから操作し直してもらうため(計画 task-assignee の D12)
    let 読み込み = 0;
    開く({
      'GET /api/tasks/134': () => (++読み込み === 1 ? 詳細() : 詳細({ rev: 5, assignee: { displayName: 'dev2' } })),
      'PATCH /api/tasks/134/assignee': { status: 200, body: { kind: 'conflict' } },
    });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    fireEvent.click(within(drawer).getByRole('button', { name: '自分にする' }));
    expect(await within(drawer).findByRole('alert')).toHaveTextContent(
      '他の人が先にこのタスクを変えていたので、最新の内容を読み直しました。もう一度操作してください',
    );
    await waitFor(() => expect(項目(drawer, '担当')).toBe('dev2自分にする'));
  });

  it('TASK-DETAIL-SCREEN-10 書き込む権限が無ければ、前の値のまま PIM の writer を案内する', async () => {
    // why: PIM の writer が切れているときに、何をすれば直るかを伝えるため
    開く({ 'PATCH /api/tasks/134/assignee': { status: 403, body: { error: 'forbidden' } } });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    fireEvent.click(within(drawer).getByRole('button', { name: '自分にする' }));
    expect(await within(drawer).findByRole('alert')).toHaveTextContent(
      '書き込む権限がありません。PIM で writer を有効にしてから、もう一度操作してください',
    );
    expect(項目(drawer, '担当')).toBe('未割当自分にする');
  });

  it('TASK-DETAIL-SCREEN-11 状態の保存に失敗したら、前の値のまま変えられなかったと知らせる', async () => {
    // why: 保存できなかった値を、保存できたように見せないため。担当と状態は同じ結果の処理を通る
    開く({ 'PATCH /api/tasks/134/state': { status: 502, body: { error: 'unavailable' } } });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    fireEvent.change(within(drawer).getByRole('combobox', { name: '状態' }), { target: { value: 'done' } });
    expect(await within(drawer).findByRole('alert')).toHaveTextContent(
      'タスクを変えられませんでした。少し待ってから、もう一度操作してください',
    );
    expect((within(drawer).getByRole('combobox', { name: '状態' }) as HTMLSelectElement).value).toBe('todo');
  });
});

describe('タスク詳細とスプリント画面を同時に使う', () => {
  it('TASK-DETAIL-SCREEN-16 詳細を開いたまま、カンバンで同じタスクを動かすと、詳細も読み直す', async () => {
    // why: カンバンの保存で rev が進んだのに詳細が古い rev のままだと、自分の操作どうしで競合と出てしまうため
    開く({ 'PATCH /api/tasks/134/state': { status: 200, body: { kind: 'saved', task: { id: 134, rev: 5, state: 'inProgress' } } } });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    const lane = screen.getByRole('region', { name: '#121 SAMLでログインできる' });
    const card = within(lane)
      .getAllByRole('listitem')
      .find((li) => li.textContent?.includes('#134 '));
    if (card === undefined) throw new Error('#134 のカードがありません');
    const 進行中 = within(lane).getByRole('list', { name: '進行中' });
    fireEvent.dragStart(card);
    fireEvent.dragOver(進行中);
    fireEvent.drop(進行中);
    fireEvent.dragEnd(card);
    await waitFor(() => expect(読んだ回数('/api/tasks/134')).toBe(2));
  });

  it('TASK-DETAIL-SCREEN-17 詳細を開いたまま別のタスク名を押すと、そのタスクに切り替わる', async () => {
    // why: デイリースクラムで、タスクを順に開いて確かめられるようにするため
    開く();
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    fireEvent.click(screen.getByRole('button', { name: '#133 ACSでアサーションを検証する' }));
    await within(drawer).findByText('タスク #133');
    expect(within(drawer).getByRole('heading', { level: 2 })).toHaveTextContent('ACSでアサーションを検証する');
  });

  it('TASK-DETAIL-SCREEN-18 前後のスプリントへ移ると、詳細を閉じる', async () => {
    // why: 移った先のスプリントに無いタスクの詳細を開いたままにしないため(人の絞り込みや段の開閉と同じく、スプリントを移ると戻す)
    開く();
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    fireEvent.click(screen.getByRole('button', { name: '‹ 前のスプリント' }));
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'タスク詳細' })).toBeNull());
  });
});
