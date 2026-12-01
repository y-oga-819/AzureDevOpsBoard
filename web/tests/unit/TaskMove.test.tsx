import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResponse, Route } from '../support/fake-api';
import { 準備, 詳細, 詳細を開く, 読み終わる, 読んだ回数, 送った, 開く, 項目, 押せない } from '../support/task-detail';

afterEach(() => {
  vi.useRealTimers();
});

const 欄 = (drawer: HTMLElement, name: 'スプリント' | '親ストーリー') => within(drawer).getByRole<HTMLSelectElement>('combobox', { name });
const 選択肢 = (select: HTMLSelectElement) => [...select.options].map((o) => o.textContent);
/** 候補を読み終わるまで待つ(読み終わると欄を押せるようになる) */
const 候補を待つ = (drawer: HTMLElement) => waitFor(() => expect(押せない(欄(drawer, 'スプリント'))).toBe(false));
const 開いて待つ = async (name = '#134 ログイン失敗時のエラー画面') => {
  await 準備();
  const drawer = await 詳細を開く(name);
  await 読み終わる(drawer);
  return drawer;
};

describe('タスク詳細でスプリントを変える', () => {
  it('TASK-MOVE-SCREEN-1 スプリントの欄に未設定と候補のスプリントを出し、選ぶと見た値と一緒に送り、保存したスプリントを出す', async () => {
    // why: 「このタスクは次のスプリントでやる」と決めたとき、DevOps の画面に切り替えずに移すため(計画 task-move)
    開く({
      'PATCH /api/tasks/134/sprint': {
        status: 200,
        body: { kind: 'saved', task: { id: 134, rev: 5, sprintId: 's13', sprintName: 'スプリント 13' } },
      },
    });
    const drawer = await 開いて待つ();
    await 候補を待つ(drawer);
    const 出したもの = 選択肢(欄(drawer, 'スプリント'));
    fireEvent.change(欄(drawer, 'スプリント'), { target: { value: 's13' } });
    await within(drawer).findByText(/保存済み/);
    await waitFor(() => expect(読んだ回数('/api/sprint-board')).toBe(2));
    expect({ 出したもの, 送った: 送った(), スプリント: 項目(drawer, 'スプリント') }).toEqual({
      出したもの: ['未設定', 'スプリント 12', 'スプリント 13'],
      送った: [{ path: '/api/tasks/134/sprint', body: { base: 's12', sprintId: 's13' } }],
      スプリント: 'スプリント 13',
    });
  });
});

describe('タスク詳細で親ストーリーを変える', () => {
  it('TASK-MOVE-SCREEN-2 親ストーリーの欄になしと候補のストーリーを出し、選ぶと送り、保存した親を出す', async () => {
    // why: 別のストーリーの作業だったと分かったタスクを、その場で移すため。ストーリーの作業でなければチームタスクにできるようにするため(計画 task-move)
    開く({
      'PATCH /api/tasks/134/parent-story': {
        status: 200,
        body: { kind: 'saved', task: { id: 134, rev: 5, parent: { id: 127, title: 'ログアウトできる' } } },
      },
    });
    const drawer = await 開いて待つ();
    await 候補を待つ(drawer);
    const 出したもの = 選択肢(欄(drawer, '親ストーリー'));
    fireEvent.change(欄(drawer, '親ストーリー'), { target: { value: '127' } });
    await within(drawer).findByText(/保存済み/);
    expect({ 出したもの, 送った: 送った(), 親: 項目(drawer, '親ストーリー') }).toEqual({
      出したもの: ['なし(チームタスク)', '#121 SAMLでログインできる', '#122 案件一覧を表示できる', '#127 ログアウトできる'],
      送った: [{ path: '/api/tasks/134/parent-story', body: { base: 121, parentId: 127 } }],
      親: '#127 ログアウトできる',
    });
  });

  it('TASK-MOVE-SCREEN-3 今のスプリントや親が候補に無くても、選んだまま出す', async () => {
    // why: 終わったスプリントや完了したストーリーにあるタスクを開いたとき、今の値が「未設定」「なし」に見えて取り違えないため(計画 task-move の Q1)
    開く({
      'GET /api/tasks/134': 詳細({ sprintId: 's11', sprintName: 'スプリント 11', parent: { id: 120, title: '開発環境を用意する' } }),
    });
    const drawer = await 開いて待つ();
    await 候補を待つ(drawer);
    expect({
      スプリント: 項目(drawer, 'スプリント'),
      スプリントの選択肢: 選択肢(欄(drawer, 'スプリント')),
      親: 項目(drawer, '親ストーリー'),
      親の選択肢の数: 欄(drawer, '親ストーリー').options.length,
    }).toEqual({
      スプリント: 'スプリント 11',
      スプリントの選択肢: ['未設定', 'スプリント 11', 'スプリント 12', 'スプリント 13'],
      親: '#120 開発環境を用意する',
      親の選択肢の数: 5,
    });
  });
});

