import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import type { NoCurrentSprintReason, SprintBoard } from '../../src/api/sprint-board';
import { TEAM_B, signedInRoutes, stubApi, type ApiResponse, type Route } from '../support/fake-api';
import { sprintBoard, sprintNotes } from '../support/sprint-board';

/** そのパスで画面を開く。スプリント画面の API の応答は response(既定はスプリント 12) */
const 開く = (path = '/', response: Route = { status: 200, body: sprintBoard() }, routes: Record<string, Route> = {}) => {
  stubApi({ ...signedInRoutes(), 'GET /api/sprint-board': response, ...routes });
  window.history.pushState({}, '', path);
  render(<App />);
};
const 見出し = () => screen.findByRole('heading', { level: 1, name: 'スプリント 12' });
const レーン = (name: string) => screen.getByRole('region', { name });
/** そのレーンに出ているカードの番号(出ている順) */
const カード = (lane: HTMLElement) =>
  within(lane)
    .queryAllByRole('listitem')
    .map((li) => Number(/#(\d+)/.exec(li.textContent ?? '')?.[1]));
const 列 = (lane: HTMLElement, name: '未着手' | '進行中' | '完了') => カード(within(lane).getByRole('list', { name }));
const 失敗 = (status: number, body: unknown): ApiResponse => ({ status, body });

describe('スプリント画面の見出しとゴール', () => {
  it('SPRINT-SCREEN-1 起動するとスプリント画面が出て、スプリント名、期間、営業日の経過を出す', async () => {
    // why: デイリースクラムで開いたときに、今のスプリントと、何日目かがすぐ分かるようにするため
    開く();
    expect(await 見出し()).toBeInTheDocument();
    expect(screen.getByText('11/25(水)〜12/8(火) ・ 営業日 3 / 10 日経過')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'スプリント' })).toHaveAttribute('aria-current', 'page');
  });

  it('SPRINT-SCREEN-2 スプリントゴールを出す', async () => {
    // why: 会議の初めに、スプリントで目指すことを全員で確かめるため
    開く();
    const goal = await screen.findByRole('region', { name: 'スプリントゴール' });
    expect(within(goal).getByText('ログインから案件一覧の表示までを、顧客デモで動かして見せられる状態にする')).toBeInTheDocument();
  });

  it('SPRINT-SCREEN-3 ゴールが無ければ、まだ書かれていないと出す', async () => {
    // why: ゴールが無いのか、読み込めていないのかを取り違えないため(計画 sprint-board の D16)
    開く('/', { status: 200, body: sprintBoard({ notes: sprintNotes({ goal: '' }) }) });
    const goal = await screen.findByRole('region', { name: 'スプリントゴール' });
    expect(within(goal).getByText('ゴールはまだ書かれていません')).toBeInTheDocument();
  });
});

describe('スプリント画面の進捗バー', () => {
  it('SPRINT-SCREEN-4 進捗バーに、計画タスクと計画外の完了の件数と、今日の線を出す', async () => {
    // why: 計画したタスクと計画外のタスクがどこまで終わったかを、今日の位置と比べて話せるようにするため
    開く();
    const progress = await screen.findByRole('region', { name: '進捗' });
    expect({
      計画タスク: within(progress).getByRole('progressbar', { name: '計画タスク' }).getAttribute('aria-valuetext'),
      計画外: within(progress).getByRole('progressbar', { name: '計画外' }).getAttribute('aria-valuetext'),
      今日の線: within(progress).queryByText('今日(3/10営業日)') !== null,
    }).toEqual({ 計画タスク: '11 件中 5 件完了', 計画外: '3 件中 1 件完了', 今日の線: true });
  });
});

