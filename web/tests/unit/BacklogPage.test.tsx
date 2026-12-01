import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import type { Backlog } from '../../src/api/backlog';
import { signedInRoutes, stubApi, type ApiResponse, type Route } from '../support/fake-api';
import { backlog, backlogRows, plan, teamTasks } from '../support/backlog';
import { sprintBoard } from '../support/sprint-board';

/** バックログ画面を開く。バックログの API の応答は response(既定はサンプルデータ) */
const 開く = (response: Route = { status: 200, body: backlog() }, routes: Record<string, Route> = {}) => {
  stubApi({ ...signedInRoutes(), 'GET /api/sprint-board': { status: 200, body: sprintBoard() }, 'GET /api/backlog': response, ...routes });
  window.history.pushState({}, '', '/backlog');
  render(<App />);
};
const 一覧 = () => screen.findByRole('list', { name: 'ストーリーの一覧' });
const 行 = (name: string) => screen.getByRole('listitem', { name });
/** 行の中の文字(タスクを開いていないとき) */
const 行の文字 = (name: string) => {
  const r = 行(name);
  return {
    順番: within(r).getByTestId('rank').textContent,
    件数: within(r).queryByTestId('count')?.textContent ?? null,
    状態: within(r).getByTestId('state').textContent,
    スプリント: within(r).getByTestId('sprints').textContent,
  };
};
const 開閉 = (name: string) => within(行(name)).getByRole('button', { name: /タスクを(表示|隠す)/ });
const 失敗 = (status: number, body: unknown): ApiResponse => ({ status, body });
/** その API を呼んだ回数 */
const 読んだ回数 = (path: string) =>
  vi.mocked(fetch).mock.calls.filter(([input]) => new URL(String(input), 'http://127.0.0.1:4870').pathname === path).length;

