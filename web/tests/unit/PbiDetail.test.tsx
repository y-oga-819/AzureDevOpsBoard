import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import type { BacklogRow } from '../../src/api/backlog';
import { backlog, backlogRows } from '../support/backlog';
import { signedInRoutes, stubApi, type ApiResponse, type Route } from '../support/fake-api';
import { sprintBoard } from '../support/sprint-board';
import { 詳細 as タスクの詳細 } from '../support/task-detail';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const 一覧の応答 = (rows: BacklogRow[] = backlogRows()): ApiResponse => ({ status: 200, body: backlog(rows) });

/** バックログ画面を開く。routes で API の応答を足す・差し替える */
const 開く = (routes: Record<string, Route> = {}) => {
  stubApi({
    ...signedInRoutes(),
    'GET /api/sprint-board': { status: 200, body: sprintBoard() },
    'GET /api/backlog': 一覧の応答(),
    ...routes,
  });
  window.history.pushState({}, '', '/backlog');
  render(<App />);
};
const 一覧 = () => screen.findByRole('list', { name: 'ストーリーの一覧' });
/** 右のペインの詳細のタブ(計画 sprint-planning-tab で右のペインにタブが付いた) */
const ペイン = () => screen.getByRole('tabpanel', { name: '詳細' });
const 行 = (name: string) => screen.getByRole('listitem', { name });
/** 一覧の PBI のタイトルを押して、詳細を開く */
const 選ぶ = async (name: string) => {
  await 一覧();
  fireEvent.click(within(行(name)).getByRole('button', { name }));
  return ペイン();
};
const 欄 = (pane: HTMLElement, name: string) => within(pane).getByRole<HTMLInputElement | HTMLTextAreaElement>('textbox', { name });
const 書いて離れる = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};
/** 送った書き込み(GET 以外) */
const 送った = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === 'PATCH' || init?.method === 'POST')
    .map(([input, init]) => ({ path: String(input), body: init?.body === undefined ? null : (JSON.parse(String(init.body)) as unknown) }));
const 読んだ回数 = (path: string) => vi.mocked(fetch).mock.calls.filter(([input]) => String(input) === path).length;
const 押せない = (element: HTMLElement) => (element as HTMLButtonElement).disabled;

const 説明 = '顧客デモでは、ログイン直後にこの一覧を見せる。\n営業担当が自分の案件をすぐ探せるようにしたい。';
const 完了条件 = '・ログイン後、自分が見られる案件だけが一覧に出る\n・一覧はバックログの優先順に並ぶ';

