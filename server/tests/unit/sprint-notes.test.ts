import { describe, expect, it } from 'vitest';
import {
  agendaItems,
  applyItemChanges,
  itemTextOf,
  minutesDays,
  minutesEntries,
  minutesOf,
  nextActions,
  sprintNotes,
  withMinutes,
} from '../../src/domain/wiki/sprint-notes.js';

const コメント = '<!-- app: {"v":1,"closedAt":null} -->';
const ページ = (...lines: string[]) => [...lines, ''].join('\n');

describe('議題と NextAction はスプリントページの節の項目の行から読む', () => {
  it('SPRINT-NOTES-1 議題は「## アジェンダ」の節の「- 」で始まる行で、人の文章や字下げの続きは項目にしない', () => {
    // why: 人が DevOps の画面で書き足した説明の文章を、議題として画面に並べないため(ADR-0005)
    const content = ページ(
      コメント,
      '## アジェンダ',
      '毎朝この順に話す',
      '- ACSの検証で詰まっている点',
      '  - 詳しくは dev1 から',
      '* デモの日程',
      '## NextAction',
      '- [ ] 朝会は15分',
    );
    expect({ 議題: agendaItems(content), 節が無い: agendaItems(ページ('## ゴール', 'デモ')) }).toEqual({
      議題: ['ACSの検証で詰まっている点', 'デモの日程'],
      節が無い: null,
    });
  });

  it('SPRINT-NOTES-2 NextAction は「- [ ]」「- [x]」の行で、チェックの無い「- 」の行は付いていないものとして読む', () => {
    // why: 人が DevOps の画面でチェックを付けずに書いた行も、画面でチェックを付けられるようにするため
    const content = ページ('## NextAction', '- [x] PRは半日以内にレビュー', '- [X] 大文字のチェック', '- [ ] 朝会は15分', '- 手で書いた行');
    expect(nextActions(content)).toEqual([
      { text: 'PRは半日以内にレビュー', done: true },
      { text: '大文字のチェック', done: true },
      { text: '朝会は15分', done: false },
      { text: '手で書いた行', done: false },
    ]);
  });
});

describe('議題と NextAction の操作を最新のページに当てる', () => {
  const 元 = ページ(
    コメント,
    '## ゴール',
    'デモで見せる',
    '## アジェンダ',
    '毎朝この順に話す',
    '- A',
    '- B',
    '- C',
    '',
    '## NextAction',
    '- [ ] 朝会は15分',
    '## 議事録',
    '### 2026-11-27',
    'メモ',
  );

  it('SPRINT-NOTES-3 足す・消す・チェック・並べ替えを順に当て、ほかの行と節は変えない', () => {
    // why: 朝会で続けて操作した分を 1 回の保存にまとめても、操作した順の結果になり、人の文章やほかの節を消さないため(計画 sprint-notes の D2、D3)
    const after = applyItemChanges(
      元,
      [
        { list: 'agenda', op: 'add', text: 'D' },
        { list: 'agenda', op: 'remove', text: 'B' },
        { list: 'agenda', op: 'move', text: 'D', before: 'A' },
        { list: 'agenda', op: 'move', text: 'A', before: null },
        { list: 'nextActions', op: 'check', text: '朝会は15分', done: true },
        { list: 'nextActions', op: 'add', text: 'テスト環境の手順' },
      ],
      null,
    );
    expect(after).toBe(
      ページ(
        コメント,
        '## ゴール',
        'デモで見せる',
        '## アジェンダ',
        '毎朝この順に話す',
        '- D',
        '- C',
        '- A',
        '',
        '## NextAction',
        '- [x] 朝会は15分',
        '- [ ] テスト環境の手順',
        '## 議事録',
        '### 2026-11-27',
        'メモ',
      ),
    );
  });

  it('SPRINT-NOTES-4 対象の項目が最新に無い操作は飛ばし、同じ文字の項目が 2 つあれば前のものに当てる', () => {
    // why: 他の人が先に消した議題を消したり動かしたりしても、エラーにせず最新の内容を残すため。行に番号が無いので文字で探す(計画 sprint-notes の D2)
    const 重なり = ページ('## アジェンダ', '- A', '- B', '- A');
    expect({
      無い: applyItemChanges(
        元,
        [
          { list: 'agenda', op: 'remove', text: 'Z' },
          { list: 'agenda', op: 'move', text: 'Z', before: 'A' },
          { list: 'nextActions', op: 'check', text: 'Z', done: true },
        ],
        null,
      ),
      重なり: applyItemChanges(重なり, [{ list: 'agenda', op: 'remove', text: 'A' }], null),
    }).toEqual({ 無い: 元, 重なり: ページ('## アジェンダ', '- B', '- A') });
  });

  it('SPRINT-NOTES-5 項目を消すと、続きの字下げした行も消え、並べ替えると一緒に動く', () => {
    // why: 人が議題の下に字下げして書いた補足を、議題から切り離して別の議題の下に残さないため
    const content = ページ('## アジェンダ', '- A', '  補足', '- B', '- C');
    expect({
      消す: applyItemChanges(content, [{ list: 'agenda', op: 'remove', text: 'A' }], null),
      動かす: applyItemChanges(content, [{ list: 'agenda', op: 'move', text: 'A', before: null }], null),
    }).toEqual({ 消す: ページ('## アジェンダ', '- B', '- C'), 動かす: ページ('## アジェンダ', '- B', '- C', '- A', '  補足') });
  });

  it('SPRINT-NOTES-6 節が無ければ、引き継いだ議題を写した節を足してから当てる', () => {
    // why: 前のスプリントで話し切れなかった議題を、新しいスプリントで最初に議題を触ったときに写し、画面で見ていたとおりの結果にするため(計画 sprint-notes の D1)
    const 前 = ページ('## アジェンダ', '- 残った議題', '  補足', '- 消す議題');
    expect({
      ゴールだけ: applyItemChanges(
        ページ(コメント, '## ゴール', 'デモ', '## 議事録'),
        [
          { list: 'agenda', op: 'remove', text: '消す議題' },
          { list: 'agenda', op: 'add', text: '新しい議題' },
        ],
        前,
      ),
      空のページ: applyItemChanges('', [{ list: 'nextActions', op: 'add', text: '手順を書く' }], 前),
    }).toEqual({
      ゴールだけ: ページ(コメント, '## ゴール', 'デモ', '## アジェンダ', '- 残った議題', '  補足', '- 新しい議題', '## 議事録'),
      空のページ: ページ('## NextAction', '- [ ] 手順を書く'),
    });
  });
});

