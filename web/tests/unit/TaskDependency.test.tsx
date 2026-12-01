import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResponse, Route } from '../support/fake-api';
import { 準備, 詳細, 詳細を開く, 読み終わる, 読んだ回数, 送った, 開く } from '../support/task-detail';

afterEach(() => {
  vi.useRealTimers();
});

/** #133 は #132(完了)を待つ */
const 先132 = { id: 132, title: '/auth/login のリダイレクトを実装', state: 'done' as const };
const 依存の先 = [先132];
const 候補: ApiResponse = {
  status: 200,
  body: {
    kind: 'found',
    tasks: [
      { id: 133, title: 'ACSでアサーションを検証する' },
      { id: 135, title: '一覧APIをWIQLで実装' },
    ],
  },
};
const 開いて待つ = async (routes: Record<string, Route> = {}) => {
  開く({ 'GET /api/tasks/134/predecessor-choices': 候補, ...routes });
  await 準備();
  const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
  await 読み終わる(drawer);
  return drawer;
};
const 依存の一覧 = (drawer: HTMLElement) =>
  within(within(drawer).getByRole('list', { name: '依存するタスク' }))
    .queryAllByRole('listitem')
    .map((li) => li.textContent);
/** 「＋ 依存を追加」を押し、候補を読み終わった選択欄を返す */
const 追加を押す = async (drawer: HTMLElement) => {
  fireEvent.click(within(drawer).getByRole('button', { name: '＋ 依存を追加' }));
  const select = await within(drawer).findByRole<HTMLSelectElement>('combobox', { name: '依存するタスクを選ぶ' });
  await waitFor(() => expect(select.options.length).toBeGreaterThan(1));
  return select;
};
const 外した = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === 'DELETE')
    .map(([input]) => String(input));

describe('タスク詳細の依存するタスク', () => {
  it('TASK-DEPENDENCY-SCREEN-1 依存するタスクを番号・題名・状態で出し、読めないものは読めないと出す', async () => {
    // why: 依存の先がどこまで進んだかを、タスク詳細を開いたまま確かめられるようにするため。消されたタスクへの依存も、外せるように出す(計画 task-dependency の Q2)
    const drawer = await 開いて待つ({
      'GET /api/tasks/134': 詳細({
        predecessors: [...依存の先, { id: 135, title: '一覧APIをWIQLで実装', state: 'inProgress' }, { id: 999, title: null, state: null }],
      }),
    });
    expect({
      一覧: 依存の一覧(drawer),
      外すボタン: within(drawer)
        .getAllByRole('button', { name: /の依存を外す$/ })
        .map((b) => b.getAttribute('aria-label')),
    }).toEqual({
      一覧: ['#132 /auth/login のリダイレクトを実装(完了)', '#135 一覧APIをWIQLで実装(進行中)', '#999(読めません)'],
      外すボタン: ['#132 の依存を外す', '#135 の依存を外す', '#999 の依存を外す'],
    });
  });

  it('TASK-DEPENDENCY-SCREEN-2 依存を追加を押して候補を選ぶと足し、足したタスクを出す', async () => {
    // why: 「このタスクは #135 が終わってから」を、DevOps の画面に切り替えずにその場で記録するため
    const drawer = await 開いて待つ({
      'POST /api/tasks/134/predecessors': {
        status: 200,
        body: { kind: 'saved', task: { id: 134, rev: 5, predecessors: [{ id: 135, title: '一覧APIをWIQLで実装', state: 'inProgress' }] } },
      },
    });
    const select = await 追加を押す(drawer);
    const 選択肢 = [...select.options].map((o) => o.textContent);
    fireEvent.change(select, { target: { value: '135' } });
    await within(drawer).findByText(/保存済み/);
    expect({
      選択肢,
      送った: 送った('POST'),
      一覧: 依存の一覧(drawer),
      選択欄を閉じた: within(drawer).queryByRole('combobox', { name: '依存するタスクを選ぶ' }) === null,
    }).toEqual({
      選択肢: ['選んでください', '#133 ACSでアサーションを検証する', '#135 一覧APIをWIQLで実装'],
      送った: [{ path: '/api/tasks/134/predecessors', body: { predecessorId: 135 } }],
      一覧: ['#135 一覧APIをWIQLで実装(進行中)'],
      選択欄を閉じた: true,
    });
  });

  it('TASK-DEPENDENCY-SCREEN-3 × を押すと依存を外す', async () => {
    // why: 思い違いで足した依存や、もう要らない依存を外せるようにするため
    const drawer = await 開いて待つ({
      'GET /api/tasks/134': 詳細({ predecessors: 依存の先 }),
      'DELETE /api/tasks/134/predecessors/132': { status: 200, body: { kind: 'saved', task: { id: 134, rev: 5, predecessors: [] } } },
    });
    fireEvent.click(within(drawer).getByRole('button', { name: '#132 の依存を外す' }));
    await within(drawer).findByText(/保存済み/);
    expect({ 外した: 外した(), 一覧: 依存の一覧(drawer) }).toEqual({ 外した: ['/api/tasks/134/predecessors/132'], 一覧: [] });
  });

  it.each<{ id: string; 応答: ApiResponse; 知らせ: string; 候補を読み直す: boolean }>([
    {
      id: 'TASK-DEPENDENCY-SCREEN-4 循環になるときは理由を出して足さない',
      応答: { status: 200, body: { kind: 'cycle' } },
      知らせ: '#135 を足すと互いに待ち合い、どちらも着手できなくなるので、足しませんでした',
      候補を読み直す: false,
    },
    {
      id: 'TASK-DEPENDENCY-SCREEN-8 選んだタスクが見つからなければ、理由を出して候補を読み直す',
      応答: { status: 200, body: { kind: 'predecessorNotFound' } },
      知らせ: '#135 のタスクが見つかりません。消されたか、取り下げられた可能性があります。候補を読み直しました',
      候補を読み直す: true,
    },
    {
      id: 'TASK-DEPENDENCY-SCREEN-5 DevOps 版で依存を変えると、準備中と出す',
      応答: { status: 501, body: { error: 'notImplemented' } },
      知らせ: 'この接続では、まだ依存を変えられません(DevOps 版は準備中です)',
      候補を読み直す: false,
    },
  ])('$id', async ({ 応答, 知らせ, 候補を読み直す }) => {
    // why: 足せなかったことと理由を、黙らずに伝えるため。足せないタスクを依存の先にしないため(計画 task-dependency の D3、D4)
    const drawer = await 開いて待つ({ 'POST /api/tasks/134/predecessors': 応答 });
    const select = await 追加を押す(drawer);
    fireEvent.change(select, { target: { value: '135' } });
    expect(await within(drawer).findByRole('alert')).toHaveTextContent(知らせ);
    if (候補を読み直す) await waitFor(() => expect(読んだ回数('/api/tasks/134/predecessor-choices')).toBe(2));
    expect({ 一覧: 依存の一覧(drawer), 読んだ: 読んだ回数('/api/tasks/134/predecessor-choices') }).toEqual({
      一覧: [],
      読んだ: 候補を読み直す ? 2 : 1,
    });
  });

  it('TASK-DEPENDENCY-SCREEN-6 候補が無ければ、選べるタスクが無いと出す', async () => {
    // why: 押しても何も選べない理由(同じスプリントか同じストーリーの、終わっていないタスクから選ぶ)を伝えるため(計画 task-dependency の Q3)
    const drawer = await 開いて待つ({ 'GET /api/tasks/134/predecessor-choices': { status: 200, body: { kind: 'found', tasks: [] } } });
    fireEvent.click(within(drawer).getByRole('button', { name: '＋ 依存を追加' }));
    expect(
      await within(drawer).findByText('選べるタスクがありません。同じスプリントか同じストーリーの、終わっていないタスクから選べます'),
    ).toBeInTheDocument();
  });
});

