import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import type { ItemChange } from '../../src/api/sprint-notes';
import { signedInRoutes, stubApi, type Route } from '../support/fake-api';
import { sprintBoard, sprintNotes } from '../support/sprint-board';

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

const 議題12 = ['ACSでのアサーション検証で詰まっている点(dev1)', '#134 の担当決め', '顧客デモの日程確認'];
const 今日の議事録 = '・ACSの署名検証はライブラリ側の設定漏れ。dev1が午前中に対応\n・#142 は次スプリントへ回す';

/** 送った操作をそのまま当てた結果を返す(サーバーの代わり。議題・NextAction は今の一覧に当てる) */
const 保存できる: Route = (_url, init) => {
  const { changes } = JSON.parse(String(init?.body)) as { changes: ItemChange[] };
  let agenda = [...議題12];
  const nextActions = sprintNotes().nextActions.map((n) => ({ ...n }));
  for (const c of changes) {
    if (c.list === 'agenda' && c.op === 'add') agenda.push(c.text);
    if (c.list === 'agenda' && c.op === 'remove') agenda = agenda.filter((t) => t !== c.text);
    if (c.list === 'nextActions' && c.op === 'add') nextActions.push({ text: c.text, done: false });
    if (c.list === 'nextActions' && c.op === 'check') nextActions.forEach((n) => (n.text === c.text ? (n.done = c.done) : null));
  }
  return { status: 200, body: { kind: 'saved', agenda, nextActions } };
};
const 議事録を保存できる: Route = (_url, init) => {
  const { text } = JSON.parse(String(init?.body)) as { text: string };
  return { status: 200, body: { kind: 'saved', text: text.trim() } };
};

const 開く = (routes: Record<string, Route> = {}) => {
  stubApi({
    ...signedInRoutes(),
    'GET /api/sprint-board': (url) =>
      url.searchParams.get('sprint') === 's13'
        ? {
            status: 200,
            body: sprintBoard({
              sprint: {
                id: 's13',
                name: 'スプリント 13',
                startDate: '2026-12-09',
                finishDate: '2026-12-22',
                businessDays: { elapsed: 0, total: 10 },
              },
              notes: sprintNotes({ agendaFrom: 'スプリント 12', nextActions: [], minutes: [], today: null }),
              previous: { id: 's12' },
              next: null,
              isCurrent: false,
            }),
          }
        : { status: 200, body: sprintBoard() },
    'POST /api/sprint-notes/s12/items': 保存できる,
    'POST /api/sprint-notes/s13/items': 保存できる,
    'PUT /api/sprint-notes/s12/minutes/2026-11-27': 議事録を保存できる,
    'PUT /api/sprint-notes/s12/minutes/2026-11-26': 議事録を保存できる,
    ...routes,
  });
  window.history.pushState({}, '', '/');
  render(<App />);
};
const 朝会 = () => screen.findByRole('complementary', { name: '朝会' });
const 議題 = () =>
  within(screen.getByRole('list', { name: '議題' }))
    .queryAllByRole('listitem')
    .map((li) => li.querySelector('.notes-text')?.textContent);
const 送った操作 = (sprint = 's12') =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([input, init]) => init?.method === 'POST' && String(input) === `/api/sprint-notes/${sprint}/items`)
    .map(([, init]) => (JSON.parse(String(init?.body)) as { changes: unknown }).changes);
const 送った議事録 = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([input, init]) => init?.method === 'PUT' && String(input).startsWith('/api/sprint-notes/'))
    .map(([input, init]) => ({ url: String(input), body: JSON.parse(String(init?.body)) as unknown }));
const 進める = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const 足す = (name: string, text: string) => {
  const input = screen.getByRole('textbox', { name });
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
};
const 議事録の欄 = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: '議事録' });

