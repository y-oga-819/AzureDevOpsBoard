import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/App';
import { ConnectPage } from '../../src/pages/ConnectPage';
import { OTHER_PROJECT, PROJECT, TEAM_A, TEAM_B, signedInRoutes, stubApi } from '../support/fake-api';

const COMMAND = 'az login --tenant 72f988bf-86f1-41af-91ab-2d7cd011db47 --allow-no-subscriptions';
const loginSection = () => screen.getByRole('region', { name: '1. Azure CLIのログイン' });
const permissionRow = async (label: string) => (await screen.findByText(label)).closest('li');

describe('接続設定の画面', () => {
  it('CONNECT-SETTINGS-1 起動すると接続設定の画面が出る', () => {
    // why: 最初に開く画面で、Azure DevOps への接続を確かめてもらうため
    stubApi(signedInRoutes());
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: '接続設定' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '接続設定' })).toHaveAttribute('aria-current', 'page');
  });
});

describe('接続設定の画面は Azure CLI のログイン状態を出す', () => {
  it('CONNECT-SETTINGS-2 ログインしていれば、アカウントとトークンの有効期限を出す', async () => {
    // why: どのアカウントでログインしているかと、いつまで使えるかを、会議の前に確かめられるようにするため
    stubApi(signedInRoutes());
    render(<ConnectPage />);
    expect(await within(loginSection()).findByText('ログイン済み')).toBeInTheDocument();
    expect(within(loginSection()).getByText('dev1@contoso.onmicrosoft.com ・ トークン有効期限 13:02')).toBeInTheDocument();
  });

  it('CONNECT-SETTINGS-3 ログインしていなければ、実行するコマンドとコピーと再確認を出す', async () => {
    // why: 利用者がコマンドを調べずに、コピーしてターミナルで実行し、すぐに確かめ直せるようにするため
    stubApi({ ...signedInRoutes(), 'GET /api/connection/sign-in': { status: 200, body: { kind: 'notSignedIn', command: COMMAND } } });
    render(<ConnectPage />);
    expect(await within(loginSection()).findByText('ログインしていません')).toBeInTheDocument();
    expect(within(loginSection()).getByText(COMMAND)).toBeInTheDocument();
    expect(within(loginSection()).getByRole('button', { name: 'コピー' })).toBeInTheDocument();
    expect(within(loginSection()).getByRole('button', { name: '再確認' })).toBeInTheDocument();
  });

  it('CONNECT-SETTINGS-4 Azure CLI が入っていなければ、入れ方の案内を出す', async () => {
    // why: az login のコマンドを出しても実行できないので、先に Azure CLI を入れてもらうため
    stubApi({ ...signedInRoutes(), 'GET /api/connection/sign-in': { status: 200, body: { kind: 'cliMissing' } } });
    render(<ConnectPage />);
    expect(
      await within(loginSection()).findByText('Azure CLI が見つかりません。Azure CLI を入れてから再確認してください'),
    ).toBeInTheDocument();
  });

  it('CONNECT-SETTINGS-5 Azure CLI の確認に失敗したら、もう一度再確認するよう出す', async () => {
    // why: az が一時的に応答しないだけのことがあり、ログインし直す必要があるとは限らないため
    stubApi({ ...signedInRoutes(), 'GET /api/connection/sign-in': { status: 200, body: { kind: 'cliFailed', command: COMMAND } } });
    render(<ConnectPage />);
    expect(await within(loginSection()).findByText('Azure CLI の確認に失敗しました。もう一度再確認してください')).toBeInTheDocument();
    expect(within(loginSection()).getByRole('button', { name: '再確認' })).toBeInTheDocument();
  });
});

