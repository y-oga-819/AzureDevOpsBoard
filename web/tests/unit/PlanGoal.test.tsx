import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import type { Plan } from '../../src/api/backlog';
import { signedInRoutes, stubApi, type ApiResponse, type Route } from '../support/fake-api';
import { S13_ID, backlog, backlogRows, plan, teamTasks } from '../support/backlog';
import { sprintBoard } from '../support/sprint-board';

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

const ゴール12 = 'ログインから案件一覧の表示までを、顧客デモで動かして見せられる状態にする';
const ラベル = 'スプリントゴール(最初は仮置きでOK。ストーリーを選んだら確定)';

/** 送ったゴールをそのまま「保存できた」と返す */
const 保存できる: Route = (_url, init) => {
  const { goal } = JSON.parse(String(init?.body)) as { goal: string };
  return { status: 200, body: { kind: 'saved', goal: goal.trim() } };
};

/** バックログ画面を開く。スプリント 13 を選ぶと、ゴールの無いスプリント 13 の計画を返す */
const 開く = (routes: Record<string, Route> = {}) => {
  const planOf = (sprint: string | null): Plan =>
    sprint === S13_ID ? { ...plan(), selected: { id: S13_ID, name: 'スプリント 13' }, goal: '', cards: [], teamTasks: [] } : plan();
  stubApi({
    ...signedInRoutes(),
    'GET /api/sprint-board': { status: 200, body: sprintBoard() },
    'GET /api/backlog': (url) => ({ status: 200, body: backlog(backlogRows(), teamTasks(), planOf(url.searchParams.get('sprint'))) }),
    'PUT /api/plan/s12/goal': 保存できる,
    'PUT /api/plan/s13/goal': 保存できる,
    ...routes,
  });
  window.history.pushState({}, '', '/backlog');
  render(<App />);
};
const 計画 = () => screen.getByRole('tabpanel', { name: 'スプリント計画' });
const 欄 = () => within(計画()).getByRole<HTMLTextAreaElement>('textbox', { name: ラベル });
const 欄を待つ = async () => {
  await screen.findByRole('tabpanel', { name: 'スプリント計画' });
  return 欄();
};
const 送ったもの = (sprint: string) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([input, init]) => init?.method === 'PUT' && String(input) === `/api/plan/${sprint}/goal`)
    .map(([, init]) => JSON.parse(String(init?.body)) as unknown);
const 進める = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const 様子 = () => within(計画()).getByTestId('goal-status').textContent;

