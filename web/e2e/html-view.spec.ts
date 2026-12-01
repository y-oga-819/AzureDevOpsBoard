import { expect, test } from '@playwright/test';

test.describe('説明・メモの HTML を書式付きで安全に表示する', () => {
  test('E2E-HTML-VIEW-1 説明に書いたスクリプトや画像のイベントは、書式付きで表示しても動かない', async ({ page }) => {
    // why: 他の人や AI が DevOps に書いた HTML で、アプリの画面のスクリプトが動かないことを、本物のブラウザと Content-Security-Policy の下で確かめるため(ADR-0023)。
    // 全部の spec が同じモック版サーバーを使うので、このテストで作った PBI だけを書き換えて取り下げる
    await page.goto('/backlog');
    await page.getByRole('button', { name: '＋ ストーリーを追加' }).click();
    const pane = page.getByRole('tabpanel', { name: '詳細' });
    const input = pane.getByRole('textbox', { name: '新しいストーリーのタイトル' });
    await input.fill('E2E で HTML を書いた PBI');
    await input.press('Enter');
    await expect(pane.getByRole('textbox', { name: 'タイトル' })).toHaveValue('E2E で HTML を書いた PBI');

    await pane
      .getByRole('textbox', { name: '説明(なぜ・誰のため)' })
      .fill(
        '<b>太字</b><img src="x" onerror="window.__xss = 1"><script>window.__xss = 2</script><a href="javascript:window.__xss = 3">押す</a>',
      );
    await pane.getByRole('button', { name: '説明を表示' }).click();
    await expect(pane.getByText(/保存済み/)).toBeVisible();
    const view = pane.getByRole('region', { name: '説明(なぜ・誰のため)' });
    await view.getByText('押す').click();
    expect({
      中身: await view.innerHTML(),
      動いた: await page.evaluate(() => (window as unknown as { __xss?: number }).__xss ?? null),
    }).toEqual({ 中身: '<b>太字</b>(画像)押す', 動いた: null });

    await pane.getByRole('button', { name: '取り下げる' }).click();
    await pane.getByRole('group', { name: '取り下げの確認' }).getByRole('button', { name: '取り下げる' }).click();
    await expect(pane.getByText(/を取り下げました$/)).toBeVisible();
  });

  test('E2E-HTML-VIEW-2 DevOps の画面で書いた形の説明は書式付きで開き、リンクは新しいタブで開く', async ({ page }) => {
    // why: DevOps の画面で書いた説明を、リファインメントでタグの間から拾わずに読めるようにするため。Content-Security-Policy の下でも画面が動くことも確かめる
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.goto('/backlog');
    const name = '#124 案件の詳細画面';
    await page.getByRole('listitem', { name }).getByRole('button', { name }).click();
    const pane = page.getByRole('tabpanel', { name: '詳細' });
    const view = pane.getByRole('region', { name: '説明(なぜ・誰のため)' });
    await expect(view.locator('b')).toHaveText('詳細');
    const link = view.getByRole('link', { name: 'Azure Boards のドキュメント' });
    expect({
      行き先: await link.getAttribute('href'),
      開き方: await link.getAttribute('target'),
      完了条件: await pane.getByRole('region', { name: '完了条件' }).getByRole('listitem').allTextContents(),
      エラー: errors,
    }).toEqual({
      行き先: 'https://learn.microsoft.com/azure/devops/boards/',
      開き方: '_blank',
      完了条件: ['案件名・顧客・担当が出る', '編集履歴が新しい順に出る'],
      エラー: [],
    });
  });

  test('E2E-HTML-VIEW-3 画面にあとから足したスクリプトは、Content-Security-Policy で動かない', async ({ page }) => {
    // why: 作り直しに抜けがあってページの中にスクリプトが入っても動かないこと(二重の守り)を、本物のブラウザで確かめるため(ADR-0023)
    await page.goto('/backlog');
    await page.getByRole('list', { name: 'ストーリーの一覧' }).waitFor();
    const 結果 = await page.evaluate(
      () =>
        new Promise<{ 動いた: number | null; 止めた: string[] }>((resolve) => {
          const 止めた: string[] = [];
          document.addEventListener('securitypolicyviolation', (e) => 止めた.push(e.effectiveDirective));
          const script = document.createElement('script');
          script.textContent = 'window.__xss = 1';
          document.body.appendChild(script);
          setTimeout(() => resolve({ 動いた: (window as unknown as { __xss?: number }).__xss ?? null, 止めた }), 200);
        }),
    );
    expect(結果).toEqual({ 動いた: null, 止めた: ['script-src-elem'] });
  });

  test('E2E-HTML-VIEW-4 アプリの画面は Content-Security-Policy に止められない', async ({ page }) => {
    // why: Content-Security-Policy でアプリ自身のスクリプトやスタイルが止まると、画面は静かに壊れるだけで気づきにくいため。主な画面を開いて、止められたものが無いことを確かめる
    await page.addInitScript(() => {
      (window as unknown as { __violations: string[] }).__violations = [];
      document.addEventListener('securitypolicyviolation', (e) =>
        (window as unknown as { __violations: string[] }).__violations.push(`${e.effectiveDirective} ${e.blockedURI}`),
      );
    });
    const 止めた: string[] = [];
    for (const path of ['/', '/backlog', '/timeline', '/connect']) {
      await page.goto(path);
      await page.getByRole('banner').waitFor();
      await page.waitForLoadState('networkidle');
      止めた.push(...(await page.evaluate(() => (window as unknown as { __violations: string[] }).__violations)));
    }
    expect(止めた).toEqual([]);
  });
});
