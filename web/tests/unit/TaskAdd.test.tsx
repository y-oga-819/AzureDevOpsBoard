import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import { signedInRoutes, stubApi, type ApiResponse, type Route } from '../support/fake-api';
import { sprintBoard } from '../support/sprint-board';

const 作れた: ApiResponse = { status: 200, body: { kind: 'created', task: { id: 200 } } };

/** スプリント画面をリストで開く。タスクを作る API の応答は create(既定は #200 を作れた) */
const 開く = async (create: Route = 作れた) => {
  stubApi({ ...signedInRoutes(), 'GET /api/sprint-board': { status: 200, body: sprintBoard() }, 'POST /api/tasks': create });
  window.history.pushState({}, '', '/');
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: 'スプリント 12' });
  fireEvent.click(screen.getByRole('button', { name: 'リスト' }));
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
const PBIの段 = () => レーン('#121 SAMLでログインできる');
const チームの段 = () => レーン('チームタスク(ストーリーなし)');
/** その段の「＋」を押して、入力欄を返す */
const 追加を開く = (lane: HTMLElement, name = '＋ タスクを追加') => {
  fireEvent.click(within(lane).getByRole('button', { name }));
  return within(lane).getByRole('textbox', { name: '新しいタスクのタイトル' });
};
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
const 読み込んだ回数 = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input) === '/api/sprint-board').length;
const 失敗 = (status: number, body: unknown): ApiResponse => ({ status, body });

