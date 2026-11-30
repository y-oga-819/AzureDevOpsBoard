import { expect, test, type Page } from '@playwright/test';

test.describe('スプリント計画', () => {
  // 計画のペインは縦に長い。Playwright のドラッグは画面の外の落とし先まで自動でスクロールしないので、
  // 他の spec(E2E-PLAN-ENTRY-1)が次のスプリントにカードを足して落とす場所が下にずれても、画面の中に収まる高さにする
  test.use({ viewport: { width: 1280, height: 1400 } });

  test('E2E-PLAN-1 モック版で PBI を計画のペインへドラッグすると、開き直してもそのスプリントのカードに出て、チェックを外すと 1.5 秒後に保存されて開き直しても外れている', async ({
    page,
  }) => {
    // why: 計画のペインのドロップ、チェックのまとめた保存、計画の API、モック版の保存、一覧の読み直しが、利用者と同じ経路でつながることを確かめるため。
    // 全部の spec が同じモック版サーバーを使うので、他の E2E が見る今のスプリントではなく次のスプリント(スプリント 13)に、他の E2E が触らない #124 を入れる
    const 次のスプリントを開く = async (p: Page) => {
      await p.goto('/backlog');
      const pane = p.getByRole('tabpanel', { name: 'スプリント計画' });
      await pane.getByRole('combobox', { name: '計画するスプリント' }).selectOption({ index: 1 });
      await expect(pane.getByTestId('plan-total')).toContainText('スプリント 13 に入るタスク');
      return pane;
    };
    let pane = await 次のスプリントを開く(page);
    await page.getByRole('listitem', { name: '#124 案件の詳細画面' }).getByTestId('pbi-drag').dragTo(pane.getByTestId('plan-drop'));
    await expect(pane.getByRole('status')).toContainText('#124 のタスクを 3 件、スプリント 13 に入れました');

    pane = await 次のスプリントを開く(page);
    const card = pane.getByRole('region', { name: '#124 案件の詳細画面' });
    await expect(card.getByRole('checkbox', { name: /^#152 / })).toBeChecked();
    const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/api/plan/'));
    await card.getByRole('checkbox', { name: /^#152 / }).uncheck();
    await saved;

    pane = await 次のスプリントを開く(page);
    await expect(pane.getByRole('region', { name: '#124 案件の詳細画面' }).getByRole('checkbox', { name: /^#152 / })).not.toBeChecked();
  });

  test('E2E-PLAN-2 モック版でタスクの無い PBI を計画のペインへドラッグすると、タスク分解が作られてそのスプリントのカードに出て、開き直しても残る', async ({
    page,
  }) => {
    // why: タスク分解の自動作成が、ドロップ、計画の API、モック版のタスクの作成、一覧の読み直しまで、利用者と同じ経路でつながることを確かめるため。
    // 全部の spec が同じモック版サーバーを使うので、次のスプリント(スプリント 13)に、他の E2E が触らない #127 を入れる
    const 次のスプリントを開く = async (p: Page) => {
      await p.goto('/backlog');
      const pane = p.getByRole('tabpanel', { name: 'スプリント計画' });
      await pane.getByRole('combobox', { name: '計画するスプリント' }).selectOption({ index: 1 });
      await expect(pane.getByTestId('plan-total')).toContainText('スプリント 13 に入るタスク');
      return pane;
    };
    let pane = await 次のスプリントを開く(page);
    await page.getByRole('listitem', { name: '#127 ログアウトできる' }).getByTestId('pbi-drag').dragTo(pane.getByTestId('plan-drop'));
    await expect(pane.getByRole('status').filter({ hasText: '#127' })).toHaveText(
      '#127 にはタスクが無いため、「タスク分解」を作ってスプリント 13 に入れました',
    );

    pane = await 次のスプリントを開く(page);
    const card = pane.getByRole('region', { name: '#127 ログアウトできる' });
    await expect(card.getByTestId('note')).toHaveText('タスクがないため「タスク分解」を自動で作りました');
    await expect(card.getByRole('checkbox', { name: /^#\d+ タスク分解/ })).toBeChecked();
    await expect(card.getByText('自動生成')).toBeVisible();
  });
});
