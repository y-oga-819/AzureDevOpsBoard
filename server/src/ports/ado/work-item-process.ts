import type { PbiState, PortfolioState, TaskState } from '../types.js';

/**
 * DevOps のプロセスの設定(ADR-0020、計画 devops-process-config)。DevOps の名前をアプリの言葉に訳すので、ドメインではなく DevOps 版の中に置く(D8)。
 * 種類・状態・並び順のフィールドの名前を固定で持たず、チームのバックログ設定と、プロジェクトの作業項目の種類の一覧から読む。
 */

/** 状態の分類。DevOps が決める */
export type StateCategory = 'Proposed' | 'InProgress' | 'Resolved' | 'Completed' | 'Removed';

export interface WorkItemProcess {
  /** PBI として扱う種類(要求のレベルの種類。Bug の分類を除く) */
  pbiTypes: readonly string[];
  /** タスクとして扱う種類(タスクのレベルの種類。Bug の分類を除く) */
  taskTypes: readonly string[];
  /** Feature として扱う種類(Story のすぐ上のレベルの種類)。分からなければ空(計画 devops-epic-feature-read の D2) */
  featureTypes: readonly string[];
  /** Epic として扱う種類(Feature のすぐ上のレベルの種類)。分からなければ空 */
  epicTypes: readonly string[];
  /** 作るときの種類。バックログ設定の既定の種類で、既定が無いか扱う種類に無ければ扱う種類の 1 つ目(計画 devops-work-item-create の D2) */
  defaultPbiType: string;
  defaultTaskType: string;
  /** 並び順のフィールド。WIQL に入れるので、フィールド名の形だけを受け付ける */
  orderField: string;
  /** 種類ごとの状態。並びは DevOps の返す順 */
  states: ReadonlyMap<string, readonly { name: string; category: string }[]>;
}

/** 状態を変える保存の、変える前と後のアプリの状態 */
export type StateChange = { level: 'task'; from: TaskState; to: TaskState } | { level: 'pbi'; from: PbiState; to: PbiState };

/** 状態を書くか。skip は同じ分類なので書かない、missing はその種類に書きたい分類の状態が無い */
export type StateWrite = { kind: 'skip' } | { kind: 'write'; name: string } | { kind: 'missing' };

const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_.]*$/;

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json | null => (typeof value === 'object' && value !== null ? (value as Json) : null);
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
/** バックログの設定の 1 つのレベルの種類の名前 */
const typeNames = (level: unknown): string[] =>
  asArray(asObject(level)?.workItemTypes).flatMap((t) => {
    const name = asObject(t)?.name;
    return typeof name === 'string' && name !== '' ? [name] : [];
  });

/** バックログの設定の 1 つのレベルの既定の種類。扱う種類(types)に無ければ types の 1 つ目 */
function defaultTypeOf(level: unknown, types: readonly string[]): string {
  const name = asObject(asObject(level)?.defaultWorkItemType)?.name;
  return typeof name === 'string' && types.includes(name) ? name : (types[0] as string);
}

/**
 * Story より上のレベル(portfolioBacklogs)を rank の小さい順(下のレベルから)に並べ、1 つ目を Feature、2 つ目を Epic のレベルとする。
 * rank の無いレベルがあれば、どちらも分からない(空)とする。名前(Feature、Epic)では探さない(ADR-0020)
 */
function portfolioLevels(config: Json): { featureTypes: string[]; epicTypes: string[] } {
  const levels = asArray(config.portfolioBacklogs).map((level) => ({ rank: asObject(level)?.rank, types: typeNames(level) }));
  if (levels.some((l) => typeof l.rank !== 'number')) return { featureTypes: [], epicTypes: [] };
  const [feature, epic] = [...levels].sort((a, b) => (a.rank as number) - (b.rank as number));
  return { featureTypes: feature?.types ?? [], epicTypes: epic?.types ?? [] };
}

/**
 * チームのバックログ設定(work/backlogconfiguration)と、作業項目の種類の一覧(wit/workitemtypes)から、プロセスの設定を作る。
 * 扱う種類が無い、並び順のフィールドが無いか形が違う、扱う種類の状態の一覧が無いときは null(読めない)
 */
