/**
 * Wiki のスプリントページ(ADR-0005、ADR-0013)。
 * 見出しの読み書きの全体は Wiki のストーリーで作る。ここでは場所とゴールの読み取りだけ。
 */

/**
 * ページの場所。チーム名と、スプリントの Iteration のパスのうちプロジェクトより下の部分から決める(ADR-0013)。
 * Iteration のパスの `\` は、ページの階層の `/` にする。
 */
export function sprintPagePath(teamName: string, iterationPath: string): string {
  void teamName;
  void iterationPath;
  throw new Error('未実装');
}

/** 「## ゴール」の見出しから次の「##」の見出しまでの文章。前後の空行を除く。無いか空なら null */
export function sprintGoal(content: string): string | null {
  void content;
  throw new Error('未実装');
}