describe('スプリント画面のリストでタスクを追加する', () => {
  it('TASK-ADD-SCREEN-1 リストの PBI の段に「＋ タスクを追加」、チームタスクの段に「＋ チームタスクを追加」を出し、カンバンには出さない', async () => {
    // why: 画面イメージのとおり、リストで話しながら気づいた作業をその段に足せるようにするため。カンバンは画面イメージに無い(計画 task-create)
    await 開く();
    const リスト = {
      PBI: within(PBIの段()).queryByRole('button', { name: '＋ タスクを追加' }) !== null,
      チーム: within(チームの段()).queryByRole('button', { name: '＋ チームタスクを追加' }) !== null,
    };
    fireEvent.click(screen.getByRole('button', { name: 'カンバン' }));
    expect({ リスト, カンバン: screen.queryAllByRole('button', { name: /^＋ / }).length }).toEqual({
      リスト: { PBI: true, チーム: true },
      カンバン: 0,
    });
  });

  it('TASK-ADD-SCREEN-2 「＋ タスクを追加」を押してタイトルを入れ Enter を押すと、PBI の番号と見ているスプリントを送り、スプリント画面を読み直す', async () => {
    // why: その PBI のタスクとして、見ているスプリントに作り、作ったタスクをすぐリストに出すため
    await 開く();
    const before = 読み込んだ回数();
    入れて送る(追加を開く(PBIの段()), 'ログインの監査ログを出す');
    await waitFor(() => expect(読み込んだ回数()).toBe(before + 1));
    expect(送った()).toEqual([{ title: 'ログインの監査ログを出す', parentId: 121, sprintId: 's12' }]);
  });

  it('TASK-ADD-SCREEN-3 作れたら入力欄を空にして開いたままにし、追加した番号を知らせる', async () => {
    // why: 計画やデイリーで続けて何件も足せるようにし、人で絞り込んでいて見えなくても作れたことが分かるようにするため(計画の D1、D7)
    await 開く();
    const input = 追加を開く(PBIの段());
    入れて送る(input, 'ログインの監査ログを出す');
    expect(await within(PBIの段()).findByRole('status')).toHaveTextContent('#200 を追加しました');
    expect({ 値: (input as HTMLInputElement).value, 押せる: !input.hasAttribute('disabled') }).toEqual({ 値: '', 押せる: true });
  });

  it('TASK-ADD-SCREEN-4 「＋ チームタスクを追加」からは、親なしで送る', async () => {
    // why: どの PBI にも入らない作業を、計画外のチームタスクとして足すため
    await 開く();
    入れて送る(追加を開く(チームの段(), '＋ チームタスクを追加'), '証明書の期限を確かめる');
    await waitFor(() => expect(送った()).toEqual([{ title: '証明書の期限を確かめる', parentId: null, sprintId: 's12' }]));
  });

  it('TASK-ADD-SCREEN-5 タイトルを入れたまま入力欄から離れても作らず、文字を残す', async () => {
    // why: 前後のスプリントへ移る、カンバンに切り替えるなどで離れるたびに、意図しないタスクができないようにするため(計画の D1)
    await 開く();
    const input = 追加を開く(PBIの段());
    fireEvent.change(input, { target: { value: '書きかけ' } });
    fireEvent.blur(input);
    expect({ 送った: 送った(), 値: (input as HTMLInputElement).value }).toEqual({ 送った: [], 値: '書きかけ' });
  });

  it('TASK-ADD-SCREEN-6 空のまま入力欄から離れると、何も送らずに閉じる', async () => {
    // why: 押してみただけのときに、空のタスクを作らず、元のボタンに戻すため
    await 開く();
    const input = 追加を開く(PBIの段());
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.blur(input);
    expect({
      送った: 送った(),
      入力欄: within(PBIの段()).queryByRole('textbox', { name: '新しいタスクのタイトル' }),
      ボタン: within(PBIの段()).queryByRole('button', { name: '＋ タスクを追加' }) !== null,
    }).toEqual({ 送った: [], 入力欄: null, ボタン: true });
  });

  it('TASK-ADD-SCREEN-7 作っている間は入力欄に入力できず、二重に作らない', async () => {
    // why: 応答を待つ間に Enter を重ねて押しても、同じタスクを 2 件作らないため
    const { gate, route } = 待たせる();
    await 開く(route);
    const input = 追加を開く(PBIの段());
    入れて送る(input, 'ログインの監査ログを出す');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect({ 押せない: input.hasAttribute('disabled'), 送った: 送った().length }).toEqual({ 押せない: true, 送った: 1 });
    gate.答える?.(作れた);
    await waitFor(() => expect(input).not.toBeDisabled());
  });

  it('TASK-ADD-SCREEN-8 タイトルが長すぎると返されたら、入力を残して上限を知らせる', async () => {
    // why: 書いたタイトルを失わずに、短くして送り直せるようにするため
    await 開く({ status: 200, body: { kind: 'invalidTitle', reason: 'tooLong', maxLength: 255 } });
    const input = 追加を開く(PBIの段());
    入れて送る(input, 'あ'.repeat(256));
    expect(await within(PBIの段()).findByRole('alert')).toHaveTextContent('タイトルは 255 文字までです');
    expect((input as HTMLInputElement).value).toBe('あ'.repeat(256));
  });

  it('TASK-ADD-SCREEN-9 書き込む権限が無ければ、入力を残して PIM の writer を案内する', async () => {
    // why: 作れない理由が権限だと分かれば、PIM で writer を有効にしてから同じタイトルで送り直せるため
    await 開く(失敗(403, { error: 'forbidden' }));
    const input = 追加を開く(PBIの段());
    入れて送る(input, 'ログインの監査ログを出す');
    expect(await within(PBIの段()).findByRole('alert')).toHaveTextContent(
      '書き込む権限がありません。PIM で writer を有効にしてから、もう一度追加してください',
    );
    expect((input as HTMLInputElement).value).toBe('ログインの監査ログを出す');
  });

  it.each([
    {
      id: 'TASK-ADD-SCREEN-10 ログインが要るときは、入力を残して理由を知らせ、スプリント画面を読み直す',
      応答: 失敗(401, { error: 'signInRequired' }),
      文言: 'ログインが必要か、この組織に参加していません。接続設定でログインの状態を確かめてください',
    },
    {
      id: 'TASK-ADD-SCREEN-14 DevOps 版でまだ作れないときは、入力を残して理由を知らせ、スプリント画面を読み直す',
      応答: 失敗(501, { error: 'notImplemented' }),
      文言: 'この接続では、まだタスクを追加できません(DevOps 版は準備中です)',
    },
    {
      id: 'TASK-ADD-SCREEN-15 その他の失敗は、入力を残して理由を知らせ、スプリント画面を読み直す',
      応答: 失敗(503, { error: 'unavailable' }),
      文言: 'タスクを追加できたか確かめられませんでした。リストを確かめてから、もう一度追加してください',
    },
  ])('$id', async ({ 応答, 文言 }) => {
    // why: 応答が届かなくても DevOps では作れていることがあるので、リストを読み直して確かめてから送り直してもらい、二重に作らないため(計画の D10)
    await 開く(応答);
    const before = 読み込んだ回数();
    const input = 追加を開く(PBIの段());
    入れて送る(input, 'ログインの監査ログを出す');
    expect(await within(PBIの段()).findByRole('alert')).toHaveTextContent(文言);
    await waitFor(() => expect(読み込んだ回数()).toBe(before + 1));
    expect((input as HTMLInputElement).value).toBe('ログインの監査ログを出す');
  });

  it('TASK-ADD-SCREEN-11 親の PBI が無いと返されたら、知らせてスプリント画面を読み直す', async () => {
    // why: 見ている間に DevOps で消されたか取り下げられた PBI だと分かるようにし、画面を今の DevOps に合わせるため(計画の D3)
    await 開く({ status: 200, body: { kind: 'parentNotFound' } });
    const before = 読み込んだ回数();
    入れて送る(追加を開く(PBIの段()), 'ログインの監査ログを出す');
    expect(await within(PBIの段()).findByRole('alert')).toHaveTextContent(
      'このストーリーが見つかりません。DevOps で消されたか取り下げられた可能性があります',
    );
    await waitFor(() => expect(読み込んだ回数()).toBe(before + 1));
  });

  it('TASK-ADD-SCREEN-12 日本語入力の変換を確定する Enter では送らない', async () => {
    // why: 変換を確定するたびに、書きかけのタイトルでタスクができないようにするため
    await 開く();
    const input = 追加を開く(PBIの段());
    fireEvent.change(input, { target: { value: 'ログイン' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(送った()).toEqual([]);
  });

  it('TASK-ADD-SCREEN-13 人で絞り込むと、その人のカードの無い段の「＋」は段と一緒に隠れる', async () => {
    // why: 絞り込みで段を隠す決まり(計画 sprint-board の D5)に合わせ、「＋」だけが残って、どの段に足すのか分からなくならないようにするため(計画の D7)
    await 開く();
    fireEvent.click(screen.getByRole('button', { name: 'dev2' }));
    expect({
      タスクを追加: screen.getAllByRole('button', { name: '＋ タスクを追加' }).length,
      チームタスクを追加: screen.queryAllByRole('button', { name: '＋ チームタスクを追加' }).length,
      段: screen.queryByRole('region', { name: '#121 SAMLでログインできる' }),
    }).toEqual({ タスクを追加: 1, チームタスクを追加: 1, 段: null });
  });
});
