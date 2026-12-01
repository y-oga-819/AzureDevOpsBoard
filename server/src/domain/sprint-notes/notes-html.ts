/**
 * メモ用のタスクの説明欄(HTML)と文字の変換(ADR-0024、計画 sprint-notes の D2、D3)。
 * 依存を足さず、タグ・文字・コメントに分けるだけの小さな字句の分け方で読む。見出しの区切りと箇条書きの入れ子を数えるのに足りる。
 */

export type HtmlToken =
  | { kind: 'open'; name: string; start: number; end: number }
  | { kind: 'close'; name: string; start: number; end: number }
  | { kind: 'text'; start: number; end: number }
  /** コメント、<!DOCTYPE> など */
  | { kind: 'other'; start: number; end: number };

const TAG = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>|<!--[\s\S]*?(?:-->|$)|<![^>]*>/g;

/** HTML をタグ・文字・コメントに分ける。閉じていない「<」は文字として扱う */
export function tokenize(html: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  let at = 0;
  for (const match of html.matchAll(TAG)) {
    const start = match.index;
    const end = start + match[0].length;
    if (start > at) tokens.push({ kind: 'text', start: at, end: start });
    const name = match[1]?.toLowerCase();
    if (name === undefined) tokens.push({ kind: 'other', start, end });
    else tokens.push({ kind: match[0].startsWith('</') ? 'close' : 'open', name, start, end });
    at = end;
  }
  if (at < html.length) tokens.push({ kind: 'text', start: at, end: html.length });
  return tokens;
}

/** まとまり(前後で行が分かれる)の要素 */
const BLOCK = new Set([
  'p',
  'div',
  'li',
  'ul',
  'ol',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'pre',
  'table',
  'tr',
  'section',
  'article',
]);

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/** 文字参照を文字に戻す。知らない名前はそのまま残す */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+|#39);/g, (whole, ref: string) => {
    if (ref.startsWith('#x') || ref.startsWith('#X')) return codePoint(parseInt(ref.slice(2), 16)) ?? whole;
    if (ref.startsWith('#')) return codePoint(parseInt(ref.slice(1), 10)) ?? whole;
    return NAMED[ref.toLowerCase()] ?? whole;
  });
}

function codePoint(n: number): string | null {
  if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return null;
  const c = String.fromCodePoint(n);
  return c === ' ' ? ' ' : c;
}

/**
 * HTML を文字に戻す。`<br>` とまとまりの区切りを改行にし、ほかのタグとコメントを除き、文字参照を戻す。
 * 空の行は残し、前後の空白と空の行を除く(`<div><br></div>` の空の行が 2 行にならないよう、まとまりの区切りは行の途中のときだけ改行にする)
 */
export function textOf(html: string): string {
  let out = '';
  const newline = () => {
    if (out !== '' && !out.endsWith('\n')) out += '\n';
  };
  for (const token of tokenize(html)) {
    if (token.kind === 'text') {
      // HTML の中の改行と連続する空白は、表示では 1 つの空白になる
      const text = html.slice(token.start, token.end).replace(/[\r\n\t ]+/g, ' ');
      // 行の頭の空白は表示されない(まとまりの間の改行だけの文字で、空の行を作らない)
      out += decodeEntities(out === '' || out.endsWith('\n') ? text.trimStart() : text);
    } else if (token.kind === 'open' && token.name === 'br') {
      out += '\n';
    } else if ((token.kind === 'open' || token.kind === 'close') && BLOCK.has(token.name)) {
      newline();
    }
  }
  return out
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim();
}

/** 1 行の文字にする(項目の文字。改行と続く空白を 1 つの空白にする) */
export function lineOf(html: string): string {
  return textOf(html).replace(/\s+/g, ' ').trim();
}

/** 利用者の文字を HTML の文字にする(説明欄に HTML として入らないように) */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 複数行の文字を、1 行を `<div>` 1 つにした HTML にする。空の行は `<div><br></div>`。空の文字は '' */
export function htmlOfText(text: string): string {
  if (text === '') return '';
  return text
    .split(/\r?\n/)
    .map((line) => (line === '' ? '<div><br></div>' : `<div>${escapeHtml(line)}</div>`))
    .join('');
}

/** 見出しで分けた部分。heading は見出しのタグ全体の HTML、name はその文字 */
export interface HeadingPart {
  heading: string;
  name: string;
  body: string;
}

/**
 * 指定した見出し(h2 か h3)で分ける。preamble は最初の見出しの前。join すると元の HTML に戻る。
 * 見出しの入れ子の深さは数えない(DevOps の説明欄の見出しは並べて書かれる。推測)
 */
export function splitByHeading(html: string, level: 'h2' | 'h3'): { preamble: string; parts: HeadingPart[] } {
  const pattern = new RegExp(`<${level}\\b[^>]*>([\\s\\S]*?)</${level}\\s*>`, 'gi');
  const matches = [...html.matchAll(pattern)];
  if (matches.length === 0) return { preamble: html, parts: [] };
  const first = matches[0]?.index ?? 0;
  const parts = matches.map((match, i) => {
    const end = match.index + match[0].length;
    const next = matches[i + 1]?.index ?? html.length;
    return { heading: match[0], name: lineOf(match[1] ?? ''), body: html.slice(end, next) };
  });
  return { preamble: html.slice(0, first), parts };
}

export function joinHeadingParts(preamble: string, parts: readonly HeadingPart[]): string {
  return preamble + parts.map((p) => p.heading + p.body).join('');
}

/** 節の中の、一番外側の箇条書き(ul / ol)の場所と、その項目(一番外側の li の中身の HTML) */
export interface ListSpan {
  start: number;
  end: number;
  items: string[];
}

export function topLevelLists(html: string): ListSpan[] {
  const lists: ListSpan[] = [];
  let depth = 0;
  let current: ListSpan | null = null;
  let itemStart: number | null = null;
  let itemDepth = 0;
  const closeItem = (at: number) => {
    if (current !== null && itemStart !== null) current.items.push(html.slice(itemStart, at));
    itemStart = null;
  };
  for (const token of tokenize(html)) {
    if (token.kind === 'open' && (token.name === 'ul' || token.name === 'ol')) {
      if (depth === 0) current = { start: token.start, end: html.length, items: [] };
      depth++;
    } else if (token.kind === 'close' && (token.name === 'ul' || token.name === 'ol') && depth > 0) {
      depth--;
      if (depth === 0 && current !== null) {
        closeItem(token.start);
        current.end = token.end;
        lists.push(current);
        current = null;
      }
    } else if (token.kind === 'open' && token.name === 'li' && depth === 1) {
      // 閉じていない前の項目は、次の項目の前で終わる
      closeItem(token.start);
      itemStart = token.end;
      itemDepth = depth;
    } else if (token.kind === 'close' && token.name === 'li' && depth === itemDepth && itemStart !== null) {
      closeItem(token.start);
    }
  }
  if (current !== null) {
    closeItem(html.length);
    lists.push(current);
  }
  return lists;
}
