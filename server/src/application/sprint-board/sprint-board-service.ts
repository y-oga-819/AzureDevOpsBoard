import type { SettingsStore } from '../../ports/connection.js';
import type { DataSource } from '../../ports/data-source.js';
import type { Person } from '../../ports/types.js';
import type { BusinessDays } from '../../domain/sprint/business-days.js';
import type { CompletedPbi, PbiLane, TeamLane } from '../../domain/sprint/sprint-backlog.js';
import type { SprintProgress } from '../../domain/sprint/sprint-progress.js';

/**
 * スプリント画面のリードモデル(ADR-0011)。画面はこれを出すだけにし、件数や割合を計算し直さない。
 * 例外は、人で絞り込んだときの列の件数(見えているカードを数えるだけ。計画 sprint-board の D5)。
 */
export type SprintBoardView =
  | {
      kind: 'found';
      sprint: { name: string; startDate: string; finishDate: string; businessDays: BusinessDays };
      /** Wiki のスプリントページのゴール。無ければ null */
      goal: string | null;
      progress: SprintProgress;
      people: Person[];
      lanes: PbiLane[];
      teamLane: TeamLane;
      completedPbis: CompletedPbi[];
    }
  /** 今日を含むスプリントが無い(空の状態の文言は #6) */
  | { kind: 'noCurrentSprint' }
  /** 接続設定がまだ無い。画面は接続設定へ移る(計画の D9) */
  | { kind: 'notConfigured' };

/** スプリント画面のクエリサービス。ポートの DTO とドメインの純粋関数から、リードモデルを組み立てる */
export function createSprintBoardService(data: DataSource, settings: SettingsStore) {
  return {
    /** today は利用者の PC の日付(YYYY-MM-DD) */
    getSprintBoard: async (today: string): Promise<SprintBoardView> => {
      void data;
      void settings;
      void today;
      throw new Error('未実装');
    },
  };
}
