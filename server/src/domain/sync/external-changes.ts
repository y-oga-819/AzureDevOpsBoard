/**
 * 外の変更の取り込み(計画 external-changes-sync)。どの作業項目を「他の人の変更」として数えるかと、次の起点を決める。
 * 取りこぼすより二重に数えるほうがよい(D4)。
 */

/** 変わった作業項目の版 */
export interface ChangedVersion {
  id: number;
  rev: number;
  changedAt: string;
  iterationPath: string;
}

/** このアプリで保存した版。baseRev と baseChangedAt は保存の土台にした版(作ったときは null) */
export interface OwnSave {
  id: number;
  rev: number;
  baseRev: number | null;
  baseChangedAt: string | null;
}

/** 起点。この時刻より後の変更を数える。seen はこの時刻ちょうどに変わった版のうち、もう数えたもの(id@rev) */
export interface Cursor {
  at: string;
  seen: string[];
}

/** 起点がこれより古ければ、数えずに全部読み直す(D9) */
export const STALE_AFTER_MS = 30 * 60 * 1000;
/** 新しい起点は、今より少し前から始める。開く直前の変更と時計のずれを取りこぼさないため(D4) */
export const FRESH_LOOKBACK_MS = 30 * 1000;

const time = (iso: string) => Date.parse(iso);
const key = (v: { id: number; rev: number }) => `${v.id}@${v.rev}`;

export function freshCursor(now: Date): Cursor {
  return { at: new Date(now.getTime() - FRESH_LOOKBACK_MS).toISOString(), seen: [] };
}

export function isStale(cursor: Cursor, now: Date): boolean {
  return now.getTime() - time(cursor.at) > STALE_AFTER_MS;
}

/** チームのイテレーションのルートの下にあるか(D3) */
const inTeam = (iterationPath: string, rootPath: string) => iterationPath === rootPath || iterationPath.startsWith(`${rootPath}\\`);

/**
 * 自分の変更だけでできた版か。自分が保存した版で、土台が起点の時点で見えていた版か、それ自体が自分の変更だった版のとき(D2)。
 * 他の人の変更の上に重ねて保存した版は、他の人の変更をまだ見ていないので自分の変更とみなさない
 */
function isOwn(id: number, rev: number, ownSaves: readonly OwnSave[], cursor: Cursor, depth = 0): boolean {
  const save = ownSaves.find((s) => s.id === id && s.rev === rev);
  if (save === undefined) return false;
  if (save.baseRev === null || save.baseChangedAt === null) return true;
  if (time(save.baseChangedAt) <= time(cursor.at)) return true;
  // 自分の保存が続いた。保存の数より深くはたどらない
  return depth < ownSaves.length && isOwn(id, save.baseRev, ownSaves, cursor, depth + 1);
}

/** 起点より後に変わった版のうち、他の人の変更の数と、次の起点 */
export function takeChanges(input: {
  cursor: Cursor;
  changed: readonly ChangedVersion[];
  ownSaves: readonly OwnSave[];
  teamRootPath: string;
}): { count: number; cursor: Cursor } {
  const { cursor, changed, ownSaves, teamRootPath } = input;
  const from = time(cursor.at);
  const seen = new Set(cursor.seen);
  const fresh = changed.filter((v) => time(v.changedAt) > from || (time(v.changedAt) === from && !seen.has(key(v))));
  const count = fresh.filter((v) => inTeam(v.iterationPath, teamRootPath) && !isOwn(v.id, v.rev, ownSaves, cursor)).length;

  if (fresh.length === 0) return { count, cursor };
  const latest = Math.max(from, ...fresh.map((v) => time(v.changedAt)));
  const atLatest = fresh.filter((v) => time(v.changedAt) === latest).map(key);
  const next: Cursor =
    latest === from ? { at: cursor.at, seen: [...cursor.seen, ...atLatest] } : { at: new Date(latest).toISOString(), seen: atLatest };
  return { count, cursor: next };
}