export function readProcess(backlogConfiguration: unknown, workItemTypes: unknown): WorkItemProcess | null {
  const config = asObject(backlogConfiguration);
  if (config === null) return null;
  // Bug を PBI やタスクとして扱うかは決めていないので、Bug の分類の種類は除く(計画の D4)
  const bugs = new Set(typeNames(config.bugWorkItems));
  const pbiTypes = typeNames(config.requirementBacklog).filter((t) => !bugs.has(t));
  const taskTypes = typeNames(config.taskBacklog).filter((t) => !bugs.has(t));
  const orderField = asObject(asObject(config.backlogFields)?.typeFields)?.Order;
  if (pbiTypes.length === 0 || taskTypes.length === 0 || typeof orderField !== 'string' || !FIELD_NAME.test(orderField)) return null;

  const states = new Map<string, { name: string; category: string }[]>();
  for (const type of asArray(asObject(workItemTypes)?.value)) {
    const { name, states: list } = asObject(type) ?? {};
    if (typeof name !== 'string' || !Array.isArray(list)) continue;
    states.set(
      name,
      list.flatMap((s) => {
        const state = asObject(s);
        return typeof state?.name === 'string' && typeof state.category === 'string'
          ? [{ name: state.name, category: state.category }]
          : [];
      }),
    );
  }
  if ([...pbiTypes, ...taskTypes].some((t) => (states.get(t)?.length ?? 0) === 0)) return null;
  return {
    pbiTypes,
    taskTypes,
    defaultPbiType: defaultTypeOf(config.requirementBacklog, pbiTypes),
    defaultTaskType: defaultTypeOf(config.taskBacklog, taskTypes),
    ...portfolioLevels(config),
    orderField,
    states,
  };
}

const categoryOf = (process: WorkItemProcess, type: string, name: string) =>
  process.states.get(type)?.find((s) => s.name === name)?.category;

/** 状態の名前を、その種類の分類でタスクの状態として読む。一覧に無ければ未着手 */
export function taskStateOf(process: WorkItemProcess, type: string, name: string): TaskState {
  switch (categoryOf(process, type, name)) {
    case 'InProgress':
    case 'Resolved':
      return 'inProgress';
    case 'Completed':
      return 'done';
    case 'Removed':
      return 'removed';
    default:
      return 'todo';
  }
}

/** 状態の名前を、その種類の分類で PBI の状態として読む。新規と未着手は区別しない。一覧に無ければ新規 */
export function pbiStateOf(process: WorkItemProcess, type: string, name: string): PbiState {
  switch (categoryOf(process, type, name)) {
    case 'InProgress':
    case 'Resolved':
      return 'committed';
    case 'Completed':
      return 'done';
    case 'Removed':
      return 'removed';
    default:
      return 'new';
  }
}

/** 状態の名前を、その種類の分類で Epic と Feature の状態として読む。一覧に無ければ新規(計画 epic-feature-read の D4) */
export function portfolioStateOf(process: WorkItemProcess, type: string, name: string): PortfolioState | 'removed' {
  switch (categoryOf(process, type, name)) {
    case 'InProgress':
    case 'Resolved':
      return 'inProgress';
    case 'Completed':
      return 'done';
    case 'Removed':
      return 'removed';
    default:
      return 'new';
  }
}

const TASK_CATEGORIES: Record<TaskState, StateCategory> = {
  todo: 'Proposed',
  inProgress: 'InProgress',
  done: 'Completed',
  removed: 'Removed',
};
const PBI_CATEGORIES: Record<PbiState, StateCategory> = {
  new: 'Proposed',
  approved: 'Proposed',
  committed: 'InProgress',
  done: 'Completed',
  removed: 'Removed',
};

/** 書きたいアプリの状態の分類 */
export const targetCategory = (change: StateChange): StateCategory =>
  change.level === 'task' ? TASK_CATEGORIES[change.to] : PBI_CATEGORIES[change.to];

/** 変える前と後が同じ分類か(同じなら書かない。読んだときの値から決めるので、作業項目の種類は要らない) */
export function sameCategory(change: StateChange): boolean {
  const from = change.level === 'task' ? TASK_CATEGORIES[change.from] : PBI_CATEGORIES[change.from];
  return from === targetCategory(change);
}

/** 状態を変える保存で書く状態。同じ分類なら書かず、違えばその種類の状態の一覧で、その分類の最初の状態を書く */
export function stateToWrite(process: WorkItemProcess, type: string, change: StateChange): StateWrite {
  if (sameCategory(change)) return { kind: 'skip' };
  const category = targetCategory(change);
  const name = process.states.get(type)?.find((s) => s.category === category)?.name;
  return name === undefined ? { kind: 'missing' } : { kind: 'write', name };
}

/** 作業項目が完了か取り下げか(その種類の分類で) */
export function isClosed(process: WorkItemProcess, type: string, name: string): boolean {
  const category = categoryOf(process, type, name);
  return category === 'Completed' || category === 'Removed';
}

/** 作業項目が取り下げか(その種類の分類で) */
export const isRemoved = (process: WorkItemProcess, type: string, name: string): boolean => categoryOf(process, type, name) === 'Removed';

/**
 * WIQL で除く状態の名前。そのレベルのすべての種類で、完了か取り下げに入る名前だけ(計画の D6)。
 * 種類によって分類が違う名前は除かずに読み、読んだ後に分類で除く
 */
export function closedStateNames(
  process: WorkItemProcess,
  types: readonly string[],
  categories: readonly StateCategory[] = ['Completed', 'Removed'],
): string[] {
  const names = [...new Set(types.flatMap((t) => (process.states.get(t) ?? []).map((s) => s.name)))];
  return names.filter((name) =>
    types.every((t) => {
      const category = categoryOf(process, t, name);
      return category === undefined || (categories as readonly string[]).includes(category);
    }),
  );
}
