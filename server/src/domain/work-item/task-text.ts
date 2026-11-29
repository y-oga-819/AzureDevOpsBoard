/** タイトルの上限。DevOps の作業項目のタイトルの上限に合わせる(計画 task-text-autosave の D1) */
export const TITLE_MAX_LENGTH = 255;

export type TitleCheck = { kind: 'ok'; title: string } | { kind: 'empty' } | { kind: 'tooLong' };

/**
 * 入力されたタイトルを、保存できる形にする。改行はスペースに変え、前後の空白を除く。
 * 空なら empty、上限を超えたら tooLong(文字はコードポイントで数える)
 */
export function titleOf(input: string): TitleCheck {
  const title = input.replace(/\r\n|[\r\n]/gu, ' ').trim();
  if (title === '') return { kind: 'empty' };
  if (Array.from(title).length > TITLE_MAX_LENGTH) return { kind: 'tooLong' };
  return { kind: 'ok', title };
}

/** メモの上限。要求が大きくなりすぎないように決めた仮の値(計画 task-text-autosave の D1。DevOps の上限は未確認) */
export const MEMO_MAX_LENGTH = 32000;

export type MemoCheck = { kind: 'ok'; memo: string } | { kind: 'tooLong' };

/** メモは書いたとおりに残す(前後の空白も改行も)。上限を超えたら tooLong */
export function memoOf(input: string): MemoCheck {
  return Array.from(input).length > MEMO_MAX_LENGTH ? { kind: 'tooLong' } : { kind: 'ok', memo: input };
}
