import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import { signedInRoutes, stubApi, type ApiResponse, type Route } from '../support/fake-api';
import { sprintBoard } from '../support/sprint-board';

/** スプリント画面を開く。状態を変える API の応答は save(既定は保存できた) */
const 開く = (save: Route = (url) => 保存できた(url), routes: Record<string, Route> = {}) => {
  stubApi({
    ...signedInRoutes(),
    'GET /api/sprint-board': { status: 200, body: sprintBoard() },
    'PATCH /api/tasks/134/state': save,
    'PATCH /api/tasks/133/state': save,
    ...routes,
  });
  window.history.pushState({}, '', '/');
  render(<App />);
};
const 保存できた = (url: URL): ApiResponse => {
  const id = Number(url.pathname.split('/')[3]);
  return { status: 200, body: { kind: 'saved', task: { id, rev: 99, state: 'inProgress' } } };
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

const レーン = (name: string) => screen.getByRole('region', { name });
const 列 = (lane: HTMLElement, name: '未着手' | '進行中' | '完了') => within(lane).getByRole('list', { name });
const 番号 = (list: HTMLElement) =>
  within(list)
    .queryAllByRole('listitem')
    .map((li) => Number(/#(\d+)/.exec(li.textContent ?? '')?.[1]));
const カード = (lane: HTMLElement, id: number) => {
  const item = within(lane)
    .getAllByRole('listitem')
    .find((li) => li.textContent?.includes(`#${id} `));
  if (item === undefined) throw new Error(`#${id} のカードがありません`);
  return item;
};
const ドラッグする = (card: HTMLElement, to: HTMLElement) => {
  fireEvent.dragStart(card);
  fireEvent.dragEnter(to);
  fireEvent.dragOver(to);
  fireEvent.drop(to);
  fireEvent.dragEnd(card);
};
const 次の列: Record<string, '進行中' | '完了'> = { 未着手: '進行中', 進行中: '完了' };
/** カードを右隣の列へドラッグする */
const 右の列へドラッグする = (lane: HTMLElement, id: number) => {
  const card = カード(lane, id);
  const next = 次の列[card.closest('ul')?.getAttribute('aria-label') ?? ''];
  if (next === undefined) throw new Error(`#${id} の右に列がありません`);
  ドラッグする(card, 列(lane, next));
};
/** 状態を変える API に送った要求(パスと本文) */
const 送った = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === 'PATCH')
    .map(([input, init]) => ({ path: String(input), body: JSON.parse(String(init?.body)) as unknown }));
const 読み込んだ回数 = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input) === '/api/sprint-board').length;
const 準備 = async () => {
  await screen.findByRole('heading', { level: 1, name: 'スプリント 12' });
  return レーン('#121 SAMLでログインできる');
};

