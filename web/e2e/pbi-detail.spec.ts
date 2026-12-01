import { expect, test } from '@playwright/test';

test.describe('バックログ画面で PBI を足して書き、取り下げる', () => {
  test('E2E-PBI-DETAIL-1 ＋ PBIを追加で作った PBI に説明を書くと保存され、取り下げると一覧から消える', async ({ page }) => {
    // why: 右のペインからの作成・保存・取り下げが、PBI の API とモック版の保存まで利用者と同じ経路でつながることを確かめるため。
    // 全部の spec が同じモック版サーバーを使うので、このテストで作った PBI だけを書き換えて取り下げる(他の spec が見る一覧を変えない)
    await page.goto('/backlog');
    await page.getByRole('button', { name: '＋ ストーリーを追加' }).click();
    const pane = page.getByRole('tabpanel', { name: '詳細' });
    const input = pane.getByRole('textbox', { name: '新しいストーリーのタイトル' });
    await input.fill('E2E で足した PBI');
    await input.press('Enter');
    await expect(pane.getByRole('textbox', { name: 'タイトル' })).toHaveValue('E2E で足した PBI');
    const items = page.getByRole('list', { name: 'ストーリーの一覧' }).getByRole('listitem');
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

  test('E2E-PBI-DETAIL-2 Feature を選んで足したストーリーは、線表でその Feature のストーリーに出る', async ({ page }) => {
    // why: 作る欄で選んだ Feature が、候補の API、作る API、モック版の保存を通って、線表の Feature のストーリーまでつながることを確かめるため(計画 story-feature-on-create)。
    // 他の spec が見る線表と一覧を変えないよう、ストーリーの無い Feature(#108 通知)に足し、最後に取り下げる
    await page.goto('/backlog');
    await page.getByRole('button', { name: '＋ ストーリーを追加' }).click();
    const pane = page.getByRole('tabpanel', { name: '詳細' });
    await pane.getByRole('combobox', { name: '親の Feature' }).selectOption({ label: '通知' });
    const input = pane.getByRole('textbox', { name: '新しいストーリーのタイトル' });
    await input.fill('E2E で通知に足したストーリー');
    await input.press('Enter');
    await expect(pane.getByRole('textbox', { name: 'タイトル' })).toHaveValue('E2E で通知に足したストーリー');

    await page.getByRole('navigation', { name: 'メインメニュー' }).getByRole('link', { name: '線表' }).click();
    const feature = page.getByRole('group', { name: '#108 通知' });
    await feature.getByRole('button', { name: /^▶ ストーリー/ }).click();
    await expect(page.getByRole('list', { name: '#108 のストーリー' })).toContainText('E2E で通知に足したストーリー');

    await page.getByRole('navigation', { name: 'メインメニュー' }).getByRole('link', { name: 'バックログ' }).click();
    const row = page.getByRole('listitem', { name: /E2E で通知に足したストーリー$/ });
    await row.getByRole('button', { name: /E2E で通知に足したストーリー$/ }).click();
    await pane.getByRole('button', { name: '取り下げる' }).click();
    await pane.getByRole('group', { name: '取り下げの確認' }).getByRole('button', { name: '取り下げる' }).click();
    await expect(row).toHaveCount(0);
  });
});
