import { expect, test } from '@playwright/test';

test.describe('朝会アジェンダ・NextAction・議事録', () => {
  test('E2E-SPRINT-NOTES-1 モック版でスプリント画面に議題と議事録を書くと、開き直しても残る', async ({ page }) => {
    // why: 入力欄、まとめた保存、議事録の API、モック版の Wiki のページの書き換え、スプリント画面の読み直しが、利用者と同じ経路でつながることを確かめるため。
    // 全部の spec が同じモック版サーバーを使う。今日を含むスプリント 12 に、ほかの spec が見ない議題と議事録の行を足す
    await page.goto('/');
    const aside = page.getByRole('complementary', { name: '朝会' });
    await expect(aside.getByRole('list', { name: '議題' })).toContainText('顧客デモの日程確認');

    const items = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/api/sprint-notes/'));
    const input = aside.getByRole('textbox', { name: '議題を追加' });
    await input.fill('E2E で足した議題');
    await input.press('Enter');
    await items;

    const minutes = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/minutes/'));
    const box = aside.getByRole('textbox', { name: '議事録' });
    await box.fill(`${await box.inputValue()}\n・E2E で書いた議事録`);
    await input.focus();
    await minutes;
    await expect(aside.getByTestId('minutes-status')).toContainText('保存済み');

    await page.reload();
    await expect(aside.getByRole('list', { name: '議題' })).toContainText('E2E で足した議題');
    await expect(aside.getByRole('textbox', { name: '議事録' })).toHaveValue(/・E2E で書いた議事録$/);
  });
});
