import { badgeLabel } from '../backlog/backlog-list.js';
import { pbiIteration, pbiState } from '../work-item/pbi-rollup.js';
import type { EpicDto, FeatureDto, PbiDto, SprintDto, TaskDto } from '../../ports/types.js';

/**
 * 線表(計画 feature-timeline)。選んだアプリ(Epic)の Feature を、Feature どうしの依存(Predecessor)から列に並べ、
 * 後に続く未完了の Feature の件数とボトルネックを決める。着手の順を強制するものではなく、話すきっかけにする(2026-11-30 Yuki)。
 */

/** 線表で選ぶアプリ。番号か、アプリ(Epic)の無い Feature をまとめた 'none' */
export type AppSelection = number | 'none';

export interface AppOption {
  id: AppSelection;
  /** 'none' のときは null(画面が文言を決める) */
  title: string | null;
  done: boolean;
}

export interface TimelineStory {
  id: number;
  title: string;
  state: Exclude<PbiDto['state'], 'removed'>;
  /** チームのスプリントに入っていれば、そのバッジ。ルートか、チームのスプリントでなければ null */
  sprint: { label: string; name: string } | null;
}

export interface TimelineFeature {
  id: number;
  title: string;
  /** 1 から。完了した Feature は 0 */
  column: number;
  done: boolean;
  /** 同じアプリの中の先の Feature(完了も含む)。矢印と前後の強調に使う */
  predecessorIds: number[];
  /** 依存を後ろへたどった、同じアプリの未完了の Feature の件数(間接を含む。自分は含まない) */
  afterCount: number;
  isBottleneck: boolean;
  /** 別のアプリの未完了の Feature への依存。appTitle はアプリが無ければ null */
  external: { id: number; title: string; appTitle: string | null }[];
  stories: TimelineStory[];
  storyCounts: { total: number; done: number; inProgress: number };
}

export interface Timeline {
  features: TimelineFeature[];
  /** 循環ごとの Feature の番号(バックログの順) */
  cycles: number[][];
  /** none: 同じアプリの Feature どうしの依存が無い。noBottleneck: 依存はあるが後に続く件数が 1 件以下。bottleneck: ボトルネックあり */
  dependency: 'none' | 'noBottleneck' | 'bottleneck';
}

export interface TimelineInput {
  epics: readonly EpicDto[];
  /** ポートが返した Feature の全部(バックログの順) */
  features: readonly FeatureDto[];
  selected: AppSelection;
  /** 選んだアプリの Feature の下の Story(取り下げを除く。バックログの順) */
  stories: readonly PbiDto[];
  sprints: readonly SprintDto[];
}

/** 親のアプリが無いか、アプリが一覧に無い、チームの範囲の Feature(計画の D14) */
const isOrphan = (f: FeatureDto, epicIds: ReadonlySet<number>) => f.inTeamScope && (f.epicId === null || !epicIds.has(f.epicId));

/** 選んだアプリの Feature */
export function featuresOf(epics: readonly EpicDto[], features: readonly FeatureDto[], selected: AppSelection): FeatureDto[] {
  const epicIds = new Set(epics.map((e) => e.id));
  return features.filter((f) => (selected === 'none' ? isOrphan(f, epicIds) : f.epicId === selected));
}

/**
 * アプリの候補と、選ぶアプリ(計画の D3、D14)。requested は URL の指定(番号の文字列か 'none')。
 * 候補はチームの範囲の Epic(完了も含む)と、アプリの無い Feature があれば最後に 'none'
 */
export function chooseApp(
  epics: readonly EpicDto[],
  features: readonly FeatureDto[],
  requested: string | null,
): { options: AppOption[]; selected: AppSelection | null } {
  const epicIds = new Set(epics.map((e) => e.id));
  const options: AppOption[] = epics.filter((e) => e.inTeamScope).map((e) => ({ id: e.id, title: e.title, done: e.state === 'done' }));
  if (features.some((f) => isOrphan(f, epicIds))) options.push({ id: 'none', title: null, done: false });
  const wanted: AppSelection | null =
    requested === 'none' ? 'none' : requested !== null && /^\d+$/.test(requested) ? Number(requested) : null;
  const fallback = options.find((o) => o.id !== 'none' && !o.done) ?? options[0];
  const selected = options.find((o) => o.id === wanted) ?? fallback;
  return { options, selected: selected?.id ?? null };
}

