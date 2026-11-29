import { expect, test } from '@playwright/test';

test.describe('カンバンでタスクの状態を変える', () => {
  test('E2E-SPRINT-2 モック版でカードを進行中の列へドラッグすると、画面を開き直しても進行中のまま', async ({ page }) => {
    // why: 画面の操作から、状態を変える API、モック版の保存までが、利用者と同じ経路でつながることを確かめるため。完了の件数は変えない(他の E2E と同じサーバーを使うため)
    await page.goto('/');
    const lane = page.getByRole('region', { name: '#122 案件一覧を表示できる' });
    const card = lane.getByRole('list', { name: '未着手' }).getByRole('listitem').filter({ hasText: '#137 ' });
    await card.dragTo(lane.getByRole('list', { name: '進行中' }));
    await expect(lane.getByRole('list', { name: '進行中' }).getByText('#137 並べ替えAPIの呼び出し')).toBeVisible();
    await page.reload();
    await expect(
      page
        .getByRole('region', { name: '#122 案件一覧を表示できる' })
        .getByRole('list', { name: '進行中' })
        .getByText('#137 並べ替えAPIの呼び出し'),
    ).toBeVisible();
  });
});
