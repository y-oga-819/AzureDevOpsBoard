import { expect, test } from '@playwright/test';

test.describe('線表を開く', () => {
  test('E2E-TIMELINE-1 メニューから線表を開くと、ボトルネックの Feature が目立ち、Story を開いて押すと前後が強調される', async ({
    page,
  }) => {
    // why: 画面から線表の API、サーバーの並べる計算、モック版のサンプルデータまでが、利用者と同じ経路でつながることを確かめるため
    await page.goto('/');
    await page.getByRole('navigation', { name: 'メインメニュー' }).getByRole('link', { name: '線表' }).click();
    const login = page.getByRole('group', { name: '#110 ログイン' });
    await expect(login.getByText('ボトルネック')).toBeVisible();
    await expect(login.getByTestId('after-count')).toHaveText('後に 4 件');
    await page.getByRole('group', { name: '#111 案件一覧' }).getByRole('button', { name: '▶ Story 3 件' }).click();
    await expect(page.getByRole('list', { name: '#111 の Story' }).getByRole('listitem')).toHaveCount(3);
    await page.getByRole('group', { name: '#111 案件一覧' }).getByRole('button', { name: '#111 案件一覧' }).click();
    await expect(page.getByRole('group', { name: '#113 監査' })).toHaveClass(/is-dim/);
    await expect(login).not.toHaveClass(/is-dim/);
  });
});
