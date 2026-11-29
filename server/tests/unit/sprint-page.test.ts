import { describe, expect, it } from 'vitest';
import { goalOf, newSprintPage, sprintGoal, sprintPagePath, withSprintGoal } from '../../src/domain/wiki/sprint-page.js';

describe('Wiki のスプリントページの場所はチームとスプリントで決まる', () => {
  it('SPRINT-PAGE-1 ページの場所は、チーム名と、Iteration のパスのプロジェクトより下の部分から決める', () => {
    // why: 同じプロジェクトの別のチームが同じスプリントを共有しても、ページが重ならないようにするため(ADR-0013)
    expect(sprintPagePath('チームA', 'スクラムアプリ\\スプリント 12')).toBe('/スプリント/チームA/スプリント 12');
  });

  it('SPRINT-PAGE-7 Iteration のパスに途中の階層があれば、ページの場所にも階層を入れる', () => {
    // why: 年ごとのフォルダの下で番号を振り直す運用でも、名前が同じ別のスプリントとページが重ならないようにするため(ADR-0013)
    expect([
      sprintPagePath('チームA', 'スクラムアプリ\\2026\\Sprint 1'),
      sprintPagePath('チームA', 'スクラムアプリ\\2027\\Sprint 1'),
    ]).toEqual(['/スプリント/チームA/2026/Sprint 1', '/スプリント/チームA/2027/Sprint 1']);
  });
});

describe('スプリントゴールは Wiki のページのゴールの見出しから読む', () => {
  it('SPRINT-PAGE-2 ゴールは「## ゴール」の見出しから次の「##」の見出しまでの文章で、前後の空行を除く', () => {
    // why: ページは見出しで区切って読み書きし、人が DevOps の画面で書いた他の見出しの文章をゴールに混ぜないため(ADR-0005)
    const content = [
      '<!-- app: {"v":1,"closedAt":null} -->',
      '## ゴール',
      '',
      'デモで見せる',
      'ログインまで',
      '',
      '## アジェンダ',
      '- 議題',
    ].join('\n');
    expect(sprintGoal(content)).toBe('デモで見せる\nログインまで');
  });

  it('SPRINT-PAGE-3 ゴールの見出しが無ければ、ゴールは無い', () => {
    // why: 人がゴールの見出しを消したページでも、画面を出せるようにするため
    expect(sprintGoal('## アジェンダ\n- 議題\n')).toBeNull();
  });

  it('SPRINT-PAGE-4 ゴールの見出しの下が空なら、ゴールは無い', () => {
    // why: 計画を始めたばかりで、ゴールをまだ書いていないことを画面で分かるようにするため
    expect(sprintGoal('## ゴール\n\n## アジェンダ\n')).toBeNull();
  });

  it('SPRINT-PAGE-5 改行が CRLF でもゴールを読む', () => {
    // why: Wiki のページは DevOps の画面や Git で人が編集するので、改行の形がそろうとは限らないため
    expect(sprintGoal('## ゴール\r\nデモで見せる\r\n## アジェンダ\r\n')).toBe('デモで見せる');
  });

  it('SPRINT-PAGE-6 ゴールの中の「###」の小見出しは、ゴールの一部として読む', () => {
    // why: 区切りは「##」の見出しだけなので、人がゴールの中に小見出しを書いても、そこでゴールを切らないため(ADR-0005)
    expect(sprintGoal('## ゴール\nデモで見せる\n### 対象\n顧客 A\n## アジェンダ\n')).toBe('デモで見せる\n### 対象\n顧客 A');
  });
});

