import type { SprintDto } from '../../ports/types.js';
import { currentSprint } from './current-sprint.js';

/** 空の状態の案内に使うスプリント。ID と Iteration のパスは画面で使わないので持たない */
export interface SprintSummary {
  name: string;
  /** YYYY-MM-DD */
  startDate: string;
  finishDate: string;
}

/** 今日を含むスプリントが無い理由(計画 sprint-empty-state の決定表) */
export type NoCurrentSprintReason =
  /** チームにスプリントが 1 つも無い */
  | { kind: 'noSprints' }
  /** 日付のあるスプリントが、どれもまだ始まっていない */
  | { kind: 'notStarted'; next: SprintSummary }
  /** 前のスプリントが終わり、次のスプリントがまだ始まっていない */
  | { kind: 'between'; next: SprintSummary }
  /** 次のスプリントが無く、日付の無いスプリントがある */
  | { kind: 'undated'; sprint: { name: string } }
  /** 全部のスプリントが終わり、次も日付の無いスプリントも無い */
  | { kind: 'ended'; last: SprintSummary };

/** 日付のあるスプリント。今日を含むスプリントは必ず日付を持つ */
export type DatedSprint = SprintDto & { startDate: string; finishDate: string };

export type SprintSituation = { kind: 'current'; sprint: DatedSprint } | { kind: 'none'; reason: NoCurrentSprintReason };

/**
 * 今日を含むスプリントか、無ければその理由。today は YYYY-MM-DD。
 * 今日を含むスプリントの選び方は currentSprint のまま。
 */
export function sprintSituation(sprints: readonly SprintDto[], today: string): SprintSituation {
  const current = currentSprint(sprints, today);
  // currentSprint は日付の無いスプリントを選ばない
  if (current !== null && current.startDate !== null && current.finishDate !== null) {
    return { kind: 'current', sprint: { ...current, startDate: current.startDate, finishDate: current.finishDate } };
  }
  if (sprints.length === 0) return { kind: 'none', reason: { kind: 'noSprints' } };

  // 正しい期間のあるスプリントだけを日付のあるものとする。片方だけや逆の期間は日付が無いものと同じ(計画の D11)
  const dated: SprintSummary[] = [];
  let undated: SprintDto | null = null;
  for (const sprint of sprints) {
    const { startDate, finishDate } = sprint;
    if (startDate === null || finishDate === null || startDate > finishDate) {
      undated ??= sprint;
      continue;
    }
    dated.push({ name: sprint.name, startDate, finishDate });
  }

  // YYYY-MM-DD は文字列の順が日付の順になる。同じ日のものはどちらでもよい(計画の D3)
  const next = dated
    .filter((s) => s.startDate > today)
    .reduce<SprintSummary | null>((a, s) => (a === null || s.startDate < a.startDate ? s : a), null);
  const last = dated
    .filter((s) => s.finishDate < today)
    .reduce<SprintSummary | null>((a, s) => (a === null || s.finishDate > a.finishDate ? s : a), null);

  // 次があれば、日付の無いスプリントより先に案内する(計画の D2)
  if (next !== null) return { kind: 'none', reason: last === null ? { kind: 'notStarted', next } : { kind: 'between', next } };
  if (undated !== null) return { kind: 'none', reason: { kind: 'undated', sprint: { name: undated.name } } };
  if (last !== null) return { kind: 'none', reason: { kind: 'ended', last } };
  // ここには来ない(スプリントがあれば、次・前・日付の無いもののどれかに当たる)
  return { kind: 'none', reason: { kind: 'noSprints' } };
}
