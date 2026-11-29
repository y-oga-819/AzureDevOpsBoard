import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_B, type ApiResponse, type Route } from '../support/fake-api';
import { sprintBoard } from '../support/sprint-board';
import { メモ欄, タイトル欄, 待たせる, 準備, 詳細, 詳細を開く, 読み終わる, 読んだ回数, 開く } from '../support/task-detail';

beforeEach(() => {
  // 間隔ごとの取り込みを進めるため、時計を差し替える。findBy の待ちが止まらないよう、実際の時間でも進める
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date(2026, 10, 27, 10, 41));
});
afterEach(() => {
  vi.useRealTimers();
});

/** 取り込みの API の応答 */
const 取り込んだ = (changedCount: number | null, cursor = 'c1', intervalSeconds = 30): ApiResponse => ({
  status: 200,
  body: { kind: 'synced', cursor, changedCount, intervalSeconds },
});
/** 取り込みの API。呼ばれるたびに次の応答を返し、最後の応答を繰り返す。送られた起点を覚える */
const 取り込み = (...responses: Route[]) => {
  const 起点: (string | null)[] = [];
  const route: Route = (url, init) => {
    起点.push(url.searchParams.get('cursor'));
    const response = responses[Math.min(起点.length - 1, responses.length - 1)];
    if (response === undefined) throw new Error('応答がありません');
    return typeof response === 'function' ? response(url, init) : response;
  };
  return { 起点, route };
};
const ヘッダー = () => screen.getByRole('banner');
const 今すぐ同期 = () => within(ヘッダー()).getByRole<HTMLButtonElement>('button', { name: '今すぐ同期' });
const 進める = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);
const 取り込みました = /DevOps 側の変更を \d+ 件取り込みました/;

