import { describe, expect, it } from 'vitest';
import { htmlOfText, textOf } from '../../src/domain/sprint-notes/notes-html.js';
import {
  agendaOf,
  applyItemChanges,
  goalOf,
  itemTextOf,
  minutesDays,
  minutesOf,
  nextActionsOf,
  sprintNotes,
  withGoal,
  withMinutes,
} from '../../src/domain/sprint-notes/sprint-notes.js';

/** アプリが書く形の説明欄 */
const 説明欄 = [
  '<div>このタスクはアプリが使います</div>',
  '<h2>ゴール</h2><div>決済のデモを見せる</div>',
  '<h2>朝会アジェンダ</h2><ul><li>リリース日の確認</li><li>レビュー待ちの PR</li></ul>',
  '<h2>NextAction</h2><ul><li>[ ] レビューは午前中に</li><li>[x] 朝会を 15 分で終える</li></ul>',
  '<h2>議事録</h2><h3>2026-12-01</h3><div>1 行目</div><div><br></div><div>3 行目</div><h3>2026-12-02</h3><div>2 日目</div>',
  '<h2>チームの約束</h2><p>人が書いた<b>大事な</b>文章</p>',
].join('');

describe('メモ用のタスクの説明欄を読む', () => {
  it('SPRINT-NOTES-1 説明欄を見出しで節に分けて読み、見出しの属性や内側のタグがあっても読める', () => {
    // why: DevOps の画面で人が直すと、見出しに style や span が付くことがあっても、同じ節として読むため(計画 sprint-notes の D1)
    const 人が直した = '<h2 style="color:red"><span>ゴール</span> </h2><p>直した&amp;ゴール</p><h2>朝会アジェンダ</h2><ul><li>a</li></ul>';
    expect({
      ゴール: goalOf(説明欄),
      議題: agendaOf(説明欄),
      NextAction: nextActionsOf(説明欄),
      人が直したゴール: goalOf(人が直した),
      人が直した議題: agendaOf(人が直した),
      節が無い: { ゴール: goalOf(''), 議題: agendaOf('<p>だけ</p>'), NextAction: nextActionsOf('') },
    }).toEqual({
      ゴール: '決済のデモを見せる',
      議題: ['リリース日の確認', 'レビュー待ちの PR'],
      NextAction: [
        { text: 'レビューは午前中に', done: false },
        { text: '朝会を 15 分で終える', done: true },
      ],
      人が直したゴール: '直した&ゴール',
      人が直した議題: ['a'],
      節が無い: { ゴール: '', 議題: null, NextAction: [] },
    });
  });

  it('SPRINT-NOTES-2 文字参照・改行・まとまりの区切りを文字に戻し、書くときは 1 行ずつ文字参照にして書く', () => {
    // why: 説明欄は HTML なので、利用者の文字を HTML として入れず、DevOps の入力欄と同じ 1 行 1 つの div で書き、読み戻すと同じ文字になるため(計画の D3)
    const 書いた = htmlOfText('<b>太字?</b> & "引用"\n\n3 行目');
    expect({
      書いた,
      読み戻した: textOf(書いた),
      いろいろな形: textOf('<p>一&nbsp;行目<br>二行目</p>\n<div>三&#x884C;目</div><ul><li>項目</li></ul>末尾&#39;s<!-- コメント -->'),
      空: htmlOfText(''),
    }).toEqual({
      書いた: '<div>&lt;b&gt;太字?&lt;/b&gt; &amp; &quot;引用&quot;</div><div><br></div><div>3 行目</div>',
      読み戻した: '<b>太字?</b> & "引用"\n\n3 行目',
      いろいろな形: "一 行目\n二行目\n三行目\n項目\n末尾's",
      空: '',
    });
  });

  it('SPRINT-NOTES-3 議題と NextAction は箇条書きの項目を 1 行の文字で読み、チェックの印の無い項目は付いていないとして読む', () => {
    // why: DevOps で人が書式を付けたり、入れ子や番号付きの箇条書きにしたりしても、項目として読めるようにするため(計画の D3)
    const html =
      '<h2>朝会アジェンダ</h2><p>前置き</p><ol><li><b>太字</b>の\n議題<ul><li>入れ子</li></ul></li><li></li></ol><ul><li>2 つ目の箇条書き</li></ul>' +
      '<h2>NextAction</h2><ul><li>印なし</li><li>[X] 大文字の印</li></ul>';
    expect({ 議題: agendaOf(html), NextAction: nextActionsOf(html) }).toEqual({
      議題: ['太字の 議題 入れ子', '2 つ目の箇条書き'],
      NextAction: [
        { text: '印なし', done: false },
        { text: '大文字の印', done: true },
      ],
    });
  });

  it('SPRINT-NOTES-8 議事録は日付ごとに読み、日付でない見出しはその前の日の終わりにし、同じ日が 2 つあれば前のものを読む', () => {
    // why: 人が議事録の中に小見出しを足しても、日付の欄が崩れないようにするため(計画の D7)
    const html =
      '<h2>議事録</h2><p>前置き</p><h3>2026-12-01</h3><div>一日目</div><h3>メモ</h3><div>別</div><h3>2026-12-01</h3><div>重複</div>';
    expect({ 決まった形: minutesOf(説明欄), 崩れた形: minutesOf(html), 節が無い: minutesOf('') }).toEqual({
      決まった形: [
        { date: '2026-12-01', text: '1 行目\n\n3 行目' },
        { date: '2026-12-02', text: '2 日目' },
      ],
      崩れた形: [{ date: '2026-12-01', text: '一日目' }],
      節が無い: [],
    });
  });
});

