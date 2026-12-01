import { createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import type { BacklogRow } from '../../src/api/backlog';
import { signedInRoutes, stubApi, type ApiResponse, type Route } from '../support/fake-api';
import { backlog, backlogRows } from '../support/backlog';
import { sprintBoard } from '../support/sprint-board';

const 動かした: ApiResponse = { status: 200, body: { kind: 'moved' } };

/** 一覧の行を、渡した番号の順に並べ直す(サーバーが並べ替えたあとの応答) */
const 並べた = (ids: number[]): BacklogRow[] => {
  const rows = backlogRows();
  return rows.filter((r) => ids.includes(r.id)).map((r) => ({ ...r, rank: ids.indexOf(r.id) + 1 }));
};

/** バックログ画面を開く。並べ替えの API の応答と、読み直したときの一覧を決められる */
const 開く = async ({
  move = 動かした,
  rows = () => backlogRows(),
  sync,
}: { move?: Route; rows?: () => BacklogRow[]; sync?: Route } = {}) => {
  stubApi({
    ...signedInRoutes(),
    ...(sync === undefined ? {} : { 'GET /api/sync': sync }),
    'GET /api/sprint-board': { status: 200, body: sprintBoard() },
    'GET /api/backlog': () => ({ status: 200, body: backlog(rows()) }),
    'POST /api/pbis/122/move': move,
    'POST /api/pbis/124/move': move,
    'POST /api/pbis/127/move': move,
  });
  window.history.pushState({}, '', '/backlog');
  render(<App />);
  await screen.findByRole('list', { name: 'ストーリーの一覧' });
};
const 一覧 = () => screen.getByRole('list', { name: 'ストーリーの一覧' });
const 行 = (name: string) => within(一覧()).getByRole('listitem', { name });
const つかむ = (name: string) => within(行(name)).getByTestId('pbi-drag');
/** 一覧に出ている順(番号と「順」の数) */
const 出ている順 = () =>
  within(一覧())
    .getAllByRole('listitem')
    .filter((li) => li.parentElement === 一覧())
    .map((li) => `${within(li).getByTestId('rank').textContent} ${li.getAttribute('aria-label')?.split(' ')[0]}`);
const 呼んだ = (path: string) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([input, init]) => init?.method === 'POST' && String(input) === path)
    .map(([, init]) => JSON.parse(String(init?.body)) as unknown);
const 並べ替えを呼んだ = () =>
  vi.mocked(fetch).mock.calls.filter(([input, init]) => init?.method === 'POST' && String(input).endsWith('/move')).length;
const 読んだ回数 = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input).startsWith('/api/backlog')).length;

/**
 * 行の見出しの高さは 0〜40 とする(jsdom は位置を計算しないので決めておく)。上半分は 0〜20、下半分は 20〜40。
 * jsdom にはドラッグのイベントの型が無く clientY が入らないので、作ったイベントに足して送る
 */
const 位置 = { 上半分: 10, 下半分: 30 } as const;
const 送る = (kind: 'dragOver' | 'drop', target: HTMLElement, y: number) => {
  for (const row of document.querySelectorAll<HTMLElement>('.backlog-row')) {
    row.getBoundingClientRect = () => ({ top: 0, bottom: 40, height: 40, left: 0, right: 800, width: 800, x: 0, y: 0, toJSON: () => ({}) });
  }
  const event = createEvent[kind](target);
  Object.defineProperty(event, 'clientY', { value: y });
  fireEvent(target, event);
};
/** PBI をつかんで、別の PBI の行の上半分か下半分へ持っていく(まだ落とさない) */
const 持っていく = (moving: string, target: string, where: keyof typeof 位置) => {
  fireEvent.dragStart(つかむ(moving));
  送る('dragOver', 行(target), 位置[where]);
};
/** 持っていった先に落とす */
const 落とす = (moving: string, target: string, where: keyof typeof 位置) => {
  送る('drop', 行(target), 位置[where]);
  fireEvent.dragEnd(つかむ(moving));
};
const 並べ替える = (moving: string, target: string, where: keyof typeof 位置) => {
  持っていく(moving, target, where);
  落とす(moving, target, where);
};

