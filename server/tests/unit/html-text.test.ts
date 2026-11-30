import { describe, expect, it } from 'vitest';
import { htmlToText, textToHtml } from '../../src/ports/ado/html-text.js';

/**
 * DevOps の HTML の項目(説明・完了条件・メモ)と、アプリの文字の変換(ADR-0018、計画 devops-work-item-save)。
 */
describe('DevOps の HTML の項目を、文字にして読む', () => {
  it.each([
    {
      id: 'HTML-TEXT-1 知っているタグの無い値は、改行を LF にそろえて、そのまま文字として読む',
      html: '1行目\r\n2行目 & <なし> List<T> a<b &amp;',
      文字: '1行目\n2行目 & <なし> List<T> a<b &amp;',
    },
    {
      id: 'HTML-TEXT-2 div と p と br は改行に、空の div は空の行にし、行末の br と入れ子の div で空の行を増やさない',
      html: '<div>1行目</div><div><br></div><div>3行目<br>4行目</div><p>5行目</p><div>6行目<br></div><div><div>7行目</div></div>',
      文字: '1行目\n\n3行目\n4行目\n5行目\n6行目\n7行目',
    },
    {
      id: 'HTML-TEXT-3 リストは「- 」の行に、リンクは文字と URL に、表のセルは空白で区切って読み、script・style・コメントは中身ごと除き、ほかのタグは除く',
      html:
        '<div><b>手順</b></div><ul><li>画面を開く</li><li><a href="https://example.com/a?x=1&amp;y=2">手順書</a></li></ul>' +
        '<ol><li>番号</li></ol><img src="x.png"><table><tr><td>A</td><td>B</td></tr></table>' +
        '<script>alert(1)</script><style>p{}</style><!-- メモ --><div><span style="color:red">終わり</span></div>',
      文字: '手順\n- 画面を開く\n- 手順書 (https://example.com/a?x=1&y=2)\n- 番号\nA B\n終わり',
    },
    {
      id: 'HTML-TEXT-4 文字参照は元の文字に戻し、HTML の中の改行と続く空白は 1 つの空白にし、nbsp は普通の空白にする',
      html: '<div>A &amp; B &lt;C&gt; &quot;D&quot; &#39;E&#39; &#x41;&#66;</div>\n<div>  続く   空白\tと&nbsp;&nbsp;nbsp  </div>',
      文字: 'A & B <C> "D" \'E\' AB\n続く 空白 と  nbsp',
    },
  ])('$id', ({ html, 文字 }) => {
    // why: アプリの画面は文字の入力欄なので、DevOps の HTML のタグを見せずに、行と文字だけを渡すため(ADR-0018)
    expect(htmlToText(html)).toBe(文字);
  });
});

describe('アプリの文字を、DevOps の HTML の項目にして書く', () => {
  it('HTML-TEXT-5 文字を書くときは、特殊な文字を文字参照にし、1 行ずつ div で囲み、空の文字は空にする', () => {
    // why: アプリで書いた改行を DevOps の画面でも改行として見せ、利用者の入力を HTML として解釈させないため(ADR-0018)
    expect({
      複数行: textToHtml('A & <b>\n\n"C"'),
      空: textToHtml(''),
    }).toEqual({
      複数行: '<div>A &amp; &lt;b&gt;</div><div><br></div><div>&quot;C&quot;</div>',
      空: '',
    });
  });

  it.each([
    {
      id: 'HTML-TEXT-6 書いた HTML を読むと、改行・空行・行頭と続く空白・タブ・特殊な文字を含めて元の文字に戻る',
      文字: '1行目\n\n  字下げ  と  空白 \n<div> & &amp; "\'\n- リスト\t タブ\n',
    },
  ])('$id', ({ 文字 }) => {
    // why: アプリで書いて保存した値を読み直したとき、3 者比較で自分の値と同じに見えないと、自分の保存を競合と取り違えるため(計画 devops-work-item-save の D2)
    expect(htmlToText(textToHtml(文字))).toBe(文字);
  });
});
