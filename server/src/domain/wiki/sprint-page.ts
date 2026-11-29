/**
 * Wiki のスプリントページ(ADR-0005、ADR-0013)。
 * 見出しの読み書きの全体は Wiki のストーリーで作る。ここでは場所とゴールの読み取りだけ。
 */

/**
 * ページの場所。チーム名と、スプリントの Iteration のパスのうちプロジェクトより下の部分から決める(ADR-0013)。
 * Iteration のパスの `\` は、ページの階層の `/` にする。
 */
export function sprintPagePath(teamName: string, iterationPath: string): string {
  // Iteration のパスの先頭はプロジェクト名
  const below = iterationPath.split('\\').slice(1);
  return ['', 'スプリント', teamName, ...below].join('/');
}

/** 「## ゴール」の見出しから次の「##」の見出しまでの文章。前後の空行を除く。無いか空なら null */
export function sprintGoal(content: string): string | null {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => /^##\s+ゴール\s*$/.test(line));
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^##(?!#)/.test(line));
  const goal = (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
  return goal === '' ? null : goal;
}
