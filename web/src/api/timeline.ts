import { ApiFailure, failureOf } from './connection';
import type { BacklogState } from './backlog';

/**
 * 線表が呼ぶサーバーの API(GET /api/timeline)の応答の形。
 * 列、後に続く件数、ボトルネック、循環、Feature の完了はサーバーが決めて返す。画面は並べて矢印を引くだけにする(計画 feature-timeline)。
 */

/** 選ぶアプリ。番号か、アプリ(Epic)の無い Feature をまとめた 'none' */
export type AppSelection = number | 'none';

export interface AppOption {
  id: AppSelection;
  /** 'none' のときは null */
  title: string | null;
  done: boolean;
}

export interface TimelineStory {
  id: number;
  title: string;
  state: BacklogState;
  sprint: { label: string; name: string } | null;
}

export interface TimelineFeature {
  id: number;
  title: string;
  /** 1 から。完了した Feature は 0 */
  column: number;
  done: boolean;
  /** 同じアプリの中の先の Feature(完了も含む) */
  predecessorIds: number[];
  afterCount: number;
  isBottleneck: boolean;
  external: { id: number; title: string; appTitle: string | null }[];
  stories: TimelineStory[];
  storyCounts: { total: number; done: number; inProgress: number };
}

export type Timeline =
  | {
      kind: 'found';
      epics: AppOption[];
      selected: AppSelection | null;
      features: TimelineFeature[];
      cycles: number[][];
      dependency: 'none' | 'noBottleneck' | 'bottleneck';
      looseStories: TimelineStory[];
    }
  | { kind: 'notConfigured' };

/** 線表のクエリのキー。取り込みの読み直しはこの前方一致で全部を読み直す */
export const TIMELINE_QUERY = ['timeline'] as const;
export const timelineQueryKey = (epic: string | null) => [...TIMELINE_QUERY, epic] as const;

export async function fetchTimeline(epic: string | null): Promise<Timeline> {
  let response: Response;
  try {
    response = await fetch(epic === null ? '/api/timeline' : `/api/timeline?epic=${encodeURIComponent(epic)}`, {
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiFailure({ kind: 'failed' });
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiFailure(failureOf(response.status, body));
  return body as Timeline;
}
