import { expect, test } from '@playwright/test';

test.describe('スプリント画面のリストでタスクを追加する', () => {
  test('E2E-SPRINT-6 モック版でリストから PBI のタスクを追加すると、画面を開き直してもその PBI の段に未着手で出る', async ({ page }) => {
    // why: リストの入力欄から、タスクを作る API、モック版の作成までが、利用者と同じ経路でつながることを確かめるため。#122 の段は他の E2E が足さない段(同じサーバーを使うため)
    await page.goto('/');
    await page.getByRole('button', { name: 'リスト' }).click();
    const lane = page.getByRole('region', { name: '#122 案件一覧を表示できる' });
    await lane.getByRole('button', { name: '＋ タスクを追加' }).click();
    const input = lane.getByRole('textbox', { name: '新しいタスクのタイトル' });
    await input.fill('一覧の空の状態を出す');
    await input.press('Enter');
    await expect(lane.getByRole('status')).toContainText('を追加しました');
    await page.reload();
    await page.getByRole('button', { name: 'リスト' }).click();
    const row = page
      .getByRole('region', { name: '#122 案件一覧を表示できる' })
      .getByRole('listitem')
      .filter({ hasText: '一覧の空の状態を出す' });
    await expect(row).toContainText('未着手');
  });
});