describe('依存するタスクの外部で更新', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });

  it('TASK-DEPENDENCY-SCREEN-7 開いている間に他の人が依存を変えたら外部で更新で知らせ、依存の先の状態が変わっただけなら知らせない', async () => {
    // why: 詳細で変えられる項目は、他の人が変えたことにも気づけるようにするため。依存の先が進んだだけで、このタスクを変えた人の名前で知らせると事実と違うため(計画 task-dependency の D6)
    const 他の人 = (at: number) => ({ by: 'dev2', byMe: false, at: new Date(2026, 10, 27, 10, at).toISOString() });
    const 読み取り = [
      詳細({ predecessors: [{ ...先132, state: 'inProgress' }] }),
      // 依存の先が完了しただけ(このタスクの最後に変えた人は前の他の人のまま)
      詳細({ predecessors: 依存の先, lastChange: 他の人(40) }),
      // 他の人が依存を足した
      詳細({ rev: 5, predecessors: [...依存の先, { id: 135, title: '一覧APIをWIQLで実装', state: 'inProgress' }], lastChange: 他の人(45) }),
    ];
    let 回 = 0;
    let 取り込み回 = 0;
    const drawer = await 開いて待つ({
      'GET /api/tasks/134': () => 読み取り[Math.min((回 += 1), 3) - 1] as ApiResponse,
      'GET /api/sync': () => {
        取り込み回 += 1;
        return {
          status: 200,
          body: { kind: 'synced', cursor: `c${取り込み回}`, changedCount: 取り込み回 === 1 ? 0 : 1, intervalSeconds: 30 },
        };
      },
    });
    await within(screen.getByRole('banner')).findByText(/同期済み/);
    await vi.advanceTimersByTimeAsync(30 * 1000);
    await waitFor(() => expect(依存の一覧(drawer)).toEqual(['#132 /auth/login のリダイレクトを実装(完了)']));
    const 状態だけのとき = within(drawer).queryByRole('status');
    await vi.advanceTimersByTimeAsync(30 * 1000);
    expect({
      状態だけのとき,
      依存を足したとき: (await within(drawer).findByRole('status')).textContent,
    }).toEqual({
      状態だけのとき: null,
      依存を足したとき: '外部で更新dev2 が DevOps で依存するタスクを変更しました(10:45)。依存するタスクは取り込み済みです。',
    });
  });
});