describe('PBI の詳細を見る', () => {
  it('PBI-DETAIL-SCREEN-1 タイトルを押すと、右のペインに番号と優先順、タイトル、状態、スプリント、説明、完了条件、タスクを出し、選んだ行を目立たせる。選んでいなければ案内を出す', async () => {
    // why: リファインメントで PBI を 1 件ずつ開き、なぜ・誰のためか と完了条件を見ながら話すため。DevOps の画面に切り替えずに済むようにする
    開く();
    await 一覧();
    fireEvent.click(screen.getByRole('tab', { name: '詳細' }));
    const 選ぶ前 = ペイン().textContent;
    const pane = await 選ぶ('#122 案件一覧を表示できる');
    const tasks = within(pane).getByRole('list', { name: 'タスク' });
    expect({
      選ぶ前,
      見出し: within(pane).getByText('ストーリー #122 ・ 優先順 1').textContent,
      タイトル: 欄(pane, 'タイトル').value,
      状態: within(pane).getByTestId('pbi-state').textContent,
      スプリント: within(pane)
        .getAllByRole('img')
        .map((b) => b.getAttribute('aria-label')),
      説明: 欄(pane, '説明(なぜ・誰のため)').value,
      完了条件: 欄(pane, '完了条件').value,
      件数: within(pane).getByTestId('task-count').textContent,
      タスク: within(tasks)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
      選んだ行: [
        行('#122 案件一覧を表示できる').classList.contains('is-selected'),
        行('#124 案件の詳細画面').classList.contains('is-selected'),
      ],
      タブ: within(pane).queryByRole('tab'),
    }).toEqual({
      選ぶ前: 'ストーリーのタイトルを押すと、ここに詳細を出します',
      見出し: 'ストーリー #122 ・ 優先順 1',
      タイトル: '案件一覧を表示できる',
      状態: '進行中',
      スプリント: ['スプリント 11', 'スプリント 12(計画するスプリント)'],
      説明,
      完了条件,
      件数: '(1/3)',
      タスク: [
        '完了#135 一覧APIをWIQLで実装スプリント 11',
        '未着手#136 一覧画面のテーブルスプリント 12',
        '未着手#137 並べ替えAPIの呼び出しスプリント 12',
      ],
      選んだ行: [true, false],
      タブ: null,
    });
  });

  it('PBI-DETAIL-SCREEN-2 スプリントに入ったタスクが無ければ、まだどのタスクも入っていないと出す', async () => {
    // why: スプリントはタスクから自動で決まり、人が選ぶ欄ではないことを、空のときにも分かるようにするため(画面イメージのバックログ画面の詳細タブ)
    開く();
    const pane = await 選ぶ('#124 案件の詳細画面');
    expect({
      スプリント: within(pane).getByTestId('pbi-sprints').textContent,
      タスク: within(within(pane).getByRole('list', { name: 'タスク' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    }).toEqual({
      スプリント: 'まだどのタスクも入っていません',
      タスク: ['未着手#150 詳細APIを作る未設定', '進行中#151 詳細画面のレイアウト未設定'],
    });
  });

  it('PBI-DETAIL-SCREEN-3 ↑ ↓ で前後の PBI に移り、先頭の ↑ と末尾の ↓ は押せない', async () => {
    // why: リファインメントで上から順に PBI を開いていくとき、一覧に戻って探さずに次へ進めるようにするため(画面イメージの ↑ ↓)
    開く();
    const pane = await 選ぶ('#122 案件一覧を表示できる');
    const 前 = () => within(pane).getByRole('button', { name: '前のストーリー' });
    const 次 = () => within(pane).getByRole('button', { name: '次のストーリー' });
    const 先頭 = { 前: 押せない(前()), 次: 押せない(次()) };
    fireEvent.click(次());
    const 二番目 = 欄(pane, 'タイトル').value;
    fireEvent.click(次());
    fireEvent.click(次());
    const 末尾 = { タイトル: 欄(pane, 'タイトル').value, 前: 押せない(前()), 次: 押せない(次()) };
    fireEvent.click(前());
    expect({ 先頭, 二番目, 末尾, 戻った: 欄(pane, 'タイトル').value }).toEqual({
      先頭: { 前: true, 次: false },
      二番目: '担当者で案件を絞り込む',
      末尾: { タイトル: 'ログアウトできる', 前: false, 次: true },
      戻った: '案件の詳細画面',
    });
  });
});

describe('PBI のタイトル・説明・完了条件を書く', () => {
  it('PBI-DETAIL-SCREEN-4 タイトル、説明、完了条件は、入力欄を離れると元にした値と一緒に送り、保存できた時刻を出す', async () => {
    // why: 保存ボタンを押さずに、書き終えたら DevOps に残るようにするため(画面の一覧の全画面の約束。タスク詳細と同じ)
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 27, 10, 41));
    開く({
      'PATCH /api/pbis/122/title': { status: 200, body: { kind: 'saved', pbi: { id: 122, title: '案件一覧を見られる' } } },
      'PATCH /api/pbis/122/description': { status: 200, body: { kind: 'saved', pbi: { id: 122, description: `${説明}\n追記` } } },
      'PATCH /api/pbis/122/acceptance-criteria': {
        status: 200,
        body: { kind: 'saved', pbi: { id: 122, acceptanceCriteria: '・一つだけ' } },
      },
    });
    const pane = await 選ぶ('#122 案件一覧を表示できる');
    書いて離れる(欄(pane, 'タイトル'), '案件一覧を見られる');
    書いて離れる(欄(pane, '説明(なぜ・誰のため)'), `${説明}\n追記`);
    書いて離れる(欄(pane, '完了条件'), '・一つだけ');
    await within(pane).findByText(/10:41 保存済み/);
    await waitFor(() => expect(within(pane).queryByText(/保存しています/)).toBeNull());
    expect({ 送った: 送った(), 一覧のタイトル: within(一覧要素()).getAllByRole('listitem')[0]?.getAttribute('aria-label') }).toEqual({
      送った: [
        { path: '/api/pbis/122/title', body: { base: '案件一覧を表示できる', title: '案件一覧を見られる' } },
        { path: '/api/pbis/122/description', body: { base: 説明, description: `${説明}\n追記` } },
        { path: '/api/pbis/122/acceptance-criteria', body: { base: 完了条件, acceptanceCriteria: '・一つだけ' } },
      ],
      一覧のタイトル: '#122 案件一覧を見られる',
    });
  });

  it('PBI-DETAIL-SCREEN-5 同じ項目が先に変わっていたら比較パネルを出し、説明は両方を残して編集できる', async () => {
    // why: 他の人が先に書いた説明を黙って上書きせず、見比べて残す内容を選んでもらうため(ADR-0009。タスク詳細の比較パネルと同じ)
    let 回数 = 0;
    開く({
      'PATCH /api/pbis/122/description': () => {
        回数 += 1;
        return 回数 === 1
          ? {
              status: 200,
              body: { kind: 'conflict', latest: { description: `${説明}\n他の人の行` }, both: `${説明}\n自分の行\n他の人の行` },
            }
          : { status: 200, body: { kind: 'saved', pbi: { id: 122, description: `${説明}\n自分の行\n他の人の行` } } };
      },
    });
    const pane = await 選ぶ('#122 案件一覧を表示できる');
    書いて離れる(欄(pane, '説明(なぜ・誰のため)'), `${説明}\n自分の行`);
    const panel = await within(pane).findByRole('group', { name: '説明が競合しています' });
    const パネル = {
      最新: within(panel).getByLabelText('DevOps の最新').textContent,
      ボタン: within(panel)
        .getAllByRole('button')
        .map((b) => b.textContent),
      知らせ: within(pane).getByRole('alert').textContent,
    };
    fireEvent.click(within(panel).getByRole('button', { name: '両方を残して編集' }));
    const 入れた = 欄(pane, '説明(なぜ・誰のため)').value;
    fireEvent.blur(欄(pane, '説明(なぜ・誰のため)'));
    await within(pane).findByText(/保存済み/);
    expect({ パネル, 入れた, 送った: 送った().at(-1) }).toEqual({
      パネル: {
        最新: `${説明}\n他の人の行`,
        ボタン: ['両方を残して編集', 'DevOps の内容を使う', '自分の内容で上書き'],
        知らせ: '先に説明が変わっていました。競合のパネルで、残す内容を選んでください',
      },
      入れた: `${説明}\n自分の行\n他の人の行`,
      送った: {
        path: '/api/pbis/122/description',
        body: { base: `${説明}\n他の人の行`, description: `${説明}\n自分の行\n他の人の行` },
      },
    });
  });

  it('PBI-DETAIL-SCREEN-11 保存できなかったら理由を出し、入力は残す', async () => {
    // why: 権限が切れているときなどに、書いた内容が消えたり、保存できたと思い込んだりしないため
    開く({ 'PATCH /api/pbis/122/acceptance-criteria': { status: 403, body: { error: 'forbidden' } } });
    const pane = await 選ぶ('#122 案件一覧を表示できる');
    書いて離れる(欄(pane, '完了条件'), '・書きかけ');
    const alert = await within(pane).findByRole('alert');
    expect({ 知らせ: alert.textContent, 入力: 欄(pane, '完了条件').value }).toEqual({
      知らせ: '書き込む権限がありません。PIM で writer を有効にしてから、もう一度操作してください',
      入力: '・書きかけ',
    });
  });
});

const 一覧要素 = () => screen.getByRole('list', { name: 'ストーリーの一覧' });

describe('PBI を取り下げる', () => {
  it('PBI-DETAIL-SCREEN-6 取り下げるを押すと確かめてから取り下げ、一覧を読み直して詳細を閉じる。やめるなら何もしない', async () => {
    // why: 取り下げると一覧から消え、このアプリでは戻せないので、押し間違いで消さないため(計画 pbi-detail の Q1)。ブラウザのダイアログは使わない
    let 取り下げた = false;
    開く({
      'GET /api/backlog': () => 一覧の応答(取り下げた ? backlogRows().filter((r) => r.id !== 124) : backlogRows()),
      'POST /api/pbis/124/remove': () => {
        取り下げた = true;
        return { status: 200, body: { kind: 'removed', pbi: { id: 124 } } };
      },
    });
    const pane = await 選ぶ('#124 案件の詳細画面');
    fireEvent.click(within(pane).getByRole('button', { name: '取り下げる' }));
    const 確認 = within(pane).getByRole('group', { name: '取り下げの確認' });
    const 確認の文 = 確認.textContent;
    fireEvent.click(within(確認).getByRole('button', { name: 'やめる' }));
    const やめた = { 送った: 送った(), 確認: within(pane).queryByRole('group', { name: '取り下げの確認' }) };
    fireEvent.click(within(pane).getByRole('button', { name: '取り下げる' }));
    fireEvent.click(within(within(pane).getByRole('group', { name: '取り下げの確認' })).getByRole('button', { name: '取り下げる' }));
    await within(pane).findByText('#124 を取り下げました');
    await waitFor(() => expect(screen.queryByRole('listitem', { name: '#124 案件の詳細画面' })).toBeNull());
    expect({ 確認の文, やめた, 送った: 送った(), 欄: within(pane).queryByRole('textbox', { name: 'タイトル' }) }).toEqual({
      確認の文:
        '取り下げると一覧から消えます。タスクは消しませんが、スプリントに入っていないタスクはこのアプリに出なくなります取り下げるやめる',
      やめた: { 送った: [], 確認: null },
      送った: [{ path: '/api/pbis/124/remove', body: null }],
      欄: null,
    });
  });
});

describe('PBI の詳細のタスク', () => {
  it('PBI-DETAIL-SCREEN-7 タスクの番号とタイトルを押すとタスク詳細を開き、そこで状態を変えるとバックログも読み直す', async () => {
    // why: PBI の中のタスクのメモや担当を、スプリント画面に移らずに確かめるため(画面イメージでタスクの名前がリンクになっている)。状態を変えると PBI の状態とバッジも変わるので一覧を読み直す(計画 pbi-detail の D15)
    開く({
      'GET /api/tasks/150': タスクの詳細({
        id: 150,
        title: '詳細APIを作る',
        sprintName: null,
        parent: { id: 124, title: '案件の詳細画面' },
      }),
      'PATCH /api/tasks/150/state': { status: 200, body: { kind: 'saved', task: { id: 150, rev: 5, state: 'inProgress' } } },
    });
    const pane = await 選ぶ('#124 案件の詳細画面');
    fireEvent.click(within(pane).getByRole('button', { name: '#150 詳細APIを作る' }));
    const drawer = await screen.findByRole('complementary', { name: 'タスク詳細' });
    const title = (await within(drawer).findByRole<HTMLInputElement>('textbox', { name: 'タイトル' })).value;
    fireEvent.change(within(drawer).getByRole('combobox', { name: '状態' }), { target: { value: 'inProgress' } });
    await waitFor(() => expect(読んだ回数('/api/backlog')).toBe(2));
    expect(title).toBe('詳細APIを作る');
  });

  it('PBI-DETAIL-SCREEN-8 詳細からタスクを足すと、一覧の追加欄と同じスプリントに、その PBI のタスクとして作り、一覧を読み直す', async () => {
    // why: リファインメントで PBI を分解しながら、その場でタスクを足すため。足す先は一覧の追加欄と同じ決まりにする(計画 backlog-task-add の D2。#124 はスプリントに入ったタスクが無いので未設定)
    開く({ 'POST /api/tasks': { status: 200, body: { kind: 'created', task: { id: 200 } } } });
    const pane = await 選ぶ('#124 案件の詳細画面');
    const input = within(pane).getByRole('textbox', { name: 'タスクを追加' });
    fireEvent.change(input, { target: { value: 'API の仕様を書く' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await within(pane).findByText('#200 を追加しました');
    await waitFor(() => expect(読んだ回数('/api/backlog')).toBe(2));
    expect(送った()).toEqual([{ path: '/api/tasks', body: { title: 'API の仕様を書く', parentId: 124, sprintId: null } }]);
  });
});

describe('ストーリーの詳細から DevOps を開く', () => {
  it('PBI-DETAIL-SCREEN-19 詳細の「DevOpsで開く ↗」は、サーバーが返した作業項目の URL を新しいタブで開くリンクにする', async () => {
    // why: ストーリーの履歴やアプリに無い項目を、番号で探し直さずに DevOps の作業項目の画面で見られるようにするため(計画 devops-links の D4、D5)
    開く();
    const pane = await 選ぶ('#122 案件一覧を表示できる');
    const link = within(pane).getByRole('link', { name: 'DevOpsで開く ↗' });
    expect({ href: link.getAttribute('href'), target: link.getAttribute('target'), rel: link.getAttribute('rel') }).toEqual({
      href: 'https://dev.azure.com/my-org/project/_workitems/edit/122',
      target: '_blank',
      rel: 'noopener noreferrer',
    });
  });
});

describe('PBI を追加する', () => {
  it('PBI-DETAIL-SCREEN-9 ＋ PBIを追加で、タイトルを入れて Enter で作り、作った PBI の詳細を出す。作れなければ入力を残して理由を出す(Feature なしを送る)', async () => {
    // why: リファインメントで出た新しい PBI を、DevOps に切り替えずに足し、続けて説明と完了条件を書けるようにするため。押しただけでは作らない(計画 pbi-detail の Q3)
    let 作った = false;
    const 新しい行 = (): BacklogRow => ({
      id: 300,
      title: 'CSV を書き出す',
      rank: 5,
      state: 'new',
      doneCount: 0,
      totalCount: 0,
      sprints: [],
      tasks: [],
      newTaskSprint: null,
      toPlan: { tasks: 0, decompose: true },
      devOpsUrl: 'https://dev.azure.com/my-org/project/_workitems/edit/300',
      description: '',
      acceptanceCriteria: '',
    });
    let 回数 = 0;
    開く({
      'GET /api/backlog': () => 一覧の応答(作った ? [...backlogRows(), 新しい行()] : backlogRows()),
      'POST /api/pbis': () => {
        回数 += 1;
        if (回数 === 1) return { status: 200, body: { kind: 'invalidTitle', reason: 'tooLong', maxLength: 255 } };
        作った = true;
        return { status: 200, body: { kind: 'created', pbi: { id: 300 } } };
      },
    });
    await 一覧();
    fireEvent.click(screen.getByRole('button', { name: '＋ ストーリーを追加' }));
    const input = within(ペイン()).getByRole('textbox', { name: '新しいストーリーのタイトル' });
    fireEvent.change(input, { target: { value: 'CSV を書き出す' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const 理由 = (await within(ペイン()).findByRole('alert')).textContent;
    const 残った = (input as HTMLInputElement).value;
    fireEvent.keyDown(input, { key: 'Enter' });
    await within(ペイン()).findByText('ストーリー #300 ・ 優先順 5');
    expect({ 理由, 残った, タイトル: 欄(ペイン(), 'タイトル').value, 送った: 送った() }).toEqual({
      理由: 'タイトルは 255 文字までです',
      残った: 'CSV を書き出す',
      タイトル: 'CSV を書き出す',
      送った: [
        { path: '/api/pbis', body: { title: 'CSV を書き出す', featureId: null } },
        { path: '/api/pbis', body: { title: 'CSV を書き出す', featureId: null } },
      ],
    });
  });
});

describe('親の Feature を選んでストーリーを追加する', () => {
  const 候補の応答 = (): ApiResponse => ({
    status: 200,
    body: {
      kind: 'found',
      groups: [
        {
          epic: { id: 100, name: '案件管理アプリ' },
          features: [
            { id: 110, name: 'ログイン' },
            { id: 111, name: '案件一覧' },
          ],
        },
        { epic: null, features: [{ id: 99, name: '問い合わせ窓口' }] },
      ],
    },
  });
  const 作れた = (): ApiResponse => ({ status: 200, body: { kind: 'created', pbi: { id: 122 } } });
  const 追加の欄を開く = async () => {
    await 一覧();
    fireEvent.click(screen.getByRole('button', { name: '＋ ストーリーを追加' }));
    return {
      タイトル: within(ペイン()).getByRole('textbox', { name: '新しいストーリーのタイトル' }),
      Feature: within(ペイン()).getByRole<HTMLSelectElement>('combobox', { name: '親の Feature' }),
    };
  };
  /** 選択肢を、まとまり(Epic)ごとに「Epic: Feature, …」の形で並べる */
  const 選択肢 = (select: HTMLSelectElement) =>
    [...select.children].map((child) =>
      child instanceof HTMLOptGroupElement
        ? `${child.label}: ${[...child.children].map((o) => o.textContent).join(', ')}`
        : (child.textContent ?? ''),
    );
  const 作る = (タイトル: HTMLElement, title: string) => {
    fireEvent.change(タイトル, { target: { value: title } });
    fireEvent.keyDown(タイトル, { key: 'Enter' });
  };

  it('PBI-DETAIL-SCREEN-15 親の Feature の候補を Epic ごとにまとめて出し、既定は Feature なし。選んで作ると選んだ Feature を送る', async () => {
    // why: どの Epic(アプリ)の Feature かを見分けて選べるようにし、気づかずに違う Feature に入れないよう既定は選ばないでおくため(計画 story-feature-on-create の Q2、Q3)
    開く({ 'GET /api/pbis/feature-choices': 候補の応答(), 'POST /api/pbis': 作れた() });
    const { タイトル, Feature } = await 追加の欄を開く();
    await waitFor(() => expect(Feature.options.length).toBe(4));
    const 出した = { 選択肢: 選択肢(Feature), 既定: Feature.selectedOptions[0]?.textContent };
    fireEvent.change(Feature, { target: { value: '111' } });
    作る(タイトル, '担当者で絞り込む');
    await within(ペイン()).findByText('ストーリー #122 ・ 優先順 1');
    expect({ ...出した, 送った: 送った() }).toEqual({
      選択肢: ['Feature なし', '案件管理アプリ: ログイン, 案件一覧', 'Epic なし: 問い合わせ窓口'],
      既定: 'Feature なし',
      送った: [{ path: '/api/pbis', body: { title: '担当者で絞り込む', featureId: 111 } }],
    });
  });

  it('PBI-DETAIL-SCREEN-16 選んだ Feature が候補からなくなっていたら、入力を残して理由を出し、候補を読み直して Feature なしに戻す', async () => {
    // why: 欄を開いてから Feature が終わった・取り下げられたときに、選び直せるようにするため(計画 story-feature-on-create の Q4)
    開く({ 'GET /api/pbis/feature-choices': 候補の応答(), 'POST /api/pbis': { status: 200, body: { kind: 'featureNotFound' } } });
    const { タイトル, Feature } = await 追加の欄を開く();
    await waitFor(() => expect(Feature.options.length).toBe(4));
    fireEvent.change(Feature, { target: { value: '110' } });
    作る(タイトル, '担当者で絞り込む');
    const 理由 = (await within(ペイン()).findByRole('alert')).textContent;
    await waitFor(() => expect(読んだ回数('/api/pbis/feature-choices')).toBe(2));
    expect({ 理由, 残った: (タイトル as HTMLInputElement).value, 選んだ: Feature.value }).toEqual({
      理由: '選んだ Feature は候補からなくなりました。選び直してください',
      残った: '担当者で絞り込む',
      選んだ: '',
    });
  });

  it('PBI-DETAIL-SCREEN-17 候補を読めなければ Feature なしだけを出して理由を添え、そのまま作れる', async () => {
    // why: Feature を選べなくても、ストーリーを足すことは止めないため(Feature は任意。計画 story-feature-on-create の Q1)
    開く({ 'GET /api/pbis/feature-choices': { status: 503, body: { error: 'unavailable' } }, 'POST /api/pbis': 作れた() });
    const { タイトル, Feature } = await 追加の欄を開く();
    const 案内 = (await within(ペイン()).findByText(/Feature の候補を読めませんでした/)).textContent;
    const 出した = 選択肢(Feature);
    作る(タイトル, '担当者で絞り込む');
    await within(ペイン()).findByText('ストーリー #122 ・ 優先順 1');
    expect({ 案内, 出した, 送った: 送った() }).toEqual({
      案内: 'Feature の候補を読めませんでした。Feature なしで追加できます',
      出した: ['Feature なし'],
      送った: [{ path: '/api/pbis', body: { title: '担当者で絞り込む', featureId: null } }],
    });
  });

  it('PBI-DETAIL-SCREEN-18 DevOps 版で Feature を選んで作ると、まだ付けられないことと、Feature なしなら追加できることを出す', async () => {
    // why: DevOps 版で親のリンクを書くのは別のストーリー(#123)。ストーリー自体が追加できないように見せないため(計画 story-feature-on-create の Q5)
    開く({ 'GET /api/pbis/feature-choices': 候補の応答(), 'POST /api/pbis': { status: 501, body: { error: 'notImplemented' } } });
    const { タイトル, Feature } = await 追加の欄を開く();
    await waitFor(() => expect(Feature.options.length).toBe(4));
    fireEvent.change(Feature, { target: { value: '111' } });
    作る(タイトル, '担当者で絞り込む');
    expect((await within(ペイン()).findByRole('alert')).textContent).toBe(
      'この接続では、まだ親の Feature を付けて追加できません(DevOps 版は準備中です)。Feature なしなら追加できます',
    );
  });
});

describe('読み直し', () => {
  it('PBI-DETAIL-SCREEN-10 読み直しても選んだ PBI と書きかけは残り、選んだ PBI が一覧から消えたら詳細を閉じる', async () => {
    // why: 他の人の変更を取り込んでも、書いている途中の説明を消さないため。他の人が完了・取り下げにした PBI の詳細を出し続けると、まだあるように見えるため
    let 消えた = false;
    開く({
      'GET /api/backlog': () => 一覧の応答(消えた ? backlogRows().filter((r) => r.id !== 122) : backlogRows()),
      'GET /api/sync': () => ({ status: 200, body: { kind: 'synced', cursor: 'c1', changedCount: 1, intervalSeconds: 30 } }),
    });
    const pane = await 選ぶ('#122 案件一覧を表示できる');
    fireEvent.change(欄(pane, '説明(なぜ・誰のため)'), { target: { value: '書きかけ' } });
    fireEvent.click(screen.getByRole('button', { name: '今すぐ同期' }));
    await waitFor(() => expect(読んだ回数('/api/backlog')).toBeGreaterThanOrEqual(2));
    const 読み直したあと = { タイトル: 欄(pane, 'タイトル').value, 説明: 欄(pane, '説明(なぜ・誰のため)').value };
    消えた = true;
    fireEvent.click(screen.getByRole('button', { name: '今すぐ同期' }));
    await within(pane).findByText('#122 は一覧からなくなりました');
    expect({ 読み直したあと, 欄: within(pane).queryByRole('textbox', { name: 'タイトル' }) }).toEqual({
      読み直したあと: { タイトル: '案件一覧を表示できる', 説明: '書きかけ' },
      欄: null,
    });
  });
});

describe('書きかけと PBI の切り替え', () => {
  it('PBI-DETAIL-SCREEN-12 書きかけのまま次の PBI に移ると前の PBI の値を送り、次の PBI の欄には出さず、出していない PBI の保存の失敗は一覧の上に番号付きで出す', async () => {
    // why: 上から順に PBI を開いて書いていくとき、前の PBI の書きかけが次の PBI に紛れ込んだり、失敗に気づかなかったりしないため(タスク詳細を閉じたあとの知らせと同じ)
    開く({ 'PATCH /api/pbis/122/acceptance-criteria': { status: 403, body: { error: 'forbidden' } } });
    const pane = await 選ぶ('#122 案件一覧を表示できる');
    fireEvent.change(欄(pane, '完了条件'), { target: { value: '・書きかけ' } });
    fireEvent.blur(欄(pane, '完了条件'));
    fireEvent.click(within(pane).getByRole('button', { name: '次のストーリー' }));
    const notice = await screen.findByText(
      'ストーリー #122: 書き込む権限がありません。PIM で writer を有効にしてから、もう一度操作してください',
    );
    const 次の欄 = { タイトル: 欄(pane, 'タイトル').value, 完了条件: 欄(pane, '完了条件').value };
    fireEvent.click(within(pane).getByRole('button', { name: '前のストーリー' }));
    expect({ 送った: 送った(), 知らせ: notice.textContent, 次の欄, 戻った: 欄(pane, '完了条件').value }).toEqual({
      送った: [{ path: '/api/pbis/122/acceptance-criteria', body: { base: 完了条件, acceptanceCriteria: '・書きかけ' } }],
      知らせ: 'ストーリー #122: 書き込む権限がありません。PIM で writer を有効にしてから、もう一度操作してください',
      次の欄: { タイトル: '担当者で案件を絞り込む', 完了条件: '' },
      戻った: '・書きかけ',
    });
  });

  it('PBI-DETAIL-SCREEN-13 その PBI の保存中は取り下げを押せず、書きかけがあればページを離れるときに確かめ、取り下げたら書きかけを捨てる', async () => {
    // why: 自分の保存と取り下げの順番がずれないようにするため(タスク詳細の担当・状態と同じ)。書きかけを黙って失わないよう確かめ、取り下げた PBI の書きかけでいつまでも確かめ続けないため
    let 答える: ((r: ApiResponse) => void) | undefined;
    開く({
      'PATCH /api/pbis/124/description': () =>
        new Promise<ApiResponse>((ok) => {
          答える = ok;
        }),
      'POST /api/pbis/124/remove': { status: 200, body: { kind: 'removed', pbi: { id: 124 } } },
    });
    const 離れる = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const pane = await 選ぶ('#124 案件の詳細画面');
    書いて離れる(欄(pane, '説明(なぜ・誰のため)'), '保存中の説明');
    const 保存中 = { 取り下げ: 押せない(within(pane).getByRole('button', { name: '取り下げる' })), 確かめる: 離れる() };
    await waitFor(() => expect(答える).toBeDefined());
    答える?.({ status: 200, body: { kind: 'saved', pbi: { id: 124, description: '保存中の説明' } } });
    await within(pane).findByText(/保存済み/);
    fireEvent.change(欄(pane, 'タイトル'), { target: { value: '書きかけのタイトル' } });
    const 書きかけ = 離れる();
    fireEvent.click(within(pane).getByRole('button', { name: '取り下げる' }));
    fireEvent.click(within(within(pane).getByRole('group', { name: '取り下げの確認' })).getByRole('button', { name: '取り下げる' }));
    await within(pane).findByText('#124 を取り下げました');
    expect({ 保存中, 書きかけ, 取り下げたあと: 離れる() }).toEqual({
      保存中: { 取り下げ: true, 確かめる: true },
      書きかけ: true,
      取り下げたあと: false,
    });
  });

  it('PBI-DETAIL-SCREEN-14 取り下げに失敗したら詳細を開いたまま理由を出し、見つからなければ一覧を読み直して詳細を閉じる', async () => {
    // why: 取り下げられなかったのに消えたように見せないため。他の人が先に消した PBI は、一覧からも外す(計画 pbi-detail の取り下げの応答ごとの画面)
    let 消えた = false;
    開く({
      'GET /api/backlog': () => 一覧の応答(消えた ? backlogRows().filter((r) => r.id !== 126) : backlogRows()),
      'POST /api/pbis/124/remove': { status: 503, body: { error: 'unavailable' } },
      'POST /api/pbis/126/remove': () => {
        消えた = true;
        return { status: 200, body: { kind: 'notFound' } };
      },
    });
    const 取り下げる = (pane: HTMLElement) => {
      fireEvent.click(within(pane).getByRole('button', { name: '取り下げる' }));
      fireEvent.click(within(within(pane).getByRole('group', { name: '取り下げの確認' })).getByRole('button', { name: '取り下げる' }));
    };
    const pane = await 選ぶ('#124 案件の詳細画面');
    取り下げる(pane);
    const 失敗 = (await within(pane).findByRole('alert')).textContent;
    const 開いたまま = 欄(pane, 'タイトル').value;
    fireEvent.click(within(行('#126 担当者で案件を絞り込む')).getByRole('button', { name: '#126 担当者で案件を絞り込む' }));
    取り下げる(pane);
    await within(pane).findByText('#126 は一覧からなくなりました');
    await waitFor(() => expect(screen.queryByRole('listitem', { name: '#126 担当者で案件を絞り込む' })).toBeNull());
    expect({ 失敗, 開いたまま }).toEqual({
      失敗: 'ストーリーを変えられませんでした。少し待ってから、もう一度操作してください',
      開いたまま: '案件の詳細画面',
    });
  });
});