describe('外の変更を取り込む', () => {
  it('EXTERNAL-CHANGES-SCREEN-1 開くと起点なしで取り込み、成功したらヘッダーに同期済みの時刻を出す', async () => {
    // why: DevOps の最新を見ているかを、問い合わせが成功したときだけ伝えるため(計画 external-changes-sync の D4)
    const { gate, route } = 待たせる();
    const sync = 取り込み(route);
    開く({ 'GET /api/sync': sync.route });
    await 準備();
    await waitFor(() => expect(gate.答える).toBeDefined());
    const 待っている間 = within(ヘッダー()).queryByText(/同期済み/);
    gate.答える?.(取り込んだ(0));
    await within(ヘッダー()).findByText('DevOps と同期済み 10:41');
    expect({ 待っている間, 起点: sync.起点 }).toEqual({ 待っている間: null, 起点: [null] });
  });

  it('EXTERNAL-CHANGES-SCREEN-2 最初の取り込みで変更があれば、読み直すが、取り込みの知らせは出さない', async () => {
    // why: 最初の回は、開く直前の変更をスプリント画面の読み込みと二重に数えている見込みが高いため(計画 external-changes-sync の D4)
    開く({ 'GET /api/sync': 取り込み(取り込んだ(3)).route });
    await 準備();
    await within(ヘッダー()).findByText(/同期済み/);
    await waitFor(() => expect(読んだ回数('/api/sprint-board')).toBe(2));
    expect(within(ヘッダー()).queryByText(取り込みました)).toBeNull();
  });

  it('EXTERNAL-CHANGES-SCREEN-3 応答の間隔ごとに、前の応答の起点を付けて取り込む', async () => {
    // why: 接続設定で選んだ間隔(30 秒か 60 秒)で、前の回から先の変更だけを問い合わせるため(計画 external-changes-sync の D5)
    const sync = 取り込み(取り込んだ(0, 'c1', 60), 取り込んだ(0, 'c2', 60));
    開く({ 'GET /api/sync': sync.route });
    await 準備();
    await within(ヘッダー()).findByText(/同期済み/);
    await 進める(30);
    const 三十秒後 = [...sync.起点];
    await 進める(30);
    await waitFor(() => expect(sync.起点).toHaveLength(2));
    expect({ 三十秒後, 六十秒後: sync.起点 }).toEqual({ 三十秒後: [null], 六十秒後: [null, 'c1'] });
  });

  it('EXTERNAL-CHANGES-SCREEN-4 他の人の変更があれば件数を知らせ、スプリント画面と開いているタスク詳細を読み直す', async () => {
    // why: 他の人が変えたことに気づき、開き直さずに最新を見ながら話せるようにするため
    開く({ 'GET /api/sync': 取り込み(取り込んだ(0), 取り込んだ(2, 'c2')).route });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    await within(ヘッダー()).findByText(/同期済み/);
    await 進める(30);
    await within(ヘッダー()).findByText('DevOps 側の変更を 2 件取り込みました');
    await waitFor(() => expect(読んだ回数('/api/tasks/134')).toBe(2));
    expect(読んだ回数('/api/sprint-board')).toBe(2);
  });

  it('EXTERNAL-CHANGES-SCREEN-5 変更が無ければ、読み直さず、前の取り込みの知らせを消す', async () => {
    // why: 変更の無い回に DevOps を余分に呼ばず、古い知らせを残さないため(計画 external-changes-sync の D1、D6)
    開く({ 'GET /api/sync': 取り込み(取り込んだ(0), 取り込んだ(1, 'c2'), 取り込んだ(0, 'c3')).route });
    await 準備();
    await within(ヘッダー()).findByText(/同期済み/);
    await 進める(30);
    await within(ヘッダー()).findByText(取り込みました);
    await waitFor(() => expect(読んだ回数('/api/sprint-board')).toBe(2));
    await 進める(30);
    await waitFor(() => expect(within(ヘッダー()).queryByText(取り込みました)).toBeNull());
    expect(読んだ回数('/api/sprint-board')).toBe(2);
  });

  it('EXTERNAL-CHANGES-SCREEN-6 起点が古すぎれば、全部読み直したと知らせる', async () => {
    // why: タブを長く隠したあとは数えずに読み直すので、件数の代わりに読み直したことを伝えるため(計画 external-changes-sync の D9)
    開く({ 'GET /api/sync': 取り込み(取り込んだ(0), 取り込んだ(null, 'c2')).route });
    await 準備();
    await within(ヘッダー()).findByText(/同期済み/);
    await 進める(30);
    await within(ヘッダー()).findByText('しばらく取り込んでいなかったので、最新の内容を読み直しました');
    await waitFor(() => expect(読んだ回数('/api/sprint-board')).toBe(2));
  });

  it('EXTERNAL-CHANGES-SCREEN-7 「今すぐ同期」を押すと、間隔を待たずに取り込む', async () => {
    // why: 会議で「今変えました」と言われたときに、30 秒待たずに確かめられるようにするため
    const sync = 取り込み(取り込んだ(0), 取り込んだ(1, 'c2'));
    開く({ 'GET /api/sync': sync.route });
    await 準備();
    await within(ヘッダー()).findByText(/同期済み/);
    fireEvent.click(今すぐ同期());
    await within(ヘッダー()).findByText('DevOps 側の変更を 1 件取り込みました');
    expect(sync.起点).toEqual([null, 'c1']);
  });

  it('EXTERNAL-CHANGES-SCREEN-8 取り込みの途中は「今すぐ同期」を押せない', async () => {
    // why: 取り込みを 1 本ずつにし、応答の順が入れ替わって起点が戻り、同じ変更を二重に数えないため
    const { gate, route } = 待たせる();
    開く({ 'GET /api/sync': 取り込み(取り込んだ(0), route).route });
    await 準備();
    await within(ヘッダー()).findByText(/同期済み/);
    fireEvent.click(今すぐ同期());
    await waitFor(() => expect(gate.答える).toBeDefined());
    const 途中 = 今すぐ同期().disabled;
    gate.答える?.(取り込んだ(0, 'c2'));
    await waitFor(() => expect(今すぐ同期().disabled).toBe(false));
    expect(途中).toBe(true);
  });

  it('EXTERNAL-CHANGES-SCREEN-9 取り込みで読み直しても、書きかけのタイトルとメモは消えない', async () => {
    // why: 他の人の変更を取り込むたびに書いている途中の文が消えると、取り込みのせいで入力が失われるため(計画 task-text-autosave の D4)
    let 読んだ = 0;
    開く({
      'GET /api/sync': 取り込み(取り込んだ(0), 取り込んだ(1, 'c2')).route,
      'GET /api/tasks/134': () => {
        読んだ += 1;
        return 読んだ === 1 ? 詳細() : 詳細({ rev: 5, title: '他の人のタイトル', memo: '他の人のメモ' });
      },
    });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    fireEvent.change(タイトル欄(drawer), { target: { value: '書きかけのタイトル' } });
    fireEvent.change(メモ欄(drawer), { target: { value: '書きかけのメモ' } });
    await within(ヘッダー()).findByText(/同期済み/);
    await 進める(30);
    await waitFor(() => expect(読んだ).toBe(2));
    await within(ヘッダー()).findByText(取り込みました);
    expect({ タイトル: タイトル欄(drawer).value, メモ: メモ欄(drawer).value }).toEqual({
      タイトル: '書きかけのタイトル',
      メモ: '書きかけのメモ',
    });
  });

  it('EXTERNAL-CHANGES-SCREEN-10 取り込みで読み直しても、保存中のカードと、保存したが読み直しがまだのカードは戻らない', async () => {
    // why: DevOps の索引に載る前の読み直しで、自分が動かしたカードが元の列に戻って見えないようにするため(計画 task-state)
    const { gate, route } = 待たせる();
    開く({
      'GET /api/sync': 取り込み(取り込んだ(0), 取り込んだ(1, 'c2')).route,
      'PATCH /api/tasks/136/state': route,
      'PATCH /api/tasks/137/state': { status: 200, body: { kind: 'saved', task: { id: 137, rev: 9, state: 'inProgress' } } },
    });
    await 準備();
    const lane = screen.getByRole('region', { name: '#122 案件一覧を表示できる' });
    const 動かす = (id: number) => {
      const card = within(lane)
        .getAllByRole('listitem')
        .find((li) => li.textContent?.includes(`#${id} `));
      const to = within(lane).getByRole('list', { name: '進行中' });
      if (card === undefined) throw new Error(`#${id} のカードがありません`);
      fireEvent.dragStart(card);
      fireEvent.dragOver(to);
      fireEvent.drop(to);
      fireEvent.dragEnd(card);
    };
    動かす(137);
    await waitFor(() => expect(読んだ回数('/api/sprint-board')).toBe(2));
    動かす(136);
    await within(ヘッダー()).findByText(/同期済み/);
    await 進める(30);
    await waitFor(() => expect(読んだ回数('/api/sprint-board')).toBe(3));
    const 進行中 = within(within(lane).getByRole('list', { name: '進行中' }))
      .getAllByRole('listitem')
      .map((li) => li.textContent ?? '');
    gate.答える?.({ status: 200, body: { kind: 'saved', task: { id: 136, rev: 8, state: 'inProgress' } } });
    expect({ 保存中: 進行中.some((t) => t.includes('#136 ')), 保存した: 進行中.some((t) => t.includes('#137 ')) }).toEqual({
      保存中: true,
      保存した: true,
    });
  });

  it('EXTERNAL-CHANGES-SCREEN-11 詳細の保存中に取り込みの読み直しが重なっても、保存した内容を古い読み取りで戻さず、次の操作は保存した内容を元にして送る', async () => {
    // why: 古い読み取りで戻ると、保存したのに画面が前の値になり、次の操作が古い値を見た値として送って競合するため(計画 conflict-resolution)
    const 古い読み取り = 待たせる();
    let 読んだ = 0;
    開く({
      'GET /api/sync': 取り込み(取り込んだ(0), 取り込んだ(1, 'c2')).route,
      'GET /api/tasks/134': () => {
        読んだ += 1;
        return 読んだ === 1 ? 詳細() : 古い読み取り.route(new URL('http://127.0.0.1/'));
      },
      'PATCH /api/tasks/134/assignee': {
        status: 200,
        body: { kind: 'saved', task: { id: 134, rev: 5, assignee: { displayName: 'dev1' }, assignedToMe: true } },
      },
      'PATCH /api/tasks/134/state': { status: 200, body: { kind: 'saved', task: { id: 134, rev: 6, state: 'done' } } },
    });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    await within(ヘッダー()).findByText(/同期済み/);
    await 進める(30);
    await waitFor(() => expect(古い読み取り.gate.答える).toBeDefined());
    fireEvent.click(within(drawer).getByRole('button', { name: '自分にする' }));
    await within(drawer).findByRole('button', { name: '外す' });
    古い読み取り.gate.答える?.(詳細());
    await 進める(1);
    const 担当 = within(drawer).queryByRole('button', { name: '外す' }) !== null;
    fireEvent.click(within(drawer).getByRole('button', { name: '外す' }));
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.filter(([input]) => String(input) === '/api/tasks/134/assignee')).toHaveLength(2),
    );
    const 外すを送った = vi.mocked(fetch).mock.calls.filter(([input]) => String(input) === '/api/tasks/134/assignee')[1];
    expect({ 担当, 送った: JSON.parse(String(外すを送った?.[1]?.body)) }).toEqual({ 担当: true, 送った: { base: 'me', assignee: null } });
  });

  it('EXTERNAL-CHANGES-SCREEN-12 取り込みの読み直しに失敗しても、スプリント画面と詳細の中身を残し、次の回に同じ起点でもう一度取り込む', async () => {
    // why: 一度の読み直しの失敗で画面が丸ごと消えると会議が止まる。起点を進めないので、取りこぼさずに次の回で読み直せる
    let 読んだ = 0;
    const sync = 取り込み(取り込んだ(0), 取り込んだ(1, 'c2'));
    開く({
      'GET /api/sync': sync.route,
      'GET /api/sprint-board': () => {
        読んだ += 1;
        return 読んだ === 2 ? { status: 502, body: { error: 'unavailable' } } : { status: 200, body: sprintBoard() };
      },
    });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    await within(ヘッダー()).findByText(/同期済み/);
    await 進める(30);
    await within(ヘッダー()).findByText('DevOps と同期できませんでした');
    const 残っている = {
      スプリント: screen.queryByRole('heading', { level: 1, name: 'スプリント 12' }) !== null,
      詳細: タイトル欄(drawer).value,
    };
    await 進める(30);
    await waitFor(() => expect(sync.起点).toHaveLength(3));
    expect({ 残っている, 起点: sync.起点 }).toEqual({
      残っている: { スプリント: true, 詳細: 'ログイン失敗時のエラー画面' },
      起点: [null, 'c1', 'c1'],
    });
  });

  it('EXTERNAL-CHANGES-SCREEN-13 DevOps が混み合っていれば、待つ秒数を知らせ、待つ秒数と間隔の長いほうだけ待ってから取り込む', async () => {
    // why: 混み合っている DevOps を言われたより早く呼ぶと、混み合いを悪くするため(計画 external-changes-sync の D7)
    const sync = 取り込み(取り込んだ(0), { status: 429, body: { error: 'throttled', retryAfterSeconds: 90 } }, 取り込んだ(0, 'c2'));
    開く({ 'GET /api/sync': sync.route });
    await 準備();
    await within(ヘッダー()).findByText(/同期済み/);
    await 進める(30);
    await within(ヘッダー()).findByText('DevOps が混み合っています。90 秒後に取り込みます');
    await 進める(60);
    const 六十秒後 = sync.起点.length;
    await 進める(30);
    await waitFor(() => expect(sync.起点).toHaveLength(3));
    expect(六十秒後).toBe(2);
  });

  it('EXTERNAL-CHANGES-SCREEN-14 DevOps に届かなければ、同期できなかったと出し、次の間隔でまた取り込む', async () => {
    // why: 一時的に届かないだけなら、待てば直るので取り込みを続けるため(計画 external-changes-sync の D7)
    const sync = 取り込み(取り込んだ(0), { status: 502, body: { error: 'unavailable' } }, 取り込んだ(0, 'c2'));
    開く({ 'GET /api/sync': sync.route });
    await 準備();
    await within(ヘッダー()).findByText(/同期済み/);
    await 進める(30);
    await within(ヘッダー()).findByText('DevOps と同期できませんでした');
    await 進める(30);
    await within(ヘッダー()).findByText(/同期済み/);
    expect(sync.起点).toEqual([null, 'c1', 'c1']);
  });

  it('EXTERNAL-CHANGES-SCREEN-15 ログインが要るときは、案内を出し、取り込みを止める', async () => {
    // why: 待っても直らない失敗で、DevOps を呼び続けないため。「今すぐ同期」で再開できる(計画 external-changes-sync の D7)
    const sync = 取り込み(取り込んだ(0), { status: 401, body: { error: 'signInRequired' } });
    開く({ 'GET /api/sync': sync.route });
    await 準備();
    await within(ヘッダー()).findByText(/同期済み/);
    await 進める(30);
    await within(ヘッダー()).findByText('ログインが必要か、この組織に参加していません。接続設定でログインの状態を確かめてください');
    await 進める(120);
    expect(sync.起点).toHaveLength(2);
  });

  it('EXTERNAL-CHANGES-SCREEN-16 DevOps 版で準備中なら、同期の表示を出さず、取り込みを止める', async () => {
    // why: まだ作っていない取り込みのために、失敗の表示を出し続けないため
    const sync = 取り込み({ status: 501, body: { error: 'notImplemented' } });
    開く({ 'GET /api/sync': sync.route });
    await 準備();
    await waitFor(() => expect(sync.起点).toHaveLength(1));
    await 進める(60);
    expect({
      回数: sync.起点.length,
      表示: within(ヘッダー()).queryByText(/同期/),
      ボタン: within(ヘッダー()).queryByRole('button', { name: '今すぐ同期' }),
    }).toEqual({ 回数: 1, 表示: null, ボタン: null });
  });

  it('EXTERNAL-CHANGES-SCREEN-17 接続設定が無ければ同期の表示を出さず、接続設定を保存すると起点なしから取り込み直す', async () => {
    // why: 接続先が変わると前の起点は意味が無い。保存したら、新しい接続先の今から数え始めるため(計画 external-changes-sync の D10)
    let 設定済み = false;
    const sync = 取り込み(() => (設定済み ? 取り込んだ(0, 'b1') : { status: 200, body: { kind: 'notConfigured' } }));
    開く({
      'GET /api/sync': sync.route,
      'PUT /api/connection/settings': (_url, init) => {
        設定済み = true;
        return { status: 200, body: { kind: 'saved', settings: JSON.parse(String(init?.body)) } };
      },
    });
    await 準備();
    await waitFor(() => expect(sync.起点).toHaveLength(1));
    const 設定なし = within(ヘッダー()).queryByRole('button', { name: '今すぐ同期' });
    fireEvent.click(screen.getByRole('link', { name: '接続設定' }));
    await screen.findByRole('option', { name: 'チームA', selected: true });
    fireEvent.change(screen.getByLabelText('チーム'), { target: { value: TEAM_B.id } });
    fireEvent.click(screen.getByRole('button', { name: '保存してスプリント画面へ' }));
    await within(ヘッダー()).findByText('DevOps と同期済み 10:41');
    expect({ 設定なし, 起点: sync.起点 }).toEqual({ 設定なし: null, 起点: [null, null] });
  });
});