describe('バックログ画面の一覧', () => {
  it('BACKLOG-SCREEN-1 PBI ごとに、順番、番号とタイトル、件数、状態、スプリントのバッジを出し、タスクが無ければ件数を、スプリントが無ければバッジの代わりに「—」を出す', async () => {
    // why: リファインメントで上から順に、どの PBI がどこまで進み、どのスプリントで扱ったかを話すため。値はサーバーが決めたものを出すだけにする
    開く();
    const list = await 一覧();
    expect({
      見出し: screen.getByRole('heading', { level: 1 }).textContent,
      行: within(list)
        .getAllByRole('listitem')
        .map((li) => li.getAttribute('aria-label')),
      '#122': 行の文字('#122 案件一覧を表示できる'),
      '#124': 行の文字('#124 案件の詳細画面'),
      '#127': 行の文字('#127 ログアウトできる'),
      メニュー: screen.getByRole('link', { name: 'バックログ' }).getAttribute('aria-current'),
    }).toEqual({
      見出し: 'プロダクトバックログ',
      行: ['#122 案件一覧を表示できる', '#126 担当者で案件を絞り込む', '#124 案件の詳細画面', '#127 ログアウトできる'],
      '#122': { 順番: '1', 件数: '(1/3)', 状態: '進行中', スプリント: '1112' },
      '#124': { 順番: '3', 件数: '(0/2)', 状態: '未着手', スプリント: '—' },
      '#127': { 順番: '4', 件数: null, 状態: '新規', スプリント: '—' },
      メニュー: 'page',
    });
  });

  it('BACKLOG-SCREEN-2 計画するスプリントのバッジを目立たせ、重ねたときと読み上げでスプリントの名前を出す', async () => {
    // why: 計画するスプリントにもう入っている PBI を一覧で見分けるため。丸い番号だけでは何のスプリントか分からないので、名前も出す(計画の Q3、Q4)
    開く();
    await 一覧();
    const badges = within(行('#122 案件一覧を表示できる')).getAllByRole('img');
    expect(
      badges.map((b) => [b.textContent, b.getAttribute('aria-label'), b.getAttribute('title'), b.classList.contains('is-planning')]),
    ).toEqual([
      ['11', 'スプリント 11', 'スプリント 11', false],
      ['12', 'スプリント 12(計画するスプリント)', 'スプリント 12', true],
    ]);
  });

  it('BACKLOG-SCREEN-3 ▶ でタスクを開いて状態と番号とタイトルとスプリント(無ければ「未設定」)を出し、▼ で閉じる', async () => {
    // why: リファインメントで PBI の中のタスクを見て、分解が足りているかを話すため。閉じれば一覧を見渡せる
    開く();
    await 一覧();
    const 閉じているとき = {
      文字: 開閉('#124 案件の詳細画面').textContent,
      開いている: 開閉('#124 案件の詳細画面').getAttribute('aria-expanded'),
    };
    fireEvent.click(開閉('#124 案件の詳細画面'));
    const tasks = within(行('#124 案件の詳細画面')).getByRole('list', { name: '#124 のタスク' });
    const 開いたとき = {
      文字: 開閉('#124 案件の詳細画面').textContent,
      開いている: 開閉('#124 案件の詳細画面').getAttribute('aria-expanded'),
      タスク: within(tasks)
        .getAllByRole('listitem')
        .map((li) => [
          within(li).getByTestId('state').textContent,
          within(li).getByTestId('title').textContent,
          within(li).getByTestId('sprint').textContent,
        ]),
    };
    fireEvent.click(開閉('#124 案件の詳細画面'));
    expect({
      閉じているとき,
      開いたとき,
      閉じたあと: within(行('#124 案件の詳細画面')).queryByRole('list', { name: '#124 のタスク' }),
    }).toEqual({
      閉じているとき: { 文字: '▶', 開いている: 'false' },
      開いたとき: {
        文字: '▼',
        開いている: 'true',
        タスク: [
          ['未着手', '#150 詳細APIを作る', '未設定'],
          ['進行中', '#151 詳細画面のレイアウト', '未設定'],
        ],
      },
      閉じたあと: null,
    });
  });

  it('BACKLOG-SCREEN-4 タスクの無い PBI を開くと、タスクはまだありませんと出す', async () => {
    // why: 開いても何も出ないと、読み込めていないのかタスクが無いのか分からないため(計画の 3-5 の 9)
    開く();
    await 一覧();
    fireEvent.click(開閉('#127 ログアウトできる'));
    expect(within(行('#127 ログアウトできる')).getByText('タスクはまだありません')).toBeInTheDocument();
  });

  it('BACKLOG-SCREEN-6 未完了の PBI が無ければ、無いと出す', async () => {
    // why: 空の一覧だけだと、読み込めていないのか PBI が無いのか分からないため(計画の 3-5 の 10)
    開く({ status: 200, body: backlog([]) });
    expect(await screen.findByText('未完了のストーリーはありません')).toBeInTheDocument();
  });
});

describe('バックログ画面を読み込めないとき', () => {
  it('BACKLOG-SCREEN-7 接続設定が無ければ接続設定へ移り、読み込めなければ理由を出す', async () => {
    // why: 初めて起動した人は接続設定へ案内し、読み込めないときは利用者にできること(ログインし直す、待つ、開き直す)が分かるようにするため。DevOps 版はまだ準備中と出す
    開く({ status: 200, body: { kind: 'notConfigured' } satisfies Backlog });
    await screen.findByRole('heading', { level: 1, name: '接続設定' });
    const 移った先 = window.location.pathname;
    cleanup();
    開く(失敗(429, { error: 'throttled', retryAfterSeconds: 7 }));
    const 混み合い = (await screen.findByRole('alert')).textContent;
    cleanup();
    開く(失敗(501, { error: 'notImplemented' }));
    const 準備中 = (await screen.findByRole('alert')).textContent;
    cleanup();
    開く(失敗(500, { error: 'internal' }));
    const 分からない = (await screen.findByRole('alert')).textContent;
    expect({ 移った先, 混み合い, 準備中, 分からない }).toEqual({
      移った先: '/connect',
      混み合い: 'DevOps が混み合っています。7 秒後に画面を開き直してください',
      準備中: 'この接続では、まだバックログ画面を使えません(DevOps 版は準備中です)',
      分からない: 'バックログ画面を読み込めませんでした。画面を開き直してください',
    });
  });
});