describe('接続設定の画面で、組織・プロジェクト・チームを選ぶ', () => {
  it('CONNECT-SETTINGS-6 保存した設定を入力欄に出す', async () => {
    // why: 前回保存した接続先を、再起動した後も確かめられるようにするため
    stubApi(signedInRoutes());
    render(<ConnectPage />);
    expect(await screen.findByDisplayValue('https://dev.azure.com/my-org')).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: 'スクラムアプリ', selected: true })).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: 'チームA', selected: true })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '60秒', selected: true })).toBeInTheDocument();
  });

  it('CONNECT-SETTINGS-7 保存した設定が読めなければ、もう一度設定するよう出す', async () => {
    // why: 設定ファイルが壊れていても起動は止めず、画面で設定し直してもらうため(ADR-0012)
    stubApi({ ...signedInRoutes(), 'GET /api/connection/settings': { status: 200, body: { kind: 'unreadable' } } });
    render(<ConnectPage />);
    expect(await screen.findByText('保存した設定を読み込めませんでした。もう一度設定して保存してください')).toBeInTheDocument();
  });

  it('CONNECT-SETTINGS-8 組織の URL の入力欄から離れると、プロジェクトの一覧を取り直す', async () => {
    // why: 打っている途中で毎回取り直すと、az の起動と DevOps のスロットリングが増え、古い応答が後から届いて一覧を上書きするため
    stubApi({
      ...signedInRoutes(),
      'GET /api/connection/projects': (url) =>
        url.searchParams.get('organizationUrl') === 'https://dev.azure.com/other-org'
          ? {
              status: 200,
              body: { kind: 'found', projects: [{ id: '1f1f1f1f-1f1f-4f1f-9f1f-1f1f1f1f1f1f', name: '別の組織のプロジェクト' }] },
            }
          : { status: 200, body: { kind: 'found', projects: [OTHER_PROJECT, PROJECT] } },
    });
    render(<ConnectPage />);
    const input = await screen.findByLabelText('組織のURL');
    fireEvent.change(input, { target: { value: 'https://dev.azure.com/other-org' } });
    fireEvent.blur(input);
    expect(await screen.findByRole('option', { name: '別の組織のプロジェクト' })).toBeInTheDocument();
  });

  it('CONNECT-SETTINGS-9 組織が見つからなければ、そう知らせる', async () => {
    // why: 組織の URL の打ち間違いを、ログインや権限の問題と区別して直してもらうため
    stubApi({ ...signedInRoutes(), 'GET /api/connection/projects': { status: 200, body: { kind: 'organizationNotFound' } } });
    render(<ConnectPage />);
    expect(await screen.findByText('組織が見つかりません')).toBeInTheDocument();
  });

  it('CONNECT-SETTINGS-10 プロジェクトを変えると、チームを選び直してもらう', async () => {
    // why: 前のプロジェクトのチームを選んだまま保存すると、存在しない組み合わせになるため
    stubApi({
      ...signedInRoutes(),
      'GET /api/connection/teams': (url) =>
        url.searchParams.get('projectId') === OTHER_PROJECT.id
          ? { status: 200, body: { kind: 'found', teams: [{ id: 'c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f', name: 'インフラチーム' }] } }
          : { status: 200, body: { kind: 'found', teams: [TEAM_A, TEAM_B] } },
    });
    render(<ConnectPage />);
    await screen.findByRole('option', { name: 'チームA', selected: true });
    fireEvent.change(screen.getByLabelText('プロジェクト'), { target: { value: OTHER_PROJECT.id } });
    expect(await screen.findByRole('option', { name: 'インフラチーム' })).toBeInTheDocument();
    expect(screen.getByLabelText('チーム')).toHaveValue('');
  });

  it('CONNECT-SETTINGS-11 プロジェクトが見つからなければ、そう知らせる', async () => {
    // why: 一覧を出した後にプロジェクトが消えたことを、他の失敗と区別して伝えるため
    stubApi({ ...signedInRoutes(), 'GET /api/connection/teams': { status: 200, body: { kind: 'projectNotFound' } } });
    render(<ConnectPage />);
    expect(await screen.findByText('プロジェクトが見つかりません')).toBeInTheDocument();
  });

  it.each([
    {
      id: 'CONNECT-SETTINGS-12 一覧を取れなかったとき、ログインが要るならそう案内する',
      応答: { status: 401, body: { error: 'signInRequired' } },
      案内: 'ログインが必要か、この組織に参加していません',
    },
    {
      id: 'CONNECT-SETTINGS-19 一覧を取れなかったとき、DevOps が混み合っていれば待つ秒数を案内する',
      応答: { status: 429, body: { error: 'throttled', retryAfterSeconds: 7 } },
      案内: 'DevOps が混み合っています。7 秒後に再確認してください',
    },
    {
      id: 'CONNECT-SETTINGS-20 一覧を取れなかったとき、DevOps に届かなければそう案内する',
      応答: { status: 502, body: { error: 'unavailable' } },
      案内: 'DevOps に接続できません',
    },
  ])('$id', async ({ 応答, 案内 }) => {
    // why: 利用者にできること(ログインし直す、待つ、ネットワークを確かめる)が理由ごとに違うため
    stubApi({ ...signedInRoutes(), 'GET /api/connection/projects': 応答 });
    render(<ConnectPage />);
    expect(await screen.findByText(案内)).toBeInTheDocument();
  });

  it('CONNECT-SETTINGS-17 取り込みの間隔は 30 秒と 60 秒から選ぶ', async () => {
    // why: 画面イメージの選択肢のとおり。短すぎる間隔は DevOps のスロットリングに当たるため
    stubApi(signedInRoutes());
    render(<ConnectPage />);
    const select = await screen.findByLabelText('DevOpsからの取り込み間隔');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['30秒(画面を開いている間)', '60秒']);
  });
});

