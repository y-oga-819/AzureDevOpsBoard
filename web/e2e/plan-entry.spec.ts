import { expect, test } from '@playwright/test';

test.describe('計画のペインへの入口', () => {
  test('E2E-PLAN-ENTRY-1 モック版でスプリント画面の「次のスプリントを計画」を押すと計画のペインで次のスプリントが選ばれ、PBI の詳細の「スプリント N に追加」を押すとその PBI のカードが出て、開き直しても残る', async ({
    page,
  }) => {
    // why: スプリント画面の応答の次に計画するスプリント、画面の移動、計画のペインの選択、詳細のボタン、ドロップの API、モック版の保存が、利用者と同じ経路でつながることを確かめるため。
    // 全部の spec が同じモック版サーバーを使い、並列に流れる。他の spec が見ない次のスプリント(スプリント 13)に、並べ替えの spec が順番だけを見る #126 を入れる(タスクが無いのでタスク分解を作る)
    await page.goto('/');
    await page.getByRole('link', { name: '次のスプリントを計画' }).click();
    const plan = page.getByRole('tabpanel', { name: 'スプリント計画' });
    await expect(plan.getByTestId('plan-total')).toContainText('スプリント 13 に入るタスク');

    const name = '#126 担当者で案件を絞り込む';
    await page.getByRole('listitem', { name }).getByRole('button', { name }).click();
    const detail = page.getByRole('tabpanel', { name: '詳細' });
    await detail.getByRole('button', { name: 'スプリント 13 に追加(タスク分解を作成)' }).click();
    await expect(detail.getByRole('status').filter({ hasText: '#126' })).toHaveText(
      '#126 にはタスクが無いため、「タスク分解」を作ってスプリント 13 に入れました',
    );

    await page.reload();
    await page.getByRole('tab', { name: 'スプリント計画' }).click();
    await plan.getByRole('combobox', { name: '計画するスプリント' }).selectOption({ index: 1 });
    await expect(plan.getByTestId('plan-total')).toContainText('スプリント 13 に入るタスク');
    await expect(plan.getByRole('region', { name })).toBeVisible();
  });
});