describe('メモ用のタスクの説明欄を書く', () => {
  it('SPRINT-NOTES-4 足す・消す・チェック・並べ替えを順に当て、箇条書きの外の文章とほかの節は変えない', () => {
    // why: 朝会で議題を足して並べ替えるとき、人が DevOps で書いた文章や、ほかの節を消さないため(ADR-0024)
    const html =
      '<p>前</p><h2>朝会アジェンダ</h2><p>人の文章</p><ul><li>a</li><li>b</li></ul><p>後ろ</p><h2>NextAction</h2><ul><li>[ ] x</li></ul><h2>他</h2><b>残す</b>';
    const 当てた = applyItemChanges(
      html,
      [
        { list: 'agenda', op: 'add', text: 'c & d' },
        { list: 'agenda', op: 'remove', text: 'a' },
        { list: 'agenda', op: 'move', text: 'c & d', before: 'b' },
        { list: 'nextActions', op: 'check', text: 'x', done: true },
        { list: 'nextActions', op: 'add', text: 'y' },
      ],
      null,
    );
    expect(当てた).toBe(
      '<p>前</p><h2>朝会アジェンダ</h2><p>人の文章</p><ul><li>c &amp; d</li><li>b</li></ul><p>後ろ</p>' +
        '<h2>NextAction</h2><ul><li>[x] x</li><li>[ ] y</li></ul><h2>他</h2><b>残す</b>',
    );
  });

  it('SPRINT-NOTES-5 対象の項目が最新に無い操作は飛ばし、同じ文字の項目が 2 つあれば前のものに当て、何も変わらなければ書き直さない', () => {
    // why: 他の人が先に消した項目への操作で失敗させず、操作が何も変えないときは DevOps に保存し直さないため(計画の D7)
    const html = '<h2>NextAction</h2><ul><li>[ ] 同じ</li><li>[ ] 同じ</li></ul>';
    expect({
      無い項目: applyItemChanges(
        html,
        [
          { list: 'nextActions', op: 'remove', text: '無い' },
          { list: 'nextActions', op: 'check', text: '無い', done: true },
          { list: 'nextActions', op: 'move', text: '無い', before: null },
        ],
        null,
      ),
      同じ文字: applyItemChanges(html, [{ list: 'nextActions', op: 'check', text: '同じ', done: true }], null),
      足して消した: applyItemChanges(
        '<h2>NextAction</h2><ul><li>[ ]   余白</li></ul>',
        [
          { list: 'nextActions', op: 'add', text: 'z' },
          { list: 'nextActions', op: 'remove', text: 'z' },
        ],
        null,
      ),
    }).toEqual({
      無い項目: html,
      同じ文字: '<h2>NextAction</h2><ul><li>[x] 同じ</li><li>[ ] 同じ</li></ul>',
      足して消した: '<h2>NextAction</h2><ul><li>[ ]   余白</li></ul>',
    });
  });

  it('SPRINT-NOTES-6 節が無ければ決まった並びの位置に足し、議題の節は引き継いだ議題を写してから当てる', () => {
    // why: 新しいスプリントで最初に議題を触ったときに、前のスプリントの議題を引き継ぎ、節の並びを DevOps で読みやすく保つため(計画の D7)
    expect({
      引き継ぎ: applyItemChanges(
        '<h2>ゴール</h2><div>g</div><h2>議事録</h2>',
        [{ list: 'agenda', op: 'add', text: '新' }],
        ['前 1', '前 2'],
      ),
      空から: applyItemChanges('', [{ list: 'nextActions', op: 'add', text: 'n' }], ['使わない']),
    }).toEqual({
      引き継ぎ: '<h2>ゴール</h2><div>g</div><h2>朝会アジェンダ</h2><ul><li>前 1</li><li>前 2</li><li>新</li></ul><h2>議事録</h2>',
      空から: '<h2>NextAction</h2><ul><li>[ ] n</li></ul>',
    });
  });

  it('SPRINT-NOTES-7 ゴールの節だけを書き換え、前の文章と知らない節は HTML のまま残す', () => {
    // why: 計画のペインでゴールを直しても、DevOps で人が書いた文章と書式を消さないため(ADR-0024)
    expect({
      書き換え: withGoal(説明欄, '新しい\nゴール'),
      足す: withGoal('<p>前</p><h2>朝会アジェンダ</h2><ul><li>a</li></ul>', 'g'),
      空にする: withGoal('<h2>ゴール</h2><div>g</div><h2>議事録</h2>', ''),
    }).toEqual({
      書き換え: 説明欄.replace('<h2>ゴール</h2><div>決済のデモを見せる</div>', '<h2>ゴール</h2><div>新しい</div><div>ゴール</div>'),
      足す: '<p>前</p><h2>ゴール</h2><div>g</div><h2>朝会アジェンダ</h2><ul><li>a</li></ul>',
      空にする: '<h2>ゴール</h2><h2>議事録</h2>',
    });
  });

  it('SPRINT-NOTES-9 議事録はその日の欄だけを書き換え、新しい日は日付の順の位置に足し、節が無ければ節ごと足す', () => {
    // why: 過去の日を直しても他の日を変えず、DevOps で読んだときに日付の順に並ぶようにするため(計画の D7)
    const html = '<h2>議事録</h2><p>前置き</p><h3>2026-12-01</h3><div>a</div><h3>2026-12-03</h3><div>c</div><h2>他</h2>';
    expect({
      書き換え: withMinutes(html, '2026-12-03', 'C'),
      間に足す: withMinutes(html, '2026-12-02', 'b'),
      節が無い: withMinutes('<h2>ゴール</h2><div>g</div>', '2026-12-01', 'x'),
    }).toEqual({
      書き換え: '<h2>議事録</h2><p>前置き</p><h3>2026-12-01</h3><div>a</div><h3>2026-12-03</h3><div>C</div><h2>他</h2>',
      間に足す:
        '<h2>議事録</h2><p>前置き</p><h3>2026-12-01</h3><div>a</div><h3>2026-12-02</h3><div>b</div><h3>2026-12-03</h3><div>c</div><h2>他</h2>',
      節が無い: '<h2>ゴール</h2><div>g</div><h2>議事録</h2><h3>2026-12-01</h3><div>x</div>',
    });
  });
});

