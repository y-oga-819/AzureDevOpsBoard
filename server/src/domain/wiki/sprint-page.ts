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

/** 次の節の見出し(「##」で始まり「###」でない行)。読むときの区切りと同じ */
const SECTION_HEADING = /^##(?!#)/;
const GOAL_HEADING = /^##\s+ゴール\s*$/;
/** 先頭の機械用のコメント(データの置き場所の形式)。先頭の BOM は許す */
const APP_COMMENT = /^\uFEFF?<!--\s*app:.*-->\s*$/;

export type GoalInput = { kind: 'ok'; goal: string } | { kind: 'heading' };

/**
 * ゴールの入力の決まり(計画 sprint-goal の D3)。前後の空白を除く(読むときに前後の空行を除くのとそろえる)。
 * 行の先頭が「##」の行があると、そこから次の節になりゴールが切れるので受けない。「###」はゴールの一部として読めるので受ける
 */
export function goalOf(input: string): GoalInput {
  const goal = input.trim();
  if (goal.split(/\r?\n/).some((line) => SECTION_HEADING.test(line))) return { kind: 'heading' };
  return { kind: 'ok', goal };
}

/**
 * ゴールの節だけを書き換えた本文(計画 sprint-goal)。goal は goalOf を通した値。
 * 見出しがあれば、その次の行から次の「##」の見出しの前まで(最後の節なら本文の最後の改行の前まで)を丸ごとゴールの行にする。
 * 見出しが無ければ、先頭の機械用のコメントの次(無ければ先頭)に節を足す。ほかの行は変えない。改行はページに CRLF があれば CRLF にする
 */
export function withSprintGoal(content: string, goal: string): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const goalLines = goal === '' ? [] : goal.split(/\r?\n/);
  const lines = content === '' ? [] : content.split(/\r?\n/);
  // 本文の最後の改行は、最後の空の要素として残す
  const last = lines.length > 0 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
  const start = lines.findIndex((line) => GOAL_HEADING.test(line));
  if (start === -1) {
    const at = lines.length > 0 && APP_COMMENT.test(lines[0] ?? '') ? 1 : 0;
    const head = ['## ゴール', ...goalLines];
    const rest = lines.slice(at);
    return [...lines.slice(0, at), ...head, ...(rest.length === 0 ? [''] : rest)].join(eol);
  }
  const next = lines.findIndex((line, i) => i > start && SECTION_HEADING.test(line));
  const end = next === -1 ? last : next;
  return [...lines.slice(0, start + 1), ...goalLines, ...lines.slice(end)].join(eol);
}

/** ページが無いときに作る本文。機械用のコメントとゴールの節だけ(残りの節は #20 が足す。計画 sprint-goal の D4) */
export function newSprintPage(goal: string): string {
  return withSprintGoal('<!-- app: {"v":1,"closedAt":null} -->\n', goal);
}
