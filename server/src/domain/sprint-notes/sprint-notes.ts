import { escapeHtml, htmlOfText, joinHeadingParts, lineOf, splitByHeading, textOf, topLevelLists, type HeadingPart } from './notes-html.js';

/**
 * スプリントのメモ(ゴール・朝会アジェンダ・NextAction・議事録)の読み書き(ADR-0024、計画 sprint-notes)。
 * メモ用のタスクの説明欄(HTML)を `<h2>` の見出しで節に分け、アプリの節の中身だけを書き直す。
 * 見出しの前の文章、知らない見出しの節、変えていない節は HTML の文字のまま残す(計画の D1)。
 */

/** メモ用のタスクに付けるタグ(計画の D9) */
export const SPRINT_NOTES_TAG = 'app-sprint-notes';

/** メモ用のタスクの題名(計画の D9)。作るときだけ付ける */
export const sprintNotesTitle = (sprintName: string) => `${sprintName} のメモ`;

/** タグの一覧にメモ用のタスクのタグがあるか。DevOps のタグは大文字と小文字を区別しない */
export const isSprintNotesTask = (tags: readonly string[]) => tags.some((t) => t.toLowerCase() === SPRINT_NOTES_TAG);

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

export type ItemList = 'agenda' | 'nextActions';

/** 議題・NextAction の操作(計画の D7)。項目は文字で探す */
export type ItemChange =
  | { list: ItemList; op: 'add'; text: string }
  | { list: ItemList; op: 'remove'; text: string }
  | { list: ItemList; op: 'check'; text: string; done: boolean }
  /** before の項目の前へ動かす。null か見つからなければ末尾へ */
  | { list: ItemList; op: 'move'; text: string; before: string | null };

/** 節の並び。節を足すときは、この順で後ろの節の前に置く */
const SECTIONS = ['ゴール', '朝会アジェンダ', 'NextAction', '議事録'] as const;
type SectionName = (typeof SECTIONS)[number];
const LIST_SECTION: Record<ItemList, SectionName> = { agenda: '朝会アジェンダ', nextActions: 'NextAction' };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** NextAction のチェックの印 */
const CHECK = /^\[( |x|X)\]\s*(.*)$/;

const sectionOf = (html: string, name: SectionName): HeadingPart | undefined =>
  splitByHeading(html, 'h2').parts.find((p) => p.name === name);

/** 節の中身を書き換える。節が無ければ、決まった並びの位置に見出しと中身を足す */
function withSection(html: string, name: SectionName, body: (current: string | null) => string): string {
  const { preamble, parts } = splitByHeading(html, 'h2');
  const index = parts.findIndex((p) => p.name === name);
  if (index >= 0) {
    const part = parts[index] as HeadingPart;
    return joinHeadingParts(
      preamble,
      parts.map((p, i) => (i === index ? { ...part, body: body(part.body) } : p)),
    );
  }
  const added: HeadingPart = { heading: `<h2>${escapeHtml(name)}</h2>`, name, body: body(null) };
  const laterNames = SECTIONS.slice(SECTIONS.indexOf(name) + 1) as readonly string[];
  const at = parts.findIndex((p) => laterNames.includes(p.name));
  const next = at === -1 ? [...parts, added] : [...parts.slice(0, at), added, ...parts.slice(at)];
  return joinHeadingParts(preamble, next);
}

/** ゴール。節が無いか空なら '' */
export function goalOf(html: string): string {
  const section = sectionOf(html, 'ゴール');
  return section === undefined ? '' : textOf(section.body);
}

/** ゴールの節だけを書き換えた説明欄。goal は前後の空白を除いた値 */
export function withGoal(html: string, goal: string): string {
  return withSection(html, 'ゴール', () => htmlOfText(goal));
}

/** 箇条書きの項目の文字。空の項目は除く */
function listItems(body: string): string[] {
  return topLevelLists(body)
    .flatMap((list) => list.items.map(lineOf))
    .filter((text) => text !== '');
}