describe('並べ替えの目印', () => {
  it('BACKLOG-ORDER-SCREEN-1 PBI の行に ⋮⋮ を出し、説明の文に ⋮⋮ で並べ替えと出す', async () => {
    // why: 行をつかんで動かせることを、画面イメージのとおり ⋮⋮ と説明の文で伝えるため(計画 backlog-reorder の D6)
    await 開く();
    expect({
      つまみ: within(行('#122 案件一覧を表示できる')).getByText('⋮⋮').getAttribute('aria-hidden'),
      説明: screen.getByText(/^上ほど優先/).textContent,
    }).toEqual({
      つまみ: 'true',
      説明: '上ほど優先。⋮⋮ で並べ替え。▶ でタスクを表示・追加(リファインメントでの分解もここで)',
    });
  });
});

describe('PBI を並べ替える', () => {
  it('BACKLOG-ORDER-SCREEN-2 PBI を別の PBI の行の上半分へドラッグすると前に線を出し、落とすとすぐその前に移して順の番号を振り直し、前を指定して送って読み直す', async () => {
    // why: リファインメントの場で、落とした位置に PBI が入ったことがすぐ見え、DevOps の順も同じになるようにするため(計画 backlog-reorder の D1、D3)
    let 応答: (response: ApiResponse) => void = () => {};
    await 開く({ move: () => new Promise<ApiResponse>((resolve) => (応答 = resolve)) });
    持っていく('#124 案件の詳細画面', '#122 案件一覧を表示できる', '上半分');
    const 線 = 行('#122 案件一覧を表示できる').className;
    落とす('#124 案件の詳細画面', '#122 案件一覧を表示できる', '上半分');
    const 落とした直後 = 出ている順();
    const 読んだ = 読んだ回数();
    応答(動かした);
    await waitFor(() => expect(読んだ回数()).toBeGreaterThan(読んだ));
    expect({ 線, 落とした直後, 送った: 呼んだ('/api/pbis/124/move') }).toEqual({
      線: expect.stringContaining('is-drop-before') as unknown,
      落とした直後: ['1 #124', '2 #122', '3 #126', '4 #127'],
      送った: [{ before: 122 }],
    });
  });

  it('BACKLOG-ORDER-SCREEN-3 行の下半分へ落とすと、その後ろに移して後ろを指定して送る', async () => {
    // why: 一覧の一番下や、ある PBI のすぐ後ろへも入れられるようにするため(計画 backlog-reorder の D1)
    await 開く();
    持っていく('#122 案件一覧を表示できる', '#124 案件の詳細画面', '下半分');
    const 線 = 行('#124 案件の詳細画面').className;
    落とす('#122 案件一覧を表示できる', '#124 案件の詳細画面', '下半分');
    expect({ 線, 落とした直後: 出ている順() }).toEqual({
      線: expect.stringContaining('is-drop-after') as unknown,
      落とした直後: ['1 #126', '2 #124', '3 #122', '4 #127'],
    });
    await waitFor(() => expect(呼んだ('/api/pbis/122/move')).toEqual([{ after: 124 }]));
  });

  it.each([
    {
      id: 'BACKLOG-ORDER-SCREEN-4 自分の行に落としたら、送らない',
      動かす: '#126 担当者で案件を絞り込む',
      先: '#126 担当者で案件を絞り込む',
      場所: '上半分' as const,
    },
    {
      id: 'BACKLOG-ORDER-SCREEN-5 すぐ上の行の下半分に落としたら、送らない',
      動かす: '#126 担当者で案件を絞り込む',
      先: '#122 案件一覧を表示できる',
      場所: '下半分' as const,
    },
    {
      id: 'BACKLOG-ORDER-SCREEN-6 すぐ下の行の上半分に落としたら、送らない',
      動かす: '#126 担当者で案件を絞り込む',
      先: '#124 案件の詳細画面',
      場所: '上半分' as const,
    },
  ])('$id', async ({ 動かす, 先, 場所 }) => {
    // why: 順番が変わらない操作で DevOps に書き込まないため(書き込むと他の人には変更として見える)
    await 開く();
    並べ替える(動かす, 先, 場所);
    expect({ 送った: 並べ替えを呼んだ(), 順: 出ている順() }).toEqual({ 送った: 0, 順: ['1 #122', '2 #126', '3 #124', '4 #127'] });
  });
});

