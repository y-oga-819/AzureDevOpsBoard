import { expect, test } from '@playwright/test';

test.describe('外の変更を取り込む', () => {
  test('E2E-SYNC-1 モック版でカードを動かしてから「今すぐ同期」を押すと、同期済みと出て、自分の変更は取り込みの知らせに出ない', async ({
    page,
  }) => {
    // why: 保存を包んで自分の変更を覚える処理が、本物のサーバーで取り込みの API とつながっていることを確かめるため。#138 は他の E2E が使わないタスク(同じサーバーを使うため)
    await page.goto('/');
    const header = page.getByRole('banner');
    await expect(header.getByText(/DevOps と同期済み/)).toBeVisible();
    const lane = page.getByRole('region', { name: '#123 デモ用のサンプルデータを用意する' });
    const card = lane.getByRole('listitem').filter({ hasText: '#138 ' });
    await card.dragTo(lane.getByRole('list', { name: '進行中' }));
    await expect(lane.getByRole('list', { name: '進行中' }).getByRole('listitem').filter({ hasText: '#138 ' })).toBeVisible();
    await header.getByRole('button', { name: '今すぐ同期' }).click();
    await expect(header.getByRole('button', { name: '今すぐ同期' })).toBeEnabled();
    await expect(header.getByText(/DevOps と同期済み/)).toBeVisible();
    await expect(header.getByText(/取り込みました/)).toHaveCount(0);
  });
});
