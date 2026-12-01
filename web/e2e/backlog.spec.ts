import { expect, test } from '@playwright/test';

test.describe('バックログ画面を開く', () => {
  test('E2E-BACKLOG-1 メニューからバックログ画面を開くと、PBI が優先順に出て、▶ でタスクが出る', async ({ page }) => {
    // why: 画面からバックログの API、サーバーのリードモデル、モック版のサンプルデータまでが、利用者と同じ経路でつながることを確かめるため
    await page.goto('/');
    await page.getByRole('navigation', { name: 'メインメニュー' }).getByRole('link', { name: 'バックログ' }).click();
    const list = page.getByRole('list', { name: 'ストーリーの一覧' });
    await expect(list.getByRole('listitem').first()).toHaveAccessibleName('#121 SAMLでログインできる');
    const row = page.getByRole('listitem', { name: '#122 案件一覧を表示できる' });
    await expect(row.getByTestId('state')).toHaveText('進行中');
    await row.getByRole('button', { name: 'タスクを表示' }).click();
    await expect(row.getByRole('list', { name: '#122 のタスク' }).getByRole('listitem')).toHaveCount(3);
  });
});
