import { expect, test } from '@playwright/test';

test.describe('スプリントを締める', () => {
  test('E2E-SPRINT-CLOSE-1 モック版で今日のスプリントの締めるダイアログを開くと、外すタスクが 2 つの欄に分かれて出て、キャンセルで閉じる', async ({
    page,
  }) => {
    // why: 見出しのボタン、確認の API、モック版の読み取り、ダイアログが、利用者と同じ経路でつながることを確かめるため。
    // 全部の spec が同じモック版サーバーを並べて使うので、締める(書き込み)はここでは行わない(計画 sprint-close の E2E)
    await page.goto('/');
    await page.getByRole('button', { name: 'スプリントを締める' }).click();
    const dialog = page.getByRole('dialog', { name: 'スプリント 12 を締めます' });
    await expect(dialog.getByRole('list', { name: /^スプリント未設定に戻るタスク/ })).toContainText('#134 ログイン失敗時のエラー画面');
    await expect(dialog.getByRole('list', { name: /^タスク置き場へ移るタスク/ })).toContainText('#142 依存ライブラリの脆弱性対応');
    await expect(dialog.getByRole('button', { name: /件を外して締める$/ })).toBeVisible();

    await dialog.getByRole('button', { name: 'キャンセル' }).click();
    await expect(dialog).toBeHidden();
  });
});
