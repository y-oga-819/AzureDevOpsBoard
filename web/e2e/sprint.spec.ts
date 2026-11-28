import { expect, test } from '@playwright/test';

test.describe('スプリント画面を開く', () => {
  test('E2E-SPRINT-1 モック版でスプリント画面を開くと、ゴールと進捗とレーンが出て、リストに切り替えられる', async ({ page }) => {
    // why: 画面からスプリント画面の API、サーバーのリードモデル、モック版のサンプルデータまでが、利用者と同じ経路でつながることを確かめるため
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'スプリント 12' })).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: 'スプリントゴール' })
        .getByText('ログインから案件一覧の表示までを、顧客デモで動かして見せられる状態にする'),
    ).toBeVisible();
    await expect(page.getByRole('progressbar', { name: '計画タスク' })).toHaveAttribute('aria-valuetext', '11 件中 5 件完了');
    await expect(page.getByRole('region', { name: '#121 SAMLでログインできる' })).toBeVisible();
    await page.getByRole('button', { name: 'リスト' }).click();
    await expect(page.getByRole('button', { name: 'リスト' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: '#121 SAMLでログインできる' }).getByRole('list', { name: '完了' })).toHaveCount(0);
  });
});
