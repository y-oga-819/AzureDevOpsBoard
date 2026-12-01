import { expect, test } from '@playwright/test';

test.describe('接続設定を確かめて保存する', () => {
  test('E2E-CONNECT-1 モック版で接続設定を開くと、ログイン済みと選んだチームが出て、保存するとスプリント画面へ移る', async ({ page }) => {
    // why: 画面からサーバーの接続設定の API までが、利用者と同じ経路(ビルドした画面、起動ごとの値、モック版)でつながることを確かめるため
    await page.goto('/connect');
    await expect(page.getByText('ログイン済み')).toBeVisible();
    await expect(page.getByLabel('チーム', { exact: true })).toHaveValue(/.+/);
    await expect(page.getByText('チームA')).toBeAttached();
    await page.getByRole('button', { name: '保存してスプリント画面へ' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'スプリント 12' })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/');
  });
});

test.describe('接続設定で Epic を選んでバックログを絞る', () => {
  test('E2E-EPIC-SELECT-1 接続設定で Epic を選んで保存すると、バックログ画面に絞っている Epic が出る', async ({ page }) => {
    // why: 接続設定の画面で選んだ Epic が、サーバーの設定を通ってバックログ画面の絞り込みまで届くことを、利用者と同じ経路で確かめるため(計画 epic-select)
    await page.goto('/connect');
    const epic = page.getByLabel('Epic', { exact: true });
    await expect(epic.getByRole('option', { name: '案件管理アプリ' })).toBeAttached();
    await epic.selectOption({ label: '案件管理アプリ' });
    await page.getByRole('button', { name: '保存してスプリント画面へ' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'スプリント 12' })).toBeVisible();
    try {
      await page.goto('/backlog');
      await expect(page.getByTestId('epic-filter')).toHaveText(
        'Epic「案件管理アプリ」のストーリーだけを出しています。接続設定で変えられます',
      );
    } finally {
      // サーバーは全部の spec で 1 つを共有し、接続設定はそのメモリにあるので、ほかの spec の一覧を絞らないよう「すべて」に戻す
      await page.goto('/connect');
      await expect(page.getByLabel('Epic', { exact: true })).toHaveValue('100');
      await page.getByLabel('Epic', { exact: true }).selectOption({ label: 'すべて' });
      await page.getByRole('button', { name: '保存してスプリント画面へ' }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'スプリント 12' })).toBeVisible();
    }
  });
});
