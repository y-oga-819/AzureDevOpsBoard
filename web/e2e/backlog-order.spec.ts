import { expect, test } from '@playwright/test';

test.describe('PBI の並べ替え', () => {
  test('E2E-BACKLOG-ORDER-1 モック版で PBI を別の PBI の上へドラッグすると、開き直してもその順で出る', async ({ page }) => {
    // why: ドラッグ、並べ替えの API、モック版の保存、一覧の読み直しが、利用者と同じ経路でつながることを確かめるため。一番上の #121 は E2E-BACKLOG-1 が見るので動かさない(同じサーバーを使うため)
    await page.goto('/backlog');
    const list = page.getByRole('list', { name: 'ストーリーの一覧' });
    const moving = list.getByRole('listitem', { name: '#127 ログアウトできる' });
    const target = list.getByRole('listitem', { name: '#126 担当者で案件を絞り込む' });
    // 行の見出しの上の端(上半分)に落とす
    await moving.getByTestId('pbi-drag').dragTo(target.getByTestId('pbi-drag'), { targetPosition: { x: 200, y: 4 } });
    await expect(moving.getByTestId('rank')).toHaveText('4');
    await page.reload();
    // 開き直した一覧が出るまで待ってから、並んだ順を読む
    const reloaded = page.getByRole('list', { name: 'ストーリーの一覧' });
    await expect(reloaded.getByRole('listitem', { name: '#127 ログアウトできる' })).toBeVisible();
    const names = await reloaded
      .locator(':scope > li')
      .evaluateAll((items) => items.map((li) => li.getAttribute('aria-label')?.split(' ')[0]));
    expect(names.indexOf('#127')).toBe(names.indexOf('#126') - 1);
  });
});
