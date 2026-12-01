import { createElement, Fragment, type ReactNode } from 'react';

/**
 * 説明・完了条件・メモ(DevOps の HTML の項目)を、書式付きで出す部品(ADR-0023、計画 html-field-view)。
 *
 * HTML の文字列は画面に入れない。ブラウザの DOMParser で読むだけの文書にし(スクリプトは動かず、画像も読み込まない)、
 * 許可の表にあるタグの名前(定数)と、検査したリンクの行き先だけを React に渡して要素を作り直す。
 * 表に無いものは画面に出ないので、表の誤りがスクリプトの実行につながらない。
 */

const XHTML = 'http://www.w3.org/1999/xhtml';

/** 同じタグで作る書式と表のタグ。値は React に渡す名前(入力の文字ではなく、この表の定数を渡す) */
const FORMAT_TAGS: Record<string, string> = Object.fromEntries(
  [
    'div',
    'p',
    'br',
    'b',
    'strong',
    'i',
    'em',
    'u',
    's',
    'strike',
    'del',
    'ins',
    'sub',
    'sup',
    'code',
    'pre',
    'blockquote',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'hr',
    'ul',
    'ol',
    'li',
    'table',
    'caption',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
  ].map((t) => [t, t]),
);
/** 中に文字を置けない表のタグ。空白だけの文字を捨てる(React の警告を避ける) */
const TABLE_PARTS = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr']);
/** 中身ごと捨てるタグ。スクリプトや外の読み込み、入力の部品、中身を生の文字として持つタグ */
const DROP_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'template',
  'noscript',
  'noembed',
  'noframes',
  'xmp',
  'plaintext',
  'form',
  'input',
  'button',
  'select',
  'option',
  'textarea',
  'head',
  'title',
  'link',
  'meta',
  'base',
  'audio',
  'video',
  'source',
  'track',
  'canvas',
  'dialog',
]);
const LINK_PROTOCOLS = new Set(['https:', 'mailto:']);
const IMAGE_PROTOCOLS = new Set(['https:']);

/** 新しいタブで開く。前のページを操作させず、どこから来たかも送らない */
const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' } as const;

/**
 * 行き先が許可した種類なら、ブラウザが読んだ形の URL を返す。基準の URL を渡さないので、相対(`//host` を含む)は読めずに捨てる。
 * 空白・制御文字・大文字・文字参照で種類を偽っても、URL として読んだ結果の種類で判定する
 */
function safeUrl(raw: string | null, protocols: Set<string>): string | null {
  if (raw === null) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  return protocols.has(url.protocol) ? url.href : null;
}

function parse(html: string): HTMLElement {
  return new DOMParser().parseFromString(html, 'text/html').body;
}

const isHtmlElement = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE && (node as Element).namespaceURI === XHTML;

function renderChildren(parent: Node, inLink: boolean): ReactNode[] {
  const dropBlank = parent.nodeType === Node.ELEMENT_NODE && TABLE_PARTS.has((parent as Element).localName);
  const out: ReactNode[] = [];
  parent.childNodes.forEach((child, index) => {
    const node = renderNode(child, inLink, dropBlank, index);
    if (node !== null) out.push(node);
  });
  return out;
}

function renderNode(node: Node, inLink: boolean, dropBlank: boolean, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    return dropBlank && text.trim() === '' ? null : text;
  }
  // 注釈や、SVG・MathML の名前空間の要素は、中身ごと捨てる(同じ名前の HTML のタグとして作らないため)
  if (!isHtmlElement(node)) return null;
  const name = node.localName;
  if (DROP_TAGS.has(name)) return null;
  if (name === 'img') {
    const src = safeUrl(node.getAttribute('src'), IMAGE_PROTOCOLS);
    // リンクの中ではリンクを作らない(リンクの中のリンクは、どちらが開くか決まらないため)
    return src === null || inLink ? '(画像)' : createElement('a', { key, href: src, ...NEW_TAB }, '画像');
  }
  if (name === 'a') {
    const href = inLink ? null : safeUrl(node.getAttribute('href'), LINK_PROTOCOLS);
    const children = renderChildren(node, inLink || href !== null);
    return href === null ? createElement(Fragment, { key }, ...children) : createElement('a', { key, href, ...NEW_TAB }, ...children);
  }
  const tag = FORMAT_TAGS[name];
  const children = renderChildren(node, inLink);
  // 知らないタグは外して中身を出す
  if (tag === undefined) return createElement(Fragment, { key }, ...children);
  return children.length === 0 ? createElement(tag, { key }) : createElement(tag, { key }, ...children);
}

/** 説明・メモの HTML を、許可したタグとリンクだけで作り直して出す */
export function HtmlView({ html }: { html: string }) {
  return <>{renderChildren(parse(html), false)}</>;
}

/**
 * 値が書式付きで出すタグを含むか。開いたときに、書式付きで出すか入力欄で出すかを決めるのに使う。
 * 出せるタグがあり、文字か画像があるときだけ含むとする(中身の無いタグや、捨てるタグだけなら入力欄で開く)
 */
export function hasMarkup(html: string): boolean {
  if (!html.includes('<')) return false;
  const body = parse(html);
  let shown = false;
  let content = false;
  const walk = (node: Node) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        if ((child.textContent ?? '').trim() !== '') content = true;
        return;
      }
      if (!isHtmlElement(child) || DROP_TAGS.has(child.localName)) return;
      if (child.localName === 'img') {
        shown = true;
        content = true;
        return;
      }
      if (child.localName === 'a' || FORMAT_TAGS[child.localName] !== undefined) shown = true;
      walk(child);
    });
  };
  walk(body);
  return shown && content;
}
