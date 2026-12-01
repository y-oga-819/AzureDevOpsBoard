import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import type { Plan } from '../../src/api/backlog';
import type { SprintBoard } from '../../src/api/sprint-board';
import { S12_ID, S13_ID, backlog, backlogRows, plan } from '../support/backlog';
import { signedInRoutes, stubApi, type ApiResponse, type Route } from '../support/fake-api';
import { sprintBoard } from '../support/sprint-board';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** 計画のペインで選んだスプリントごとのバックログの応答。sprint の指定が無いか s12 なら既定のスプリント 12 */
const 選んだ計画 = (id: string | null): Plan => {
  const base = plan();
  if (id === S13_ID) return { ...base, selected: { id: S13_ID, name: 'スプリント 13' }, cards: [], teamTasks: [], goal: '' };
  if (id === 'none') return { ...base, sprints: [], selected: null, cards: [], teamTasks: [], goal: null };
  return base;
};
const バックログ: Route = (url) => ({ status: 200, body: backlog(backlogRows(), undefined, 選んだ計画(url.searchParams.get('sprint'))) });

/** そのパスで画面を開く。state は画面の移動の履歴の state(入口から渡す値) */
const 開く = (path: string, routes: Record<string, Route> = {}, state: unknown = null) => {
  stubApi({
    ...signedInRoutes(),
    'GET /api/sprint-board': { status: 200, body: sprintBoard() },
    'GET /api/backlog': バックログ,
    ...routes,
  });
  window.history.pushState(state === null ? null : { usr: state, key: 'entry', idx: 0 }, '', path);
  render(<App />);
};
const 読んだ = (path: string) => vi.mocked(fetch).mock.calls.some(([input]) => String(input) === path);
const 計画のペイン = () => screen.findByRole('tabpanel', { name: 'スプリント計画' });
const 選んでいるスプリント = async () =>
  within(await 計画のペイン()).getByRole<HTMLSelectElement>('combobox', { name: '計画するスプリント' }).value;
const 一覧 = () => screen.findByRole('list', { name: 'ストーリーの一覧' });
/** 計画のペインで計画するスプリントを選び、PBI の詳細を開く */
const 詳細を開く = async (name: string, sprint: string | null = S13_ID) => {
  await 一覧();
  if (sprint !== null) {
    fireEvent.change(within(await 計画のペイン()).getByRole('combobox', { name: '計画するスプリント' }), { target: { value: sprint } });
    await waitFor(() => expect(読んだ(`/api/backlog?sprint=${sprint}`)).toBe(true));
  }
  fireEvent.click(within(screen.getByRole('listitem', { name })).getByRole('button', { name }));
  return screen.getByRole('tabpanel', { name: '詳細' });
};
const 追加ボタン = (pane: HTMLElement) => within(pane).queryByRole<HTMLButtonElement>('button', { name: /^スプリント .*に追加/ });

