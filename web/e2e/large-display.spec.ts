import { expect, test, type Page } from '@playwright/test';

/** 見出しの文字の大きさ(画面の上での px) */
const 見出しの高さ = async (page: Page) =>
  (await page.getByRole('heading', { level: 1, name: 'スプリント 12' }).boundingBox())?.height ?? 0;

test.describe('スプリント画面を大きく表示する', () => {
  test('E2E-SPRINT-7 大きく表示を押すと、左のメニューを隠して中身を大きくし、もう一度押すと元に戻る', async ({ page }) => {
    // why: 会議室の画面やプロジェクターに映したとき、離れた席から読めるようにし、左のメニューに幅を取られないようにするため(計画 large-display)
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/');
    const menu = page.getByRole('navigation', { name: 'メインメニュー' });
    const button = page.getByRole('button', { name: '大きく表示' });
    const 元の高さ = await 見出しの高さ(page);
    await button.click();
    await expect(menu).toBeHidden();
    const 大きい高さ = await 見出しの高さ(page);
    await button.click();
    await expect(menu).toBeVisible();
    expect({ 大きくなった: 大きい高さ > 元の高さ * 1.2, 戻った: (await 見出しの高さ(page)) === 元の高さ }).toEqual({
      大きくなった: true,
      戻った: true,
    });
  });

  test('E2E-SPRINT-8 大きく表示のままバックログ画面へ移ると、左のメニューが戻る', async ({ page }) => {
    // why: メニューが隠れたままだと、ほかの画面からスプリント画面へ戻る手段が無くなるため(計画 large-display の D3)
    await page.goto('/');
    await page.getByRole('button', { name: '大きく表示' }).click();
    await expect(page.getByRole('navigation', { name: 'メインメニュー' })).toBeHidden();
    await page.getByRole('link', { name: '次のスプリントを計画' }).click();
    await expect(page.getByRole('navigation', { name: 'メインメニュー' })).toBeVisible();
  });
});
