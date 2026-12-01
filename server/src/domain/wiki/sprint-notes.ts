/**
 * Wiki のスプリントページの朝会アジェンダ・NextAction・議事録の読み書き(ADR-0005、計画 sprint-notes)。
 * ページは「##」の見出しで区切る。ここで扱う節のほかの行と、人が DevOps の画面で書いた文章は変えない。
 */

/** NextAction の 1 項目 */
export interface NextAction {
  text: string;
  done: boolean;
}

/** その日の議事録。date は YYYY-MM-DD */
export interface MinutesEntry {
  date: string;
  text: string;
}

/** 議題・NextAction の操作(計画 sprint-notes の D2)。項目は文字で探す */
export type ItemChange =
  | { list: ItemList; op: 'add'; text: string }
  | { list: ItemList; op: 'remove'; text: string }
  | { list: ItemList; op: 'check'; text: string; done: boolean }
  /** before の項目の前へ動かす。null か見つからなければ末尾へ */
  | { list: ItemList; op: 'move'; text: string; before: string | null };

export type ItemList = 'agenda' | 'nextActions';

/** スプリント画面に出す議題・NextAction・議事録 */
export interface SprintNotes {
  agenda: string[];
  /** 議題の節が無く、前のスプリントのページの議題を出しているとき、そのスプリントの名前 */
  agendaFrom: string | null;
  nextActions: NextAction[];
  /** 議事録を選べる日と、その日の議事録。日付の順 */
  minutes: MinutesEntry[];
  /** 今日がスプリントの中なら今日。議事録を最初に出す日と「今日」の印に使う */
  today: string | null;
}

/** 節の並び。節を足すときは、この順で後ろの節の前に置く */
const SECTIONS = ['ゴール', 'アジェンダ', 'NextAction', '議事録'] as const;
type SectionName = (typeof SECTIONS)[number];
const LIST_SECTION: Record<ItemList, SectionName> = { agenda: 'アジェンダ', nextActions: 'NextAction' };

/** 次の節の見出し(「##」で始まり「###」でない行)。ゴールの読み書きと同じ区切り */
const SECTION_HEADING = /^##(?!#)/;
const headingOf = (name: SectionName) => new RegExp(`^##\\s+${name}\\s*$`);
/** 項目の行。行の先頭の「- 」か「* 」 */
const ITEM = /^[-*]\s+(.*)$/;
/** 項目の続きの行(字下げした行) */
const CONTINUATION = /^\s+\S/;
/** NextAction のチェック */
const CHECK = /^\[( |x|X)\]\s*(.*)$/;
/** 議事録の日付の見出し */
const DATE_HEADING = /^###\s+(\d{4}-\d{2}-\d{2})\s*$/;
/** 議事録の日の区切り(「###」の見出し。日付でない小見出しも、その日の議事録の終わりにする) */
const SUB_HEADING = /^###(?!#)/;

interface Lines {
  lines: string[];
  eol: string;
}

const splitLines = (content: string): Lines => ({
  lines: content === '' ? [] : content.split(/\r?\n/),
  eol: content.includes('\r\n') ? '\r\n' : '\n',
});

const joinLines = ({ lines, eol }: Lines) => lines.join(eol);

/** 本文の最後の改行は、最後の空の要素として残す。その手前が本文の終わり */
const bodyEnd = (lines: string[]) => (lines.length > 0 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length);

/** 節の見出しの行と、次の節の見出しの行(最後の節なら本文の終わり) */
function sectionRange(lines: string[], name: SectionName): { start: number; end: number } | null {
  const heading = headingOf(name);
  const start = lines.findIndex((line) => heading.test(line));
  if (start === -1) return null;
  const next = lines.findIndex((line, i) => i > start && SECTION_HEADING.test(line));
  return { start, end: next === -1 ? bodyEnd(lines) : next };
}

/** 節が無ければ、決まった並びの位置に見出しと body の行を足す */
function ensureSection(lines: string[], name: SectionName, body: string[]): string[] {
  if (sectionRange(lines, name) !== null) return lines;
  const later = SECTIONS.slice(SECTIONS.indexOf(name) + 1)
    .map((n) => lines.findIndex((line) => headingOf(n).test(line)))
    .filter((i) => i >= 0);
  const at = later.length > 0 ? Math.min(...later) : bodyEnd(lines);
  const added = [...lines.slice(0, at), `## ${name}`, ...body, ...lines.slice(at)];
  return lines.length === 0 ? [...added, ''] : added;
}

/** 節の中の項目。続きの字下げした行も、その項目のまとまりに入れる */
interface Block {
  at: number;
  length: number;
  text: string;
}

