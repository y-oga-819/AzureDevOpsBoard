import { expect, test, type Page } from '@playwright/test';

test.describe('スプリントゴールの仮置き', () => {
  test('E2E-SPRINT-GOAL-1 モック版で計画のペインにゴールを書いて離れると、開き直しても残り、スプリント画面のそのスプリントのゴールにも出る', async ({
    page,
  }) => {
    // why: ゴールの入力欄、ゴールの API、モック版の Wiki のページの作成、計画のペインとスプリント画面の読み直しが、利用者と同じ経路でつながることを確かめるため。
    // 全部の spec が同じモック版サーバーを使い、スプリント画面の E2E は今のスプリント(スプリント 12)のゴールを見るので、ページの無い次のスプリント(スプリント 13)に書く
    const ラベル = 'スプリントゴール(最初は仮置きでOK。ストーリーを選んだら確定)';
    const 次のスプリントを開く = async (p: Page) => {
      await p.goto('/backlog');
      const pane = p.getByRole('tabpanel', { name: 'スプリント計画' });
      await pane.getByRole('combobox', { name: '計画するスプリント' }).selectOption({ index: 1 });
      await expect(pane.getByTestId('plan-total')).toContainText('スプリント 13 に入るタスク');
      return pane;
    };
    let pane = await 次のスプリントを開く(page);
    const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/goal'));
    await pane.getByRole('textbox', { name: ラベル }).fill('担当者ごとに絞り込んで、詳細まで顧客デモする');
    await pane.getByRole('combobox', { name: '計画するスプリント' }).focus();
    await saved;
    await expect(pane.getByTestId('goal-status')).toContainText('保存済み');

    pane = await 次のスプリントを開く(page);
    await expect(pane.getByRole('textbox', { name: ラベル })).toHaveValue('担当者ごとに絞り込んで、詳細まで顧客デモする');

    await page.goto('/');
    await page.getByRole('button', { name: '次 ›' }).click();
    await expect(page.getByRole('region', { name: 'スプリントゴール' })).toContainText('担当者ごとに絞り込んで、詳細まで顧客デモする');
  });
});