describe('並べ替えられなかったとき', () => {
  it('BACKLOG-ORDER-SCREEN-7 見つからないと返ったら、一覧の上に知らせて読み直し、次に並べ替えたら知らせを消す', async () => {
    // why: 画面で見たあとに完了・取り下げにされた PBI があると並べ替えられないので、理由を伝え、DevOps の今の順に戻すため(計画 backlog-reorder の D2、D3)
    let 読んだ = 0;
    await 開く({
      move: { status: 200, body: { kind: 'notFound' } },
      // 2 回目からは、他の人が #126 を完了にして一覧から消えている
      rows: () => (読んだ++ === 0 ? backlogRows() : 並べた([122, 124, 127])),
    });
    並べ替える('#127 ログアウトできる', '#126 担当者で案件を絞り込む', '上半分');
    expect(await screen.findByTestId('order-notice')).toHaveTextContent(
      '並べ替えられませんでした。DevOps で完了・取り下げにされたか、消されたストーリーがあります',
    );
    await waitFor(() => expect(出ている順()).toEqual(['1 #122', '2 #124', '3 #127']));
    並べ替える('#127 ログアウトできる', '#122 案件一覧を表示できる', '上半分');
    expect(screen.queryByTestId('order-notice')).toBeNull();
  });

  it('BACKLOG-ORDER-SCREEN-8 送れなかったら、理由を一覧の上に知らせて読み直す', async () => {
    // why: DevOps 版(並べ替えは準備中)や権限が無いときに、落とした順が保存されたと思い込まないよう、理由を伝えて DevOps の今の順に戻すため(計画 backlog-reorder の D3)
    await 開く({ move: { status: 501, body: { error: 'notImplemented' } } });
    並べ替える('#127 ログアウトできる', '#122 案件一覧を表示できる', '上半分');
    expect(await screen.findByTestId('order-notice')).toHaveTextContent(
      'この接続では、まだストーリーの順番を変えられません(DevOps 版は準備中です)',
    );
    await waitFor(() => expect(出ている順()).toEqual(['1 #122', '2 #126', '3 #124', '4 #127']));
  });
});

describe('続けて並べ替える', () => {
  it('BACKLOG-ORDER-SCREEN-9 続けて 2 回動かすと、前の応答を待ってから次を送る', async () => {
    // why: 2 本を同時に送ると、後の並べ替えが前より先に DevOps に届き、落とした見た目と違う順になることがあるため(計画 backlog-reorder の D4)
    const 応答: ((response: ApiResponse) => void)[] = [];
    await 開く({ move: () => new Promise<ApiResponse>((resolve) => 応答.push(resolve)) });
    並べ替える('#127 ログアウトできる', '#122 案件一覧を表示できる', '上半分');
    並べ替える('#124 案件の詳細画面', '#127 ログアウトできる', '上半分');
    await waitFor(() => expect(応答).toHaveLength(1));
    const 前の応答の前 = { 送った: 並べ替えを呼んだ(), 順: 出ている順() };
    応答[0]?.(動かした);
    await waitFor(() => expect(応答).toHaveLength(2));
    expect({ 前の応答の前, 二本目: 呼んだ('/api/pbis/124/move') }).toEqual({
      前の応答の前: { 送った: 1, 順: ['1 #124', '2 #127', '3 #122', '4 #126'] },
      二本目: [{ before: 127 }],
    });
  });

  it('BACKLOG-ORDER-SCREEN-10 続けて動かしたうち前の 1 本が失敗したら、残りを送らずに捨て、知らせを 1 つ出して読み直す', async () => {
    // why: 後の並べ替えは、前の並べ替えが成功した見た目を前提に落としたものなので、前が失敗したまま送ると意図しない順になるため(計画 backlog-reorder の D4)
    const 応答: ((response: ApiResponse) => void)[] = [];
    await 開く({ move: () => new Promise<ApiResponse>((resolve) => 応答.push(resolve)) });
    並べ替える('#127 ログアウトできる', '#122 案件一覧を表示できる', '上半分');
    並べ替える('#124 案件の詳細画面', '#127 ログアウトできる', '上半分');
    await waitFor(() => expect(応答).toHaveLength(1));
    応答[0]?.({ status: 200, body: { kind: 'notFound' } });
    expect(await screen.findAllByTestId('order-notice')).toHaveLength(1);
    await waitFor(() => expect(出ている順()).toEqual(['1 #122', '2 #126', '3 #124', '4 #127']));
    expect(並べ替えを呼んだ()).toBe(1);
  });

  it('BACKLOG-ORDER-SCREEN-11 並べ替えを送っている間に取り込みの読み直しが来ても、落とした順のまま出す', async () => {
    // why: 外の変更の取り込みやほかの操作の読み直しは並べ替えと関係なく来る。そのたびに行が元の位置へ跳ね戻ると、並べ替えが失敗したように見えるため(計画 backlog-reorder の D3)
    let 応答: (response: ApiResponse) => void = () => {};
    await 開く({
      move: () => new Promise<ApiResponse>((resolve) => (応答 = resolve)),
      // 他の人の変更が 1 件あったので、取り込みのたびに一覧を読み直す
      sync: { status: 200, body: { kind: 'synced', cursor: 'c1', changedCount: 1, intervalSeconds: 30 } },
    });
    並べ替える('#127 ログアウトできる', '#122 案件一覧を表示できる', '上半分');
    const 読んだ = 読んだ回数();
    fireEvent.click(screen.getByRole('button', { name: '今すぐ同期' }));
    await waitFor(() => expect(読んだ回数()).toBeGreaterThan(読んだ));
    const 読み直した後 = 出ている順();
    応答(動かした);
    expect(読み直した後).toEqual(['1 #127', '2 #122', '3 #126', '4 #124']);
  });
});

