import { expect, test } from '@playwright/test';

test.describe('タスク詳細で担当を自分にする', () => {
  test('E2E-SPRINT-3 モック版でチームタスクを自分の担当にすると、画面を開き直してもカードの担当が自分のまま', async ({ page }) => {
    // why: タスク詳細の操作から、担当を変える API、モック版の保存までが、利用者と同じ経路でつながることを確かめるため。#142 は他の E2E が使わないタスク(同じサーバーを使うため)
    await page.goto('/');
    await page.getByRole('button', { name: '#142 依存ライブラリの脆弱性対応' }).click();
    const drawer = page.getByRole('complementary', { name: 'タスク詳細' });
    await drawer.getByRole('button', { name: '自分にする' }).click();
    await expect(drawer.getByRole('button', { name: '外す' })).toBeVisible();
    await page.reload();
    const card = page
      .getByRole('region', { name: 'チームタスク(PBIなし)' })
      .getByRole('listitem')
      .filter({ hasText: '#142 ' });
    await expect(card).toContainText('dev1');
  });
});
