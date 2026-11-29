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

/** 送った変更を全部「保存できた」と返す、まとめた保存の応答 */
const 全部保存: Route = (_url, init) => {
  const { changes } = JSON.parse(String(init?.body)) as { changes: { id: number }[] };
  return { status: 200, body: { kind: 'done', results: changes.map((c) => ({ id: c.id, kind: 'saved' })) } };
};

/** バックログ画面を開く。planOf でスプリントごとの計画のペインを決める */
const 開く = (routes: Record<string, Route> = {}, planOf: (sprint: string | null) => Plan = () => plan()) => {
  stubApi({
    ...signedInRoutes(),
    'GET /api/sprint-board': { status: 200, body: sprintBoard() },
    'GET /api/backlog': (url) => ({ status: 200, body: backlog(backlogRows(), teamTasks(), planOf(url.searchParams.get('sprint'))) }),
    'PUT /api/plan/s12/tasks': 全部保存,
    ...routes,
  });
  window.history.pushState({}, '', '/backlog');
  render(<App />);
};
const 計画 = () => screen.getByRole('tabpanel', { name: 'スプリント計画' });
const 計画を待つ = () => screen.findByRole('tabpanel', { name: 'スプリント計画' });
const カード = (name: string) => within(計画()).getByRole('region', { name });
const チェック = (name: string | RegExp) => within(計画()).getByRole<HTMLInputElement>('checkbox', { name });
const 件数 = () => screen.getByTestId('plan-total').textContent;
const 落とす場所 = () => screen.getByTestId('plan-drop');
const 行 = (name: string) => within(screen.getByRole('list', { name: 'PBI の一覧' })).getByRole('listitem', { name });
const 呼んだ = (method: string, path: string) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([input, init]) => (init?.method ?? 'GET') === method && String(input) === path)
    .map(([, init]) => (init?.body === undefined ? null : (JSON.parse(String(init.body)) as unknown)));
const 読んだ回数 = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input).startsWith('/api/backlog')).length;
const 進める = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** 応答を止めておき、あとで返す */
const 待たせる = () => {
  let release: (response: ApiResponse) => void = () => {};
  const route: Route = () => new Promise<ApiResponse>((resolve) => (release = resolve));
  return { route, 返す: (response: ApiResponse) => release(response) };
};