describe('スプリント画面から計画のペインへ', () => {
  it('PLAN-ENTRY-SCREEN-1 スプリント画面に「次のスプリントを計画」のリンクを出し、押すとバックログ画面の計画のペインでそのスプリントを選んで読む', async () => {
    // why: プランニングを始めるときに、計画のペインでスプリントを選び直す手間と、今のスプリントに入れてしまう選び間違いを減らすため(計画 plan-entry)
    開く('/');
    fireEvent.click(await screen.findByRole('link', { name: '次のスプリントを計画' }));
    expect(await 選んでいるスプリント()).toBe(S13_ID);
    expect({
      読んだ: 読んだ(`/api/backlog?sprint=${S13_ID}`),
      既定で読んだ: 読んだ('/api/backlog'),
      タブ: screen.getByRole('tab', { name: 'スプリント計画' }).getAttribute('aria-selected'),
      アドレス: window.location.pathname + window.location.search,
    }).toEqual({ 読んだ: true, 既定で読んだ: false, タブ: 'true', アドレス: '/backlog' });
  });

  it('PLAN-ENTRY-SCREEN-2 次に計画するスプリントが無ければ、「次のスプリントを計画」を出さない', async () => {
    // why: 押しても次のスプリントを選べず、今のスプリントを選んだペインに着いて、選び間違いの元になるため(計画 plan-entry の D2)
    開く('/', { 'GET /api/sprint-board': { status: 200, body: sprintBoard({ planNext: null }) } });
    await screen.findByRole('heading', { level: 1, name: 'スプリント 12' });
    expect(screen.queryByRole('link', { name: '次のスプリントを計画' })).toBeNull();
  });

  it('PLAN-ENTRY-SCREEN-3 空の状態で次に始まるスプリントがあれば、案内の文と「スプリント N の計画を始める」のリンクを出し(見出しの右には出さない)、押すと計画のペインでそのスプリントを選ぶ。無ければ出さない', async () => {
    // why: スプリントの始まる前や合間に開いたとき、そのまま次のスプリントの計画に進めるようにするため(計画 plan-entry の D3)
    const 空 = (planNext: { id: string; name: string } | null): ApiResponse => ({
      status: 200,
      body: {
        kind: 'noCurrentSprint',
        today: '2026-12-08',
        reason: { kind: 'between', next: { name: 'スプリント 13', startDate: '2026-12-09', finishDate: '2026-12-22' } },
        previous: { id: S12_ID },
        next: { id: S13_ID },
        planNext,
        devOps: null,
      } satisfies SprintBoard,
    });
    開く('/', { 'GET /api/sprint-board': 空(null) });
    await screen.findByRole('region', { name: '今日を含むスプリントはありません' });
    const 無いとき = {
      文: screen.queryByText(/バックログからストーリーを選んで/),
      リンク: screen.queryByRole('link', { name: /の計画を始める$/ }),
    };
    cleanup();

    開く('/', { 'GET /api/sprint-board': 空({ id: S13_ID, name: 'スプリント 13' }) });
    const region = await screen.findByRole('region', { name: '今日を含むスプリントはありません' });
    expect({
      無いとき,
      本文: within(region).getByText(/次のスプリントは/).textContent,
      見出しの右: screen.queryByRole('link', { name: '次のスプリントを計画' }),
    }).toEqual({
      無いとき: { 文: null, リンク: null },
      本文: '次のスプリントは スプリント 13(12/9(水)〜12/22(火))です。バックログからストーリーを選んで、スプリントの計画を始めましょう。',
      見出しの右: null,
    });
    fireEvent.click(within(region).getByRole('link', { name: 'スプリント 13 の計画を始める' }));
    expect(await 選んでいるスプリント()).toBe(S13_ID);
  });

  it('PLAN-ENTRY-SCREEN-7 履歴の state の計画するスプリントが文字列でなければ使わず、使ったら消して、再読み込みでは既定に戻る', async () => {
    // why: 履歴の state は画面の外からも書けるので、形の違う値をサーバーに送らないため。消さないと、ペインで選び直したあとの再読み込みで入口のスプリントに戻ってしまう(計画 plan-entry の D4)
    開く('/backlog', {}, { planSprint: 13 });
    expect(await 選んでいるスプリント()).toBe(S12_ID);
    const 数字のとき = vi
      .mocked(fetch)
      .mock.calls.filter(([input]) => String(input).startsWith('/api/backlog'))
      .map(([input]) => String(input));
    cleanup();

    開く('/backlog', {}, { planSprint: S13_ID });
    expect(await 選んでいるスプリント()).toBe(S13_ID);
    await waitFor(() => expect((window.history.state as { usr?: unknown } | null)?.usr ?? null).toBeNull());
    expect(数字のとき).toEqual(['/api/backlog']);
  });
});

