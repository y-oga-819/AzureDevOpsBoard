/** 内容を行に分ける。末尾の改行は空の行として数えない */
const linesOf = (text: string): string[] => {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
};

/**
 * 「両方を残して編集」の内容(計画 conflict-resolution の Q4)。自分の内容のあとに、最新にしかない行を最新の順で足す。
 * 同じ行は数を比べ、自分の内容より多い分だけ足す。行を消すことはせず、まとめたあとで利用者が直す
 */
export function keepBoth({ mine, latest }: { mine: string; latest: string }): string {
  const left = new Map<string, number>();
  for (const line of linesOf(mine)) left.set(line, (left.get(line) ?? 0) + 1);
  const added: string[] = [];
  for (const line of linesOf(latest)) {
    const count = left.get(line) ?? 0;
    if (count > 0) left.set(line, count - 1);
    else added.push(line);
  }
  if (added.length === 0) return mine;
  if (mine === '') return added.join('\n');
  return `${mine.endsWith('\n') ? mine : `${mine}\n`}${added.join('\n')}`;
}
