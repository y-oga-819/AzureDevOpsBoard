import { expect, test } from '@playwright/test';

test.describe('タスク詳細でメモを書く', () => {
  test('E2E-SPRINT-4 モック版でタスクのメモを書いて閉じると、画面を開き直してもメモが残っている', async ({ page }) => {
    // why: 入力欄から離れたときの保存が、実際のブラウザで × を押すより先に届き、メモを変える API とモック版の保存までつながることを確かめるため。#136 は他の E2E が使わないタスク(同じサーバーを使うため)
    await page.goto('/');
    const open = () => page.getByRole('button', { name: '#136 一覧画面のテーブル' }).click();
    await open();
    const drawer = page.getByRole('complementary', { name: 'タスク詳細' });
    await drawer.getByRole('textbox', { name: 'メモ' }).fill('E2E で書いたメモ');
    await drawer.getByRole('button', { name: '閉じる' }).click();
    await expect(drawer).toBeHidden();
    await expect(page.getByText(/タスク #136/)).toHaveCount(0);
    await page.reload();
    await open();
    await expect(drawer.getByRole('textbox', { name: 'メモ' })).toHaveValue('E2E で書いたメモ');
  });
});
