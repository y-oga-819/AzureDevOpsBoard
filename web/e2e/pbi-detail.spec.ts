import { expect, test } from '@playwright/test';

test.describe('バックログ画面で PBI を足して書き、取り下げる', () => {
  test('E2E-PBI-DETAIL-1 ＋ PBIを追加で作った PBI に説明を書くと保存され、取り下げると一覧から消える', async ({ page }) => {
    // why: 右のペインからの作成・保存・取り下げが、PBI の API とモック版の保存まで利用者と同じ経路でつながることを確かめるため。
    // 全部の spec が同じモック版サーバーを使うので、このテストで作った PBI だけを書き換えて取り下げる(他の spec が見る一覧を変えない)
    await page.goto('/backlog');
    await page.getByRole('button', { name: '＋ PBIを追加' }).click();
    const pane = page.getByRole('complementary', { name: 'PBI の詳細' });
    const input = pane.getByRole('textbox', { name: '新しい PBI のタイトル' });
    await input.fill('E2E で足した PBI');
    await input.press('Enter');
    await expect(pane.getByRole('textbox', { name: 'タイトル' })).toHaveValue('E2E で足した PBI');
    const items = page.getByRole('list', { name: 'PBI の一覧' }).getByRole('listitem');
    await expect(items.last()).toHaveAccessibleName(/E2E で足した PBI$/);
    const name = (await items.last().getAttribute('aria-label')) ?? '';

    await pane.getByRole('textbox', { name: '説明(なぜ・誰のため)' }).fill('監査のために、誰が何をしたかを残す');
    await pane.getByRole('textbox', { name: '完了条件' }).click();
    await expect(pane.getByText(/保存済み/)).toBeVisible();
    await page.reload();
    const row = page.getByRole('listitem', { name });
    await row.getByRole('button', { name }).click();
    await expect(pane.getByRole('textbox', { name: '説明(なぜ・誰のため)' })).toHaveValue('監査のために、誰が何をしたかを残す');

    await pane.getByRole('button', { name: '取り下げる' }).click();
    await pane.getByRole('group', { name: '取り下げの確認' }).getByRole('button', { name: '取り下げる' }).click();
    await expect(pane.getByText(/を取り下げました$/)).toBeVisible();
    await expect(row).toHaveCount(0);
  });
});
