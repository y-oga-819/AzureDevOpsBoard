import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import { signedInRoutes, stubApi, type ApiResponse, type Route } from '../support/fake-api';
import type { TeamTask } from '../../src/api/backlog';
import { S12_ID, backlog, backlogRows } from '../support/backlog';
import { sprintBoard } from '../support/sprint-board';

const 付けた: ApiResponse = { status: 200, body: { kind: 'saved', task: { id: 170 } } };
const 取り下げた: ApiResponse = { status: 200, body: { kind: 'removed' } };

/** バックログ画面を開く。親を付ける API と取り下げる API の応答を決められる */
const 開く = async ({ attach = 付けた, remove = 取り下げた, team }: { attach?: Route; remove?: Route; team?: TeamTask[] } = {}) => {
  stubApi({
    ...signedInRoutes(),
    'GET /api/sprint-board': { status: 200, body: sprintBoard() },
    'GET /api/backlog': { status: 200, body: backlog(backlogRows(), team) },
    'POST /api/tasks': { status: 200, body: { kind: 'created', task: { id: 200 } } },
    'PATCH /api/tasks/170/parent': attach,
    'POST /api/tasks/171/remove': remove,
  });
  window.history.pushState({}, '', '/backlog');
  render(<App />);
  await screen.findByRole('region', { name: 'チームタスク' });
};
const チームタスク = () => screen.getByRole('region', { name: 'チームタスク' });
const チームタスクの行 = (name: string) => within(チームタスク()).getByRole('listitem', { name });
const PBIの行 = (name: string) => within(screen.getByRole('list', { name: 'ストーリーの一覧' })).getByRole('listitem', { name });
const 呼んだ = (path: string) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([input]) => String(input) === path)
    .map(([, init]) => (init?.body === undefined ? null : (JSON.parse(String(init.body)) as unknown)));
const 読んだ回数 = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input) === '/api/backlog').length;
/** チームタスクの #170 を PBI の行へドラッグして落とす */
const ドラッグして落とす = (pbi: string) => {
  fireEvent.dragStart(チームタスクの行('#170 READMEのセットアップ手順を直す'));
  fireEvent.dragOver(PBIの行(pbi));
  fireEvent.drop(PBIの行(pbi));
};