describe('議事録は日付ごとの欄で読み書きする', () => {
  it('SPRINT-NOTES-7 議事録は日付ごとの欄で読み、その日の欄だけを書き換える', () => {
    // why: 前の日の議事録と、人が DevOps で書いた日付でない小見出しを、その日の保存で消さないため(ADR-0005)
    const content = ページ(
      '## 議事録',
      '### 2026-11-26',
      '前の日',
      '### 2026-11-27',
      '',
      '今日のメモ',
      '',
      '### 補足',
      '人の文章',
      '## 次の節',
    );
    expect({
      読む: minutesEntries(content),
      書く: withMinutes(content, '2026-11-27', '直したメモ\n2 行目'),
    }).toEqual({
      読む: [
        { date: '2026-11-26', text: '前の日' },
        { date: '2026-11-27', text: '今日のメモ' },
      ],
      書く: ページ('## 議事録', '### 2026-11-26', '前の日', '### 2026-11-27', '直したメモ', '2 行目', '### 補足', '人の文章', '## 次の節'),
    });
  });

  it('SPRINT-NOTES-8 新しい日の議事録は、日付の順の位置に足し、議事録の節が無ければ節ごと足す', () => {
    // why: 過去の日を後から書き足しても、ページを上から読むと日付の順に並ぶようにするため
    expect({
      間: withMinutes(ページ('## 議事録', '### 2026-11-25', 'a', '### 2026-11-27', 'c'), '2026-11-26', 'b'),
      末尾: withMinutes(ページ('## 議事録', '### 2026-11-25', 'a', '## 人の節'), '2026-11-27', 'c'),
      節が無い: withMinutes(ページ(コメント, '## ゴール', 'デモ', '## 人の節'), '2026-11-27', 'c'),
    }).toEqual({
      間: ページ('## 議事録', '### 2026-11-25', 'a', '### 2026-11-26', 'b', '### 2026-11-27', 'c'),
      末尾: ページ('## 議事録', '### 2026-11-25', 'a', '### 2026-11-27', 'c', '## 人の節'),
      節が無い: ページ(コメント, '## ゴール', 'デモ', '## 人の節', '## 議事録', '### 2026-11-27', 'c'),
    });
  });

  it('SPRINT-NOTES-9 選べる日は、議事録のある日と、スプリントの中の今日', () => {
    // why: 朝会ではその日の欄に書き、終わったスプリントや先のスプリントでは書かれた日だけを見返せるようにするため(計画 sprint-notes の D4)
    const content = ページ('## 議事録', '### 2026-11-26', 'b', '### 2026-11-25', 'a');
    const 日 = (today: string) => minutesDays(content, { startDate: '2026-11-25', finishDate: '2026-12-08' }, today);
    expect({
      スプリントの中: 日('2026-11-27'),
      今日に議事録がある: 日('2026-11-26'),
      スプリントの後: 日('2026-12-09'),
      スプリントの前: 日('2026-11-24'),
      ページが無い: minutesDays(null, { startDate: '2026-11-25', finishDate: '2026-12-08' }, '2026-11-27'),
    }).toEqual({
      スプリントの中: ['2026-11-25', '2026-11-26', '2026-11-27'],
      今日に議事録がある: ['2026-11-25', '2026-11-26'],
      スプリントの後: ['2026-11-25', '2026-11-26'],
      スプリントの前: ['2026-11-25', '2026-11-26'],
      ページが無い: ['2026-11-27'],
    });
  });
});