describe('スプリント画面に出すメモ', () => {
  const 期間 = { startDate: '2026-11-30', finishDate: '2026-12-11' };

  it('SPRINT-NOTES-10 選べる日は、議事録のある日と、スプリントの中の今日', () => {
    // why: 今日の欄はまだ書いていなくても開けるようにし、スプリントの外の今日の欄は作らないため(計画の D7)
    expect({
      中: minutesDays(説明欄, 期間, '2026-12-04'),
      書いた日が今日: minutesDays(説明欄, 期間, '2026-12-02'),
      外: minutesDays(説明欄, 期間, '2026-12-20'),
      メモが無い: minutesDays(null, 期間, '2026-12-04'),
    }).toEqual({
      中: ['2026-12-01', '2026-12-02', '2026-12-04'],
      書いた日が今日: ['2026-12-01', '2026-12-02'],
      外: ['2026-12-01', '2026-12-02'],
      メモが無い: ['2026-12-04'],
    });
  });

  it('SPRINT-NOTES-11 議題の節が無ければ前のスプリントの議題を引き継ぎ、節があれば空でも引き継がない', () => {
    // why: 話し切れなかった議題を次のスプリントの朝会でも話せるようにし、議題を全部消したスプリントには戻さないため(計画の D7)
    const 前 = { name: 'Sprint 11', html: '<h2>朝会アジェンダ</h2><ul><li>持ち越し</li></ul>' };
    expect({
      メモが無い: sprintNotes(null, 前, 期間, '2026-12-01'),
      節が無い: sprintNotes('<h2>ゴール</h2><div>g</div>', 前, 期間, '2026-12-20').agenda,
      空の節: sprintNotes('<h2>朝会アジェンダ</h2>', 前, 期間, '2026-12-01').agendaFrom,
      前のメモが無い: sprintNotes(null, { name: 'Sprint 11', html: null }, 期間, '2026-12-01').agendaFrom,
    }).toEqual({
      メモが無い: {
        goal: '',
        agenda: ['持ち越し'],
        agendaFrom: 'Sprint 11',
        nextActions: [],
        minutes: [{ date: '2026-12-01', text: '' }],
        today: '2026-12-01',
      },
      節が無い: ['持ち越し'],
      空の節: null,
      前のメモが無い: null,
    });
  });
});

describe('メモの入力の決まり', () => {
  it('SPRINT-NOTES-12 項目の文字は前後の空白を除き、空や改行のあるものは受けない', () => {
    // why: 議題と NextAction は箇条書きの 1 項目なので、空の項目や複数行の項目を作らないため
    expect([itemTextOf('  議題 '), itemTextOf(' '), itemTextOf('1\n2')]).toEqual(['議題', null, null]);
  });
});