/**
 * バックログにある Story の状態とスプリントを、バックログ画面と同じく子タスクから計算した値にする(計画 devops-timeline-read の D2)。
 * バックログに無い Story(完了、チームのエリアの外)は子タスクを読んでいないので、Story 自身の値のまま
 */
export function storiesAsInBacklog(
  stories: readonly PbiDto[],
  backlog: { pbis: readonly PbiDto[]; tasks: readonly TaskDto[] },
  sprints: readonly SprintDto[],
): PbiDto[] {
  const inBacklog = new Set(backlog.pbis.map((p) => p.id));
  const byParent = new Map<number, TaskDto[]>();
  for (const task of backlog.tasks) {
    if (task.parentId === null) continue;
    byParent.set(task.parentId, [...(byParent.get(task.parentId) ?? []), task]);
  }
  return stories.map((story) => {
    if (!inBacklog.has(story.id)) return story;
    const tasks = byParent.get(story.id) ?? [];
    // どのスプリントにも入っていなければ、空のパス(どのスプリントのバッジも付かない)にする
    return {
      ...story,
      state: pbiState({ current: story.state, tasks, sprints }),
      iterationPath: pbiIteration({ tasks, sprints, rootPath: '' }),
    };
  });
}

/** Story のバッジ。チームのスプリントに入っていなければ null */
const storyOf = (pbi: PbiDto, sprints: readonly SprintDto[]): TimelineStory => {
  const sprint = sprints.find((s) => s.path === pbi.iterationPath);
  return {
    id: pbi.id,
    title: pbi.title,
    state: pbi.state === 'removed' ? 'new' : pbi.state,
    sprint: sprint === undefined ? null : { label: badgeLabel(sprint.name), name: sprint.name },
  };
};

/**
 * Feature の無い Story: 未完了の Story のうち、親が無いか、親の番号が Feature の一覧に無いもの(計画 feature-timeline の D8)。
 * 未完了かは Story 自身の状態で見て、出す状態とスプリントは子タスクから計算する。子タスクが全部完了なら、バックログ画面と同じく完了として残す(計画 devops-timeline-read の D2)
 */
export function looseStories(
  backlog: { pbis: readonly PbiDto[]; tasks: readonly TaskDto[] },
  features: readonly FeatureDto[],
  sprints: readonly SprintDto[],
): TimelineStory[] {
  const featureIds = new Set(features.map((f) => f.id));
  const loose = backlog.pbis.filter(
    (p) => p.state !== 'done' && p.state !== 'removed' && (p.featureId === null || !featureIds.has(p.featureId)),
  );
  return storiesAsInBacklog(loose, backlog, sprints).map((p) => storyOf(p, sprints));
}

/** 互いにたどり着ける集まり(強連結成分。Tarjan の方法)。edges は番号 → 先の番号 */
function stronglyConnected(ids: readonly number[], edges: ReadonlyMap<number, readonly number[]>): number[][] {
  let index = 0;
  const order = new Map<number, number>();
  const low = new Map<number, number>();
  const stack: number[] = [];
  const onStack = new Set<number>();
  const groups: number[][] = [];
  const visit = (v: number) => {
    order.set(v, index);
    low.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of edges.get(v) ?? []) {
      if (!order.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v) ?? 0, low.get(w) ?? 0));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v) ?? 0, order.get(w) ?? 0));
      }
    }
    if (low.get(v) === order.get(v)) {
      const group: number[] = [];
      let w: number | undefined;
      do {
        w = stack.pop();
        if (w === undefined) break;
        onStack.delete(w);
        group.push(w);
      } while (w !== v);
      groups.push(group);
    }
  };
  for (const v of ids) if (!order.has(v)) visit(v);
  return groups;
}

