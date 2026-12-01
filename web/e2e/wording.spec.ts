import { expect, test, type Page } from '@playwright/test';

/** 画面に見えている文字と、読み上げに使う名前(aria-label、title、placeholder)を集める */
const 画面の文言 = (page: Page) =>
  page.evaluate(() => {
    const attrs = Array.from(document.querySelectorAll('[aria-label], [title], [placeholder]')).flatMap((el) =>
      ['aria-label', 'title', 'placeholder'].map((name) => el.getAttribute(name) ?? ''),
    );
    return [document.body.innerText, ...attrs].join('\n');
  });

const PBIを含む行 = async (page: Page) => (await 画面の文言(page)).split('\n').filter((line) => line.includes('PBI'));

test.describe('画面の文言', () => {
  test('E2E-WORDING-1 スプリント画面、タスク詳細、バックログ画面の計画と詳細、線表のどこにも「PBI」と出さず、「ストーリー」と出す', async ({
    page,
  }) => {
    // why: 本番の DevOps は Agile で、要求のレベルの作業項目は User Story と呼ぶ。画面だけ「PBI」と出すと、DevOps と呼び名が食い違って利用者が迷うため(#100)
    await page.goto('/');
    const menu = page.getByRole('navigation', { name: 'メインメニュー' });

    await expect(page.getByRole('region', { name: 'チームタスク(ストーリーなし)' })).toBeVisible();
    const sprintKanban = await PBIを含む行(page);
    await page.getByRole('button', { name: 'リスト' }).click();
    await expect(page.getByRole('button', { name: '＋ チームタスクを追加' })).toBeVisible();
    const sprintList = await PBIを含む行(page);
    await page.getByRole('button', { name: '#131 IdPの設定値を環境変数に移す' }).click();
    await expect(page.getByRole('complementary', { name: 'タスク詳細' }).getByText('親ストーリー')).toBeVisible();
    const taskDetail = await PBIを含む行(page);

    await menu.getByRole('link', { name: 'バックログ' }).click();
    await expect(page.getByRole('list', { name: 'ストーリーの一覧' })).toBeVisible();
    const row = page.getByRole('listitem', { name: '#122 案件一覧を表示できる' });
    await row.getByRole('button', { name: 'タスクを表示' }).click();
    await expect(row.getByRole('list', { name: '#122 のタスク' })).toBeVisible();
    const backlogPlan = await PBIを含む行(page);
    await row.getByRole('button', { name: '案件一覧を表示できる' }).click();
    await expect(page.getByText('ストーリー #122 ・ 優先順 2')).toBeVisible();
    const backlogDetail = await PBIを含む行(page);

    await menu.getByRole('link', { name: '線表' }).click();
    await page.getByRole('button', { name: 'ストーリーをすべて開く' }).click();
    await expect(page.getByRole('list', { name: '#111 のストーリー' })).toBeVisible();
    const timeline = await PBIを含む行(page);

    expect({ sprintKanban, sprintList, taskDetail, backlogPlan, backlogDetail, timeline }).toEqual({
      sprintKanban: [],
      sprintList: [],
      taskDetail: [],
      backlogPlan: [],
      backlogDetail: [],
      timeline: [],
    });
  });
});