function blocksIn(lines: string[], range: { start: number; end: number }): Block[] {
  const blocks: Block[] = [];
  for (let i = range.start + 1; i < range.end; i++) {
    const match = ITEM.exec(lines[i] ?? '');
    if (match === null) continue;
    let length = 1;
    while (i + length < range.end && CONTINUATION.test(lines[i + length] ?? '')) length++;
    blocks.push({ at: i, length, text: (match[1] ?? '').trim() });
    i += length - 1;
  }
  return blocks;
}

const nextActionOf = (text: string): NextAction => {
  const match = CHECK.exec(text);
  return match === null ? { text, done: false } : { text: (match[2] ?? '').trim(), done: match[1] !== ' ' };
};

/** 節の項目の文字。NextAction はチェックを除いた文字 */
const itemText = (list: ItemList, block: Block) => (list === 'agenda' ? block.text : nextActionOf(block.text).text);

/** 議題。節が無ければ null(引き継ぎの判断に使う) */
export function agendaItems(content: string): string[] | null {
  const { lines } = splitLines(content);
  const range = sectionRange(lines, 'アジェンダ');
  return range === null ? null : blocksIn(lines, range).map((b) => b.text);
}

/** 前のスプリントのページから写す議題の行(続きの字下げした行も)。節が無ければ空 */
function agendaLines(content: string): string[] {
  const { lines } = splitLines(content);
  const range = sectionRange(lines, 'アジェンダ');
  if (range === null) return [];
  return blocksIn(lines, range).flatMap((b) => lines.slice(b.at, b.at + b.length));
}

export function nextActions(content: string): NextAction[] {
  const { lines } = splitLines(content);
  const range = sectionRange(lines, 'NextAction');
  return range === null ? [] : blocksIn(lines, range).map((b) => nextActionOf(b.text));
}

/** 項目を足す位置。最後の項目の次。項目が無ければ、節の終わりの空行の手前 */
function addAt(lines: string[], range: { start: number; end: number }, blocks: Block[]): number {
  const last = blocks.at(-1);
  if (last !== undefined) return last.at + last.length;
  let at = range.end;
  while (at > range.start + 1 && lines[at - 1] === '') at--;
  return at;
}

const itemLine = (list: ItemList, text: string, done = false) => (list === 'agenda' ? `- ${text}` : `- [${done ? 'x' : ' '}] ${text}`);

function applyOne(lines: string[], change: ItemChange): string[] {
  const range = sectionRange(lines, LIST_SECTION[change.list]);
  if (range === null) return lines;
  const blocks = blocksIn(lines, range);
  if (change.op === 'add') {
    const at = addAt(lines, range, blocks);
    return [...lines.slice(0, at), itemLine(change.list, change.text), ...lines.slice(at)];
  }
  // 同じ文字の項目が 2 つあれば、前のものに当てる。無ければ(他の人が先に消した)何もしない
  const target = blocks.find((b) => itemText(change.list, b) === change.text);
  if (target === undefined) return lines;
  const without = [...lines.slice(0, target.at), ...lines.slice(target.at + target.length)];
  switch (change.op) {
    case 'remove':
      return without;
    case 'check': {
      // チェックは NextAction だけ。既に同じなら変えない
      if (change.list === 'agenda' || nextActionOf(target.text).done === change.done) return lines;
      const next = [...lines];
      next[target.at] = itemLine('nextActions', change.text, change.done);
      return next;
    }
    case 'move': {
      const moved = lines.slice(target.at, target.at + target.length);
      const rest = sectionRange(without, LIST_SECTION[change.list]);
      if (rest === null) return lines;
      const restBlocks = blocksIn(without, rest);
      const before = change.before === null ? undefined : restBlocks.find((b) => itemText(change.list, b) === change.before);
      const at = before === undefined ? addAt(without, rest, restBlocks) : before.at;
      return [...without.slice(0, at), ...moved, ...without.slice(at)];
    }
  }
}

/**
 * 議題・NextAction の操作を、ページの本文に順に当てる(計画 sprint-notes の D2)。
 * 議題の節が無ければ、carried(前のスプリントのページの本文)の議題を写した節を足してから当てる(D1)。
 * NextAction の節が無ければ空の節を足す。ほかの行は変えない
 */
export function applyItemChanges(content: string, changes: readonly ItemChange[], carried: string | null): string {
  const page = splitLines(content);
  let lines = page.lines;
  if (changes.some((c) => c.list === 'agenda')) lines = ensureSection(lines, 'アジェンダ', carried === null ? [] : agendaLines(carried));
  if (changes.some((c) => c.list === 'nextActions')) lines = ensureSection(lines, 'NextAction', []);
  for (const change of changes) lines = applyOne(lines, change);
  return joinLines({ lines, eol: page.eol });
}