describe('スプリント画面のカンバンとリスト', () => {
  it('SPRINT-SCREEN-5 既定はカンバンで、PBI ごとのレーンと、計画外のチームタスクのレーンを、状態の列で出す', async () => {
    // why: デイリースクラムで、PBI ごとに誰が何をしているかを状態の列で見るため(既定はカンバン。指示書)
    開く();
    await 見出し();
    expect(screen.getByRole('button', { name: 'カンバン' })).toHaveAttribute('aria-pressed', 'true');
    const lanes = screen.getAllByRole('region', { name: /^#\d+ |^チームタスク/ }).map((r) => r.getAttribute('aria-label'));
    expect({
      lanes,
      '#121': {
        未着手: 列(レーン('#121 SAMLでログインできる'), '未着手'),
        進行中: 列(レーン('#121 SAMLでログインできる'), '進行中'),
        完了: 列(レーン('#121 SAMLでログインできる'), '完了'),
      },
      チームタスク: 列(レーン('チームタスク(ストーリーなし)'), '完了'),
      計画外の印: within(レーン('チームタスク(ストーリーなし)')).queryByText('計画外') !== null,
    }).toEqual({
      lanes: [
        '#121 SAMLでログインできる',
        '#122 案件一覧を表示できる',
        '#123 デモ用のサンプルデータを用意する',
        'チームタスク(ストーリーなし)',
      ],
      '#121': { 未着手: [134], 進行中: [133], 完了: [131, 132] },
      チームタスク: [140],
      計画外の印: true,
    });
  });

  it('SPRINT-SCREEN-60 カンバンの未着手のカードに、着手可能か依存待ちと番号を出す', async () => {
    // why: デイリースクラムで手が空いた人が、次に手を付けられるタスクをその場で選べるようにするため(計画 task-dependency)
    開く();
    await 見出し();
    const 印 = (lane: string) =>
      within(within(レーン(lane)).getByRole('list', { name: '未着手' }))
        .getAllByRole('listitem')
        .map((li) => [
          li.querySelector('.task-title')?.textContent,
          li.querySelector('.badge.is-ready, .badge.is-waiting')?.textContent ?? null,
        ]);
    expect({
      '#122': 印('#122 案件一覧を表示できる'),
      '#123': 印('#123 デモ用のサンプルデータを用意する'),
      チームタスク: 印('チームタスク(ストーリーなし)'),
    }).toEqual({
      '#122': [
        ['#136 一覧画面のテーブル', '依存待ち #135'],
        ['#137 並べ替えAPIの呼び出し', '依存待ち #136'],
      ],
      '#123': [['#138 タスク分解', null]],
      チームタスク: [['#142 依存ライブラリの脆弱性対応', '着手可能']],
    });
  });

  it('SPRINT-SCREEN-6 リストに切り替えると、PBI ごとにタスクの状態と担当の一覧を出す', async () => {
    // why: カードを並べるより一覧のほうが、タスクの多い PBI を見渡しやすいため
    開く();
    await 見出し();
    fireEvent.click(screen.getByRole('button', { name: 'リスト' }));
    const rows = within(レーン('#121 SAMLでログインできる')).getAllByRole('listitem');
    expect({
      押されている: screen.getByRole('button', { name: 'リスト' }).getAttribute('aria-pressed'),
      列が無い: within(レーン('#121 SAMLでログインできる')).queryByRole('list', { name: '完了' }) === null,
      行: rows.map((r) => r.textContent),
    }).toEqual({
      押されている: 'true',
      列が無い: true,
      行: [
        expect.stringMatching(/完了.*#131 IdPの設定値を環境変数に移す.*dev1/),
        expect.stringMatching(/完了.*#132 \/auth\/login のリダイレクトを実装.*dev1/),
        expect.stringMatching(/進行中.*#133 ACSでアサーションを検証する.*dev1/),
        expect.stringMatching(/未着手.*#134 ログイン失敗時のエラー画面.*未割当/),
      ],
    });
  });

  it('SPRINT-SCREEN-11 タスク分解のカードに自動生成と出す', async () => {
    // why: アプリが自動で作ったタスクだと分かり、PBI をタスクに分ける作業が残っていると気づけるようにするため
    開く();
    await 見出し();
    const lane = レーン('#123 デモ用のサンプルデータを用意する');
    expect(within(within(lane).getByRole('listitem')).getByText('自動生成')).toBeInTheDocument();
  });

  it('SPRINT-SCREEN-9 完了した PBI は畳んで件数を出し、開くと PBI の一覧を出す', async () => {
    // why: もう話すことの無い PBI で画面を埋めず、終わったものも確かめられるようにするため(計画の D4)
    開く();
    await 見出し();
    const button = screen.getByRole('button', { name: '完了したストーリーを開く' });
    const 畳んだとき = {
      件数: screen.queryByText('完了したストーリー 1件') !== null,
      一覧: screen.queryByText('#120 開発環境を用意する(3/3)') !== null,
    };
    fireEvent.click(button);
    expect({
      畳んだとき,
      開いたとき: screen.queryByText('#120 開発環境を用意する(3/3)') !== null,
      expanded: button.getAttribute('aria-expanded'),
    }).toEqual({
      畳んだとき: { 件数: true, 一覧: false },
      開いたとき: true,
      expanded: 'true',
    });
  });

  it('SPRINT-SCREEN-10 レーンを閉じると、そのレーンのカードを隠す', async () => {
    // why: 話し終わった PBI を閉じて、次の PBI に目を向けられるようにするため
    開く();
    await 見出し();
    const lane = レーン('#121 SAMLでログインできる');
    fireEvent.click(within(lane).getByRole('button', { name: 'この段を閉じる' }));
    expect({
      カード: カード(lane),
      ボタン: within(lane).getByRole('button', { name: 'この段を開く' }).getAttribute('aria-expanded'),
      他のレーン: カード(レーン('#122 案件一覧を表示できる')),
    }).toEqual({ カード: [], ボタン: 'false', 他のレーン: [136, 137, 135] });
  });
});

describe('スプリント画面を人で絞り込む', () => {
  it('SPRINT-SCREEN-7 人で絞り込むと、その人のカードだけを出し、列の件数とカードの無いレーンも変わる', async () => {
    // why: 自分の番に、自分のカードだけを見て話せるようにするため。進捗とレーンの件数はチーム全体のまま(計画の D5)
    開く();
    await 見出し();
    fireEvent.click(screen.getByRole('button', { name: 'dev1' }));
    expect({
      押されている: screen.getByRole('button', { name: 'dev1' }).getAttribute('aria-pressed'),
      レーン: screen.getAllByRole('region', { name: /^#\d+ |^チームタスク/ }).map((r) => r.getAttribute('aria-label')),
      カード: [カード(レーン('#121 SAMLでログインできる')), カード(レーン('チームタスク(ストーリーなし)'))],
      列の件数: ['未着手', '進行中', '完了'].map(
        (name) => screen.getByRole('heading', { level: 3, name: new RegExp(`^${name}`) }).textContent,
      ),
      レーンの件数: within(レーン('#121 SAMLでログインできる')).queryByText('2/4') !== null,
    }).toEqual({
      押されている: 'true',
      レーン: ['#121 SAMLでログインできる', 'チームタスク(ストーリーなし)'],
      カード: [[133, 131, 132], [141]],
      列の件数: ['未着手 0', '進行中 2', '完了 2'],
      レーンの件数: true,
    });
  });

  it('SPRINT-SCREEN-8 未割当で絞り込むと、担当の無いカードだけを出す', async () => {
    // why: 誰も持っていないタスクを、会議で担当を決めるために探すため
    開く();
    await 見出し();
    fireEvent.click(screen.getByRole('button', { name: '未割当' }));
    const cards = screen.getAllByRole('region', { name: /^#\d+ |^チームタスク/ }).flatMap((lane) => カード(lane));
    expect(cards).toEqual([134, 136, 137, 138, 142]);
  });
});

describe('スプリント画面を出せないとき', () => {
  it('SPRINT-SCREEN-13 接続設定が無ければ、接続設定の画面へ移る', async () => {
    // why: 初めて起動した人を、何も出ない画面ではなく、最初にすることへ案内するため(計画の D9)
    開く('/', { status: 200, body: { kind: 'notConfigured' } satisfies SprintBoard });
    expect(await screen.findByRole('heading', { level: 1, name: '接続設定' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/connect');
  });

  it('SPRINT-SCREEN-14 接続先のチームが見つからなければ、接続設定を確かめるよう出す', async () => {
    // why: DevOps でチームが消されたか、見る権限が無くなったことを伝え、接続設定で選び直してもらうため(計画の D9)
    開く('/', 失敗(404, { error: 'connectionTargetNotFound' }));
    const alert = await screen.findByRole('alert');
    expect({
      文言: alert.textContent,
      リンク: within(alert).getByRole('link', { name: '接続設定' }).getAttribute('href'),
    }).toEqual({
      文言: expect.stringContaining('接続先のチームが見つからないか、見る権限がありません。接続設定を確かめてください'),
      リンク: '/connect',
    });
  });

  it.each([
    {
      id: 'SPRINT-SCREEN-15 読み込めなかったとき、ログインが要るならそう案内する',
      応答: 失敗(401, { error: 'signInRequired' }),
      文言: 'ログインが必要か、この組織に参加していません',
    },
    {
      id: 'SPRINT-SCREEN-16 読み込めなかったとき、DevOps が混み合っていれば待つ秒数を案内する',
      応答: 失敗(429, { error: 'throttled', retryAfterSeconds: 7 }),
      文言: 'DevOps が混み合っています。7 秒後に',
    },
    {
      id: 'SPRINT-SCREEN-17 読み込めなかったとき、DevOps に届かなければそう案内する',
      応答: 失敗(502, { error: 'unavailable' }),
      文言: 'DevOps に接続できません',
    },
    {
      id: 'SPRINT-SCREEN-18 読み込めなかったとき、アプリが再起動されていたら画面を開き直すよう出す',
      応答: 失敗(401, { error: 'unauthorized' }),
      文言: 'アプリが再起動されました。画面を開き直してください',
    },
    {
      id: 'SPRINT-SCREEN-19 読み込めなかったとき、権限が無ければそう案内する',
      応答: 失敗(403, { error: 'forbidden' }),
      文言: 'この組織を読む権限がありません',
    },
    {
      id: 'SPRINT-SCREEN-20 読み込めなかったとき、理由が分からなければ、もう一度開くよう案内する',
      応答: 失敗(500, { error: 'internal' }),
      文言: 'スプリント画面を読み込めませんでした。画面を開き直してください',
    },
  ])('$id', async ({ 応答, 文言 }) => {
    // why: 利用者にできること(ログインし直す、待つ、ネットワークや権限を確かめる、開き直す)が理由ごとに違うため。文言は接続設定の画面にそろえる(計画の D16)
    開く('/', 応答);
    expect((await screen.findByRole('alert')).textContent).toContain(文言);
  });
});

describe('スプリント画面の空の状態', () => {
  /** 今日を含むスプリントが無いときの応答。今日は 2026-11-30(月) */
  const 空 = (reason: NoCurrentSprintReason): Route => ({
    status: 200,
    body: {
      kind: 'noCurrentSprint',
      today: '2026-11-30',
      reason,
      previous: null,
      next: null,
      planNext: null,
      devOps: null,
    } satisfies SprintBoard,
  });
  const S1 = { name: 'スプリント 1', startDate: '2026-12-01', finishDate: '2026-12-14' };
  const S13 = { name: 'スプリント 13', startDate: '2026-12-15', finishDate: '2026-12-28' };

  it.each([
    {
      id: 'SPRINT-SCREEN-12 スプリントの合間なら、今日を含むスプリントが無いことと、次のスプリントの名前と期間を出す',
      理由: { kind: 'between', next: S13 } as NoCurrentSprintReason,
      見出し: '今日を含むスプリントはありません',
      本文: '次のスプリントは スプリント 13(12/15(火)〜12/28(月))です。',
    },
    {
      id: 'SPRINT-SCREEN-24 スプリントが始まる前なら、まだ始まっていないことと、次のスプリントの名前と期間を出す',
      理由: { kind: 'notStarted', next: S1 } as NoCurrentSprintReason,
      見出し: 'まだスプリントは始まっていません',
      本文: '次のスプリントは スプリント 1(12/1(火)〜12/14(月))です。',
    },
    {
      id: 'SPRINT-SCREEN-25 スプリントが 1 つも無ければ、チーム管理者に作ってチームのスプリントとして選んでもらうよう出す',
      理由: { kind: 'noSprints' } as NoCurrentSprintReason,
      見出し: 'このチームにスプリントがありません',
      本文: 'チーム管理者に、日付付きのスプリントを数か月分まとめて作り、このチームのスプリントとして選んでもらってください。作られたら、画面を開き直すと表示されます。',
    },
    {
      id: 'SPRINT-SCREEN-26 スプリントに日付が無ければ、そのスプリントの名前と、日付を設定してもらうよう出す',
      理由: { kind: 'undated', sprint: { name: 'スプリント 1' } } as NoCurrentSprintReason,
      見出し: 'スプリント 1 の日付が設定されていません',
      本文: '開始日と終了日がないと、どのスプリントが今なのか判断できません。チーム管理者に日付の設定を依頼してください。設定されたら、画面を開き直すと表示されます。',
    },
    {
      id: 'SPRINT-SCREEN-27 全部のスプリントが終わっていれば、最後のスプリントの名前と期間と、次を作ってもらうよう出す',
      理由: { kind: 'ended', last: S13 } as NoCurrentSprintReason,
      見出し: '今日を含むスプリントはありません',
      本文: '最後のスプリントは スプリント 13(12/15(火)〜12/28(月))で、もう終わっています。チーム管理者に、次のスプリントを作ってもらってください。作られたら、画面を開き直すと表示されます。',
    },
  ])('$id', async ({ 理由, 見出し, 本文 }) => {
    // why: 今日を含むスプリントが無いとき、なぜ無いのかと、待てばよいのか誰かに頼むのかが分かるようにするため(計画 sprint-empty-state の 2-4)
    開く('/', 空(理由));
    const card = await screen.findByRole('region', { name: 見出し });
    expect(card.textContent).toContain(本文);
  });

  it('SPRINT-SCREEN-28 空の状態では、今日の日付と、スプリントは DevOps のチーム設定で管理していることを出す', async () => {
    // why: 画面の「今日」とサーバーが判断に使った今日をそろえ、スプリントを直せるのはチーム管理者だと分かるようにするため(計画の D7、D8)
    開く('/', 空({ kind: 'between', next: S13 }));
    const card = await screen.findByRole('region', { name: '今日を含むスプリントはありません' });
    expect({
      今日: within(card).queryByText('今日 11/30(月)') !== null,
      注記: within(card).queryByText('スプリントは DevOps のチーム設定で管理しています(作成・日付の変更はチーム管理者)') !== null,
    }).toEqual({ 今日: true, 注記: true });
  });
});

describe('スプリント画面で前後のスプリントへ移る', () => {
  const スプリント11 = sprintBoard({
    sprint: {
      id: 's11',
      name: 'スプリント 11',
      startDate: '2026-11-11',
      finishDate: '2026-11-24',
      businessDays: { elapsed: 10, total: 10 },
    },
    previous: null,
    next: { id: 's12' },
    isCurrent: false,
  });
  const スプリント13 = sprintBoard({
    sprint: {
      id: 's13',
      name: 'スプリント 13',
      startDate: '2026-12-09',
      finishDate: '2026-12-22',
      businessDays: { elapsed: 0, total: 10 },
    },
    previous: { id: 's12' },
    next: null,
    isCurrent: false,
  });
  /** ?sprint= の指定ごとの応答。指定なしと s12 は今日のスプリント 12 */
  const 指定ごと =
    (bodies: Record<string, unknown>): Route =>
    (url) => {
      const id = url.searchParams.get('sprint') ?? 'current';
      const body = bodies[id] ?? (id === 'current' || id === 's12' ? sprintBoard() : { kind: 'sprintNotFound' });
      return { status: 200, body };
    };
  const 前へ = () => fireEvent.click(screen.getByRole('button', { name: '‹ 前のスプリント' }));
  const 次へ = () => fireEvent.click(screen.getByRole('button', { name: '次 ›' }));
  const 見出しの名前 = (name: string) => screen.findByRole('heading', { level: 1, name });

  it('SPRINT-SCREEN-29 前のスプリントを押すと、前のスプリントの中身を出す', async () => {
    // why: 終わったばかりのスプリントを、DevOps を開かずに同じ画面で振り返れるようにするため
    開く('/', 指定ごと({ s11: スプリント11 }));
    await 見出し();
    前へ();
    expect(await 見出しの名前('スプリント 11')).toBeInTheDocument();
  });

  it('SPRINT-SCREEN-30 次を押すと、次のスプリントの中身を出す', async () => {
    // why: 計画の前に、次のスプリントに入っているものを確かめられるようにするため
    開く('/', 指定ごと({ s13: スプリント13 }));
    await 見出し();
    次へ();
    expect(await 見出しの名前('スプリント 13')).toBeInTheDocument();
  });

  it('SPRINT-SCREEN-31 前や次のスプリントが無ければ、そのボタンを押せない', async () => {
    // why: 端のスプリントで、無いスプリントへ移れるように見せないため。ボタンの位置は変えない(計画 sprint-navigation の D2)
    開く('/', { status: 200, body: sprintBoard({ previous: null, next: null }) });
    await 見出し();
    expect({
      前: screen.getByRole('button', { name: '‹ 前のスプリント' }).hasAttribute('disabled'),
      次: screen.getByRole('button', { name: '次 ›' }).hasAttribute('disabled'),
    }).toEqual({ 前: true, 次: true });
  });

  it('SPRINT-SCREEN-32 今日のスプリントでないものを見ているときは「今日のスプリントへ」を出し、押すと今日のスプリントに戻る', async () => {
    // why: 画面の中だけで見るスプリントを覚えるので、何度も押さずに今日のスプリントへ戻れるようにするため(計画の D1、D4)
    開く('/', 指定ごと({ s11: スプリント11 }));
    await 見出し();
    expect(screen.queryByRole('button', { name: '今日のスプリントへ' })).toBeNull();
    前へ();
    await 見出しの名前('スプリント 11');
    fireEvent.click(screen.getByRole('button', { name: '今日のスプリントへ' }));
    expect(await 見出し()).toBeInTheDocument();
  });

  it('SPRINT-SCREEN-33 今日を含むスプリントが無いときも、前後のスプリントへ移れる', async () => {
    // why: スプリントの合間にも、終わったスプリントの振り返りや次のスプリントの確認ができるようにするため
    const 合間: SprintBoard = {
      kind: 'noCurrentSprint',
      today: '2026-11-25',
      reason: { kind: 'between', next: { name: 'スプリント 12', startDate: '2026-11-26', finishDate: '2026-12-09' } },
      previous: { id: 's11' },
      next: { id: 's12' },
      planNext: { id: 's12', name: 'スプリント 12' },
      devOps: null,
    };
    開く('/', 指定ごと({ current: 合間, s11: スプリント11 }));
    await screen.findByRole('region', { name: '今日を含むスプリントはありません' });
    前へ();
    expect(await 見出しの名前('スプリント 11')).toBeInTheDocument();
  });

  it('SPRINT-SCREEN-34 選んだスプリントが見つからなければ、そう出し、今日のスプリントへ戻れる', async () => {
    // why: 見ている間に DevOps でスプリントが消されても、何が起きたかを伝え、今日のスプリントへ戻れるようにするため(計画の D5)
    開く('/', 指定ごと({ s11: { kind: 'sprintNotFound' } }));
    await 見出し();
    前へ();
    expect(
      await screen.findByText('このスプリントは見つかりません。DevOps で消されたか、日付が外された可能性があります'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '今日のスプリントへ' }));
    expect(await 見出し()).toBeInTheDocument();
  });

  it('SPRINT-SCREEN-35 前に移ってから次で今日のスプリントに戻ると、「今日のスプリントへ」を出さない', async () => {
    // why: 今日のスプリントを見ているのに「今日のスプリントへ」が出ると、別のスプリントを見ていると誤解させるため(計画の D8)
    開く('/', 指定ごと({ s11: スプリント11 }));
    await 見出し();
    前へ();
    await 見出しの名前('スプリント 11');
    次へ();
    expect(await 見出し()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '今日のスプリントへ' })).toBeNull();
  });

  it('SPRINT-SCREEN-36 移っている間は前の中身を出したまま、前後のボタンを押せない', async () => {
    // why: 押すたびに画面全体が消えると会議で見ている場所を見失い、読み込み中に重ねて押すと移る先が分からなくなるため(計画の D12)
    const 待ち: { 答える?: (response: ApiResponse) => void } = {};
    開く('/', (url) =>
      url.searchParams.get('sprint') === 's11'
        ? new Promise<ApiResponse>((ok) => {
            待ち.答える = ok;
          })
        : { status: 200, body: sprintBoard() },
    );
    await 見出し();
    前へ();
    await waitFor(() => expect(screen.getByRole('button', { name: '‹ 前のスプリント' })).toBeDisabled());
    expect({
      見出し: screen.getByRole('heading', { level: 1 }).textContent,
      次: screen.getByRole('button', { name: '次 ›' }).hasAttribute('disabled'),
    }).toEqual({ 見出し: 'スプリント 12', 次: true });
    待ち.答える?.({ status: 200, body: スプリント11 });
    expect(await 見出しの名前('スプリント 11')).toBeInTheDocument();
  });

  it('SPRINT-SCREEN-37 人で絞り込んだまま移ると「すべて」に戻り、リストの表示は残る', async () => {
    // why: 移った先のスプリントにその人がいないと、全部の段が隠れて何も無いように見えるため。見方(カンバンかリストか)は会議の間そろえておく(計画の D13)
    開く('/', 指定ごと({ s11: スプリント11 }));
    await 見出し();
    fireEvent.click(screen.getByRole('button', { name: 'リスト' }));
    fireEvent.click(screen.getByRole('button', { name: 'dev2' }));
    前へ();
    await 見出しの名前('スプリント 11');
    expect({
      すべて: screen.getByRole('button', { name: 'すべて' }).getAttribute('aria-pressed'),
      リスト: screen.getByRole('button', { name: 'リスト' }).getAttribute('aria-pressed'),
    }).toEqual({ すべて: 'true', リスト: 'true' });
  });
});

describe('スプリント画面を大きく表示する', () => {
  const 大きく表示 = () => screen.getByRole('button', { name: '大きく表示' });
  const 押されている = () => 大きく表示().getAttribute('aria-pressed');

  it('SPRINT-SCREEN-52 大きく表示を押すと押された状態になり、もう一度押すと戻る', async () => {
    // why: 会議で映すときにボタン 1 つで大きくし、会議が終わったら同じボタンで元に戻せるようにするため(計画 large-display)
    開く();
    await 見出し();
    const 前 = 押されている();
    fireEvent.click(大きく表示());
    const 押した後 = 押されている();
    fireEvent.click(大きく表示());
    expect({ 前, 押した後, 戻した後: 押されている() }).toEqual({ 前: 'false', 押した後: 'true', 戻した後: 'false' });
  });

  it('SPRINT-SCREEN-53 大きく表示のまま前後のスプリントへ移っても、大きく表示が続く', async () => {
    // why: 会議の途中で前のスプリントを見返すたびに、押し直さずに済むようにするため(計画 large-display の D3)
    const スプリント11 = sprintBoard({
      sprint: {
        id: 's11',
        name: 'スプリント 11',
        startDate: '2026-11-11',
        finishDate: '2026-11-24',
        businessDays: { elapsed: 10, total: 10 },
      },
      previous: null,
      next: { id: 's12' },
      isCurrent: false,
    });
    開く('/', (url) => ({ status: 200, body: url.searchParams.get('sprint') === 's11' ? スプリント11 : sprintBoard() }));
    await 見出し();
    fireEvent.click(大きく表示());
    fireEvent.click(screen.getByRole('button', { name: '‹ 前のスプリント' }));
    await screen.findByRole('heading', { level: 1, name: 'スプリント 11' });
    expect(押されている()).toBe('true');
  });

  it('SPRINT-SCREEN-54 今日を含むスプリントが無いときも、大きく表示を出す', async () => {
    // why: 大きく表示のまま空の状態へ移っても、同じボタンで元に戻せるようにするため(計画 large-display の D5)
    const 空: SprintBoard = {
      kind: 'noCurrentSprint',
      today: '2026-11-25',
      reason: { kind: 'between', next: { name: 'スプリント 12', startDate: '2026-11-26', finishDate: '2026-12-09' } },
      previous: { id: 's11' },
      next: { id: 's12' },
      planNext: { id: 's12', name: 'スプリント 12' },
      devOps: null,
    };
    開く('/', { status: 200, body: 空 });
    await screen.findByRole('region', { name: '今日を含むスプリントはありません' });
    expect(押されている()).toBe('false');
  });
});

describe('スプリント画面から DevOps を開く', () => {
  /** リンクの行き先と、新しいタブで開くか */
  const 行き先 = (link: HTMLElement) => ({
    href: link.getAttribute('href'),
    target: link.getAttribute('target'),
    rel: link.getAttribute('rel'),
  });
  const 新しいタブで = (href: string) => ({ href, target: '_blank', rel: 'noopener noreferrer' });

  it('SPRINT-SCREEN-55 見出しの「DevOpsで開く ↗」は、サーバーが返したスプリントの URL を新しいタブで開くリンクにする', async () => {
    // why: アプリに無い操作(スプリントの日付を変える、履歴を見る)のときに、選び直さずに同じスプリントを DevOps で開けるようにするため。アプリの画面は残す(計画 devops-links の D1、D5)
    開く();
    await 見出し();
    expect(行き先(screen.getByRole('link', { name: 'DevOpsで開く ↗' }))).toEqual(
      新しいタブで('https://dev.azure.com/my-org/project/_sprints/taskboard/team/project/s12'),
    );
  });

  it('SPRINT-SCREEN-58 サーバーが URL を作れなかったスプリントでは、見出しに「DevOpsで開く ↗」を出さない', async () => {
    // why: 押しても違う画面が開くリンクを出さないため。DevOps の名前に . や .. だけの段があるときに起きる(計画 devops-links の D2)
    開く('/', { status: 200, body: sprintBoard({ devOpsUrl: null }) });
    await 見出し();
    expect(screen.queryByRole('link', { name: 'DevOpsで開く ↗' })).toBeNull();
  });

  it.each([
    {
      id: 'SPRINT-SCREEN-56 空の状態で次のスプリントがあれば「DevOpsでスプリントを見る ↗」を出す',
      devOps: { kind: 'sprint', url: 'https://dev.azure.com/my-org/project/_sprints/taskboard/team/project/s13' } as const,
      文言: 'DevOpsでスプリントを見る ↗',
    },
    {
      id: 'SPRINT-SCREEN-57 空の状態で次のスプリントが無ければ「DevOpsのチーム設定を開く ↗」を出す',
      devOps: { kind: 'teamSettings', url: 'https://dev.azure.com/my-org/project/team/_settings/work-team?_a=iterations' } as const,
      文言: 'DevOpsのチーム設定を開く ↗',
    },
  ])('$id', async ({ devOps, 文言 }) => {
    // why: 始まる前ならこれからのスプリントを、スプリントが無い・日付が無い・全部終わったならスプリントを作る・直すチームの設定を、DevOps ですぐ開けるようにするため(計画 devops-links の D3)
    const 空: SprintBoard = {
      kind: 'noCurrentSprint',
      today: '2026-11-30',
      reason: { kind: 'between', next: { name: 'スプリント 13', startDate: '2026-12-15', finishDate: '2026-12-28' } },
      previous: null,
      next: null,
      planNext: null,
      devOps,
    };
    開く('/', { status: 200, body: 空 });
    const card = await screen.findByRole('region', { name: '今日を含むスプリントはありません' });
    expect({
      リンク: 行き先(within(card).getByRole('link', { name: 文言 })),
      見出しの右: screen.queryByRole('link', { name: 'DevOpsで開く ↗' }),
    }).toEqual({ リンク: 新しいタブで(devOps.url), 見出しの右: null });
  });
});

describe('スプリント画面と接続設定の画面の切り替え', () => {
  it('SPRINT-SCREEN-21 知らない画面のパスを開くと、スプリント画面を出す', async () => {
    // why: 古いブックマークや打ち間違いでも、何も出ない画面にしないため(計画の D18)
    開く('/no-such-page');
    expect(await 見出し()).toBeInTheDocument();
  });

  it('SPRINT-SCREEN-22 左のメニューで、スプリント画面と接続設定を行き来できる', async () => {
    // why: 会議の途中で接続先を確かめて、すぐスプリント画面に戻れるようにするため
    開く();
    await 見出し();
    fireEvent.click(screen.getByRole('link', { name: '接続設定' }));
    const 接続設定 = {
      見出し: (await screen.findByRole('heading', { level: 1, name: '接続設定' })) !== null,
      今の画面: screen.getByRole('link', { name: '接続設定' }).getAttribute('aria-current'),
    };
    fireEvent.click(screen.getByRole('link', { name: 'スプリント' }));
    expect({ 接続設定, 戻った: (await 見出し()) !== null }).toEqual({ 接続設定: { 見出し: true, 今の画面: 'page' }, 戻った: true });
  });

  it('SPRINT-SCREEN-23 接続設定でチームを変えて保存すると、前のチームの中身を出さずに、新しいチームのスプリントを出す', async () => {
    // why: 保存した直後に前のチームのカードが出ると、会議で別のチームの状況を話してしまうため(計画の D10)
    let team = 'A';
    const チームB: { 答える?: (response: ApiResponse) => void } = {};
    const sprintRoute: Route = () =>
      team === 'A'
        ? { status: 200, body: sprintBoard() }
        : new Promise<ApiResponse>((ok) => {
            チームB.答える = ok;
          });
    開く('/', sprintRoute, {
      'PUT /api/connection/settings': (_url, init) => {
        team = 'B';
        return { status: 200, body: { kind: 'saved', settings: JSON.parse(String(init?.body)) } };
      },
    });
    await 見出し();
    fireEvent.click(screen.getByRole('link', { name: '接続設定' }));
    await screen.findByRole('option', { name: 'チームA', selected: true });
    fireEvent.change(screen.getByLabelText('チーム'), { target: { value: TEAM_B.id } });
    fireEvent.click(screen.getByRole('button', { name: '保存してスプリント画面へ' }));
    // 新しいチームのスプリントを読み始めて、まだ応答が無い間
    await waitFor(() =>
      expect({ パス: window.location.pathname, 読み始めた: チームB.答える !== undefined }).toEqual({ パス: '/', 読み始めた: true }),
    );
    const 待っている間 = screen.queryByRole('heading', { level: 1, name: 'スプリント 12' });
    チームB.答える?.({
      status: 200,
      body: sprintBoard({
        sprint: {
          id: 's7',
          name: 'スプリント 7',
          startDate: '2026-11-25',
          finishDate: '2026-12-08',
          businessDays: { elapsed: 3, total: 10 },
        },
      }),
    });
    expect({ 待っている間, 新しいチーム: (await screen.findByRole('heading', { level: 1, name: 'スプリント 7' })) !== null }).toEqual({
      待っている間: null,
      新しいチーム: true,
    });
  });
});

describe('接続設定の画面への出入り', () => {
  it('CONNECT-SETTINGS-1 接続設定を開くと接続設定の画面が出る', async () => {
    // why: 左のメニューやリンクから、Azure DevOps への接続を確かめる画面を開けるようにするため
    開く('/connect');
    expect(await screen.findByRole('heading', { level: 1, name: '接続設定' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '接続設定' })).toHaveAttribute('aria-current', 'page');
  });

  it('CONNECT-SETTINGS-15 保存するとスプリント画面へ移る', async () => {
    // why: 接続先を決めたら、すぐにそのチームのスプリントを見られるようにするため(#4 の Q2 で後回しにしたもの)
    const put = vi.fn((_url: URL, init?: RequestInit) => ({
      status: 200,
      body: { kind: 'saved', settings: JSON.parse(String(init?.body)) },
    }));
    開く('/connect', { status: 200, body: sprintBoard() }, { 'PUT /api/connection/settings': put });
    await screen.findByRole('option', { name: 'チームA', selected: true });
    fireEvent.click(screen.getByRole('button', { name: '保存してスプリント画面へ' }));
    expect({ 見出し: (await 見出し()) !== null, パス: window.location.pathname, 保存した: put.mock.calls.length }).toEqual({
      見出し: true,
      パス: '/',
      保存した: 1,
    });
  });
});
