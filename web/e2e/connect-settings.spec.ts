import { expect, test } from '@playwright/test';

test.describe('接続設定を確かめて保存する', () => {
  test('E2E-CONNECT-1 モック版で接続設定を開くと、ログイン済みと選んだチームが出て、保存できる', async ({ page }) => {
    // why: 画面からサーバーの接続設定の API までが、利用者と同じ経路(ビルドした画面、起動ごとの値、モック版)でつながることを確かめるため
    await page.goto('/');
    await expect(page.getByText('ログイン済み')).toBeVisible();
    await expect(page.getByLabel('チーム', { exact: true })).toHaveValue(/.+/);
    await expect(page.getByText('チームA')).toBeAttached();
    await page.getByRole('button', { name: '保存してスプリント画面へ' }).click();
    await expect(page.getByText('保存しました')).toBeVisible();
  });
});