/** 議事録の日ごとの欄。日付の見出しの行と、その日の終わり(次の「###」か節の終わり) */
function minutesBlocks(lines: string[]): { date: string; start: number; end: number }[] {
  const range = sectionRange(lines, '議事録');
  if (range === null) return [];
  const result: { date: string; start: number; end: number }[] = [];
  for (let i = range.start + 1; i < range.end; i++) {
    const match = DATE_HEADING.exec(lines[i] ?? '');
    if (match === null) continue;
    const next = lines.findIndex((line, j) => j > i && j < range.end && SUB_HEADING.test(line));
    result.push({ date: match[1] ?? '', start: i, end: next === -1 ? range.end : next });
  }
  return result;
}

/** 議事録。同じ日の見出しが 2 つあれば前のもの。前後の空行を除く */
export function minutesEntries(content: string): MinutesEntry[] {
  const { lines } = splitLines(content);
  const seen = new Set<string>();
  const entries: MinutesEntry[] = [];
  for (const block of minutesBlocks(lines)) {
    if (seen.has(block.date)) continue;
    seen.add(block.date);
    entries.push({
      date: block.date,
      text: lines
        .slice(block.start + 1, block.end)
        .join('\n')
        .trim(),
    });
  }
  return entries;
}

/**
 * その日の議事録だけを書き換えた本文(計画 sprint-notes の D4)。text は minutesOf を通した値。
 * その日の見出しがあれば、次の行からその日の終わりの前までを丸ごと text の行にする。
 * 無ければ、日付の順の位置に見出しと text を足す。議事録の節が無ければ節ごと足す
 */
export function withMinutes(content: string, date: string, text: string): string {
  const page = splitLines(content);
  const lines = ensureSection(page.lines, '議事録', []);
  const textLines = text === '' ? [] : text.split(/\r?\n/);
  const blocks = minutesBlocks(lines);
  const same = blocks.find((b) => b.date === date);
  if (same !== undefined) {
    return joinLines({ lines: [...lines.slice(0, same.start + 1), ...textLines, ...lines.slice(same.end)], eol: page.eol });
  }
  const later = blocks.find((b) => b.date > date);
  const range = sectionRange(lines, '議事録');
  const at = later?.start ?? range?.end ?? bodyEnd(lines);
  return joinLines({ lines: [...lines.slice(0, at), `### ${date}`, ...textLines, ...lines.slice(at)], eol: page.eol });
}

/** 議事録を選べる日。議事録の見出しのある日と、今日(スプリントの中のとき)。日付の順 */
export function minutesDays(content: string | null, period: { startDate: string; finishDate: string }, today: string): string[] {
  const dates = new Set(content === null ? [] : minutesEntries(content).map((e) => e.date));
  if (period.startDate <= today && today <= period.finishDate) dates.add(today);
  return [...dates].sort();
}

/** 議題・NextAction の項目の文字。前後の空白を除き、空か改行があれば受けない */
export function itemTextOf(input: string): string | null {
  const text = input.trim();
  return text === '' || /[\r\n]/.test(text) ? null : text;
}

export type MinutesInput = { kind: 'ok'; text: string } | { kind: 'heading' };

/** 議事録の入力の決まり。前後の空白を除く。行の先頭が「##」(「###」も)の行は、節や日の区切りになるので受けない */
export function minutesOf(input: string): MinutesInput {
  const text = input.trim();
  if (text.split(/\r?\n/).some((line) => /^##/.test(line))) return { kind: 'heading' };
  return { kind: 'ok', text };
}

/**
 * スプリント画面に出す議題・NextAction・議事録(計画 sprint-notes)。page はこのスプリントのページの本文(無ければ null)。
 * 議題の節が無ければ、previous(並びで 1 つ前のスプリントとそのページ)の議題を引き継いだものとして出す(D1)
 */
export function sprintNotes(
  page: string | null,
  previous: { name: string; content: string | null } | null,
  period: { startDate: string; finishDate: string },
  today: string,
): SprintNotes {
  const own = page === null ? null : agendaItems(page);
  const carried = own === null && previous !== null && previous.content !== null ? (agendaItems(previous.content) ?? []) : [];
  const entries = page === null ? [] : minutesEntries(page);
  return {
    agenda: own ?? carried,
    agendaFrom: own === null && carried.length > 0 && previous !== null ? previous.name : null,
    nextActions: page === null ? [] : nextActions(page),
    minutes: minutesDays(page, period, today).map((date) => ({ date, text: entries.find((e) => e.date === date)?.text ?? '' })),
    today: period.startDate <= today && today <= period.finishDate ? today : null,
  };
}