describe('スプリント画面に朝会アジェンダ・NextAction・議事録を出す', () => {
  it('SPRINT-NOTES-SCREEN-1 画面イメージの並びと文言で、議題・NextAction・今日の議事録を出す', async () => {
    // why: 朝会でスプリント画面を映したまま、議題を順に話し、NextAction を見返し、その日の議事録を書けるようにするため(画面イメージのスプリント画面、#20)
    開く();
    const aside = await 朝会();
    const 見出し = within(aside)
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent);
    expect({
      見出し,
      議題: 議題(),
      NextAction: within(screen.getByRole('list', { name: 'NextAction' }))
        .getAllByRole('checkbox')
        .map((c) => [c.closest('label')?.textContent, (c as HTMLInputElement).checked]),
      入力欄: [
        screen.getByRole('textbox', { name: '議題を追加' }).getAttribute('placeholder'),
        screen.getByRole('textbox', { name: 'NextActionを追加' }).getAttribute('placeholder'),
      ],
      日: screen.getByTestId('minutes-day').textContent,
      議事録: 議事録の欄().value,
      次の日: screen.getByRole('button', { name: '次の日' }).hasAttribute('disabled'),
      保存先: screen.getByTestId('minutes-status').textContent,
    }).toEqual({
      見出し: ['朝会アジェンダ', 'NextAction'],
      議題: 議題12,
      NextAction: [
        ['PRは半日以内に誰かがレビューする', true],
        ['朝会は15分で終える', false],
        ['テスト環境の作り直し手順を書く', false],
      ],
      入力欄: ['＋ 議題を入力して Enter', '＋ 追加して Enter'],
      日: '11/27(金) 今日',
      議事録: 今日の議事録,
      次の日: true,
      保存先: '日付ごとに、タスク「スプリント 12 のメモ」の説明へ自動で保存されます',
    });
  });

  it('SPRINT-NOTES-SCREEN-2 引き継いだ議題には、どのスプリントから引き継いだかを出す', async () => {
    // why: 新しいスプリントに出ている議題が、前のスプリントの残りだと分かるようにするため(計画 sprint-notes の D1)
    開く();
    await 朝会();
    fireEvent.click(screen.getByRole('button', { name: '次 ›' }));
    await screen.findByRole('heading', { level: 1, name: 'スプリント 13' });
    expect({ 印: screen.getByText('スプリント 12 の議題を引き継いでいます') !== null, 議題: 議題() }).toEqual({ 印: true, 議題: 議題12 });
  });
});

