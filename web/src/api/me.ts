import { ApiFailure, failureOf } from './connection';

/** ヘッダーの自分(GET /api/me)。DevOps の利用者の ID は返らず、表示名だけ(計画 header-me の D3) */
export type Me = { kind: 'found'; displayName: string } | { kind: 'notConfigured' };

export async function fetchMe(): Promise<Me> {
  let response: Response;
  try {
    response = await fetch('/api/me', { credentials: 'same-origin' });
  } catch {
    throw new ApiFailure({ kind: 'failed' });
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiFailure(failureOf(response.status, body));
  return body as Me;
}

/**
 * アバターに出す頭文字(計画 header-me の D5)。表示のための整形なので画面に置く。
 * 空白で区切った 2 語以上なら最初の 2 語の先頭の文字、1 語なら先頭の 2 文字。大文字・小文字は変えない。
 */
export function initials(displayName: string): string {
  const words = displayName
    .trim()
    .split(/\s+/u)
    .filter((w) => w !== '');
  const first = (word: string) => Array.from(word)[0] ?? '';
  if (words.length >= 2) return words.slice(0, 2).map(first).join('');
  return Array.from(words[0] ?? '')
    .slice(0, 2)
    .join('');
}