describe('スプリントと親ストーリーを変えられなかったとき', () => {
  it.each<{ id: string; 欄: 'スプリント' | '親ストーリー'; 値: string; 応答: ApiResponse; 知らせ: string }>([
    {
      id: 'TASK-MOVE-SCREEN-4 先に他の人がスプリントを変えていたら、何に変わっていたかを出して読み直す',
      欄: 'スプリント',
      値: 's13',
      応答: { status: 200, body: { kind: 'conflict', latest: { sprintName: null } } },
      知らせ: '先にスプリントが「未設定」に変わっていたので、最新の内容を読み直しました。変えるときは、もう一度操作してください',
    },
    {
      id: 'TASK-MOVE-SCREEN-8 先に他の人が親を変えていたら、何に変わっていたかを出して読み直す',
      欄: '親ストーリー',
      値: '127',
      応答: { status: 200, body: { kind: 'conflict', latest: { parent: { id: 122, title: '案件一覧を表示できる' } } } },
      知らせ:
        '先に親ストーリーが「#122 案件一覧を表示できる」に変わっていたので、最新の内容を読み直しました。変えるときは、もう一度操作してください',
    },
  ])('$id', async ({ 欄: name, 値, 応答, 知らせ }) => {
    // why: 他の人が決めたスプリントや親を、黙って上書きせず、何に変わったかを見てから決め直せるようにするため(計画 conflict-resolution)
    開く({ 'PATCH /api/tasks/134/sprint': 応答, 'PATCH /api/tasks/134/parent-story': 応答 });
    const drawer = await 開いて待つ();
    await 候補を待つ(drawer);
    fireEvent.change(欄(drawer, name), { target: { value: 値 } });
    expect(await within(drawer).findByRole('alert')).toHaveTextContent(知らせ);
    await waitFor(() => expect(読んだ回数('/api/tasks/134')).toBe(2));
  });

  it.each<{ id: string; 欄: 'スプリント' | '親ストーリー'; 値: string; 応答: ApiResponse; 知らせ: string }>([
    {
      id: 'TASK-MOVE-SCREEN-5 選んだスプリントが見つからなければ、理由を出して候補を読み直す',
      欄: 'スプリント',
      値: 's13',
      応答: { status: 200, body: { kind: 'sprintNotFound' } },
      知らせ: 'スプリントが見つかりません。DevOps で消された可能性があります。候補を読み直しました',
    },
    {
      id: 'TASK-MOVE-SCREEN-9 選んだストーリーが見つからなければ、理由を出して候補を読み直す',
      欄: '親ストーリー',
      値: '127',
      応答: { status: 200, body: { kind: 'parentNotFound' } },
      知らせ: '#127 のストーリーが見つかりません。完了したか、取り下げられた可能性があります。候補を読み直しました',
    },
    {
      id: 'TASK-MOVE-SCREEN-10 DevOps 版で親をなしにすると、準備中と出す',
      欄: '親ストーリー',
      値: '',
      応答: { status: 501, body: { error: 'notImplemented' } },
      知らせ: 'この接続では、まだ親を外せません(DevOps 版は準備中です)',
    },
  ])('$id', async ({ 欄: name, 値, 応答, 知らせ }) => {
    // why: 選んだ先が開いている間に消えたときや、DevOps 版でまだできない操作のとき、何が起きたかを伝えるため(計画 task-move の D4)
    開く({ 'PATCH /api/tasks/134/sprint': 応答, 'PATCH /api/tasks/134/parent-story': 応答 });
    const drawer = await 開いて待つ();
    await 候補を待つ(drawer);
    fireEvent.change(欄(drawer, name), { target: { value: 値 } });
    expect(await within(drawer).findByRole('alert')).toHaveTextContent(知らせ);
  });

  it('TASK-MOVE-SCREEN-6 候補を読めなければ、2 つの欄は今の値のまま変えられず、理由を出す', async () => {
    // why: 候補が無いまま選べると、今の値しか選べず変えられないことに気づけないため
    開く({ 'GET /api/tasks/choices': { status: 502, body: { error: 'unavailable' } } });
    const drawer = await 開いて待つ();
    await within(drawer).findByText('スプリントと親ストーリーの候補を読み込めませんでした。開き直してください');
    expect({
      スプリント: [項目(drawer, 'スプリント'), 押せない(欄(drawer, 'スプリント'))],
      親: [項目(drawer, '親ストーリー'), 押せない(欄(drawer, '親ストーリー'))],
    }).toEqual({ スプリント: ['スプリント 12', true], 親: ['#121 SAMLでログインできる', true] });
  });
});

describe('スプリントと親ストーリーの外部で更新', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date(2026, 10, 27, 10, 41));
  });

  it('TASK-MOVE-SCREEN-7 開いている間に他の人がスプリントや親を変えたら、外部で更新で知らせる', async () => {
    // why: 詳細で変えられる項目は、開いている間に他の人が変えたことにも気づけるようにするため(計画 external-change-notice の Q3)
    let 回 = 0;
    const 詳細の読み取り: Route = () => {
      回 += 1;
      return 回 === 1
        ? 詳細()
        : 詳細({
            rev: 5,
            sprintId: 's13',
            sprintName: 'スプリント 13',
            parent: { id: 127, title: 'ログアウトできる' },
            lastChange: { by: 'dev2', byMe: false, at: new Date(2026, 10, 27, 10, 45).toISOString() },
          });
    };
    let 取り込み回 = 0;
    開く({
      'GET /api/tasks/134': 詳細の読み取り,
      'GET /api/sync': () => {
        取り込み回 += 1;
        return {
          status: 200,
          body: { kind: 'synced', cursor: `c${取り込み回}`, changedCount: 取り込み回 === 1 ? 0 : 1, intervalSeconds: 30 },
        };
      },
    });
    const drawer = await 開いて待つ();
    await within(screen.getByRole('banner')).findByText(/同期済み/);
    await vi.advanceTimersByTimeAsync(30 * 1000);
    expect(await within(drawer).findByRole('status')).toHaveTextContent(
      '外部で更新dev2 が DevOps でスプリントと親ストーリーを変更しました(10:45)。スプリントと親ストーリーは取り込み済みです。',
    );
  });
});