describe('議題と NextAction を 3 秒まとめて保存する', () => {
  it('SPRINT-NOTES-SCREEN-3 議題を Enter で足し、× で消すとすぐ見た目に出て、最後の操作から 3 秒後にまとめて送る', async () => {
    // why: 朝会の操作をその場で画面に出しつつ、保存のたびに DevOps の履歴が増えないよう 1 回にまとめるため(ADR-0024、計画 sprint-notes の D7)
    開く();
    await 朝会();
    足す('議題を追加', '  リリース日の確認  ');
    fireEvent.click(screen.getByRole('button', { name: '議題「#134 の担当決め」を消す' }));
    const すぐ = {
      議題: 議題(),
      送った: 送った操作().length,
      入力欄: (screen.getByRole('textbox', { name: '議題を追加' }) as HTMLInputElement).value,
    };
    await 進める(2900);
    const 前 = 送った操作().length;
    await 進める(200);
    await waitFor(() => expect(送った操作()).toHaveLength(1));
    expect({ すぐ, 前, 送った: 送った操作() }).toEqual({
      すぐ: { 議題: [議題12[0], 議題12[2], 'リリース日の確認'], 送った: 0, 入力欄: '' },
      前: 0,
      送った: [
        [
          { list: 'agenda', op: 'add', text: 'リリース日の確認' },
          { list: 'agenda', op: 'remove', text: '#134 の担当決め' },
        ],
      ],
    });
  });

  it('SPRINT-NOTES-SCREEN-4 日本語入力の変換の確定の Enter では足さず、空の議題は足さない', async () => {
    // why: 変換を確定するたびに書きかけの議題ができたり、空の議題ができたりしないようにするため(タスクの追加とそろえる)
    開く();
    await 朝会();
    const input = screen.getByRole('textbox', { name: '議題を追加' });
    fireEvent.change(input, { target: { value: 'へんかん' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    const 変換中 = 議題();
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await 進める(3100);
    expect({ 変換中, 空: 議題(), 送った: 送った操作() }).toEqual({ 変換中: 議題12, 空: 議題12, 送った: [] });
  });

  it('SPRINT-NOTES-SCREEN-5 議題を ⋮⋮ でドラッグして、落とした項目の前へ並べ替える', async () => {
    // why: 朝会で話す順を、その場で入れ替えられるようにするため(画面イメージの ⋮⋮。キーボードだけの操作は作らない方針)
    開く();
    await 朝会();
    const 行 = () => within(screen.getByRole('list', { name: '議題' })).getAllByRole('listitem');
    fireEvent.dragStart(行()[2] as HTMLElement);
    // jsdom は位置を計算せず、ドラッグのイベントに clientY が入らないので、行の高さを 0〜40 に決め、上半分(10)へ落とす
    const 送る = (kind: 'dragOver' | 'drop') => {
      const target = 行()[0] as HTMLElement;
      target.getBoundingClientRect = () => ({
        top: 0,
        bottom: 40,
        height: 40,
        left: 0,
        right: 300,
        width: 300,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      const event = createEvent[kind](target);
      Object.defineProperty(event, 'clientY', { value: 10 });
      fireEvent(target, event);
    };
    送る('dragOver');
    送る('drop');
    const すぐ = 議題();
    await 進める(3100);
    await waitFor(() => expect(送った操作()).toHaveLength(1));
    expect({ すぐ, 送った: 送った操作() }).toEqual({
      すぐ: [議題12[2], 議題12[0], 議題12[1]],
      送った: [[{ list: 'agenda', op: 'move', text: '顧客デモの日程確認', before: 'ACSでのアサーション検証で詰まっている点(dev1)' }]],
    });
  });

  it('SPRINT-NOTES-SCREEN-6 NextAction のチェックの付け外しと追加をまとめて送る', async () => {
    // why: レトロで決めた NextAction を朝会で見返し、できたものにチェックを付けられるようにするため
    開く();
    await 朝会();
    fireEvent.click(screen.getByRole('checkbox', { name: '朝会は15分で終える' }));
    足す('NextActionを追加', 'デモの前日にリハーサルする');
    await 進める(3100);
    await waitFor(() => expect(送った操作()).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'デモの前日にリハーサルする' })).not.toBeChecked());
    expect({ 送った: 送った操作(), チェック: screen.getByRole('checkbox', { name: '朝会は15分で終える' }) }).toEqual({
      送った: [
        [
          { list: 'nextActions', op: 'check', text: '朝会は15分で終える', done: true },
          { list: 'nextActions', op: 'add', text: 'デモの前日にリハーサルする' },
        ],
      ],
      チェック: expect.objectContaining({ checked: true }) as unknown,
    });
  });

  it('SPRINT-NOTES-SCREEN-7 3 秒たつ前にスプリントを移ると、待っている操作をすぐ送る', async () => {
    // why: 議題を足してすぐ次のスプリントを見に行っても、足した議題が メモ用のタスクに残るようにするため(計画 sprint-notes の D7)
    開く();
    await 朝会();
    足す('議題を追加', 'リリース日の確認');
    fireEvent.click(screen.getByRole('button', { name: '次 ›' }));
    await screen.findByRole('heading', { level: 1, name: 'スプリント 13' });
    await waitFor(() => expect(送った操作()).toHaveLength(1));
    expect(送った操作()).toEqual([[{ list: 'agenda', op: 'add', text: 'リリース日の確認' }]]);
  });

  it('SPRINT-NOTES-SCREEN-11 議題を保存できなかったら知らせ、最新の内容を読み直す', async () => {
    // why: メモ用のタスクに書けなかった議題を、書けたと思い込まないようにするため。権限が無いときは PIM の案内を出す(保存の失敗の文言とそろえる)
    開く({ 'POST /api/sprint-notes/s12/items': { status: 403, body: { error: 'forbidden' } } });
    await 朝会();
    const 読んだ回数 = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input).startsWith('/api/sprint-board')).length;
    足す('議題を追加', 'リリース日の確認');
    const 前 = 読んだ回数();
    await 進める(3100);
    expect(
      await screen.findByText('書き込む権限がありません。PIM で writer を有効にしてから、もう一度操作してください'),
    ).toBeInTheDocument();
    await waitFor(() => expect(読んだ回数()).toBeGreaterThan(前));
    expect(議題()).toEqual(議題12);
  });
});

