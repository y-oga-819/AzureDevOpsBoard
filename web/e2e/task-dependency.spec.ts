import { expect, test } from '@playwright/test';

test.describe('依存するタスクと着手可能', () => {
  test('E2E-TASK-DEPENDENCY-1 カンバンの未着手のカードに依存待ちが出て、タスク詳細で依存を足すと依存するタスクに出て、外すと消える', async ({
    page,
  }) => {
    // why: スプリント画面のリードモデルのバッジと、タスク詳細の候補・足す・外す API、モック版の保存がつながることを確かめるため。#133 は他の E2E が使わないタスク、#136 は依存を変えない E2E とだけ共有する(同じサーバーを使うため)
    await page.goto('/');
    const card = page
      .getByRole('region', { name: '#122 案件一覧を表示できる' })
      .getByRole('list', { name: '未着手' })
      .getByRole('listitem')
      .filter({ hasText: '#136 ' });
    await expect(card.getByText('依存待ち #135')).toBeVisible();

    await page.getByRole('button', { name: '#133 ACSでアサーションを検証する' }).click();
    const drawer = page.getByRole('complementary', { name: 'タスク詳細' });
    const list = drawer.getByRole('list', { name: '依存するタスク' });
    await expect(list.getByRole('listitem')).toHaveText(['#132 /auth/login のリダイレクトを実装(完了)']);
    await drawer.getByRole('button', { name: '＋ 依存を追加' }).click();
    await drawer.getByRole('combobox', { name: '依存するタスクを選ぶ' }).selectOption({ label: '#135 一覧APIをWIQLで実装' });
    await expect(list.getByRole('listitem')).toHaveText([
      '#132 /auth/login のリダイレクトを実装(完了)',
      '#135 一覧APIをWIQLで実装(進行中)',
    ]);
    await drawer.getByRole('button', { name: '#135 の依存を外す' }).click();
    await expect(list.getByRole('listitem')).toHaveText(['#132 /auth/login のリダイレクトを実装(完了)']);
  });
});