describe('ほかのドラッグとの見分け', () => {
  it('BACKLOG-ORDER-SCREEN-12 チームタスクを PBI の行へドラッグしているときは並べ替えの線を出さず、PBI をドラッグしているときは親を付ける見た目にしない', async () => {
    // why: PBI の行は、チームタスクを落とすと親を付け、PBI を落とすと並べ替える。どちらが起きるかを見た目で取り違えないため(計画 backlog-reorder の 3-2)
    await 開く();
    const チームタスク = within(screen.getByRole('region', { name: 'チームタスク' })).getByRole('listitem', {
      name: '#170 READMEのセットアップ手順を直す',
    });
    fireEvent.dragStart(チームタスク);
    送る('dragOver', 行('#122 案件一覧を表示できる'), 位置.上半分);
    const チームタスクのとき = 行('#122 案件一覧を表示できる').className;
    fireEvent.dragEnd(チームタスク);
    持っていく('#124 案件の詳細画面', '#122 案件一覧を表示できる', '上半分');
    const PBIのとき = 行('#122 案件一覧を表示できる').className;
    expect({
      チームタスクのとき: [チームタスクのとき.includes('is-drop-target'), チームタスクのとき.includes('is-drop-before')],
      PBIのとき: [PBIのとき.includes('is-drop-target'), PBIのとき.includes('is-drop-before')],
    }).toEqual({ チームタスクのとき: [true, false], PBIのとき: [false, true] });
  });

  it('BACKLOG-ORDER-SCREEN-13 PBI を一覧の行の上を通って計画のペインに落としたら、並べ替えを送らず、線を消す', async () => {
    // why: 行の見出しのドラッグは、一覧の中に落とせば並べ替え、計画のペインに落とせば計画に入れる。計画に入れたのに順番まで変わったり、線が残ったりしないようにするため(計画 backlog-reorder の D6)
    await 開く();
    持っていく('#124 案件の詳細画面', '#122 案件一覧を表示できる', '上半分');
    送る('dragOver', screen.getByTestId('plan-drop'), 0);
    fireEvent.dragLeave(行('#122 案件一覧を表示できる'));
    送る('drop', screen.getByTestId('plan-drop'), 0);
    fireEvent.dragEnd(つかむ('#124 案件の詳細画面'));
    expect({ 送った: 並べ替えを呼んだ(), 線: 行('#122 案件一覧を表示できる').className.includes('is-drop-before') }).toEqual({
      送った: 0,
      線: false,
    });
  });
});