describe('計画のペインを出す', () => {
  it('PLAN-SCREEN-1 右のペインは最初にスプリント計画のタブを出し、選べるスプリント、PBI のカードとタスクのチェック、チームタスクのカード、落とす場所、入るタスクの件数、注意書きを出す', async () => {
    // why: スプリントプランニングで、バックログを見ながら右でスプリントに入るものを決め、件数を見て量を判断するため(画面イメージのバックログ画面のスプリント計画タブ)
    開く();
    await 計画を待つ();
    expect({
      タブ: screen.getAllByRole('tab').map((t) => [t.textContent, t.getAttribute('aria-selected')]),
      スプリント: within(計画())
        .getAllByRole('option')
        .map((o) => o.textContent),
      カード: within(計画())
        .getAllByRole('region')
        .map((r) => r.getAttribute('aria-label')),
      説明: within(カード('#122 案件一覧を表示できる')).getByTestId('note').textContent,
      チェック: within(計画())
        .getAllByRole<HTMLInputElement>('checkbox')
        .map((c) => [c.closest('label')?.textContent, c.checked, c.disabled]),
      落とす場所: 落とす場所().textContent,
      件数: 件数(),
      注意書き: within(計画())
        .getAllByRole('listitem')
        .filter((li) => li.closest('.plan-notes') !== null)
        .map((li) => li.textContent),
    }).toEqual({
      タブ: [
        ['スプリント計画', 'true'],
        ['詳細', 'false'],
      ],
      スプリント: ['スプリント 12 ・ 11/25(水)〜12/8(火) ・ 実施中', 'スプリント 13 ・ 12/9(水)〜12/22(火) ・ 次'],
      カード: ['#122 案件一覧を表示できる', '#126 担当者で案件を絞り込む', 'チームタスク(PBIなし)'],
      説明: '2 / 2 件を今回やる・完了 1 件',
      チェック: [
        ['#136 一覧画面のテーブル', true, false],
        ['#137 並べ替えAPIの呼び出し', true, false],
        ['#138 タスク分解自動生成', true, false],
        ['#141 PIM申請の手順をWikiに書く進行中', true, true],
      ],
      落とす場所: 'PBI、またはチームタスクをここへドラッグ未完了でスプリント未設定のタスクが、チェック済みで入ります',
      件数: 'スプリント 12 に入るタスク4件(PBI 2件分、チームタスク 1件)',
      注意書き: [
        'チェックしたタスクだけがスプリントに入ります(タスクのIteration Pathを設定)',
        '完了済みのタスクは表示しません(終わったスプリントのまま)',
        'タスクが0件のPBIを入れると、「タスク分解」タスクを自動で作ります',
        '前スプリントの未完了タスクは、レトロでスプリントから外してある前提です',
      ],
    });
  });

  it('PLAN-SCREEN-2 PBI のタイトルを押すと詳細のタブに切り替わり、タブで計画に戻れる', async () => {
    // why: 計画の途中で PBI の中身(なぜ・完了条件)を確かめ、すぐ計画に戻れるようにするため(画面イメージの「スプリント計画｜詳細」のタブ)
    開く();
    await 計画を待つ();
    fireEvent.click(within(行('#124 案件の詳細画面')).getByRole('button', { name: '#124 案件の詳細画面' }));
    const 詳細 = screen.getByRole('tabpanel', { name: '詳細' });
    const 詳細の見出し = within(詳細).getByText(/^PBI #124/).textContent;
    fireEvent.click(screen.getByRole('tab', { name: 'スプリント計画' }));
    expect({ 詳細の見出し, 計画に戻った: 計画() !== null }).toEqual({ 詳細の見出し: 'PBI #124 ・ 優先順 3', 計画に戻った: true });
  });

  it('PLAN-SCREEN-3 別のスプリントに入っているタスクと進行中のタスクは、チェックできずに理由を出す', async () => {
    // why: 前のスプリントの残りを締めずに次へ移したり、手を付けている作業を黙って外したりしないため(計画 sprint-planning-tab の D2、D17)
    const p = plan();
    const first = p.cards[0];
    if (first === undefined) throw new Error('カードが無い');
    first.tasks.push({ id: 139, title: '前のスプリントの残り', planned: false, locked: 'スプリント 11', isDecompose: false });
    開く({}, () => p);
    await 計画を待つ();
    expect({
      別のスプリント: [チェック(/^#139/).disabled, チェック(/^#139/).closest('label')?.textContent],
      進行中: [チェック(/^#141/).disabled, チェック(/^#141/).closest('label')?.textContent],
      説明: within(カード('#122 案件一覧を表示できる')).getByTestId('note').textContent,
    }).toEqual({
      別のスプリント: [true, '#139 前のスプリントの残りスプリント 11'],
      進行中: [true, '#141 PIM申請の手順をWikiに書く進行中'],
      説明: '2 / 2 件を今回やる・完了 1 件',
    });
  });

  it('PLAN-SCREEN-4 スプリントを選ぶと、前の中身を出したままそのスプリントで読み直す', async () => {
    // why: 次のスプリントの計画に切り替えても、画面全体が読み込み中に替わらず、選んだスプリントの中身が出るようにするため
    const 次: Plan = { ...plan(), selected: { id: S13_ID, name: 'スプリント 13' }, cards: [], teamTasks: [] };
    const 遅い = 待たせる();
    let n = 0;
    開く({
      'GET /api/backlog': (url) => {
        n += 1;
        if (url.searchParams.get('sprint') === S13_ID) return 遅い.route(url);
        return { status: 200, body: backlog() };
      },
    });
    await 計画を待つ();
    fireEvent.change(within(計画()).getByRole('combobox', { name: '計画するスプリント' }), { target: { value: S13_ID } });
    const 読み込み中 = screen.queryByText('読み込んでいます…');
    const 前のカード = within(計画()).getAllByRole('region').length;
    遅い.返す({ status: 200, body: backlog(backlogRows(), teamTasks(), 次) });
    await waitFor(() => expect(件数()).toBe('スプリント 13 に入るタスク0件(PBI 0件分)'));
    expect({
      読み込み中,
      前のカード,
      読んだ: vi.mocked(fetch).mock.calls.some(([input]) => String(input) === '/api/backlog?sprint=s13'),
      n,
    }).toEqual({
      読み込み中: null,
      前のカード: 3,
      読んだ: true,
      n: 2,
    });
  });

  it('PLAN-SCREEN-5 前のスプリントに未完了のタスクが残っていれば一言出す', async () => {
    // why: 前のスプリントを締めずに計画を始めて、残りのタスクが次のスプリントの計画から漏れるのを防ぐため(D4)
    開く({}, () => ({ ...plan(), previous: { name: 'スプリント 11', openCount: 3 } }));
    await 計画を待つ();
    expect(within(計画()).getByText(/^前のスプリント/).textContent).toBe(
      '前のスプリント(スプリント 11)に未完了のタスクが 3 件残っています',
    );
  });

  it('PLAN-SCREEN-6 選べるスプリントが無ければ、理由を出して落とす場所を出さない', async () => {
    // why: 計画できるスプリントが無い理由が分からないまま、PBI を落としても何も起きない状態にしないため(D6)
    開く({}, () => ({ sprints: [], selected: null, cards: [], teamTasks: [], previous: null }));
    await 計画を待つ();
    expect({ 文言: within(計画()).getByRole('status').textContent, 落とす場所: screen.queryByTestId('plan-drop') }).toEqual({
      文言: '計画できるスプリントがありません。チーム管理者にスプリントを作ってもらってください',
      落とす場所: null,
    });
  });
});

describe('チェックの付け外しをまとめて保存する', () => {
  it('PLAN-SCREEN-7 チェックを付け外しすると件数がすぐ変わり、最後の操作から 1.5 秒後に、保存済みと違うものだけをまとめて送り、読み直す', async () => {
    // why: チェックのたびに DevOps に書き込まず、1.5 秒まとめて送るため(docs/design/sync.md)。件数は保存を待たずに変わり、量を見ながら決められるようにする
    開く();
    await 計画を待つ();
    const 前に読んだ = 読んだ回数();
    fireEvent.click(チェック(/^#136/));
    const すぐの件数 = 件数();
    await 進める(1000);
    fireEvent.click(チェック(/^#137/));
    await 進める(1000);
    const 待っている間 = 呼んだ('PUT', '/api/plan/s12/tasks').length;
    await 進める(600);
    await waitFor(() => expect(読んだ回数()).toBeGreaterThan(前に読んだ));
    expect({ すぐの件数, 待っている間, 送った: 呼んだ('PUT', '/api/plan/s12/tasks') }).toEqual({
      すぐの件数: 'スプリント 12 に入るタスク3件(PBI 2件分、チームタスク 1件)',
      待っている間: 0,
      送った: [
        {
          changes: [
            { id: 136, planned: false },
            { id: 137, planned: false },
          ],
        },
      ],
    });
  });

  it('PLAN-SCREEN-8 付けて外して元に戻したチェックは送らない', async () => {
    // why: 迷って付け外ししただけの変更で、DevOps の履歴を増やさないため(docs/design/sync.md の差し引きゼロ)
    開く();
    await 計画を待つ();
    fireEvent.click(チェック(/^#136/));
    fireEvent.click(チェック(/^#136/));
    await 進める(2000);
    expect({ 送った: 呼んだ('PUT', '/api/plan/s12/tasks'), チェック: チェック(/^#136/).checked }).toEqual({ 送った: [], チェック: true });
  });

  it('PLAN-SCREEN-9 まとめて送った一部が保存できなければ、そのタスクだけチェックを戻して理由を出す', async () => {
    // why: まとめた保存は 1 つのトランザクションではないので、失敗した分だけ画面を戻し、なぜ戻ったかを分かるようにするため(docs/design/sync.md)
    const p = plan();
    p.cards.push({
      pbi: { id: 124, title: '案件の詳細画面' },
      doneCount: 0,
      decomposeOnly: false,
      tasks: [150, 151, 152, 153].map((id) => ({ id, title: `タスク${id}`, planned: false, locked: null, isDecompose: false })),
    });
    const 結果 = [
      { id: 150, kind: 'notFound' },
      { id: 151, kind: 'done' },
      { id: 152, kind: 'otherSprint' },
      { id: 153, kind: 'busy' },
      { id: 136, kind: 'inProgress' },
      { id: 137, kind: 'saved' },
    ];
    開く({ 'PUT /api/plan/s12/tasks': { status: 200, body: { kind: 'done', results: 結果 } } }, () => p);
    await 計画を待つ();
    for (const id of [150, 151, 152, 153, 136, 137]) fireEvent.click(チェック(new RegExp(`^#${id} `)));
    await 進める(1500);
    await within(計画()).findByText(/が見つかりません/);
    expect({
      理由: within(計画())
        .getAllByRole('alert')
        .map((a) => a.textContent),
      戻った: [150, 151, 152, 153].map((id) => チェック(new RegExp(`^#${id} `)).checked),
    }).toEqual({
      理由: [
        '#150 が見つかりません。DevOps で消されたか取り下げられた可能性があります',
        '#151 は完了しているので動かしませんでした',
        '#152 は他の人が別のスプリントに動かしました',
        '#153 は他の更新と重なって保存できませんでした。もう一度試してください',
        '#136 は進行中なので外しませんでした',
      ],
      戻った: [false, false, false, false],
    });
  });

  it('PLAN-SCREEN-10 まとめて送るのに失敗したら、送ったチェックを全部戻して理由を出す', async () => {
    // why: 届かなかったときに、保存されたように見せないため。保存できたか分からないので読み直して今を出す
    開く({ 'PUT /api/plan/s12/tasks': { status: 500, body: { error: 'internal' } } });
    await 計画を待つ();
    fireEvent.click(チェック(/^#136/));
    await 進める(1500);
    const 理由 = (await within(計画()).findByRole('alert')).textContent;
    expect({ 理由, チェック: チェック(/^#136/).checked }).toEqual({
      理由: 'タスクを変えられませんでした。少し待ってから、もう一度操作してください',
      チェック: true,
    });
  });

  it('PLAN-SCREEN-11 カードの × を押すと、そのカードのチェック済みで外せるタスクを全部外して送る', async () => {
    // why: 計画から PBI ごと外すとき、タスクを 1 件ずつ外さずに済むようにするため(画面イメージの「スプリントから外す」。D8)
    開く();
    await 計画を待つ();
    fireEvent.click(within(カード('#122 案件一覧を表示できる')).getByRole('button', { name: '#122 をスプリントから外す' }));
    await 進める(1500);
    await waitFor(() => expect(呼んだ('PUT', '/api/plan/s12/tasks')).toHaveLength(1));
    expect(呼んだ('PUT', '/api/plan/s12/tasks')).toEqual([
      {
        changes: [
          { id: 136, planned: false },
          { id: 137, planned: false },
        ],
      },
    ]);
  });

  it('PLAN-SCREEN-12 待っている間にスプリントを変えると、待たずに前のスプリントの分を送る', async () => {
    // why: スプリントを切り替えたあとに、前のスプリントで付け外した分が別のスプリントに送られたり、送られずに残ったりしないため
    開く();
    await 計画を待つ();
    fireEvent.click(チェック(/^#137/));
    fireEvent.change(within(計画()).getByRole('combobox', { name: '計画するスプリント' }), { target: { value: S13_ID } });
    await waitFor(() => expect(呼んだ('PUT', '/api/plan/s12/tasks')).toEqual([{ changes: [{ id: 137, planned: false }] }]));
  });

  it('PLAN-SCREEN-16 送っている間に同じタスクを元に戻すと、結果のあとにそれも送る', async () => {
    // why: 送っている変更は DevOps に入るので、そのあと元に戻した操作を「差し引きゼロ」として捨てると、画面と DevOps がずれるため
    const 遅い = 待たせる();
    let n = 0;
    開く({
      'PUT /api/plan/s12/tasks': (url, init) => {
        n += 1;
        return n === 1 ? 遅い.route(url, init) : 全部保存(url, init);
      },
    });
    await 計画を待つ();
    fireEvent.click(チェック(/^#137/));
    await 進める(1500);
    fireEvent.click(チェック(/^#137/));
    遅い.返す({ status: 200, body: { kind: 'done', results: [{ id: 137, kind: 'saved' }] } });
    await 進める(1500);
    await waitFor(() => expect(呼んだ('PUT', '/api/plan/s12/tasks')).toHaveLength(2));
    expect(呼んだ('PUT', '/api/plan/s12/tasks')).toEqual([
      { changes: [{ id: 137, planned: false }] },
      { changes: [{ id: 137, planned: true }] },
    ]);
  });

  it('PLAN-SCREEN-17 待っている間に読み直しが届いても、付け外したチェックは戻らない', async () => {
    // why: 取り込みの読み直し(30 秒ごと)で、保存を待っているチェックが元に戻って見えないようにするため
    let n = 0;
    開く({
      'GET /api/sync': () => {
        n += 1;
        return { status: 200, body: { kind: 'synced', cursor: `c${n}`, changedCount: n === 1 ? 0 : 1, intervalSeconds: 30 } };
      },
    });
    await 計画を待つ();
    const 前に読んだ = 読んだ回数();
    fireEvent.click(チェック(/^#137/));
    fireEvent.click(screen.getByRole('button', { name: '今すぐ同期' }));
    await waitFor(() => expect(読んだ回数()).toBeGreaterThan(前に読んだ));
    expect(チェック(/^#137/).checked).toBe(false);
  });

  it('PLAN-SCREEN-18 待っている間にほかの画面へ移っても送り、戻ると失敗の理由を出す。待っている間にブラウザを閉じようとすると確認を出す', async () => {
    // why: 付け外しのあとすぐ画面を移っても、変更が失われず、失敗したら分かるようにするため。閉じるときは送れないので確かめる(docs/design/sync.md、D18)
    開く({ 'PUT /api/plan/s12/tasks': { status: 200, body: { kind: 'done', results: [{ id: 137, kind: 'otherSprint' }] } } });
    await 計画を待つ();
    fireEvent.click(チェック(/^#137/));
    const 閉じる = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(閉じる);
    fireEvent.click(screen.getByRole('link', { name: 'スプリント' }));
    await 進める(1500);
    await waitFor(() => expect(呼んだ('PUT', '/api/plan/s12/tasks')).toHaveLength(1));
    fireEvent.click(screen.getByRole('link', { name: 'バックログ' }));
    await 計画を待つ();
    expect({ 確認: 閉じる.defaultPrevented, 理由: (await within(計画()).findByRole('alert')).textContent }).toEqual({
      確認: true,
      理由: '#137 は他の人が別のスプリントに動かしました',
    });
  });
});

describe('PBI とチームタスクを計画に落とす', () => {
  const ドラッグして落とす = (source: HTMLElement) => {
    fireEvent.dragStart(source);
    fireEvent.dragOver(落とす場所());
    const 目立った = 落とす場所().classList.contains('is-over');
    fireEvent.drop(落とす場所());
    return 目立った;
  };
  const PBIをつかむ = (name: string) => within(行(name)).getByTestId('pbi-drag');
  const チームタスクをつかむ = (name: string) =>
    within(screen.getByRole('region', { name: 'チームタスク' })).getByRole('listitem', { name });

  it('PLAN-SCREEN-13 PBI を落とす場所へドラッグすると目立ち、落とすとその PBI を入れて件数を知らせ、読み直す', async () => {
    // why: バックログの上から PBI をつかんで右へ落とすだけで、そのタスクをまとめてスプリントに入れられるようにするため(画面イメージのドロップ先)
    開く({ 'POST /api/plan/s12/pbis/124': { status: 200, body: { kind: 'saved', added: 2, skipped: 0 } } });
    await 計画を待つ();
    const 前に読んだ = 読んだ回数();
    const 目立った = ドラッグして落とす(PBIをつかむ('#124 案件の詳細画面'));
    const 知らせ = (await within(計画()).findByRole('status')).textContent;
    await waitFor(() => expect(読んだ回数()).toBeGreaterThan(前に読んだ));
    expect({ 目立った, 知らせ, 送った: 呼んだ('POST', '/api/plan/s12/pbis/124').length }).toEqual({
      目立った: true,
      知らせ: '#124 のタスクを 2 件、スプリント 12 に入れました',
      送った: 1,
    });
  });

  it('PLAN-SCREEN-14 入れられるタスクの無い PBI を落とすと、左の一覧でタスクを足すよう知らせる', async () => {
    // why: タスクの無い PBI を落としたときに、黙って何も起きないように見えないため(D13)
    開く({ 'POST /api/plan/s12/pbis/127': { status: 200, body: { kind: 'saved', added: 0, skipped: 0 } } });
    await 計画を待つ();
    ドラッグして落とす(PBIをつかむ('#127 ログアウトできる'));
    expect((await within(計画()).findByRole('alert')).textContent).toBe(
      '#127 には、スプリント未設定の未完了のタスクがありません。左の一覧でタスクを足してください',
    );
  });

  it('PLAN-SCREEN-22 タスクの無い PBI を落としてタスク分解が作られると、作ってスプリントに入れたと知らせ、読み直す', async () => {
    // why: タスクが 0 件の PBI を落としたときに、何が起きたか(分解の作業を作ってスプリントに入れた)を分かるようにするため(#18、計画 decompose-task の D3)
    開く({ 'POST /api/plan/s12/pbis/127': { status: 200, body: { kind: 'decomposed' } } });
    await 計画を待つ();
    const 前 = 読んだ回数();
    ドラッグして落とす(PBIをつかむ('#127 ログアウトできる'));
    expect((await within(計画()).findByRole('status')).textContent).toBe(
      '#127 にはタスクが無いため、「タスク分解」を作ってスプリント 12 に入れました',
    );
    await waitFor(() => expect(読んだ回数()).toBeGreaterThan(前));
  });

  it('PLAN-SCREEN-23 タスク分解の行に自動生成と出し、タスク分解だけのカードは、タスクが無いため自動で作ったと説明する', async () => {
    // why: 自動で作ったタスク分解を、スプリント画面と同じ印で見分けられ、そのカードがなぜタスク分解だけなのかが分かるようにするため(画面イメージのカードの説明。計画 decompose-task の D4、D5)
    開く();
    await 計画を待つ();
    expect({
      行: チェック(/^#138/).closest('label')?.textContent,
      分解だけのカード: within(カード('#126 担当者で案件を絞り込む')).getByTestId('note').textContent,
      ほかのカード: within(カード('#122 案件一覧を表示できる')).getByTestId('note').textContent,
    }).toEqual({
      行: '#138 タスク分解自動生成',
      分解だけのカード: 'タスクがないため「タスク分解」を自動で作りました',
      ほかのカード: '2 / 2 件を今回やる・完了 1 件',
    });
  });

  it('PLAN-SCREEN-19 一部のタスクが入らなかった PBI のドロップは、入れた件数と入れなかった件数を知らせる', async () => {
    // why: 他の人が先に動かしたタスクが入らなかったことを、黙って済ませないため
    開く({ 'POST /api/plan/s12/pbis/124': { status: 200, body: { kind: 'saved', added: 1, skipped: 1 } } });
    await 計画を待つ();
    ドラッグして落とす(PBIをつかむ('#124 案件の詳細画面'));
    expect((await within(計画()).findByRole('alert')).textContent).toBe(
      '#124 のタスクを 1 件、スプリント 12 に入れました。1 件は他の人が先に動かしたため入れていません',
    );
  });

  it('PLAN-SCREEN-15 チームタスクを落とすとそのスプリントに入れ、別のスプリントに入っていれば理由を出す', async () => {
    // why: PBI にしないチームの作業も計画でスプリントに入れられるようにするため(#15 から移した「計画へドラッグ」)。別のスプリントのものは締めずに移さない(D3)
    開く({
      'POST /api/plan/s12/team-tasks/170': { status: 200, body: { kind: 'saved' } },
      'POST /api/plan/s12/team-tasks/171': { status: 200, body: { kind: 'otherSprint', sprintName: 'スプリント 11' } },
    });
    await 計画を待つ();
    ドラッグして落とす(チームタスクをつかむ('#170 READMEのセットアップ手順を直す'));
    const 入れた = (await within(計画()).findByRole('status', {}, { timeout: 2000 })).textContent;
    ドラッグして落とす(チームタスクをつかむ('#171 開発用の証明書を更新する'));
    const 断った = (await within(計画()).findByRole('alert')).textContent;
    expect({ 入れた, 断った }).toEqual({ 入れた: '#170 をスプリント 12 に入れました', 断った: '#171 はスプリント 11 に入っています' });
  });

  it('PLAN-SCREEN-20 一覧の PBI の行に PBI を落としても、何も送らない', async () => {
    // why: PBI の並べ替えは #13 で作る。それまでは、一覧の中に落としても何も変わらないようにするため(D15)
    開く();
    await 計画を待つ();
    fireEvent.dragStart(PBIをつかむ('#124 案件の詳細画面'));
    fireEvent.dragOver(行('#122 案件一覧を表示できる'));
    fireEvent.drop(行('#122 案件一覧を表示できる'));
    fireEvent.dragEnd(PBIをつかむ('#124 案件の詳細画面'));
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method !== undefined && init.method !== 'GET')).toEqual([]);
  });
});

describe('選んだスプリントのまま PBI を書く', () => {
  it('PLAN-SCREEN-21 スプリントを選んだまま PBI のタイトルを保存すると、一覧と詳細に保存した値が出る', async () => {
    // why: 計画のペインで別のスプリントを選んでいても、PBI の保存の結果が一覧と詳細に入るようにするため(スプリントごとに読み取りが分かれても書き込み先を取りこぼさない)
    開く(
      { 'PATCH /api/pbis/122/title': { status: 200, body: { kind: 'saved', pbi: { id: 122, title: '案件一覧を見られる' } } } },
      (sprint) => (sprint === S13_ID ? { ...plan(), selected: { id: S13_ID, name: 'スプリント 13' }, cards: [], teamTasks: [] } : plan()),
    );
    await 計画を待つ();
    fireEvent.change(within(計画()).getByRole('combobox', { name: '計画するスプリント' }), { target: { value: S13_ID } });
    await waitFor(() => expect(件数()).toBe('スプリント 13 に入るタスク0件(PBI 0件分)'));
    fireEvent.click(within(行('#122 案件一覧を表示できる')).getByRole('button', { name: '#122 案件一覧を表示できる' }));
    const 詳細 = screen.getByRole('tabpanel', { name: '詳細' });
    const タイトル = within(詳細).getByRole<HTMLInputElement>('textbox', { name: 'タイトル' });
    fireEvent.change(タイトル, { target: { value: '案件一覧を見られる' } });
    fireEvent.blur(タイトル);
    await within(詳細).findByText(/保存済み/);
    expect({
      一覧: screen.queryByRole('listitem', { name: '#122 案件一覧を見られる' }) !== null,
      詳細: within(詳細).getByRole<HTMLInputElement>('textbox', { name: 'タイトル' }).value,
    }).toEqual({ 一覧: true, 詳細: '案件一覧を見られる' });
  });
});