describe('接続設定の画面は権限の確認の結果を出す', () => {
  it('CONNECT-SETTINGS-13 書き込みの権限が無ければ、読み取り専用で動くと出す', async () => {
    // why: PIM の writer が切れているときに、書き込みが失敗する前に読み取り専用で動くと分かるようにするため
    stubApi({ ...signedInRoutes(), 'GET /api/connection/permissions': { status: 200, body: { read: 'allowed', write: 'denied' } } });
    render(<ConnectPage />);
    expect(await permissionRow('作業項目の読み取り')).toHaveTextContent('OK');
    expect(await permissionRow('作業項目の追加・編集、自分を担当にする')).toHaveTextContent('読み取り専用で動きます');
    expect(screen.getByText('PIM を有効にしてから反映まで数分かかることがあります')).toBeInTheDocument();
  });

  it('CONNECT-SETTINGS-14 並べ替えの権限は未確認と出す(Q1 次第)', async () => {
    // why: 並べ替えは実際に並べ替えないと確かめられず、確認のためだけに DevOps へ書き込まないため(計画の Q1)
    stubApi(signedInRoutes());
    render(<ConnectPage />);
    expect(await permissionRow('バックログの並べ替え')).toHaveTextContent('未確認');
  });
});

describe('接続設定の画面で保存する', () => {
  it('CONNECT-SETTINGS-15 保存すると保存したことを出す', async () => {
    // why: 押した結果が分かるようにするため。スプリント画面へ移るのはスプリント画面のストーリーで足す
    stubApi({
      ...signedInRoutes(),
      'PUT /api/connection/settings': (_url, init) => ({ status: 200, body: { kind: 'saved', settings: JSON.parse(String(init?.body)) } }),
    });
    render(<ConnectPage />);
    await screen.findByRole('option', { name: 'チームA', selected: true });
    fireEvent.click(screen.getByRole('button', { name: '保存してスプリント画面へ' }));
    expect(await screen.findByText('保存しました')).toBeInTheDocument();
  });

  it('CONNECT-SETTINGS-16 保存を拒否されたら、理由の欄を知らせる', async () => {
    // why: どの欄を直せばよいかを、利用者がすぐ分かるようにするため
    stubApi({ ...signedInRoutes(), 'PUT /api/connection/settings': { status: 400, body: { error: 'invalidSettings', field: 'team' } } });
    render(<ConnectPage />);
    await screen.findByRole('option', { name: 'チームA', selected: true });
    fireEvent.click(screen.getByRole('button', { name: '保存してスプリント画面へ' }));
    expect(await screen.findByText('チームを選んでください')).toBeInTheDocument();
  });

  it('CONNECT-SETTINGS-18 アプリが再起動されていたら、画面を開き直すよう出す', async () => {
    // why: 起動ごとの値が合わない 401 を az login 切れと取り違えると、利用者がログインし直しても直らないため
    stubApi({ ...signedInRoutes(), 'GET /api/connection/sign-in': { status: 401, body: { error: 'unauthorized' } } });
    render(<ConnectPage />);
    expect(await screen.findByText('アプリが再起動されました。画面を開き直してください')).toBeInTheDocument();
  });
});