describe('カンバンでタスクの状態を変える', () => {
  it('SPRINT-SCREEN-38 カードを別の列へドラッグすると、すぐその列に移り、元の状態と新しい状態を送る', async () => {
    // why: デイリースクラムで話しながら、DevOps に切り替えずにカードを動かせるようにするため。保存を待たずに画面を変える(ADR-0009)
    const { route } = 待たせる();
    開く(route);
    const lane = await 準備();
    ドラッグする(カード(lane, 134), 列(lane, '進行中'));
    expect({ 未着手: 番号(列(lane, '未着手')), 進行中: 番号(列(lane, '進行中')), 送った: 送った() }).toEqual({
      未着手: [],
      進行中: [133, 134],
      送った: [{ path: '/api/tasks/134/state', body: { base: 'todo', state: 'inProgress' } }],
    });
  });

  it('SPRINT-SCREEN-41 同じ列や別のレーンへ落としても、何も送らない', async () => {
    // why: 状態が変わらない操作で DevOps に書き込まず、別のレーンへ落としても親の PBI が変わったように見せないため(計画 task-state の D2)
    開く();
    const lane = await 準備();
    ドラッグする(カード(lane, 134), 列(lane, '未着手'));
    ドラッグする(カード(lane, 134), 列(レーン('#122 案件一覧を表示できる'), '進行中'));
    expect({ 未着手: 番号(列(lane, '未着手')), 送った: 送った() }).toEqual({ 未着手: [134], 送った: [] });
  });

  it('SPRINT-SCREEN-42 保存している間は、そのカードを動かせない', async () => {
    // why: 前の保存の結果を見ないまま次の操作を送ると、元の状態が古くなり、自分の変更どうしで競合するため(計画 task-state の D3)
    const { route } = 待たせる();
    開く(route);
    const lane = await 準備();
    右の列へドラッグする(lane, 134);
    expect(カード(lane, 134).getAttribute('draggable')).toBe('false');
  });

  it('SPRINT-SCREEN-43 保存できたら、スプリント画面を読み直す', async () => {
    // why: レーンの件数や「完了した PBI」に畳むかは、サーバーが計算し直したものを出すため(画面に業務ルールを書かない)
    開く();
    const lane = await 準備();
    右の列へドラッグする(lane, 134);
    await waitFor(() => expect(読み込んだ回数()).toBe(2));
  });

  it('SPRINT-SCREEN-44 先に状態が変わっていたら、元の列に戻し、何に変わっていたかを知らせて読み直す', async () => {
    // why: 他の人の変更を上書きせず、何に変わっていたかを見てから動かし直すか決めてもらうため。自分が別のタブで変えた場合もあるので「他の人が」とは書かない(計画 conflict-resolution)
    開く({ status: 200, body: { kind: 'conflict', latest: { state: 'done' } } });
    const lane = await 準備();
    右の列へドラッグする(lane, 134);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '先に #134 の状態が「完了」に変わっていたので、最新の内容を読み直しました。動かすときは、もう一度動かしてください',
    );
    expect({ 未着手: 番号(列(lane, '未着手')), 読み込んだ回数: 読み込んだ回数() }).toEqual({ 未着手: [134], 読み込んだ回数: 2 });
  });

  it('SPRINT-SCREEN-45 書き込む権限が無ければ、元の列に戻し、PIM の writer を案内する', async () => {
    // why: PIM の writer が切れているときに、動いたように見せたままにしないため
    開く({ status: 403, body: { error: 'forbidden' } });
    const lane = await 準備();
    右の列へドラッグする(lane, 134);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '書き込む権限がありません。PIM で writer を有効にしてから、もう一度動かしてください',
    );
    expect(番号(列(lane, '未着手'))).toEqual([134]);
  });

  it('SPRINT-SCREEN-46 保存に失敗したら、元の列に戻し、変えられなかったと知らせる', async () => {
    // why: DevOps に届かなかった変更を、保存できたように見せないため
    開く({ status: 502, body: { error: 'unavailable' } });
    const lane = await 準備();
    右の列へドラッグする(lane, 134);
    expect(await screen.findByRole('alert')).toHaveTextContent('状態を変えられませんでした。少し待ってから、もう一度動かしてください');
    expect(番号(列(lane, '未着手'))).toEqual([134]);
  });

  it('SPRINT-SCREEN-47 保存できたら、読み直しを待たずに、続けて動かすと保存できた状態を元にして送る', async () => {
    // why: 保存した直後に続けて動かしても、古い状態を元にして送り、自分の変更どうしで競合しないようにするため
    let 読み込み = 0;
    開く(undefined, {
      // 2 回目からの読み直しは返さない(読み直しの前に動かす)
      'GET /api/sprint-board': () => (++読み込み === 1 ? { status: 200, body: sprintBoard() } : new Promise<ApiResponse>(() => {})),
    });
    const lane = await 準備();
    右の列へドラッグする(lane, 134);
    await waitFor(() => expect(カード(lane, 134).getAttribute('draggable')).toBe('true'));
    右の列へドラッグする(lane, 134);
    expect(送った()).toEqual([
      { path: '/api/tasks/134/state', body: { base: 'todo', state: 'inProgress' } },
      { path: '/api/tasks/134/state', body: { base: 'inProgress', state: 'done' } },
    ]);
  });

  it('SPRINT-SCREEN-48 別のカードの保存中に読み直しても、そのカードは移した列のまま', async () => {
    // why: 自分のまだ保存していない変更を、読み直した古い内容で消さないため(docs/design/sync.md)
    const { route } = 待たせる();
    開く(undefined, { 'PATCH /api/tasks/134/state': route });
    const lane = await 準備();
    右の列へドラッグする(lane, 134);
    右の列へドラッグする(lane, 133);
    await waitFor(() => expect(読み込んだ回数()).toBe(2));
    await screen.findByRole('heading', { level: 1, name: 'スプリント 12' });
    expect({ 未着手: 番号(列(lane, '未着手')), 進行中: 番号(列(lane, '進行中')) }).toEqual({ 未着手: [], 進行中: [133, 134] });
  });

  it('SPRINT-SCREEN-49 DevOps 版でまだ状態を変えられなければ、元の列に戻し、準備中と知らせる', async () => {
    // why: DevOps 版のタスクの保存はまだ無いので、何度動かしても失敗する理由を伝えるため(計画 task-state の D11)
    開く({ status: 501, body: { error: 'notImplemented' } });
    const lane = await 準備();
    右の列へドラッグする(lane, 134);
    expect(await screen.findByRole('alert')).toHaveTextContent('この接続では、まだ状態を変えられません(DevOps 版は準備中です)');
    expect(番号(列(lane, '未着手'))).toEqual([134]);
  });

  it('SPRINT-SCREEN-50 タスクが見つからなければ、元の列に戻し、消された可能性を知らせる', async () => {
    // why: DevOps で消されたタスクのカードが残っていたことを伝え、最新の内容に直すため
    開く({ status: 200, body: { kind: 'notFound' } });
    const lane = await 準備();
    右の列へドラッグする(lane, 134);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'このタスクは見つかりません。DevOps で消された可能性があります。最新の内容を読み直しました',
    );
    expect({ 未着手: 番号(列(lane, '未着手')), 読み込んだ回数: 読み込んだ回数() }).toEqual({ 未着手: [134], 読み込んだ回数: 2 });
  });

  it('SPRINT-SCREEN-51 DevOps のログインが要れば、元の列に戻し、ログインの状態を確かめるよう案内する', async () => {
    // why: トークンが切れたときに、何をすれば直るかを伝えるため。文言はスプリント画面の読み込みと同じにする
    開く({ status: 401, body: { error: 'signInRequired' } });
    const lane = await 準備();
    右の列へドラッグする(lane, 134);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'ログインが必要か、この組織に参加していません。接続設定でログインの状態を確かめてください',
    );
    expect(番号(列(lane, '未着手'))).toEqual([134]);
  });
});