const nextActionOf = (text: string): NextAction => {
  const match = CHECK.exec(text);
  return match === null ? { text, done: false } : { text: (match[2] ?? '').trim(), done: match[1] !== ' ' };
};

/** 議題。節が無ければ null(引き継ぎの判断に使う) */
export function agendaOf(html: string): string[] | null {
  const section = sectionOf(html, '朝会アジェンダ');
  return section === undefined ? null : listItems(section.body);
}

export function nextActionsOf(html: string): NextAction[] {
  const section = sectionOf(html, 'NextAction');
  return section === undefined ? [] : listItems(section.body).map(nextActionOf);
}

const itemHtml = (list: ItemList, item: string | NextAction) =>
  typeof item === 'string' || list === 'agenda'
    ? `<li>${escapeHtml(typeof item === 'string' ? item : item.text)}</li>`
    : `<li>[${item.done ? 'x' : ' '}] ${escapeHtml(item.text)}</li>`;

/**
 * 箇条書きを書き直した節の中身。一番外側の最初の箇条書きを新しい `<ul>` にし、ほかの一番外側の箇条書きは除く(項目は新しい箇条書きに入っている)。
 * 箇条書きの外の文章は残す。箇条書きが無ければ末尾に足す
 */
function withList(body: string, list: ItemList, items: readonly (string | NextAction)[]): string {
  const ul = items.length === 0 ? '' : `<ul>${items.map((item) => itemHtml(list, item)).join('')}</ul>`;
  const lists = topLevelLists(body);
  if (lists.length === 0) return body + ul;
  let out = '';
  let at = 0;
  lists.forEach((span, i) => {
    out += body.slice(at, span.start) + (i === 0 ? ul : '');
    at = span.end;
  });
  return out + body.slice(at);
}

type Item = { text: string; done: boolean };

function applyOne(items: Item[], change: ItemChange): Item[] {
  if (change.op === 'add') return [...items, { text: change.text, done: false }];
  // 同じ文字の項目が 2 つあれば、前のものに当てる。無ければ(他の人が先に消した)何もしない
  const index = items.findIndex((item) => item.text === change.text);
  if (index === -1) return items;
  const target = items[index] as Item;
  const without = items.filter((_, i) => i !== index);
  switch (change.op) {
    case 'remove':
      return without;
    case 'check':
      return items.map((item, i) => (i === index ? { ...item, done: change.done } : item));
    case 'move': {
      const before = change.before === null ? -1 : without.findIndex((item) => item.text === change.before);
      return before === -1 ? [...without, target] : [...without.slice(0, before), target, ...without.slice(before)];
    }
  }
}

const sameItems = (a: readonly Item[], b: readonly Item[]) =>
  a.length === b.length && a.every((item, i) => item.text === b[i]?.text && item.done === b[i]?.done);

/**
 * 議題・NextAction の操作を、説明欄に順に当てる(計画の D7)。
 * 議題の節が無ければ、carried(前のスプリントの議題)を写した節を足してから当てる。NextAction の節が無ければ足す。
 * 項目が何も変わらない節は書き直さず、節も足さない(元の HTML のまま)
 */
export function applyItemChanges(html: string, changes: readonly ItemChange[], carried: readonly string[] | null): string {
  let out = html;
  for (const list of ['agenda', 'nextActions'] as const) {
    const mine = changes.filter((c) => c.list === list);
    if (mine.length === 0) continue;
    const section = sectionOf(out, LIST_SECTION[list]);
    const before: Item[] =
      section === undefined
        ? list === 'agenda'
          ? (carried ?? []).map((text) => ({ text, done: false }))
          : []
        : listItems(section.body).map((text) => (list === 'agenda' ? { text, done: false } : nextActionOf(text)));
    const after = mine.reduce(applyOne, before);
    if (sameItems(before, after)) continue;
    const items = list === 'agenda' ? after.map((item) => item.text) : after;
    out = withSection(out, LIST_SECTION[list], (body) => withList(body ?? '', list, items));
  }
  return out;
}

