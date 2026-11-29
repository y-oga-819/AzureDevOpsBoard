import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResponse, Route } from '../support/fake-api';
import { メモ欄, 準備, 詳細, 詳細を開く, 読み終わる, 開く } from '../support/task-detail';

beforeEach(() => {
  // 間隔ごとの取り込みを進めるため、時計を差し替える。findBy の待ちが止まらないよう、実際の時間でも進める
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date(2026, 10, 27, 10, 41));
});
afterEach(() => {
  vi.useRealTimers();
});

/** 取り込みの API。最初は変更なし、そのあとは毎回 1 件の変更がある */
const 取り込み = (): Route => {
  let 回 = 0;
  return () => {
    回 += 1;
    return { status: 200, body: { kind: 'synced', cursor: `c${回}`, changedCount: 回 === 1 ? 0 : 1, intervalSeconds: 30 } };
  };
};
/** 詳細の API。呼ばれるたびに次の応答を返し、最後の応答を繰り返す */
const 順に = (...responses: ApiResponse[]) => {
  let 回 = 0;
  const route: Route = () => {
    回 += 1;
    const response = responses[Math.min(回 - 1, responses.length - 1)];
    if (response === undefined) throw new Error('応答がありません');
    return response;
  };
  return { route, 回数: () => 回 };
};
/** その日のその時刻(PC の時刻)の ISO 8601 */
const 時刻 = (hours: number, minutes: number) => new Date(2026, 10, 27, hours, minutes).toISOString();
const dev2が = (at: string) => ({ by: 'dev2', byMe: false, at });
const ヘッダー = () => screen.getByRole('banner');
/** 次の取り込みまで進め、詳細の読み直しを待つ */
const 取り込む = async (詳細の読み取り: { 回数: () => number }) => {
  const 前 = 詳細の読み取り.回数();
  await vi.advanceTimersByTimeAsync(30 * 1000);
  await waitFor(() => expect(詳細の読み取り.回数()).toBe(前 + 1));
};
const お知らせ = (drawer: HTMLElement) => within(drawer).queryByRole('status')?.textContent ?? null;
/** 開いて、最初の取り込みが終わるのを待つ */
const 詳細を開いて待つ = async () => {
  await 準備();
  const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
  await 読み終わる(drawer);
  await within(ヘッダー()).findByText(/同期済み/);
  return drawer;
};

