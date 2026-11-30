import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import { signedInRoutes, stubApi, type Route } from '../support/fake-api';
import { feature, timeline } from '../support/timeline';

/** 線表を開く。線表の API の応答は response(既定はサンプルデータ) */
const 開く = (response: Route = { status: 200, body: timeline() }, path = '/timeline') => {
  stubApi({ ...signedInRoutes(), 'GET /api/timeline': response });
  window.history.pushState({}, '', path);
  render(<App />);
};
const 列 = (name: string) => screen.getByRole('region', { name });
const カード = (name: string) => screen.getByRole('group', { name });
const 列のFeature = (name: string) =>
  within(列(name))
    .queryAllByRole('group')
    .map((g) => g.getAttribute('aria-label'));
const Storyの開閉 = (name: string) => within(カード(name)).getByRole('button', { name: /^[▶▼] Story/ });
const 説明 = () => screen.getByTestId('timeline-info').textContent;
/** 線表の API を呼んだときの epic の指定 */
const 指定したアプリ = () =>
  vi
    .mocked(fetch)
    .mock.calls.map(([input]) => new URL(String(input), 'http://127.0.0.1:4870'))
    .filter((url) => url.pathname === '/api/timeline')
    .map((url) => url.searchParams.get('epic'));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('線表の画面', () => {
  it('TIMELINE-SCREEN-1 Feature を列ごとに出し、ボトルネックと後に続く件数と進み具合を出す', async () => {
    // why: どの Feature の後ろに多くの Feature が続いていて、早めに設計すべきかを一目で話せるようにする。値はサーバーが決めたものを出すだけ
    開く();
    await screen.findByRole('group', { name: '#110 ログイン' });

    expect({
      見出し: screen.getByRole('heading', { level: 1 }).textContent,
      メニュー: screen.getByRole('link', { name: '線表' }).getAttribute('aria-current'),
      '1 列目': 列のFeature('1 列目'),
      '2 列目': 列のFeature('2 列目'),
      '3 列目': 列のFeature('3 列目'),
      ボトルネック: within(カード('#110 ログイン')).queryByText('ボトルネック') !== null,
      後に: within(カード('#110 ログイン')).getByTestId('after-count').textContent,
      進み具合: within(カード('#111 案件一覧')).getByTestId('story-counts').textContent,
      '#114 のボトルネック': within(カード('#114 案件データの取り込み')).queryByText('ボトルネック') !== null,
    }).toEqual({
      見出し: '線表',
      メニュー: 'page',
      '1 列目': ['#110 ログイン', '#114 案件データの取り込み'],
      '2 列目': ['#111 案件一覧', '#113 監査'],
      '3 列目': ['#112 案件詳細', '#108 通知'],
      ボトルネック: true,
      後に: '後に 4 件',
      進み具合: '完了 0 / 3 ・ 進行中 1',
      '#114 のボトルネック': false,
    });
    expect(説明()).toContain('ボトルネック: #110 ログイン(後に 4 件)');
  });

  it('TIMELINE-SCREEN-2 Story の一覧は閉じた状態で出し、Feature ごとに開け閉めできる', async () => {
    // why: 1 つの Feature に Story が 10 件ほどあると、開いたままでは線表が見づらい(2026-11-30 Yuki)
    開く();
    await screen.findByRole('group', { name: '#111 案件一覧' });
    const 閉じているとき = {
      文字: Storyの開閉('#111 案件一覧').textContent,
      一覧: within(カード('#111 案件一覧')).queryByRole('list'),
    };

    fireEvent.click(Storyの開閉('#111 案件一覧'));
    const 開いたとき = {
      文字: Storyの開閉('#111 案件一覧').textContent,
      Story: within(within(カード('#111 案件一覧')).getByRole('list', { name: '#111 の Story' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
      ほかのFeature: within(カード('#110 ログイン')).queryByRole('list'),
    };
    fireEvent.click(Storyの開閉('#111 案件一覧'));

    expect({ 閉じているとき, 開いたとき, 閉じたあと: within(カード('#111 案件一覧')).queryByRole('list') }).toEqual({
      閉じているとき: { 文字: '▶ Story 3 件', 一覧: null },
      開いたとき: {
        文字: '▼ Story 3 件',
        Story: ['#122 案件一覧を表示できる進行中12', '#126 担当者で案件を絞り込む新規—', '#125 案件一覧をCSVで書き出す未着手—'],
        ほかのFeature: null,
      },
      閉じたあと: null,
    });
  });

  it('TIMELINE-SCREEN-3 Story をすべて開くと全部の Feature の Story が出て、すべて閉じると閉じる', async () => {
    // why: 計画の場で全部の Story を見渡したいときに、1 つずつ開かずに済むようにする
    開く();
    await screen.findByRole('group', { name: '#110 ログイン' });

    fireEvent.click(screen.getByRole('button', { name: 'Story をすべて開く' }));
    const 開いたとき = screen.getAllByRole('list', { name: /の Story$/ }).map((l) => l.getAttribute('aria-label'));
    fireEvent.click(screen.getByRole('button', { name: 'Story をすべて閉じる' }));

    expect({ 開いたとき, 閉じたあと: screen.queryAllByRole('list', { name: /の Story$/ }).length }).toEqual({
      開いたとき: ['#110 の Story', '#111 の Story', '#113 の Story', '#112 の Story'],
      閉じたあと: 0,
    });
  });

  it('TIMELINE-SCREEN-4 完了した Feature は、完了した Feature も出すを選んだときだけ完了の列に出る', async () => {
    // why: 終わった Feature は話の邪魔になるので既定では隠し、振り返るときだけ出す
    開く();
    await screen.findByRole('group', { name: '#110 ログイン' });
    const 既定 = screen.queryByRole('group', { name: '#109 開発環境' });

    fireEvent.click(screen.getByRole('checkbox', { name: '完了した Feature も出す' }));

    expect({ 既定, 出したとき: 列のFeature('完了') }).toEqual({ 既定: null, 出したとき: ['#109 開発環境'] });
  });

  it('TIMELINE-SCREEN-5 Feature を押すと前と後の Feature が強調され、下に先と後の Feature が出る', async () => {
    // why: 「この Feature が遅れると何が待つか」「この Feature は何を待っているか」をたどって話せるようにする
    開く();
    await screen.findByRole('group', { name: '#111 案件一覧' });

    fireEvent.click(within(カード('#111 案件一覧')).getByRole('button', { name: '#111 案件一覧' }));

    const 薄い = screen
      .getAllByRole('group')
      .filter((g) => g.classList.contains('is-dim'))
      .map((g) => g.getAttribute('aria-label'));
    expect({
      薄い,
      押した: within(カード('#111 案件一覧')).getByRole('button', { name: '#111 案件一覧' }).getAttribute('aria-pressed'),
    }).toEqual({
      薄い: ['#113 監査'],
      押した: 'true',
    });
    expect(説明()).toBe(
      '#111 案件一覧先の Feature: #110 ログイン、#114 案件データの取り込み後の Feature: #112 案件詳細、#108 通知(間接も合わせて 2 件)',
    );
  });

  it('TIMELINE-SCREEN-6 別のアプリの依存と循環の知らせを出す', async () => {
    // why: 別のチームを待っていることと、DevOps のリンクの誤り(循環)に気づけるようにする
    開く({
      status: 200,
      body: timeline({
        features: [
          feature(1, 'A', { column: 2, predecessorIds: [2] }),
          feature(2, 'B', { column: 2, predecessorIds: [1] }),
          feature(113, '監査', {
            external: [
              { id: 305, title: '監査ログの保存先を用意する', appTitle: '共通基盤' },
              { id: 307, title: '共通の部品', appTitle: null },
            ],
          }),
        ],
        cycles: [[1, 2]],
        dependency: 'noBottleneck',
      }),
    });
    await screen.findByRole('group', { name: '#113 監査' });

    expect({
      別のアプリ: within(カード('#113 監査'))
        .getAllByTestId('external')
        .map((e) => e.textContent),
      循環: screen.getByRole('alert').textContent,
    }).toEqual({
      別のアプリ: ['別のアプリ「共通基盤」の #305 監査ログの保存先を用意する の後', 'アプリ(Epic)の無い Feature #307 共通の部品 の後'],
      循環: '依存が循環しています: #1、#2',
    });
  });

  it('TIMELINE-SCREEN-7 依存が無いときと、ボトルネックが無いときで、別の案内を出す', async () => {
    // why: 依存が張られていないのか、張られていてボトルネックが無いのかで、話すことが違う
    開く({ status: 200, body: timeline({ features: [feature(1, 'A'), feature(2, 'B')], dependency: 'none' }) });
    await screen.findByRole('group', { name: '#1 A' });
    const 依存なし = 説明();
    cleanup();
    vi.unstubAllGlobals();
    開く({
      status: 200,
      body: timeline({ features: [feature(1, 'A'), feature(2, 'B', { column: 2, predecessorIds: [1] })], dependency: 'noBottleneck' }),
    });
    await screen.findByRole('group', { name: '#1 A' });

    expect({ 依存なし, ボトルネックなし: 説明() }).toEqual({
      依存なし: 'Feature どうしの依存が張られていません',
      ボトルネックなし: '後に 2 件以上続く Feature はありません',
    });
  });

  it('TIMELINE-SCREEN-8 アプリを選び直すと、そのアプリの線表を読む', async () => {
    // why: アプリごとに線表を見る。選んだアプリは URL に残し、開き直しても同じアプリを見られるようにする
    開く();
    await screen.findByRole('group', { name: '#110 ログイン' });
    const 選択肢 = within(screen.getByRole('combobox', { name: 'アプリ' }))
      .getAllByRole('option')
      .map((o) => o.textContent);

    fireEvent.change(screen.getByRole('combobox', { name: 'アプリ' }), { target: { value: '90' } });

    await waitFor(() => expect(指定したアプリ()).toEqual([null, '90']));
    expect({ 選択肢, URL: window.location.search }).toEqual({ 選択肢: ['#90 申請フォーム(完了)', '#100 案件管理アプリ'], URL: '?epic=90' });
  });

  it('TIMELINE-SCREEN-9 未完了の Feature が無いときと Feature が無いときの案内を出す', async () => {
    // why: 何も出ない画面では、読み込めていないのか、出すものが無いのかが分からない
    開く({ status: 200, body: timeline({ features: [feature(91, '申請の入力', { column: 0, done: true })], dependency: 'none' }) });
    const 未完了なし = (await screen.findByTestId('timeline-empty')).textContent;
    cleanup();
    vi.unstubAllGlobals();
    開く({ status: 200, body: timeline({ features: [], dependency: 'none' }) });
    const Featureなし = (await screen.findByTestId('timeline-empty')).textContent;

    expect({ 未完了なし, Featureなし }).toEqual({
      未完了なし: '未完了の Feature はありません(「完了した Feature も出す」で見られます)',
      Featureなし: 'このアプリには Feature がありません',
    });
  });

  it('TIMELINE-SCREEN-10 DevOps 版では、線表はまだ使えないと出す', async () => {
    // why: DevOps 版の読み取りは別のストーリー(#104)。内部の仕組みを見せずに、使えないことだけを伝える
    開く({ status: 501, body: { error: 'notImplemented' } });

    expect((await screen.findByRole('alert')).textContent).toBe('この接続では、まだ線表を使えません(DevOps 版は準備中です)');
  });
});

describe('線表と外の変更の取り込み', () => {
  it('EXTERNAL-CHANGES-SCREEN-18 取り込みで線表も読み直し、準備中の画面があっても取り込みを失敗にしない', async () => {
    // why: 計画の場で線表を開いたままでも、Story の進み具合を DevOps の最新にする。DevOps 版でまだ使えない線表のために、同期できなかったと出し続けない
    let 回数 = 0;
    const 変更あり = { status: 200, body: { kind: 'synced', cursor: 'c1', changedCount: 2, intervalSeconds: 30 } };
    stubApi({
      ...signedInRoutes(),
      'GET /api/sync': 変更あり,
      'GET /api/timeline': () => {
        回数 += 1;
        return 回数 === 1 ? { status: 200, body: timeline() } : { status: 501, body: { error: 'notImplemented' } };
      },
    });
    window.history.pushState({}, '', '/timeline');
    render(<App />);
    const ヘッダー = screen.getByRole('banner');
    await screen.findByRole('group', { name: '#110 ログイン' });
    await within(ヘッダー).findByText(/同期済み/);
    const 開いたときの回数 = 回数;

    fireEvent.click(within(ヘッダー).getByRole('button', { name: '今すぐ同期' }));

    expect(await within(ヘッダー).findByText('DevOps 側の変更を 2 件取り込みました')).toBeTruthy();
    expect({ 読み直した: 回数 > 開いたときの回数, 失敗: within(ヘッダー).queryByText('DevOps と同期できませんでした') }).toEqual({
      読み直した: true,
      失敗: null,
    });
  });
});