/** 議事録の日ごとの欄。日付でない `<h3>` は、その前の日の終わりにする。同じ日が 2 つあれば前のもの */
export function minutesOf(html: string): MinutesEntry[] {
  const section = sectionOf(html, '議事録');
  if (section === undefined) return [];
  const seen = new Set<string>();
  return splitByHeading(section.body, 'h3').parts.flatMap((part) => {
    if (!DATE.test(part.name) || seen.has(part.name)) return [];
    seen.add(part.name);
    return [{ date: part.name, text: textOf(part.body) }];
  });
}

/**
 * その日の議事録だけを書き換えた説明欄(計画の D7)。text は前後の空白を除いた値。
 * その日の見出しがあれば、その日の欄の中身だけを書き換える。無ければ日付の順の位置に見出しと中身を足す
 */
export function withMinutes(html: string, date: string, text: string): string {
  return withSection(html, '議事録', (current) => {
    const { preamble, parts } = splitByHeading(current ?? '', 'h3');
    const index = parts.findIndex((p) => p.name === date);
    if (index >= 0) {
      const part = parts[index] as HeadingPart;
      return joinHeadingParts(
        preamble,
        parts.map((p, i) => (i === index ? { ...part, body: htmlOfText(text) } : p)),
      );
    }
    const added: HeadingPart = { heading: `<h3>${date}</h3>`, name: date, body: htmlOfText(text) };
    const at = parts.findIndex((p) => DATE.test(p.name) && p.name > date);
    return joinHeadingParts(preamble, at === -1 ? [...parts, added] : [...parts.slice(0, at), added, ...parts.slice(at)]);
  });
}

/** 議事録を選べる日。議事録のある日と、今日(スプリントの中のとき)。日付の順 */
export function minutesDays(html: string | null, period: { startDate: string; finishDate: string }, today: string): string[] {
  const dates = new Set(html === null ? [] : minutesOf(html).map((e) => e.date));
  if (period.startDate <= today && today <= period.finishDate) dates.add(today);
  return [...dates].sort();
}

/** 議題・NextAction の項目の文字。前後の空白を除き、空か改行があれば受けない */
export function itemTextOf(input: string): string | null {
  const text = input.trim();
  return text === '' || /[\r\n]/.test(text) ? null : text;
}

/** スプリント画面に出すメモ */
export interface SprintNotes {
  goal: string;
  agenda: string[];
  /** 議題の節が無く、前のスプリントの議題を出しているとき、そのスプリントの名前 */
  agendaFrom: string | null;
  nextActions: NextAction[];
  /** 議事録を選べる日と、その日の議事録。日付の順 */
  minutes: MinutesEntry[];
  /** 今日がスプリントの中なら今日 */
  today: string | null;
}

/**
 * スプリント画面に出すメモ(計画の D7)。html はこのスプリントのメモ用のタスクの説明欄(無ければ null)。
 * 議題の節が無ければ、previous(並びで 1 つ前のスプリントとそのメモ)の議題を引き継いだものとして出す
 */
export function sprintNotes(
  html: string | null,
  previous: { name: string; html: string | null } | null,
  period: { startDate: string; finishDate: string },
  today: string,
): SprintNotes {
  const own = html === null ? null : agendaOf(html);
  const carried = own === null && previous !== null && previous.html !== null ? (agendaOf(previous.html) ?? []) : [];
  const entries = html === null ? [] : minutesOf(html);
  return {
    goal: html === null ? '' : goalOf(html),
    agenda: own ?? carried,
    agendaFrom: own === null && carried.length > 0 && previous !== null ? previous.name : null,
    nextActions: html === null ? [] : nextActionsOf(html),
    minutes: minutesDays(html, period, today).map((date) => ({ date, text: entries.find((e) => e.date === date)?.text ?? '' })),
    today: period.startDate <= today && today <= period.finishDate ? today : null,
  };
}