describe('議題と議事録の入力の決まり', () => {
  it('SPRINT-NOTES-10 行の先頭に「##」のある議事録と、空や改行のある項目は受けない', () => {
    // why: 「##」や「###」の行は Wiki で節や日の区切りになり、保存した議事録が切れたり別の日になったりするため。項目は 1 行の箇条書きで書くため
    expect({
      議事録: [minutesOf('  メモ\n'), minutesOf('メモ\n### 2026-11-28'), minutesOf('メモ\n## 次'), minutesOf('# 見出し')],
      項目: [itemTextOf('  議題  '), itemTextOf('   '), itemTextOf('1 行目\n2 行目')],
    }).toEqual({
      議事録: [{ kind: 'ok', text: 'メモ' }, { kind: 'heading' }, { kind: 'heading' }, { kind: 'ok', text: '# 見出し' }],
      項目: ['議題', null, null],
    });
  });

  it('SPRINT-NOTES-11 改行が CRLF のページでも読み書きし、CRLF のまま保存する', () => {
    // why: Wiki のページは DevOps の画面や Git で人が編集するので、改行の形がそろうとは限らないため
    const content = '## アジェンダ\r\n- A\r\n## 議事録\r\n### 2026-11-27\r\nメモ\r\n';
    expect({
      議題: agendaItems(content),
      議事録: minutesEntries(content),
      足す: applyItemChanges(content, [{ list: 'agenda', op: 'add', text: 'B' }], null),
      書く: withMinutes(content, '2026-11-27', '直した'),
    }).toEqual({
      議題: ['A'],
      議事録: [{ date: '2026-11-27', text: 'メモ' }],
      足す: '## アジェンダ\r\n- A\r\n- B\r\n## 議事録\r\n### 2026-11-27\r\nメモ\r\n',
      書く: '## アジェンダ\r\n- A\r\n## 議事録\r\n### 2026-11-27\r\n直した\r\n',
    });
  });

  it('SPRINT-NOTES-12 議題の節が無ければ前のスプリントの議題を引き継ぎ、節があれば空でも引き継がない', () => {
    // why: 話し切れなかった議題を新しいスプリントの朝会でもそのまま話せるようにし、議題を全部消したスプリントで古い議題を出し直さないため(計画 sprint-notes の D1)
    const 期間 = { startDate: '2026-11-25', finishDate: '2026-12-08' };
    const 前 = { name: 'スプリント 11', content: ページ('## アジェンダ', '- 残った議題') };
    const 読む = (page: string | null, previous: { name: string; content: string | null } | null) => {
      const notes = sprintNotes(page, previous, 期間, '2026-11-27');
      return { agenda: notes.agenda, agendaFrom: notes.agendaFrom };
    };
    expect({
      ページが無い: 読む(null, 前),
      節が無い: 読む(ページ('## ゴール', 'デモ'), 前),
      節が空: 読む(ページ('## アジェンダ', '## NextAction'), 前),
      前のページが無い: 読む(null, { name: 'スプリント 11', content: null }),
      前のスプリントが無い: 読む(null, null),
    }).toEqual({
      ページが無い: { agenda: ['残った議題'], agendaFrom: 'スプリント 11' },
      節が無い: { agenda: ['残った議題'], agendaFrom: 'スプリント 11' },
      節が空: { agenda: [], agendaFrom: null },
      前のページが無い: { agenda: [], agendaFrom: null },
      前のスプリントが無い: { agenda: [], agendaFrom: null },
    });
  });
});
