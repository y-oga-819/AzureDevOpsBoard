import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HtmlView, hasMarkup } from '../../src/pages/HtmlView';

/** 表示の部品が作った要素を、HTML の文字に直して返す(比べやすくするため) */
const 描く = (html: string) => render(<HtmlView html={html} />).container.innerHTML;

describe('説明・メモの HTML は、許可したタグと属性だけで作り直して出す', () => {
  it.each([
    {
      id: 'HTML-VIEW-1 書式のタグは同じタグで出し、属性は捨てる',
      HTML: '<div class="x" style="color:red"><b>太字</b>と<strong>強調</strong>と<i>斜体</i>と<em>強調</em><br></div><p><u>下線</u><s>取消</s><strike>取消</strike><del>削除</del><ins>挿入</ins><sub>下</sub><sup>上</sup></p><h1>見出し1</h1><h2 id="h">見出し2</h2><h3>見出し3</h3><h4>見出し4</h4><h5>見出し5</h5><h6>見出し6</h6><ul><li>一</li></ul><ol><li>二</li></ol><blockquote>引用</blockquote><pre><code>code</code></pre><hr>',
      期待: '<div><b>太字</b>と<strong>強調</strong>と<i>斜体</i>と<em>強調</em><br></div><p><u>下線</u><s>取消</s><strike>取消</strike><del>削除</del><ins>挿入</ins><sub>下</sub><sup>上</sup></p><h1>見出し1</h1><h2>見出し2</h2><h3>見出し3</h3><h4>見出し4</h4><h5>見出し5</h5><h6>見出し6</h6><ul><li>一</li></ul><ol><li>二</li></ol><blockquote>引用</blockquote><pre><code>code</code></pre><hr>',
    },
    {
      id: 'HTML-VIEW-2 表は行と列のまま出し、表の中の空白だけの文字は捨てる',
      HTML: '<table border="1">\n<caption>表</caption>\n<thead>\n<tr><th>項目</th></tr></thead>\n<tr>\n<td colspan="2">値</td>\n</tr>\n<tfoot><tr><td>計</td></tr></tfoot></table>',
      期待: '<table><caption>表</caption><thead><tr><th>項目</th></tr></thead><tbody><tr><td>値</td></tr></tbody><tfoot><tr><td>計</td></tr></tfoot></table>',
    },
    {
      id: 'HTML-VIEW-3 https と mailto のリンクは、新しいタブで開くリンクにする',
      HTML: '<a href="https://dev.azure.com/org/_workitems/edit/1" title="t" target="_self" rel="opener">DevOps</a> と <a href="mailto:dev1@example.com">メール</a> と <a href=" HTTPS://Example.com/a b">大文字</a>',
      期待: '<a href="https://dev.azure.com/org/_workitems/edit/1" target="_blank" rel="noopener noreferrer">DevOps</a> と <a href="mailto:dev1@example.com" target="_blank" rel="noopener noreferrer">メール</a> と <a href="https://example.com/a%20b" target="_blank" rel="noopener noreferrer">大文字</a>',
    },
    {
      id: 'HTML-VIEW-4 https と mailto でない行き先のリンクは、リンクにせず文字だけ出す',
      HTML: '<a href="javascript:alert(1)">一</a><a href=" JaVaScRiPt:alert(1)">二</a><a href="java&#x09;script:alert(1)">三</a><a href="http://example.com">四</a><a href="/relative">五</a><a href="data:text/html,x">六</a><a>七</a><a href="//example.com">八</a><a href="&#106;avascript:alert(1)">九</a>',
      期待: '一二三四五六七八九',
    },
    {
      id: 'HTML-VIEW-5 script・style・iframe・svg などは中身ごと出さない',
      HTML: '前<script>alert(1)</script><style>p{color:red}</style><iframe src="https://example.com">枠</iframe><svg><a href="https://example.com"><text>図</text></a><style>a{}</style></svg><math><mi>x</mi></math><template><b>型</b></template><noscript><b>無</b></noscript><object>物</object><form><input value="入"><button>押</button><textarea>文</textarea><select><option>選</option></select></form><xmp>生</xmp><noembed>生</noembed><noframes>生</noframes><title>題</title><embed src="https://example.com">後<!-- 注釈 -->',
      期待: '前後',
    },
    {
      id: 'HTML-VIEW-6 イベントの属性・style・class は捨てる',
      HTML: '<p onclick="alert(1)" onmouseover="alert(2)" style="color:red" class="c" id="i" name="n">文</p>',
      期待: '<p>文</p>',
    },
    {
      id: 'HTML-VIEW-7 https の画像は「画像」のリンクにし、それ以外の画像は「(画像)」の文字にする',
      HTML: '<img src="https://dev.azure.com/org/_apis/wit/attachments/1" onerror="alert(1)" alt="図"><img src="data:image/png;base64,AAAA"><img src="http://example.com/a.png"><img>',
      期待: '<a href="https://dev.azure.com/org/_apis/wit/attachments/1" target="_blank" rel="noopener noreferrer">画像</a>(画像)(画像)(画像)',
    },
    {
      id: 'HTML-VIEW-8 知らないタグは外して中身を出す',
      HTML: '<span style="x">一<font color="red">二</font></span><section>三<b>四</b></section>',
      期待: '一二三<b>四</b>',
    },
    {
      id: 'HTML-VIEW-10 リンクの中の画像は、リンクにせず「(画像)」の文字にする',
      HTML: '<a href="https://example.com/1">外<img src="https://example.com/a.png"><b>太</b></a>',
      期待: '<a href="https://example.com/1" target="_blank" rel="noopener noreferrer">外(画像)<b>太</b></a>',
    },
    {
      id: 'HTML-VIEW-9 エスケープしたタグの文字は文字のまま出す',
      HTML: '&lt;script&gt;alert(1)&lt;/script&gt; &amp; 1 &lt; 2',
      期待: '&lt;script&gt;alert(1)&lt;/script&gt; &amp; 1 &lt; 2',
    },
  ])('$id', ({ HTML, 期待 }) => {
    // why: 説明・メモは他の人や AI が DevOps に書いた値なので、アプリの画面でスクリプトが動くと、サーバー経由で利用者の権限を使えてしまう(ADR-0022)。
    // HTML の文字列を画面に入れず、許可したタグとリンクの行き先だけで作るので、一覧に無いものは画面に出ない
    expect(描く(HTML)).toBe(期待);
  });
});

describe('値がタグを含むかで、開いたときに書式付きで出すかを決める', () => {
  it('HTML-KIND-1 出せるタグがあり、文字か画像があればタグを含む', () => {
    // why: DevOps の画面で書いた説明はタグを持つので、書式付きで読めるようにするため
    expect(['<div>一行目</div>', '一行目<br>二行目', '<b>太字</b>だけ', '<img src="https://example.com/a.png">'].map(hasMarkup)).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  it('HTML-KIND-2 空・タグの無い文字・文字参照だけ・不等号を含む文字・注釈だけ・中身の無いタグ・出さないタグだけはタグを含まない', () => {
    // why: タグの無い文字は書式付きにしても見た目が変わらず、改行が 1 行につながってかえって読みにくいので、今までどおり入力欄で開くため
    expect(
      ['', '一行目\n二行目', '&amp; だけ', '1 < 2 と 3 > 2', '<!-- 注釈 -->', '<span></span>', '<script>alert(1)</script>'].map(hasMarkup),
    ).toEqual([false, false, false, false, false, false, false]);
  });
});