describe('PBI の詳細から計画に入れる', () => {
  it('PLAN-ENTRY-SCREEN-4 PBI の詳細に「スプリント 13 に追加(未完了タスク 2件)」を出し、押すと計画のペインで選んだスプリントに入れて、結果を詳細に出し、一覧を読み直す', async () => {
    // why: リファインメント中に PBI の詳細を見ながら、左の一覧から右のペインへドラッグし直さずに、次のスプリントへ入れられるようにするため(計画 plan-entry の D6、D8)
    開く('/backlog', { 'POST /api/plan/s13/pbis/124': { status: 200, body: { kind: 'saved', added: 2, skipped: 0 } } });
    const pane = await 詳細を開く('#124 案件の詳細画面');
    const button = 追加ボタン(pane);
    expect(button?.textContent).toBe('スプリント 13 に追加(未完了タスク 2件)');
    const 読んだ回数 = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input) === `/api/backlog?sprint=${S13_ID}`).length;
    const 押す前 = 読んだ回数();
    fireEvent.click(button as HTMLButtonElement);
    expect(await within(pane).findByText('#124 のタスクを 2 件、スプリント 13 に入れました')).toBeInTheDocument();
    await waitFor(() => expect(読んだ回数()).toBeGreaterThan(押す前));
    expect(screen.getByRole('tab', { name: '詳細' }).getAttribute('aria-selected')).toBe('true');
  });

  it('PLAN-ENTRY-SCREEN-5 タスク分解を作るときと入れるものが無いときと実施中のスプリントのときは文言を変え、入れるものが無ければ押せず、送っている間も押せない', async () => {
    // why: 押したら何が起きるか(タスク分解ができる、何も入らない、今のスプリントに入る)を、押す前に分かるようにするため。二重に送らないため(計画 plan-entry の D6、D7)
    let 返す: (r: ApiResponse) => void = () => {};
    開く('/backlog', {
      'POST /api/plan/s13/pbis/127': () => new Promise<ApiResponse>((resolve) => (返す = resolve)),
    });
    let pane = await 詳細を開く('#122 案件一覧を表示できる');
    const 入れるものが無い = [追加ボタン(pane)?.textContent, 追加ボタン(pane)?.disabled];
    fireEvent.click(
      within(screen.getByRole('listitem', { name: '#127 ログアウトできる' })).getByRole('button', { name: '#127 ログアウトできる' }),
    );
    pane = screen.getByRole('tabpanel', { name: '詳細' });
    const 分解 = 追加ボタン(pane);
    const タスク分解 = [分解?.textContent, 分解?.disabled];
    fireEvent.click(分解 as HTMLButtonElement);
    const 送っている間 = 追加ボタン(pane)?.disabled;
    返す({ status: 200, body: { kind: 'decomposed' } });
    expect(
      await within(pane).findByText('#127 にはタスクが無いため、「タスク分解」を作ってスプリント 13 に入れました'),
    ).toBeInTheDocument();
    cleanup();

    開く('/backlog');
    const 実施中 = 追加ボタン(await 詳細を開く('#124 案件の詳細画面', null))?.textContent;
    expect({ 入れるものが無い, タスク分解, 送っている間, 実施中 }).toEqual({
      入れるものが無い: ['スプリント 13 に追加(スプリント未設定のタスクなし)', true],
      タスク分解: ['スプリント 13 に追加(タスク分解を作成)', false],
      送っている間: true,
      実施中: 'スプリント 12(実施中)に追加(未完了タスク 2件)',
    });
  });

  it('PLAN-ENTRY-SCREEN-6 計画できるスプリントが無ければ、PBI の詳細に追加のボタンを出さない', async () => {
    // why: 入れる先のスプリントが無いのに押せるボタンを出さないため
    開く('/backlog', { 'GET /api/backlog': { status: 200, body: backlog(backlogRows(), undefined, 選んだ計画('none')) } });
    const pane = await 詳細を開く('#124 案件の詳細画面', null);
    expect(追加ボタン(pane)).toBeNull();
  });
});
