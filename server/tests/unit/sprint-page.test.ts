import { describe, expect, it } from 'vitest';
import { sprintGoal, sprintPagePath } from '../../src/domain/wiki/sprint-page.js';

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
