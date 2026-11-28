import { expect, test } from '@playwright/test';

test.describe('起動して最初の画面を開く', () => {
  test('E2E-START-1 起動するとスプリント画面が出て、API に届く', async ({ page }) => {
    // why: ビルドした画面をサーバーが配り、画面から起動ごとの値付きで API を呼べることを、利用者と同じ経路で確かめるため
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'スプリント 12' })).toBeVisible();
    const health = await page.request.get('/api/health');
    expect(health.status()).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok', dataSource: 'mock' });
  });
});
