import { expect, test } from '@playwright/test';

test.describe('タスク置き場', () => {
  test('E2E-PARKING-1 モック版で置き場に足したタスクを PBI へドラッグすると、開き直してもその PBI のタスクとして出て、置き場から消える', async ({
    page,
  }) => {
    // why: 置き場の追加、ドラッグ、親を付ける API、モック版の保存、一覧の読み直しが、利用者と同じ経路でつながることを確かめるため。#128 は他の E2E が触らない PBI(同じサーバーを使うため)
    await page.goto('/backlog');
    const parking = page.getByRole('region', { name: 'チームタスク(スプリント未設定)' });
    const input = parking.getByRole('textbox', { name: 'スプリント未設定のチームタスクを追加' });
    await input.fill('操作ログの保存先を決める');
    await input.press('Enter');
    await expect(parking.getByRole('status')).toContainText('を追加しました');
    const parked = parking.getByRole('listitem').filter({ hasText: '操作ログの保存先を決める' });
    await parked.dragTo(page.getByRole('listitem', { name: '#128 操作ログを記録する' }));
    await expect(page.getByTestId('parking-notice')).toContainText('#128 のタスクにしました');
    await page.reload();
    await expect(page.getByRole('region', { name: 'チームタスク(スプリント未設定)' })).not.toContainText('操作ログの保存先を決める');
    const row = page.getByRole('listitem', { name: '#128 操作ログを記録する' });
    await row.getByRole('button', { name: 'タスクを表示' }).click();
    await expect(row.getByRole('list', { name: '#128 のタスク' })).toContainText('操作ログの保存先を決める');
  });

  test('E2E-PARKING-2 モック版で置き場のタスクの × を押すと、開き直しても置き場に出ない', async ({ page }) => {
    // why: × から取り下げる API、モック版の取り下げ、読み取りから除くことまでがつながることを確かめるため。#171 は他の E2E が触らないタスク
    await page.goto('/backlog');
    const parking = page.getByRole('region', { name: 'チームタスク(スプリント未設定)' });
    await parking.getByRole('button', { name: '#171 を取り下げる' }).click();
    await expect(page.getByTestId('parking-notice')).toContainText('#171 を取り下げました');
    await page.reload();
    await expect(page.getByRole('region', { name: 'チームタスク(スプリント未設定)' }).getByRole('listitem').first()).toBeVisible();
    await expect(page.getByRole('region', { name: 'チームタスク(スプリント未設定)' })).not.toContainText('開発用の証明書を更新する');
  });
});