/** 線表を組み立てる(計画の D4〜D7、D12、D13) */
export function featureTimeline({ epics, features, selected, stories, sprints }: TimelineInput): Timeline {
  const mine = featuresOf(epics, features, selected);
  const mineIds = new Set(mine.map((f) => f.id));
  const position = new Map(mine.map((f, i) => [f.id, i]));
  const byId = new Map(features.map((f) => [f.id, f]));
  const epicTitle = new Map(epics.map((e) => [e.id, e.title]));

  const storiesOf = new Map<number, PbiDto[]>();
  for (const s of stories) {
    if (s.featureId === null || !mineIds.has(s.featureId) || s.state === 'removed') continue;
    storiesOf.set(s.featureId, [...(storiesOf.get(s.featureId) ?? []), s]);
  }
  // Feature の完了: 状態が完了か、Story が 1 件以上あって全部完了(D4)
  const done = new Set(
    mine
      .filter((f) => {
        const own = storiesOf.get(f.id) ?? [];
        return f.state === 'done' || (own.length > 0 && own.every((s) => s.state === 'done'));
      })
      .map((f) => f.id),
  );

  // 同じアプリの中の先の Feature(自分は除く)
  const sameAppPreds = new Map(mine.map((f) => [f.id, f.predecessorIds.filter((p) => p !== f.id && mineIds.has(p))]));
  // 列と件数をたどる依存: どちらも未完了のもの(完了した Feature で鎖が切れる。D7)
  const activePreds = new Map(
    mine.filter((f) => !done.has(f.id)).map((f) => [f.id, (sameAppPreds.get(f.id) ?? []).filter((p) => !done.has(p))]),
  );
  const open = [...activePreds.keys()];
  const byOrder = (a: number, b: number) => (position.get(a) ?? 0) - (position.get(b) ?? 0);

  // 循環: 2 件以上の強連結成分と、自分へのリンク(D6)
  const groups = stronglyConnected(open, activePreds).filter((g) => g.length > 1);
  const inCycle = new Set(groups.flat());
  const selfLoops = mine.filter((f) => f.predecessorIds.includes(f.id)).map((f) => [f.id]);
  const cycles = [...groups.map((g) => [...g].sort(byOrder)), ...selfLoops].sort((a, b) => byOrder(a[0] ?? 0, b[0] ?? 0));

  // 列: 循環の外は、未完了の先(循環の中を除く)の列の最大 + 1。循環の中は、循環の外の列の最大 + 1(最小 2)
  const column = new Map<number, number>();
  const columnOf = (id: number): number => {
    const known = column.get(id);
    if (known !== undefined) return known;
    const preds = (activePreds.get(id) ?? []).filter((p) => !inCycle.has(p));
    const value = preds.length === 0 ? 1 : Math.max(...preds.map(columnOf)) + 1;
    column.set(id, value);
    return value;
  };
  for (const id of open) if (!inCycle.has(id)) columnOf(id);
  const cycleColumn = Math.max(1, ...column.values()) + 1;
  for (const id of inCycle) column.set(id, cycleColumn);

  // 後に続く件数: 未完了どうしの依存を後ろへたどる(自分は数えない)
  const successors = new Map<number, number[]>();
  for (const [id, preds] of activePreds) for (const p of preds) successors.set(p, [...(successors.get(p) ?? []), id]);
  const afterCount = new Map(
    open.map((id) => {
      const seen = new Set<number>();
      const walk = (v: number) => {
        for (const n of successors.get(v) ?? []) {
          if (n === id || seen.has(n)) continue;
          seen.add(n);
          walk(n);
        }
      };
      walk(id);
      return [id, seen.size];
    }),
  );
  const most = Math.max(0, ...afterCount.values());
  const hasDependency = [...sameAppPreds.values()].some((preds) => preds.length > 0);

  return {
    features: mine.map((f) => {
      const own = storiesOf.get(f.id) ?? [];
      const count = afterCount.get(f.id) ?? 0;
      return {
        id: f.id,
        title: f.title,
        column: done.has(f.id) ? 0 : (column.get(f.id) ?? 1),
        done: done.has(f.id),
        predecessorIds: sameAppPreds.get(f.id) ?? [],
        afterCount: count,
        isBottleneck: most >= 2 && count === most,
        // 別のアプリの未完了の Feature(D5)。一覧に無い番号は無視する
        external: f.predecessorIds.flatMap((p) => {
          const other = byId.get(p);
          if (other === undefined || mineIds.has(p) || other.state === 'done') return [];
          return [{ id: other.id, title: other.title, appTitle: other.epicId === null ? null : (epicTitle.get(other.epicId) ?? null) }];
        }),
        stories: own.map((s) => storyOf(s, sprints)),
        storyCounts: {
          total: own.length,
          done: own.filter((s) => s.state === 'done').length,
          inProgress: own.filter((s) => s.state === 'committed').length,
        },
      };
    }),
    cycles,
    dependency: !hasDependency ? 'none' : most >= 2 ? 'bottleneck' : 'noBottleneck',
  };
}