describe('議事録を日付ごとに書く', () => {
  it('SPRINT-NOTES-SCREEN-8 議事録を書いて離れるか 3 秒止まると、その日の欄を送って保存済みを出す', async () => {
    // why: 朝会で書いた議事録を手で保存しなくても、メモ用のタスクに残り、残ったことが分かるようにするため(ADR-0024、ゴールとそろえる)
    vi.setSystemTime(new Date(2026, 10, 27, 9, 15));
    開く();
    await 朝会();
    fireEvent.change(議事録の欄(), { target: { value: `${今日の議事録}\n・デモは 12/3` } });
    await 進める(3100);
    await waitFor(() => expect(screen.getByTestId('minutes-status').textContent).toContain('09:15 保存済み'));
    expect(送った議事録()).toEqual([
      { url: '/api/sprint-notes/s12/minutes/2026-11-27', body: { base: 今日の議事録, text: `${今日の議事録}\n・デモは 12/3` } },
    ]);
  });

  it('SPRINT-NOTES-SCREEN-9 ‹ › で議事録のある日を移り、今日より先には進めない', async () => {
    // why: 前の日の議事録を見返して直せるようにし、まだ来ていない日に議事録を書けないようにするため(計画 sprint-notes の D4)
    開く();
    await 朝会();
    fireEvent.change(議事録の欄(), { target: { value: '書きかけ' } });
    fireEvent.click(screen.getByRole('button', { name: '前の日' }));
    const 前の日 = {
      日: screen.getByTestId('minutes-day').textContent,
      議事録: 議事録の欄().value,
      前: screen.getByRole('button', { name: '前の日' }).hasAttribute('disabled'),
      次: screen.getByRole('button', { name: '次の日' }).hasAttribute('disabled'),
    };
    await waitFor(() => expect(送った議事録()).toHaveLength(1));
    expect({ 前の日, 送った: 送った議事録().map((s) => s.url) }).toEqual({
      前の日: { 日: '11/26(木)', 議事録: '・デモの環境は dev2 が用意する', 前: true, 次: false },
      送った: ['/api/sprint-notes/s12/minutes/2026-11-27'],
    });
  });

  it('SPRINT-NOTES-SCREEN-10 議事録が競合したら比較パネルを出す', async () => {
    // why: 他の人が先に書いた議事録を黙って上書きせず、残す内容を選べるようにするため(ゴールやタスクのメモとそろえる)
    開く({
      'PUT /api/sprint-notes/s12/minutes/2026-11-27': {
        status: 200,
        body: { kind: 'conflict', latest: '他の人のメモ', both: '自分のメモ\n他の人のメモ' },
      },
    });
    await 朝会();
    fireEvent.change(議事録の欄(), { target: { value: '自分のメモ' } });
    fireEvent.blur(議事録の欄());
    const panel = await screen.findByRole('group', { name: '議事録が競合しています' });
    fireEvent.click(within(panel).getByRole('button', { name: '両方を残して編集' }));
    expect(議事録の欄().value).toBe('自分のメモ\n他の人のメモ');
  });

  it('SPRINT-NOTES-SCREEN-12 メモを読めない接続では、メモの欄に準備中と出し、ゴールの欄を出さない', async () => {
    // why: DevOps 版はメモ用のタスクをまだ読み書きできないので、書けない欄を出さず、カンバンはそのまま使えるようにするため(計画 sprint-notes の D6)
    開く({ 'GET /api/sprint-board': () => ({ status: 200, body: sprintBoard({ notes: null }) }) });
    const aside = await screen.findByRole('complementary', { name: '朝会' });
    expect({
      案内: aside.textContent,
      入力欄: within(aside).queryAllByRole('textbox').length,
      ゴール: screen.queryByRole('region', { name: 'スプリントゴール' }),
      ボード: screen.getByRole('heading', { name: 'スプリントバックログ' }) !== null,
    }).toEqual({
      案内: 'この接続では、まだ朝会アジェンダ・NextAction・議事録を使えません(DevOps 版は準備中です)',
      入力欄: 0,
      ゴール: null,
      ボード: true,
    });
  });
});
