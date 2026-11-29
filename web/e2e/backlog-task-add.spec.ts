import { expect, test } from '@playwright/test';

test.describe('バックログの一覧でタスクを追加する', () => {
  test('E2E-BACKLOG-TASK-ADD-1 モック版で一覧の PBI を開いてタスクを追加すると、画面を開き直してもその PBI のタスクの最後に未設定で出る', async ({
    page,
  }) => {
    // why: 開いた中の入力欄から、タスクを作る API、モック版の作成、一覧の読み直しまでが、利用者と同じ経路でつながることを確かめるため。#125 は他の E2E が足さない PBI(同じサーバーを使うため)
    await page.goto('/backlog');
    const row = page.getByRole('listitem', { name: '#125 案件一覧をCSVで書き出す' });
    await row.getByRole('button', { name: 'タスクを表示' }).click();
    await expect(row.getByTestId('add-hint')).toHaveText('スプリント未設定で登録されます');
    const input = row.getByRole('textbox', { name: '#125 にタスクを追加' });
    await input.fill('CSV の列の順を決める');
    await input.press('Enter');
    await expect(row.getByRole('status')).toContainText('を追加しました');
    await page.reload();
    const reloaded = page.getByRole('listitem', { name: '#125 案件一覧をCSVで書き出す' });
    await reloaded.getByRole('button', { name: 'タスクを表示' }).click();
    const last = reloaded.getByRole('list', { name: '#125 のタスク' }).getByRole('listitem').last();
    await expect(last).toContainText('CSV の列の順を決める');
    await expect(last).toContainText('未着手');
    await expect(last.getByTestId('sprint')).toHaveText('未設定');
  });
});