describe('計画のペインでゴールを仮置きする', () => {
  it('SPRINT-GOAL-SCREEN-1 計画するスプリントの下に、画面イメージの文言でゴールの入力欄を出し、選んだスプリントのゴールを入れる', async () => {
    // why: スプリントプランニングで、今のゴールを見ながら PBI を選び、その場で言葉を直せるようにするため(画面イメージのスプリント計画タブ、#19)
    開く();
    const 入力欄 = await 欄を待つ();
    const 並び = [within(計画()).getByRole('combobox', { name: '計画するスプリント' }), 入力欄];
    expect({
      ゴール: 入力欄.value,
      スプリントの下: (並び[0] as Node).compareDocumentPosition(入力欄) & Node.DOCUMENT_POSITION_FOLLOWING,
    }).toEqual({ ゴール: ゴール12, スプリントの下: Node.DOCUMENT_POSITION_FOLLOWING });
    fireEvent.change(within(計画()).getByRole('combobox', { name: '計画するスプリント' }), { target: { value: S13_ID } });
    await waitFor(() => expect(欄().value).toBe(''));
  });

  it('SPRINT-GOAL-SCREEN-2 入力欄から離れると、元にした値と書いたゴールを送り、保存した時刻を出す', async () => {
    // why: 書いたゴールを手で保存しなくても、メモ用のタスクに残り、残ったことが分かるようにするため(ADR-0024、PBI 詳細の「保存済み」とそろえる。計画 sprint-goal の D2)
    vi.setSystemTime(new Date(2026, 10, 27, 12, 6));
    開く();
    const 入力欄 = await 欄を待つ();
    fireEvent.change(入力欄, { target: { value: '担当者ごとに絞り込んで顧客デモする' } });
    fireEvent.blur(入力欄);
    await waitFor(() => expect(様子()).toContain('12:06 保存済み'));
    expect({ 送った: 送ったもの('s12'), 欄: 欄().value }).toEqual({
      送った: [{ base: ゴール12, goal: '担当者ごとに絞り込んで顧客デモする' }],
      欄: '担当者ごとに絞り込んで顧客デモする',
    });
  });

  it('SPRINT-GOAL-SCREEN-3 3 秒手を止めると、離れなくても保存する', async () => {
    // why: 入力欄に書いたまま計画の話し合いを続けても、書いたゴールが メモ用のタスクに残るようにするため。打っている間は送らず、DevOps の履歴を増やしすぎない
    開く();
    const 入力欄 = await 欄を待つ();
    fireEvent.change(入力欄, { target: { value: '担当' } });
    await 進める(2000);
    fireEvent.change(入力欄, { target: { value: '担当者ごと' } });
    await 進める(2900);
    const 途中 = 送ったもの('s12').length;
    await 進める(200);
    await waitFor(() => expect(送ったもの('s12')).toEqual([{ base: ゴール12, goal: '担当者ごと' }]));
    expect(途中).toBe(0);
  });

  it('SPRINT-GOAL-SCREEN-4 他の人が先にゴールを変えていたら比較パネルを出し、選んだ内容で続ける', async () => {
    // why: 他の人が直したゴールを黙って上書きせず、両方を見て残す内容を選べるようにするため(タスクのメモと同じ。計画 sprint-goal の D8)
    let 回 = 0;
    開く({
      'PUT /api/plan/s12/goal': (url, init) => {
        回 += 1;
        return 回 === 1
          ? { status: 200, body: { kind: 'conflict', latest: '他の人のゴール', both: '自分のゴール\n他の人のゴール' } }
          : (保存できる(url, init) as ApiResponse);
      },
    });
    const 入力欄 = await 欄を待つ();
    fireEvent.change(入力欄, { target: { value: '自分のゴール' } });
    fireEvent.blur(入力欄);
    const panel = await within(計画()).findByRole('group', { name: 'ゴールが競合しています' });
    const 見えるもの = {
      ボタン: within(panel)
        .getAllByRole('button')
        .map((b) => b.textContent),
      最新: within(panel).getByText('DevOps の最新').nextSibling?.textContent,
    };
    fireEvent.click(within(panel).getByRole('button', { name: '両方を残して編集' }));
    const 両方 = 欄().value;
    fireEvent.blur(欄());
    await waitFor(() => expect(送ったもの('s12')).toHaveLength(2));
    expect({ 見えるもの, 両方, 二回目: 送ったもの('s12')[1] }).toEqual({
      見えるもの: { ボタン: ['両方を残して編集', 'DevOps の内容を使う', '自分の内容で上書き'], 最新: '他の人のゴール' },
      両方: '自分のゴール\n他の人のゴール',
      二回目: { base: '他の人のゴール', goal: '自分のゴール\n他の人のゴール' },
    });
  });

  it('SPRINT-GOAL-SCREEN-5 送れなかったら、理由を出して入力を残す', async () => {
    // why: 保存できなかったことを黙って済ませず、書いたゴールを失わずに保存し直せるようにするため(計画 sprint-goal の D3)
    開く({ 'PUT /api/plan/s12/goal': { status: 500, body: { error: 'failed' } } });
    const 入力欄 = await 欄を待つ();
    fireEvent.change(入力欄, { target: { value: 'デモ\n次の節' } });
    fireEvent.blur(入力欄);
    expect({ 理由がある: (await within(計画()).findByRole('alert')).textContent !== '', 欄: 欄().value }).toEqual({
      理由がある: true,
      欄: 'デモ\n次の節',
    });
  });

  it('SPRINT-GOAL-SCREEN-6 書きかけのまま計画するスプリントを変えると、前のスプリントのゴールとして保存する', async () => {
    // why: 書きかけのゴールが、切り替えた先のスプリントのゴールに混ざったり、黙って消えたりしないようにするため(チェックの付け外しと同じ。計画 sprint-goal の D7)
    開く();
    const 入力欄 = await 欄を待つ();
    fireEvent.change(入力欄, { target: { value: 'スプリント 12 のゴール' } });
    fireEvent.change(within(計画()).getByRole('combobox', { name: '計画するスプリント' }), { target: { value: S13_ID } });
    await waitFor(() => expect(送ったもの('s12')).toEqual([{ base: ゴール12, goal: 'スプリント 12 のゴール' }]));
    await waitFor(() => expect(欄().value).toBe(''));
    expect(送ったもの('s13')).toEqual([]);
  });

  it('SPRINT-GOAL-SCREEN-7 書きかけのゴールがあるときにブラウザを閉じようとすると、確認を出す', async () => {
    // why: 書いたゴールを保存する前にタブを閉じて、黙って失わないようにするため(タスク・PBI・計画のチェックと同じ。計画 sprint-goal の D9)
    開く();
    const 離れる = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const 入力欄 = await 欄を待つ();
    const 前 = 離れる();
    fireEvent.change(入力欄, { target: { value: '書きかけ' } });
    const 書きかけ = 離れる();
    fireEvent.blur(入力欄);
    await waitFor(() => expect(様子()).toContain('保存済み'));
    expect({ 前, 書きかけ, 保存後: 離れる() }).toEqual({ 前: false, 書きかけ: true, 保存後: false });
  });

  it('SPRINT-GOAL-SCREEN-8 3 秒止まって保存しても、打っている途中の末尾の空白や改行は消さず、離れると除く', async () => {
    // why: 次の行を書こうと改行して考えている間に、保存で改行が消えてカーソルが飛ばないようにするため。サーバーは前後の空白を除いて保存する(計画 sprint-goal の 3-2)
    開く();
    const 入力欄 = await 欄を待つ();
    fireEvent.change(入力欄, { target: { value: '担当者ごとに絞り込む\n' } });
    await 進める(3100);
    await waitFor(() => expect(様子()).toContain('保存済み'));
    const 止まったあと = { 欄: 欄().value, 送った: 送ったもの('s12') };
    fireEvent.change(欄(), { target: { value: '担当者ごとに絞り込む\n ' } });
    await 進める(3100);
    const 空白だけ足したあと = 送ったもの('s12').length;
    fireEvent.blur(欄());
    await waitFor(() => expect(欄().value).toBe('担当者ごとに絞り込む'));
    expect({ 止まったあと, 空白だけ足したあと, 離れたあと: 送ったもの('s12').length }).toEqual({
      止まったあと: { 欄: '担当者ごとに絞り込む\n', 送った: [{ base: ゴール12, goal: '担当者ごとに絞り込む\n' }] },
      空白だけ足したあと: 1,
      離れたあと: 1,
    });
  });

  it('SPRINT-GOAL-SCREEN-9 ゴールを読めない接続では入力欄を使えず、準備中と出す', async () => {
    // why: DevOps 版はメモ用のタスクをまだ読み書きできないので、空の入力欄に書いて保存できずに書いた内容を失わないようにするため(計画 sprint-goal の D11、sprint-notes の D6)
    開く({ 'GET /api/backlog': { status: 200, body: backlog(backlogRows(), teamTasks(), { ...plan(), goal: null }) } });
    const 入力欄 = await 欄を待つ();
    expect({ 使えない: 入力欄.disabled, 理由: within(計画()).getByTestId('goal-status').textContent }).toEqual({
      使えない: true,
      理由: 'この接続では、まだスプリントゴールを使えません(DevOps 版は準備中です)',
    });
  });

  it('SPRINT-GOAL-SCREEN-10 ゴールを書き換えられない接続で送ると、スプリントゴールをまだ変えられないと出し、入力を残す', async () => {
    // why: DevOps 版ではゴールを読めても書き込みは準備中(#157)なので、何を変えられないのかを「タスク」でなく「スプリントゴール」と分かるように出すため(計画 devops-sprint-notes-read の D4)
    開く({ 'PUT /api/plan/s12/goal': { status: 501, body: { error: 'notImplemented' } } });
    const 入力欄 = await 欄を待つ();
    fireEvent.change(入力欄, { target: { value: 'デモ' } });
    fireEvent.blur(入力欄);
    expect({ 理由: (await within(計画()).findByRole('alert')).textContent, 欄: 欄().value }).toEqual({
      理由: 'この接続では、まだスプリントゴールを変えられません(DevOps 版は準備中です)',
      欄: 'デモ',
    });
  });
});