describe('ゴールはスプリントページのゴールの節だけを書き換える', () => {
  const コメント = '<!-- app: {"v":1,"closedAt":null} -->';

  it('SPRINT-PAGE-8 ゴールの見出しがあれば、その下から次の見出しの前までだけを書き換え、ほかの節と人の文章は変えない', () => {
    // why: 朝会のアジェンダや議事録、人が DevOps の画面で書き足した文章を、ゴールの保存で消さないため(ADR-0005「知らない見出しと人が書き足した文章は消さない」)
    const content = [
      コメント,
      '人が書いた前書き',
      '## ゴール',
      '',
      '古いゴール',
      '',
      '## アジェンダ',
      '- 議題',
      '## 知らない見出し',
      '人の文章',
      '',
    ].join('\n');
    expect(withSprintGoal(content, '新しいゴール\n2 行目')).toBe(
      [
        コメント,
        '人が書いた前書き',
        '## ゴール',
        '新しいゴール',
        '2 行目',
        '## アジェンダ',
        '- 議題',
        '## 知らない見出し',
        '人の文章',
        '',
      ].join('\n'),
    );
  });

  it('SPRINT-PAGE-9 ゴールの見出しが無ければ、先頭の機械用のコメントの次に、コメントも無ければ先頭に、ゴールの節を足す', () => {
    // why: 人がゴールの見出しを消したページや、DevOps の画面で作ったページにも、ほかの文章を消さずにゴールを書けるようにするため(計画 sprint-goal の D5)
    expect({
      コメントあり: withSprintGoal(`${コメント}\n## アジェンダ\n- 議題\n`, 'デモ'),
      コメントなし: withSprintGoal('人のメモ\n## アジェンダ\n', 'デモ'),
      空のページ: withSprintGoal('', 'デモ'),
    }).toEqual({
      コメントあり: `${コメント}\n## ゴール\nデモ\n## アジェンダ\n- 議題\n`,
      コメントなし: '## ゴール\nデモ\n人のメモ\n## アジェンダ\n',
      空のページ: '## ゴール\nデモ\n',
    });
  });

  it('SPRINT-PAGE-10 ゴールを空にすると、見出しを残して中身を消す', () => {
    // why: ゴールを消しても節の場所は残し、次に書いたときに同じ場所に入るようにするため。読むとゴールは無いになる(SPRINT-PAGE-4)
    expect({
      次の見出しがある: withSprintGoal('## ゴール\nデモ\n## アジェンダ\n', ''),
      最後の節: withSprintGoal('## ゴール\nデモ\n', ''),
    }).toEqual({ 次の見出しがある: '## ゴール\n## アジェンダ\n', 最後の節: '## ゴール\n' });
  });

  it('SPRINT-PAGE-11 改行が CRLF のページは、足す行も CRLF にする', () => {
    // why: 人が Windows や Git で編集したページの改行を、ゴールの保存で混ぜないため
    expect({
      書き換え: withSprintGoal('## ゴール\r\n古い\r\n## アジェンダ\r\n', '新しい\n2 行目'),
      足す: withSprintGoal(`${コメント}\r\n## アジェンダ\r\n`, 'デモ'),
    }).toEqual({
      書き換え: '## ゴール\r\n新しい\r\n2 行目\r\n## アジェンダ\r\n',
      足す: `${コメント}\r\n## ゴール\r\nデモ\r\n## アジェンダ\r\n`,
    });
  });

  it('SPRINT-PAGE-12 新しいページは、機械用のコメントとゴールの節だけにする', () => {
    // why: ページはゴールを初めて保存したときに作り、アジェンダなどの節と前のページからの引き継ぎは #20 が足すため(計画 sprint-goal の D4)
    expect(newSprintPage('デモで見せる')).toBe(`${コメント}\n## ゴール\nデモで見せる\n`);
  });

  it('SPRINT-PAGE-13 ゴールの入力は前後の空白を除き、行の先頭に「##」の見出しがあれば受けない', () => {
    // why: 読むときに前後の空行を除くので、そろえないと保存のたびに差が出る。「##」の行はそこから次の節になり、ゴールが切れてページの節も増えるため(計画 sprint-goal の D3)
    expect({
      前後の空白: goalOf('  \nデモで見せる\n  '),
      空: goalOf('   '),
      小見出し: goalOf('デモ\n### 対象\n顧客 A'),
      見出し: goalOf('デモ\n## アジェンダ'),
      記号だけの見出し: goalOf('デモ\n##'),
      行の途中: goalOf('デモ ## は見出しではない'),
    }).toEqual({
      前後の空白: { kind: 'ok', goal: 'デモで見せる' },
      空: { kind: 'ok', goal: '' },
      小見出し: { kind: 'ok', goal: 'デモ\n### 対象\n顧客 A' },
      見出し: { kind: 'heading' },
      記号だけの見出し: { kind: 'heading' },
      行の途中: { kind: 'ok', goal: 'デモ ## は見出しではない' },
    });
  });

  it('SPRINT-PAGE-14 書いたゴールを読むと、書いた値に戻る', () => {
    // why: 保存したゴールと、次に読んだゴールが違うと、画面が自分の保存を他の人の変更と見誤って競合を出すため
    const pages = ['', `${コメント}\n## ゴール\n古い\n## アジェンダ\n`, '## アジェンダ\r\n- 議題\r\n'];
    const goals = ['デモで見せる', 'デモ\n### 対象\n顧客 A', '1 行目\n\n3 行目'];
    expect(pages.flatMap((p) => goals.map((g) => sprintGoal(withSprintGoal(p, g))))).toEqual(pages.flatMap(() => goals));
    expect(sprintGoal(newSprintPage('デモ'))).toBe('デモ');
  });
});