describe('外部で更新のお知らせ', () => {
  it('TASK-DETAIL-SCREEN-41 開いている間に読み直して、他の人がタイトル・状態・担当・メモを変えていたら、変えた人と変わった項目と時刻を「外部で更新」で知らせる', async () => {
    // why: デイリースクラムの最中に、開いているタスクの値が黙って変わると、目を離した間の変更に気づかず古い前提で話を続けるため(計画 external-change-notice)
    const 読み取り = 順に(
      詳細(),
      詳細({ rev: 5, state: 'done', memo: '他の人のメモ', lastChange: dev2が(時刻(10, 45)) }),
      詳細({
        rev: 6,
        title: '他の人のタイトル',
        state: 'done',
        assignee: { displayName: 'dev2' },
        memo: '他の人のメモ',
        lastChange: dev2が(時刻(10, 46)),
      }),
      // 名前を読めなかった
      詳細({
        rev: 7,
        title: '他の人のタイトル',
        state: 'inProgress',
        assignee: { displayName: 'dev2' },
        memo: '他の人のメモ',
        lastChange: { by: null, byMe: false, at: 時刻(10, 47) },
      }),
    );
    開く({ 'GET /api/sync': 取り込み(), 'GET /api/tasks/134': 読み取り.route });
    const drawer = await 詳細を開いて待つ();
    const 見たもの: (string | null)[] = [];
    for (let i = 0; i < 3; i += 1) {
      await 取り込む(読み取り);
      await waitFor(() => expect(お知らせ(drawer)).not.toBe(見たもの.at(-1) ?? null));
      見たもの.push(お知らせ(drawer));
    }
    expect(見たもの).toEqual([
      '外部で更新dev2 が DevOps で状態とメモを変更しました(10:45)。状態とメモは取り込み済みです。',
      '外部で更新dev2 が DevOps でタイトルと担当を変更しました(10:46)。タイトルと担当は取り込み済みです。',
      '外部で更新DevOps で状態が変更されました(10:47)。状態は取り込み済みです。',
    ]);
  });

  it('TASK-DETAIL-SCREEN-42 開いたときの読み取りと、自分の変更と、画面に出す値が変わらない変更では、知らせない', async () => {
    // why: 開く前の変更は開いた時点の値として見えており、自分がカンバンや別のタブで変えたものに「外部で更新」と出ると紛らわしいため(計画 external-change-notice)
    const 読み取り = 順に(
      詳細({ lastChange: dev2が(時刻(10, 30)) }),
      詳細({ rev: 5, state: 'done', lastChange: { by: 'dev1', byMe: true, at: 時刻(10, 45) } }),
      // スプリントだけが変わった
      詳細({ rev: 6, state: 'done', sprintName: 'スプリント 13', lastChange: dev2が(時刻(10, 46)) }),
    );
    開く({ 'GET /api/sync': 取り込み(), 'GET /api/tasks/134': 読み取り.route });
    const drawer = await 詳細を開いて待つ();
    const 開いたとき = お知らせ(drawer);
    await 取り込む(読み取り);
    const 自分の変更 = お知らせ(drawer);
    await 取り込む(読み取り);
    await within(drawer).findByText('スプリント 13');
    expect({ 開いたとき, 自分の変更, 出さない項目: お知らせ(drawer) }).toEqual({ 開いたとき: null, 自分の変更: null, 出さない項目: null });
  });

  it('TASK-DETAIL-SCREEN-43 変わった項目を書きかけていれば、書きかけを残していて離れると比べると知らせ、パネルが出ていればパネルで選ぶよう知らせる', async () => {
    // why: 書きかけの項目は取り込んでも入力欄が変わらないので、どうなるか(残っていて、離れると比べる)が分からないと、書き続けてよいか迷うため(計画 external-change-notice)
    const 読み取り = 順に(詳細(), 詳細({ rev: 5, state: 'done', memo: '他の人のメモ', lastChange: dev2が(時刻(10, 45)) }));
    開く({
      'GET /api/sync': 取り込み(),
      'GET /api/tasks/134': 読み取り.route,
      'PATCH /api/tasks/134/memo': {
        status: 200,
        body: { kind: 'conflict', latest: { rev: 5, memo: '他の人のメモ', changedBy: 'dev2' }, both: '自分のメモ\n他の人のメモ' },
      },
    });
    const drawer = await 詳細を開いて待つ();
    fireEvent.change(メモ欄(drawer), { target: { value: '自分のメモ' } });
    await 取り込む(読み取り);
    await waitFor(() => expect(お知らせ(drawer)).not.toBeNull());
    const 書きかけ = お知らせ(drawer);
    fireEvent.blur(メモ欄(drawer));
    await within(drawer).findByRole('group', { name: 'メモが競合しています' });
    expect({ 書きかけ, パネル: お知らせ(drawer) }).toEqual({
      書きかけ:
        '外部で更新dev2 が DevOps で状態とメモを変更しました(10:45)。状態は取り込み済みです。メモは書きかけを残しています。入力欄を離れると、DevOps の内容と比べます。',
      パネル: '外部で更新dev2 が DevOps で状態とメモを変更しました(10:45)。状態は取り込み済みです。メモは競合のパネルで選んでください。',
    });
  });

  it('TASK-DETAIL-SCREEN-44 お知らせは、自分が保存しても残り、他の人の次の変更で置き換わり、詳細を閉じると消える', async () => {
    // why: 取り込みは 30 秒ごとなので、すぐ消えると読み終わる前に消え、開き直したときに古い知らせが出ると今の変更と見分けられないため(計画 external-change-notice)
    const 読み取り = 順に(
      詳細(),
      詳細({ rev: 5, state: 'done', lastChange: dev2が(時刻(10, 45)) }),
      詳細({
        rev: 7,
        state: 'done',
        assignee: { displayName: 'dev1' },
        assignedToMe: true,
        lastChange: { by: 'dev1', byMe: true, at: 時刻(10, 46) },
      }),
      詳細({
        rev: 8,
        state: 'done',
        assignee: { displayName: 'dev1' },
        assignedToMe: true,
        memo: '他の人のメモ',
        lastChange: dev2が(時刻(10, 47)),
      }),
    );
    開く({
      'GET /api/sync': 取り込み(),
      'GET /api/tasks/134': 読み取り.route,
      'PATCH /api/tasks/134/assignee': {
        status: 200,
        body: { kind: 'saved', task: { id: 134, rev: 6, assignee: { displayName: 'dev1' }, assignedToMe: true } },
      },
    });
    const drawer = await 詳細を開いて待つ();
    await 取り込む(読み取り);
    await waitFor(() => expect(お知らせ(drawer)).not.toBeNull());
    fireEvent.click(within(drawer).getByRole('button', { name: '自分にする' }));
    await within(drawer).findByRole('button', { name: '外す' });
    const 保存した後 = お知らせ(drawer);
    await 取り込む(読み取り);
    const 自分の変更の後 = お知らせ(drawer);
    await 取り込む(読み取り);
    await waitFor(() => expect(お知らせ(drawer)).not.toBe(自分の変更の後));
    const 次の変更 = お知らせ(drawer);
    fireEvent.click(within(drawer).getByRole('button', { name: '閉じる' }));
    const 開き直した = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(開き直した);
    expect({ 保存した後, 自分の変更の後, 次の変更, 開き直した: お知らせ(開き直した) }).toEqual({
      保存した後: '外部で更新dev2 が DevOps で状態を変更しました(10:45)。状態は取り込み済みです。',
      自分の変更の後: '外部で更新dev2 が DevOps で状態を変更しました(10:45)。状態は取り込み済みです。',
      次の変更: '外部で更新dev2 が DevOps でメモを変更しました(10:47)。メモは取り込み済みです。',
      開き直した: null,
    });
  });

  it('TASK-DETAIL-SCREEN-45 競合パネルの「DevOps の最新」に、最新を書いた人の名前を付ける', async () => {
    // why: 同じ項目を両方が変えたとき、誰と話して残す内容を決めればよいかが分かるようにするため(画面イメージのタスク詳細の競合パネル)
    開く({
      'PATCH /api/tasks/134/memo': {
        status: 200,
        body: { kind: 'conflict', latest: { rev: 5, memo: '他の人のメモ', changedBy: 'dev2' }, both: '自分のメモ\n他の人のメモ' },
      },
    });
    await 準備();
    const drawer = await 詳細を開く('#134 ログイン失敗時のエラー画面');
    await 読み終わる(drawer);
    fireEvent.change(メモ欄(drawer), { target: { value: '自分のメモ' } });
    fireEvent.blur(メモ欄(drawer));
    const panel = await within(drawer).findByRole('group', { name: 'メモが競合しています' });
    expect(within(panel).getByLabelText('DevOps の最新(dev2)').textContent).toBe('他の人のメモ');
  });
});