describe('チームタスクを出す', () => {
  it('PARKING-SCREEN-1 PBI の一覧の下に、チームタスクの見出し、説明、タスクの行と入っているスプリントと × と追加欄を出す', async () => {
    // why: PBI にしないチームの作業を、バックログ画面の中で見て、足して、片付けられるようにするため(画面イメージのバックログ画面)。スプリントに入っているものも出し、どのスプリントかを見せる(プロダクトバックログに無い作業がスプリントにあることが分かるように。2026-11-29 Yuki)
    await 開く();
    const 一覧の後 = screen.getByRole('list', { name: 'ストーリーの一覧' }).compareDocumentPosition(チームタスク());
    expect({
      一覧の後: (一覧の後 & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      説明: within(チームタスク()).getByText(/^ストーリーにしないチームの/).textContent,
      行: within(チームタスク())
        .getAllByRole('listitem')
        .map((li) => li.getAttribute('aria-label')),
      スプリント: within(チームタスク())
        .getAllByTestId('sprint')
        .map((el) => [el.textContent, el.classList.contains('is-planning')]),
      ばつ: within(チームタスク())
        .getAllByRole('button', { name: /を取り下げる$/ })
        .map((b) => b.getAttribute('aria-label')),
      追加欄: within(チームタスク()).getByRole('textbox', { name: 'スプリント未設定のチームタスクを追加' }).getAttribute('placeholder'),
    }).toEqual({
      一覧の後: true,
      説明: 'ストーリーにしないチームのタスク。右の計画へドラッグでスプリントに入り、ストーリーへドラッグでそのストーリーのタスクになります',
      行: [
        '#141 PIM申請の手順をWikiに書く',
        '#170 READMEのセットアップ手順を直す',
        '#171 開発用の証明書を更新する',
        '#172 Lintのルールを見直す',
      ],
      スプリント: [
        ['スプリント 12', true],
        ['未設定', false],
        ['未設定', false],
        ['未設定', false],
      ],
      ばつ: ['#141 を取り下げる', '#170 を取り下げる', '#171 を取り下げる', '#172 を取り下げる'],
      追加欄: '＋ 思いついたタスクを置いておく(Enterで登録)',
    });
  });

  it('PARKING-SCREEN-2 チームタスクが無ければ、未完了のチームタスクはありませんと出す', async () => {
    // why: 何も出ないと、読み込めていないのか空なのか分からないため(計画 task-parking の D8)
    await 開く({ team: [] });
    expect(within(チームタスク()).getByText('未完了のチームタスクはありません')).toBeInTheDocument();
  });

  it('PARKING-SCREEN-3 追加欄でタイトルを入れて Enter を押すと、親もスプリントも付けずに作り、一覧を読み直す', async () => {
    // why: 思いついた作業を、その場でチームタスクに置けるようにするため。作る API は親もスプリントも付けずに送る
    await 開く();
    const before = 読んだ回数();
    const input = within(チームタスク()).getByRole('textbox', { name: 'スプリント未設定のチームタスクを追加' });
    fireEvent.change(input, { target: { value: 'ログの保存期間を決める' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await within(チームタスク()).findByRole('status')).toHaveTextContent('#200 を追加しました');
    await waitFor(() => expect(読んだ回数()).toBe(before + 1));
    expect(呼んだ('/api/tasks')).toEqual([{ title: 'ログの保存期間を決める', parentId: null, sprintId: null }]);
  });
});

describe('チームタスクを PBI へドラッグする', () => {
  it('PARKING-SCREEN-4 チームタスクを PBI の行へドラッグすると、行が落とせる見た目になり、落とすとその PBI の足す先で親を付け、PBI を開いて読み直す', async () => {
    // why: PBI の作業だと分かったタスクを、番号やメモを残したまま PBI の作業にするため。入るスプリントは一覧の追加と同じ足す先にし、落とした場所で移ったことが見えるよう PBI を開く(計画 task-parking の D2、D7)
    await 開く();
    const before = 読んだ回数();
    fireEvent.dragStart(チームタスクの行('#170 READMEのセットアップ手順を直す'));
    fireEvent.dragOver(PBIの行('#122 案件一覧を表示できる'));
    const 落とせる見た目 = PBIの行('#122 案件一覧を表示できる').classList.contains('is-drop-target');
    fireEvent.drop(PBIの行('#122 案件一覧を表示できる'));
    expect(await screen.findByTestId('parking-notice')).toHaveTextContent('#170 を #122 のタスクにしました');
    await waitFor(() => expect(読んだ回数()).toBe(before + 1));
    expect({
      落とせる見た目,
      送った: 呼んだ('/api/tasks/170/parent'),
      開いた: within(PBIの行('#122 案件一覧を表示できる')).getByRole('button', { name: 'タスクを隠す' }) !== null,
      落とした後: PBIの行('#122 案件一覧を表示できる').classList.contains('is-drop-target'),
    }).toEqual({ 落とせる見た目: true, 送った: [{ parentId: 122, sprintId: S12_ID }], 開いた: true, 落とした後: false });
  });

  it.each([
    {
      id: 'PARKING-SCREEN-5 先に動かされていたら、他の人が先に動かしましたと出す',
      応答: { status: 200, body: { kind: 'notTeamTask' } },
      知らせ: '#170 は他の人が先に動かしました',
    },
    {
      id: 'PARKING-SCREEN-6 タスクが無ければ、見つからないと出す',
      応答: { status: 200, body: { kind: 'notFound' } },
      知らせ: '#170 が見つかりません。DevOps で消されたか取り下げられた可能性があります',
    },
    {
      id: 'PARKING-SCREEN-7 PBI が無ければ、PBI が見つからないと出す',
      応答: { status: 200, body: { kind: 'parentNotFound' } },
      知らせ: '#124 が見つかりません。DevOps で完了・取り下げにされたか、消された可能性があります',
    },
    {
      id: 'PARKING-SCREEN-8 スプリントが無ければ、開き直してと出す',
      応答: { status: 200, body: { kind: 'sprintNotFound' } },
      知らせ: 'スプリントが見つかりません。画面を開き直してください',
    },
    {
      id: 'PARKING-SCREEN-9 権限が無ければ、writer を有効にしてと出す',
      応答: { status: 403, body: { error: 'forbidden' } },
      知らせ: '書き込む権限がありません。PIM で writer を有効にしてから、もう一度操作してください',
    },
    {
      id: 'PARKING-SCREEN-10 届かなければ、少し待ってと出す',
      応答: { status: 503, body: { error: 'unavailable' } },
      知らせ: 'タスクを変えられませんでした。少し待ってから、もう一度操作してください',
    },
  ])('$id', async ({ 応答, 知らせ }) => {
    // why: 親を付けられなかった理由を伝え、DevOps の今に合わせてチームタスクを読み直すため(保存できたか分からない失敗もある)
    await 開く({ attach: 応答 });
    const before = 読んだ回数();
    ドラッグして落とす('#124 案件の詳細画面');
    expect(await screen.findByTestId('parking-notice')).toHaveTextContent(知らせ);
    await waitFor(() => expect(読んだ回数()).toBe(before + 1));
  });
});

describe('チームタスクを取り下げる', () => {
  it('PARKING-SCREEN-11 × を押すと取り下げ、取り下げましたと出して読み直す', async () => {
    // why: 要らなくなった作業をチームタスクから片付けるため。取り下げは DevOps の画面で戻せるので、確かめずにすぐ行う(計画 task-parking の Q1、D3)
    await 開く();
    const before = 読んだ回数();
    fireEvent.click(within(チームタスク()).getByRole('button', { name: '#171 を取り下げる' }));
    expect(await screen.findByTestId('parking-notice')).toHaveTextContent('#171 を取り下げました');
    await waitFor(() => expect(読んだ回数()).toBe(before + 1));
    expect(呼んだ('/api/tasks/171/remove')).toHaveLength(1);
  });

  it('PARKING-SCREEN-12 送っている間は、その行をドラッグできず × も押せない', async () => {
    // why: 同じタスクへの操作を重ねて送り、結果が食い違わないようにするため
    let 返す: (r: ApiResponse) => void = () => {};
    await 開く({ remove: () => new Promise<ApiResponse>((resolve) => (返す = resolve)) });
    fireEvent.click(within(チームタスク()).getByRole('button', { name: '#171 を取り下げる' }));
    const 行 = チームタスクの行('#171 開発用の証明書を更新する');
    const 送っている間 = {
      ドラッグ: 行.getAttribute('draggable'),
      ばつ: (within(行).getByRole('button', { name: '#171 を取り下げる' }) as HTMLButtonElement).disabled,
    };
    返す(取り下げた);
    await screen.findByTestId('parking-notice');
    expect(送っている間).toEqual({ ドラッグ: 'false', ばつ: true });
  });

  it.each([
    {
      id: 'PARKING-SCREEN-13 先に動かされていたら、取り下げずに他の人が先に動かしましたと出す',
      応答: { status: 200, body: { kind: 'notTeamTask' } },
      知らせ: '#171 は他の人が先に動かしました',
    },
    {
      id: 'PARKING-SCREEN-14 届かなければ、少し待ってと出す',
      応答: { status: 503, body: { error: 'unavailable' } },
      知らせ: 'タスクを変えられませんでした。少し待ってから、もう一度操作してください',
    },
  ])('$id', async ({ 応答, 知らせ }) => {
    // why: 取り下げられなかった理由を伝え、DevOps の今に合わせてチームタスクを読み直すため
    await 開く({ remove: 応答 });
    const before = 読んだ回数();
    fireEvent.click(within(チームタスク()).getByRole('button', { name: '#171 を取り下げる' }));
    expect(await screen.findByTestId('parking-notice')).toHaveTextContent(知らせ);
    await waitFor(() => expect(読んだ回数()).toBe(before + 1));
  });
});

describe('チームタスクを落とさずに離す', () => {
  it('PARKING-SCREEN-15 チームタスクをドラッグして、PBI の行に落とさずに離すと、何も送らず落とせる見た目を戻す', async () => {
    // why: ドラッグをやめたときに、思わぬ PBI に付けないため
    await 開く();
    fireEvent.dragStart(チームタスクの行('#170 READMEのセットアップ手順を直す'));
    fireEvent.dragOver(PBIの行('#122 案件一覧を表示できる'));
    fireEvent.dragEnd(チームタスクの行('#170 READMEのセットアップ手順を直す'));
    expect({
      送った: 呼んだ('/api/tasks/170/parent'),
      見た目: PBIの行('#122 案件一覧を表示できる').classList.contains('is-drop-target'),
    }).toEqual({ 送った: [], 見た目: false });
  });
});
