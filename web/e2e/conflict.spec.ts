import { expect, test } from '@playwright/test';

test.describe('競合を解く', () => {
  test('E2E-SPRINT-5 モック版で 2 つの画面から同じタスクのメモを書くと、後の画面に比較パネルが出て、「両方を残して編集」で両方の行が残る', async ({
    page,
    context,
  }) => {
    // why: 画面が送る元にした値と、サーバーの 3 者比較と両方を残した内容が、本物のサーバーでつながっていることを確かめるため。2 つの画面から書くと本物の競合になる。#141 は他の E2E が使わないタスク(同じサーバーを使うため)
    const other = await context.newPage();
    const openTask = async (p: typeof page) => {
      await p.goto('/');
      await p.getByRole('button', { name: '#141 PIM申請の手順をWikiに書く' }).click();
      const drawer = p.getByRole('complementary', { name: 'タスク詳細' });
      await expect(drawer.getByRole('textbox', { name: 'タイトル' })).toBeVisible();
      return drawer;
    };
    const mine = await openTask(page);
    const theirs = await openTask(other);
    await theirs.getByRole('textbox', { name: 'メモ' }).fill('他の画面の行');
    await theirs.getByRole('button', { name: '閉じる' }).click();
    await expect(theirs).toBeHidden();

    await mine.getByRole('textbox', { name: 'メモ' }).fill('この画面の行');
    await mine.getByRole('textbox', { name: 'タイトル' }).focus();
    const panel = mine.getByRole('group', { name: 'メモが競合しています' });
    await expect(panel.getByLabel('DevOps の最新')).toHaveText('他の画面の行');
    await panel.getByRole('button', { name: '両方を残して編集' }).click();
    await expect(mine.getByRole('textbox', { name: 'メモ' })).toHaveValue('この画面の行\n他の画面の行');
    await mine.getByRole('textbox', { name: 'タイトル' }).focus();
    await expect(mine.getByText(/保存済み/)).toBeVisible();

    await page.reload();
    await page.getByRole('button', { name: '#141 PIM申請の手順をWikiに書く' }).click();
    await expect(page.getByRole('complementary', { name: 'タスク詳細' }).getByRole('textbox', { name: 'メモ' })).toHaveValue(
      'この画面の行\n他の画面の行',
    );
  });
});
