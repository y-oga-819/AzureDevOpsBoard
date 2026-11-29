import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import { signedInRoutes, stubApi, type ApiResponse, type Route } from '../support/fake-api';
import { sprintBoard } from '../support/sprint-board';

/** スプリント画面を開く。状態を変える API の応答は save(既定は保存できた) */
const 開く = (save: Route = (url) => 保存できた(url)) => {
  stubApi({ ...signedInRoutes(), 'GET /api/sprint-board': { status: 200, body: sprintBoard() }, 'PATCH /api/tasks/134/state': save, 'PATCH /api/tasks/133/state': save });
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
/** 状態を変える API に送った要求(パスと本文) */
const 送った = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === 'PATCH')
    .map(([input, init]) => ({ path: String(input), body: JSON.parse(String(init?.body)) as unknown }));
const 押せない = (button: HTMLElement) => (button as HTMLButtonElement).disabled;
const 読み込んだ回数 = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input) === '/api/sprint-board').length;
const 準備 = async () => {
  await screen.findByRole('heading', { level: 1, name: 'スプリント 12' });
  return レーン('#121 SAMLでログインできる');
};

describe('カンバンでタスクの状態を変える', () => {
  it('SPRINT-SCREEN-38 カードを別の列へドラッグすると、すぐその列に移り、読んだ rev と新しい状態を送る', async () => {
    // why: デイリースクラムで話しながら、DevOps に切り替えずにカードを動かせるようにするため。保存を待たずに画面を変える(ADR-0009)
    const { route } = 待たせる();
    開く(route);
    const lane = await 準備();
    ドラッグする(カード(lane, 134), 列(lane, '進行中'));
    expect({ 未着手: 番号(列(lane, '未着手')), 進行中: 番号(列(lane, '進行中')), 送った: 送った() }).toEqual({
      未着手: [],
      進行中: [133, 134],
      送った: [{ path: '/api/tasks/134/state', body: { rev: 4, state: 'inProgress' } }],
    });
  });

  it('SPRINT-SCREEN-39 ▶ を押すと右の列へ移す', async () => {
    // why: ドラッグを使えない人やキーボードでも、状態を変えられるようにするため(計画 task-state の D1)
    const { route } = 待たせる();
    開く(route);
    const lane = await 準備();
    fireEvent.click(within(カード(lane, 133)).getByRole('button', { name: '右の列へ移す' }));
    expect({ 完了: 番号(列(lane, '完了')), 送った: 送った() }).toEqual({
      完了: [131, 132, 133],
      送った: [{ path: '/api/tasks/133/state', body: { rev: 3, state: 'done' } }],
    });
  });

  it('SPRINT-SCREEN-40 最初の列の ◀ と最後の列の ▶ は押せない', async () => {
    // why: 無い列へ移せるように見せないため
    開く();
    const lane = await 準備();
    expect({
      未着手の左: 押せない(within(カード(lane, 134)).getByRole('button', { name: '左の列へ移す' })),
      未着手の右: 押せない(within(カード(lane, 134)).getByRole('button', { name: '右の列へ移す' })),
      完了の右: 押せない(within(カード(lane, 131)).getByRole('button', { name: '右の列へ移す' })),
    }).toEqual({ 未着手の左: true, 未着手の右: false, 完了の右: true });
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
    // why: 前の保存の rev のまま次の操作を送り、自分の変更どうしで競合しないようにするため(計画 task-state の D3)
    const { route } = 待たせる();
    開く(route);
    const lane = await 準備();
    fireEvent.click(within(カード(lane, 134)).getByRole('button', { name: '右の列へ移す' }));
    const card = カード(lane, 134);
    expect({
      ドラッグ: card.getAttribute('draggable'),
      左: 押せない(within(card).getByRole('button', { name: '左の列へ移す' })),
      右: 押せない(within(card).getByRole('button', { name: '右の列へ移す' })),
    }).toEqual({ ドラッグ: 'false', 左: true, 右: true });
  });

  it('SPRINT-SCREEN-43 保存できたら、スプリント画面を読み直す', async () => {
    // why: レーンの件数や「完了した PBI」に畳むかは、サーバーが計算し直したものを出すため(画面に業務ルールを書かない)
    開く();
    const lane = await 準備();
    fireEvent.click(within(カード(lane, 134)).getByRole('button', { name: '右の列へ移す' }));
    await waitFor(() => expect(読み込んだ回数()).toBe(2));
  });

  it('SPRINT-SCREEN-44 他の人が先に変えていたら、元の列に戻し、最新を読み直したと知らせる', async () => {
    // why: 他の人の変更を上書きせず、最新の内容を見てから動かし直してもらうため(計画 task-state の D7)
    開く({ status: 200, body: { kind: 'conflict' } });
    const lane = await 準備();
    fireEvent.click(within(カード(lane, 134)).getByRole('button', { name: '右の列へ移す' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('他の人が先にこのタスクを変えていたので、最新の内容を読み直しました。もう一度動かしてください');
    expect({ 未着手: 番号(列(lane, '未着手')), 読み込んだ回数: 読み込んだ回数() }).toEqual({ 未着手: [134], 読み込んだ回数: 2 });
  });

  it('SPRINT-SCREEN-45 書き込む権限が無ければ、元の列に戻し、PIM の writer を案内する', async () => {
    // why: PIM の writer が切れているときに、動いたように見せたままにしないため
    開く({ status: 403, body: { error: 'forbidden' } });
    const lane = await 準備();
    fireEvent.click(within(カード(lane, 134)).getByRole('button', { name: '右の列へ移す' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('書き込む権限がありません。PIM で writer を有効にしてから、もう一度動かしてください');
    expect(番号(列(lane, '未着手'))).toEqual([134]);
  });

  it('SPRINT-SCREEN-46 保存に失敗したら、元の列に戻し、変えられなかったと知らせる', async () => {
    // why: DevOps に届かなかった変更を、保存できたように見せないため
    開く({ status: 502, body: { error: 'unavailable' } });
    const lane = await 準備();
    fireEvent.click(within(カード(lane, 134)).getByRole('button', { name: '右の列へ移す' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('状態を変えられませんでした。少し待ってから、もう一度動かしてください');
    expect(番号(列(lane, '未着手'))).toEqual([134]);
  });
});
