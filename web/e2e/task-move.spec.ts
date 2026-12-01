import { expect, test } from '@playwright/test';

test.describe('タスク詳細でスプリントと親ストーリーを変える', () => {
  test('E2E-TASK-MOVE-1 タスク詳細で親を別のストーリーに変えると、カンバンでそのストーリーのレーンに移り、スプリントを未設定にするとカンバンから消える', async ({
    page,
  }) => {
    // why: 選択欄から、候補と変更の API、モック版の保存、ストーリーの書き戻し、スプリント画面の読み直しまでが、利用者と同じ経路でつながることを確かめるため。#134 は他の E2E が使わないタスク(同じサーバーを使うため)
    await page.goto('/');
    await page.getByRole('button', { name: '#134 ログイン失敗時のエラー画面' }).click();
    const drawer = page.getByRole('complementary', { name: 'タスク詳細' });
    await drawer.getByRole('combobox', { name: '親ストーリー' }).selectOption({ label: '#123 デモ用のサンプルデータを用意する' });
    const lane = page.getByRole('region', { name: '#123 デモ用のサンプルデータを用意する' });
    await expect(lane.getByRole('button', { name: '#134 ログイン失敗時のエラー画面' })).toBeVisible();
    await drawer.getByRole('combobox', { name: 'スプリント' }).selectOption({ label: '未設定' });
    await expect(page.getByRole('main').getByRole('button', { name: '#134 ログイン失敗時のエラー画面' })).toHaveCount(0);
  });
});
