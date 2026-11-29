import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/App';
import { TEAM_B, signedInRoutes, stubApi, type ApiResponse, type Route } from '../support/fake-api';
import { sprintBoard } from '../support/sprint-board';

/** そのパスで画面を開く。自分の API の応答は me */
const 開く = (me: Route, routes: Record<string, Route> = {}, path = '/') => {
  stubApi({ ...signedInRoutes(), 'GET /api/sprint-board': { status: 200, body: sprintBoard() }, 'GET /api/me': me, ...routes });
  window.history.pushState({}, '', path);
  render(<App />);
};
const 自分 = (displayName: string): ApiResponse => ({ status: 200, body: { kind: 'found', displayName } });
const ヘッダー = () => screen.getByRole('banner');

describe('ヘッダーに自分を出す', () => {
  it('APP-HEADER-1 ヘッダーの右端に自分の頭文字を出し、名前を読み上げられるようにする', async () => {
    // why: どの人として DevOps に入っているかを、どの画面でもすぐ確かめられるようにするため
    開く(自分('dev1'));
    const avatar = await within(ヘッダー()).findByRole('img', { name: 'ログイン中: dev1' });
    expect({ 頭文字: avatar.textContent, 重ねたときの名前: avatar.getAttribute('title') }).toEqual({
      頭文字: 'de',
      重ねたときの名前: 'dev1',
    });
  });

  it.each([
    {
      id: 'APP-HEADER-2 2 語以上の名前は最初の 2 語の先頭の文字を出す(前後や続いた空白は無視する)',
      表示名: ' Yuki  Ogasawara Jr ',
      頭文字: 'YO',
    },
    { id: 'APP-HEADER-3 1 語の名前は先頭の 2 文字を出す', 表示名: 'dev1', 頭文字: 'de' },
    { id: 'APP-HEADER-4 日本語で空白のある名前は最初の 2 語の先頭の文字を出す', 表示名: '小笠原 悠樹', 頭文字: '小悠' },
    { id: 'APP-HEADER-5 日本語で空白の無い名前は先頭の 2 文字を出す', 表示名: '小笠原悠樹', 頭文字: '小笠' },
    { id: 'APP-HEADER-8 全角の空白で区切った日本語の名前は最初の 2 語の先頭の文字を出す', 表示名: '小笠原\u3000悠樹', 頭文字: '小悠' },
    { id: 'APP-HEADER-9 1 文字の名前はその 1 文字を出す', 表示名: '悠', 頭文字: '悠' },
    { id: 'APP-HEADER-10 2 つの UTF-16 の単位でできた文字を壊さずに出す', 表示名: '𠮷野 家', 頭文字: '𠮷家' },
  ])('$id', async ({ 表示名, 頭文字 }) => {
    // why: 丸の中に収まる 2 文字で、誰かの見当がつくようにするため(計画の D5)
    開く(自分(表示名));
    const avatar = await within(ヘッダー()).findByRole('img');
    expect(avatar.textContent).toBe(頭文字);
  });

  it('APP-HEADER-6 自分を読み込めなければ、アバターを出さない', async () => {
    // why: 失敗の案内は各画面が出すので、ヘッダーで二重に出さないため(計画の D4)
    開く({ status: 502, body: { error: 'unavailable' } });
    await screen.findByRole('heading', { level: 1, name: 'スプリント 12' });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/me', expect.anything()));
    expect(within(ヘッダー()).queryByRole('img')).toBeNull();
  });

  it.each([
    { id: 'APP-HEADER-11 表示名が空なら、アバターを出さない', 表示名: '' },
    { id: 'APP-HEADER-13 表示名が空白だけなら、アバターを出さない', 表示名: ' \u3000' },
  ])('$id', async ({ 表示名 }) => {
    // why: 中身の無い丸を出しても、誰として入っているかが分からないため
    開く(自分(表示名));
    await screen.findByRole('heading', { level: 1, name: 'スプリント 12' });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/me', expect.anything()));
    expect(within(ヘッダー()).queryByRole('img')).toBeNull();
  });

  it('APP-HEADER-7 接続設定を保存したら、自分を読み直す', async () => {
    // why: 組織を変えると DevOps に入っている人が変わりうるので、前の組織の自分を出したままにしないため
    let organization = 'A';
    開く(() => 自分(organization === 'A' ? 'dev1' : 'Yuki Ogasawara'), {
      'PUT /api/connection/settings': (_url, init) => {
        organization = 'B';
        return { status: 200, body: { kind: 'saved', settings: JSON.parse(String(init?.body)) } };
      },
    });
    await within(ヘッダー()).findByRole('img', { name: 'ログイン中: dev1' });
    fireEvent.click(screen.getByRole('link', { name: '接続設定' }));
    await screen.findByRole('option', { name: 'チームA', selected: true });
    fireEvent.change(screen.getByLabelText('チーム'), { target: { value: TEAM_B.id } });
    fireEvent.click(screen.getByRole('button', { name: '保存してスプリント画面へ' }));
    expect(await within(ヘッダー()).findByRole('img', { name: 'ログイン中: Yuki Ogasawara' })).toBeInTheDocument();
  });

  it('APP-HEADER-12 接続設定を保存して自分の読み直しに失敗したら、前の自分を出さない', async () => {
    // why: 前の組織の人が出たままだと、別のアカウントのまま操作する取り違えに気づけないため(計画の D4)
    let organization = 'A';
    開く(() => (organization === 'A' ? 自分('dev1') : { status: 502, body: { error: 'unavailable' } }), {
      'PUT /api/connection/settings': (_url, init) => {
        organization = 'B';
        return { status: 200, body: { kind: 'saved', settings: JSON.parse(String(init?.body)) } };
      },
    });
    await within(ヘッダー()).findByRole('img', { name: 'ログイン中: dev1' });
    fireEvent.click(screen.getByRole('link', { name: '接続設定' }));
    await screen.findByRole('option', { name: 'チームA', selected: true });
    fireEvent.change(screen.getByLabelText('チーム'), { target: { value: TEAM_B.id } });
    fireEvent.click(screen.getByRole('button', { name: '保存してスプリント画面へ' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    await waitFor(() => expect(within(ヘッダー()).queryByRole('img')).toBeNull());
  });
});