describe('バックログ画面を読み直す', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** 1 回目は変更なし、2 回目からは他の人の変更が 1 件ある取り込み */
  const 二回目に変更あり = (): Route => {
    let n = 0;
    return () => {
      n += 1;
      return { status: 200, body: { kind: 'synced', cursor: `c${n}`, changedCount: n === 1 ? 0 : 1, intervalSeconds: 30 } };
    };
  };

  it('BACKLOG-SCREEN-5 読み直しても、開いていた PBI は開いたまま', async () => {
    // why: リファインメントの最中に他の人の変更を取り込んでも、話している PBI のタスクが閉じないようにするため(計画の 3-2 の展開の表)
    let n = 0;
    開く(
      () => {
        n += 1;
        const rows = backlogRows();
        return { status: 200, body: backlog(n === 1 ? rows : rows.map((r) => (r.id === 124 ? { ...r, title: '案件の詳細画面(改)' } : r))) };
      },
      { 'GET /api/sync': 二回目に変更あり() },
    );
    await 一覧();
    fireEvent.click(開閉('#124 案件の詳細画面'));
    await vi.advanceTimersByTimeAsync(30_000);
    await screen.findByRole('listitem', { name: '#124 案件の詳細画面(改)' });
    expect(within(行('#124 案件の詳細画面(改)')).queryByRole('list', { name: '#124 のタスク' })).not.toBeNull();
  });

  it('BACKLOG-SCREEN-8 他の人の変更を取り込んだら、バックログ画面も読み直す', async () => {
    // why: バックログ画面を開いたまま、他の人が DevOps でタスクを動かしたことを、開き直さずに見られるようにするため
    開く({ status: 200, body: backlog() }, { 'GET /api/sync': 二回目に変更あり() });
    await 一覧();
    const 最初 = 読んだ回数('/api/backlog');
    await vi.advanceTimersByTimeAsync(30_000);
    await waitFor(() => expect(読んだ回数('/api/backlog')).toBe(最初 + 1));
  });
});

describe('Epic で絞ったバックログ画面', () => {
  const 案件管理アプリ = { id: 100, name: '案件管理アプリ' };

  it('BACKLOG-SCREEN-9 Epic で絞っているときは、一覧の上に絞っている Epic と接続設定へのリンクを出し、0 件ならその Epic のストーリーが無いと出す', async () => {
    // why: 絞っていることが見えないと、ストーリーが消えたと思われるため。どこで変えられるかも出す(計画 epic-select の D3)
    開く({ status: 200, body: backlog(backlogRows(), teamTasks(), plan(), 案件管理アプリ) });
    await 一覧();
    const 知らせ = screen.getByTestId('epic-filter');
    expect({
      文: 知らせ.textContent,
      リンク: within(知らせ).getByRole('link', { name: '接続設定' }).getAttribute('href'),
    }).toEqual({ 文: 'Epic「案件管理アプリ」のストーリーだけを出しています。接続設定で変えられます', リンク: '/connect' });
    cleanup();
    開く({ status: 200, body: backlog([], teamTasks(), plan(), 案件管理アプリ) });
    expect(await screen.findByText('Epic「案件管理アプリ」の未完了のストーリーはありません')).toBeInTheDocument();
  });

  it('BACKLOG-SCREEN-10 計画のペインで、一覧に無いストーリーのカードは押しても詳細を開かない', async () => {
    // why: 計画のペインは Epic で絞らないので、別の Epic のストーリーのカードも出る。詳細は一覧の行から作るので、開くと「一覧からなくなりました」になり書きかけを捨ててしまうため(計画 epic-select の D7)
    開く({
      status: 200,
      body: backlog(
        backlogRows().filter((r) => r.id !== 126),
        teamTasks(),
        plan(),
        案件管理アプリ,
      ),
    });
    await 一覧();
    const カード = screen.getByRole('region', { name: '#126 担当者で案件を絞り込む' });
    expect({
      ボタン: within(カード).queryByRole('button', { name: '#126 担当者で案件を絞り込む' }),
      文字: within(カード).getByText('#126 担当者で案件を絞り込む') !== null,
    }).toEqual({ ボタン: null, 文字: true });
  });
});
