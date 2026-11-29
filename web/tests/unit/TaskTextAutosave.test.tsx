import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiResponse } from '../support/fake-api';
import {
  メモ欄,
  タイトル欄,
  待たせる,
  押せない,
  準備,
  詳細,
  詳細を開く,
  読み終わる,
  読んだ回数,
  送った,
  開く,
} from '../support/task-detail';

afterEach(() => {
  vi.useRealTimers();
});

const 元のタイトル = 'ログイン失敗時のエラー画面';
const タイトルを保存した = (title: string, rev = 5): ApiResponse => ({
  status: 200,
  body: { kind: 'saved', task: { id: 134, rev, title } },
});
const メモを保存した = (memo: string, rev = 5): ApiResponse => ({ status: 200, body: { kind: 'saved', task: { id: 134, rev, memo } } });
/** 入力欄に書いて、離れる */
const 書いて離れる = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};
const 閉じる = (drawer: HTMLElement) => fireEvent.click(within(drawer).getByRole('button', { name: '閉じる' }));
const 開いている詳細 = () => screen.queryByRole('complementary', { name: 'タスク詳細' });

describe('タイトルとメモを自動で保存する', () => {
  it('TASK-DETAIL-SCREEN-20 タイトルを変えて入力欄から離れると、元にした値と新しいタイトルを送り、保存済みの時刻を出してスプリント画面を読み直す', async () => {
    // why: 保存ボタンを押さずに、書き終えたら DevOps に残り、カードのタイトルも変わるようにするため(画面の一覧の全画面の約束)
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 27, 10, 41));
    開く({ 'PATCH /api/tasks/134/title': タイトルを保存した('ログイン失敗時の画面') });
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    書いて離れる(await 読み終わる(drawer), 'ログイン失敗時の画面');
    await within(drawer).findByText(/10:41 保存済み/);
    await waitFor(() => expect(読んだ回数('/api/sprint-board')).toBe(2));
    expect({ 送った: 送った(), 入力: タイトル欄(drawer).value }).toEqual({
      送った: [{ path: '/api/tasks/134/title', body: { base: 元のタイトル, title: 'ログイン失敗時の画面' } }],
      入力: 'ログイン失敗時の画面',
    });
  });

  it('TASK-DETAIL-SCREEN-21 メモを変えて入力欄から離れると、新しいメモを送る', async () => {
    // why: 作業の覚え書きを、DevOps に切り替えずに残せるようにするため
    開く({ 'PATCH /api/tasks/134/memo': メモを保存した('原因はセッション切れ\n画面は別に作る') });
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    await 読み終わる(drawer);
    書いて離れる(メモ欄(drawer), '原因はセッション切れ\n画面は別に作る');
    await within(drawer).findByText(/保存済み/);
    expect(送った()).toEqual([{ path: '/api/tasks/134/memo', body: { base: '', memo: '原因はセッション切れ\n画面は別に作る' } }]);
  });

  it('TASK-DETAIL-SCREEN-22 変えずに入力欄から離れても、何も送らない', async () => {
    // why: 入力欄を通っただけで書き込むと、DevOps の履歴が増え、他の人の変更と競合しやすくなるため
    開く();
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    const title = await 読み終わる(drawer);
    fireEvent.blur(title);
    fireEvent.change(メモ欄(drawer), { target: { value: '書きかけ' } });
    書いて離れる(メモ欄(drawer), '');
    await waitFor(() => expect(within(drawer).queryByText(/保存しています/)).toBeNull());
    expect(送った()).toEqual([]);
  });

  it('TASK-DETAIL-SCREEN-23 変えて保存したあと元の値に戻して離れると、元の値を送る', async () => {
    // why: 元にした値は、読んだ値ではなく前に保存できた値にしないと、戻したことが「変えていない」とみなされて保存されないため
    let 回数 = 0;
    開く({
      'PATCH /api/tasks/134/title': () => {
        回数 += 1;
        return 回数 === 1 ? タイトルを保存した('仮のタイトル') : タイトルを保存した(元のタイトル, 6);
      },
    });
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    書いて離れる(await 読み終わる(drawer), '仮のタイトル');
    await within(drawer).findByText(/保存済み/);
    書いて離れる(タイトル欄(drawer), 元のタイトル);
    await waitFor(() => expect(送った()).toHaveLength(2));
    expect(送った()[1]).toEqual({ path: '/api/tasks/134/title', body: { base: '仮のタイトル', title: 元のタイトル } });
  });

  it('TASK-DETAIL-SCREEN-24 タイトルを保存している間にメモから離れると、タイトルの保存が終わってからメモを送る', async () => {
    // why: 1 つのタスクへの保存を 1 件ずつ順に送り、前の保存の結果を次の保存の元にするため(計画 task-text-autosave の D3)
    const { gate, route } = 待たせる();
    開く({ 'PATCH /api/tasks/134/title': route, 'PATCH /api/tasks/134/memo': メモを保存した('メモ', 6) });
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    書いて離れる(await 読み終わる(drawer), '新しいタイトル');
    書いて離れる(メモ欄(drawer), 'メモ');
    await waitFor(() => expect(gate.答える).toBeDefined());
    const 待っている間 = 送った().map((s) => s.path);
    gate.答える?.(タイトルを保存した('新しいタイトル'));
    await waitFor(() => expect(送った()).toHaveLength(2));
    expect({ 待っている間, あと: 送った().map((s) => s.path) }).toEqual({
      待っている間: ['/api/tasks/134/title'],
      あと: ['/api/tasks/134/title', '/api/tasks/134/memo'],
    });
  });

  it('TASK-DETAIL-SCREEN-25 保存している間に続けて入力しても、保存の応答で入力が消えない', async () => {
    // why: 入力欄は保存中も入力できる。応答の値で入力欄を書き換えると、続けて書いた文字が消えるため(計画 task-text-autosave の D8)
    const { gate, route } = 待たせる();
    開く({ 'PATCH /api/tasks/134/memo': route });
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    await 読み終わる(drawer);
    書いて離れる(メモ欄(drawer), '一行目');
    await waitFor(() => expect(gate.答える).toBeDefined());
    fireEvent.change(メモ欄(drawer), { target: { value: '一行目\n二行目' } });
    gate.答える?.(メモを保存した('一行目'));
    await within(drawer).findByText(/保存済み/);
    expect(メモ欄(drawer).value).toBe('一行目\n二行目');
  });

  it('TASK-DETAIL-SCREEN-26 書きかけのまま詳細を読み直しても、書きかけの入力は残る', async () => {
    // why: カンバンの保存や競合のあとに詳細を読み直す。読み直しで書きかけを消すと、書いた内容が黙って失われるため
    let 読んだ = 0;
    開く({
      'GET /api/tasks/134': () => {
        読んだ += 1;
        return 読んだ === 1 ? 詳細() : 詳細({ rev: 5, assignee: { displayName: 'dev2' } });
      },
      'PATCH /api/tasks/134/assignee': { status: 200, body: { kind: 'conflict' } },
    });
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    await 読み終わる(drawer);
    fireEvent.change(メモ欄(drawer), { target: { value: '書きかけのメモ' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '自分にする' }));
    await within(drawer).findByText('dev2');
    expect(メモ欄(drawer).value).toBe('書きかけのメモ');
  });

  it('TASK-DETAIL-SCREEN-27 タイトルを空にすると、元のタイトルに戻し、空にできないと知らせる', async () => {
    // why: DevOps はタイトルが空の作業項目を保存できない。空のまま残すと、保存されていない入力が保存済みに見えるため(計画 task-text-autosave の D1)
    開く({ 'PATCH /api/tasks/134/title': { status: 200, body: { kind: 'invalidTitle', reason: 'empty' } } });
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    書いて離れる(await 読み終わる(drawer), '   ');
    await within(drawer).findByText('タイトルは空にできないので、元に戻しました');
    expect(タイトル欄(drawer).value).toBe(元のタイトル);
  });

  it('TASK-DETAIL-SCREEN-28 長すぎれば、入力を残したまま上限を知らせる', async () => {
    // why: 長すぎる入力を消すと、書いた文が失われる。どこまで縮めればよいかを、サーバーが返した上限で伝えるため
    開く({ 'PATCH /api/tasks/134/title': { status: 200, body: { kind: 'invalidTitle', reason: 'tooLong', maxLength: 255 } } });
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    const 長い = 'あ'.repeat(256);
    書いて離れる(await 読み終わる(drawer), 長い);
    await within(drawer).findByText('タイトルは 255 文字までです。短くしてから入力欄を離れてください');
    expect(タイトル欄(drawer).value).toBe(長い);
  });

  it('TASK-DETAIL-SCREEN-29 他の人が同じ項目を先に変えていたら、入力を残し、DevOps の最新を並べて出す', async () => {
    // why: 同じ項目を両方が変えたときだけ利用者に選んでもらう(ADR-0009)。もう一度離れると、最新を見た上での自分の内容として保存するため(計画 task-text-autosave の D6)
    let 回数 = 0;
    開く({
      'PATCH /api/tasks/134/title': () => {
        回数 += 1;
        return 回数 === 1
          ? { status: 200, body: { kind: 'conflict', latest: { rev: 5, title: '他の人のタイトル' } } }
          : タイトルを保存した('自分のタイトル', 6);
      },
    });
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    書いて離れる(await 読み終わる(drawer), '自分のタイトル');
    const 最新 = await within(drawer).findByRole<HTMLInputElement>('textbox', { name: 'DevOps の最新のタイトル' });
    const 見えたもの = {
      入力: タイトル欄(drawer).value,
      最新: 最新.value,
      読み取り専用: 最新.readOnly,
      知らせ: within(drawer).getByRole('alert').textContent,
    };
    fireEvent.blur(タイトル欄(drawer));
    await waitFor(() => expect(within(drawer).queryByRole('textbox', { name: 'DevOps の最新のタイトル' })).toBeNull());
    expect({ 見えたもの, もう一度: 送った()[1] }).toEqual({
      見えたもの: {
        入力: '自分のタイトル',
        最新: '他の人のタイトル',
        読み取り専用: true,
        知らせ: '他の人が先にタイトルを変えていました。DevOps の最新を見て、残す内容に直してから入力欄を離れてください',
      },
      もう一度: { path: '/api/tasks/134/title', body: { base: '他の人のタイトル', title: '自分のタイトル' } },
    });
  });

  it('TASK-DETAIL-SCREEN-30 保存に失敗したら、入力を残し、変えられなかったと知らせる', async () => {
    // why: DevOps に届かなかった入力を消すと、書き直しになるため。もう一度離れると送り直せる
    開く({ 'PATCH /api/tasks/134/memo': { status: 502, body: { error: 'unavailable' } } });
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    await 読み終わる(drawer);
    書いて離れる(メモ欄(drawer), '届かないメモ');
    await within(drawer).findByText('タスクを変えられませんでした。少し待ってから、もう一度操作してください');
    expect(メモ欄(drawer).value).toBe('届かないメモ');
  });

  it('TASK-DETAIL-SCREEN-31 保存中に閉じても送りきり、保存できなかった入力は開き直すと残っている', async () => {
    // why: 書いてすぐ × を押すことはよくある。閉じたときに書いた内容が消えると、保存されたかどうかが分からなくなるため(計画 task-text-autosave の D4)
    const { gate, route } = 待たせる();
    開く({ 'PATCH /api/tasks/134/memo': route });
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    await 読み終わる(drawer);
    書いて離れる(メモ欄(drawer), '閉じる前のメモ');
    閉じる(drawer);
    await waitFor(() => expect(gate.答える).toBeDefined());
    gate.答える?.({ status: 502, body: { error: 'unavailable' } });
    await screen.findByText(/タスク #134/);
    const 開き直した = await 詳細を開く(`#134 ${元のタイトル}`);
    await 読み終わる(開き直した);
    expect(メモ欄(開き直した).value).toBe('閉じる前のメモ');
  });

  it('TASK-DETAIL-SCREEN-32 閉じたあとに保存できなければ、スプリント画面でタスクの番号付きで知らせる', async () => {
    // why: 閉じたあとはタスク詳細が無い。どのタスクの入力が保存されていないかを、スプリント画面で伝えるため(計画 task-text-autosave の D10)
    const { gate, route } = 待たせる();
    開く({ 'PATCH /api/tasks/134/title': route });
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    書いて離れる(await 読み終わる(drawer), '閉じる前のタイトル');
    閉じる(drawer);
    await waitFor(() => expect(gate.答える).toBeDefined());
    gate.答える?.({ status: 502, body: { error: 'unavailable' } });
    expect((await screen.findByRole('alert')).textContent).toBe(
      'タスク #134: タスクを変えられませんでした。少し待ってから、もう一度操作してください',
    );
    expect(開いている詳細()).toBeNull();
  });

  it('TASK-DETAIL-SCREEN-33 書きかけか保存中の変更があれば、ページを離れるときに確認を出し、無ければ出さない', async () => {
    // why: タブを閉じたり再読み込みしたりすると、保存していない入力は失われる。失われるものが無いときに確認を出すと、確認が無視されるようになるため(計画 task-text-autosave の D5)
    const { gate, route } = 待たせる();
    開く({ 'PATCH /api/tasks/134/memo': route });
    await 準備();
    const 離れる = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    await 読み終わる(drawer);
    const 何も無い = 離れる();
    fireEvent.change(メモ欄(drawer), { target: { value: '書きかけ' } });
    const 書きかけ = 離れる();
    fireEvent.blur(メモ欄(drawer));
    await waitFor(() => expect(gate.答える).toBeDefined());
    const 保存中 = 離れる();
    gate.答える?.(メモを保存した('書きかけ'));
    await within(drawer).findByText(/保存済み/);
    expect({ 何も無い, 書きかけ, 保存中, 保存したあと: 離れる() }).toEqual({
      何も無い: false,
      書きかけ: true,
      保存中: true,
      保存したあと: false,
    });
  });

  it('TASK-DETAIL-SCREEN-34 タイトルかメモの保存中は、担当のボタンと状態を押せない', async () => {
    // why: 担当と状態は読んだ rev で競合を決める。タイトルの保存で rev が進む間に送ると、自分の保存どうしで競合するため(計画 task-text-autosave の D8)
    const { gate, route } = 待たせる();
    開く({ 'PATCH /api/tasks/134/title': route });
    await 準備();
    const drawer = await 詳細を開く(`#134 ${元のタイトル}`);
    書いて離れる(await 読み終わる(drawer), '新しいタイトル');
    await waitFor(() => expect(gate.答える).toBeDefined());
    const 担当 = within(drawer).getByRole('button', { name: '自分にする' });
    const 状態 = within(drawer).getByRole('combobox', { name: '状態' });
    const 保存中 = { 担当: 押せない(担当), 状態: 押せない(状態) };
    gate.答える?.(タイトルを保存した('新しいタイトル'));
    await within(drawer).findByText(/保存済み/);
    expect({ 保存中, あと: { 担当: 押せない(担当), 状態: 押せない(状態) } }).toEqual({
      保存中: { 担当: true, 状態: true },
      あと: { 担当: false, 状態: false },
    });
  });
});
