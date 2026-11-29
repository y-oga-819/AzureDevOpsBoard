import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import type { Person } from '../../ports/types.js';
import { businessDays, type BusinessDays } from '../../domain/sprint/business-days.js';
import { currentSprint } from '../../domain/sprint/current-sprint.js';
import { sprintBacklog, type CompletedPbi, type PbiLane, type TeamLane } from '../../domain/sprint/sprint-backlog.js';
import { sprintProgress, type SprintProgress } from '../../domain/sprint/sprint-progress.js';
import type { NoCurrentSprintReason } from '../../domain/sprint/sprint-situation.js';
import { sprintGoal, sprintPagePath } from '../../domain/wiki/sprint-page.js';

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
  /** 今日を含むスプリントが無い。today はサーバーが使った今日(計画 sprint-empty-state の D7) */
  | { kind: 'noCurrentSprint'; today: string; reason: NoCurrentSprintReason }
  /** 接続設定がまだ無い。画面は接続設定へ移る(計画の D9) */
  | { kind: 'notConfigured' };

/** スプリント画面のクエリサービス。ポートの DTO とドメインの純粋関数から、リードモデルを組み立てる */
export function createSprintBoardService(data: DataSource, settings: SettingsStore) {
  return {
    /** today は利用者の PC の日付(YYYY-MM-DD) */
    getSprintBoard: async (today: string): Promise<SprintBoardView> => {
      // 接続設定は要求のたびに読む。無いか読めなければ、画面は接続設定へ移る(計画の D9)
      const load = await settings.load();
      if (load.kind !== 'saved') return { kind: 'notConfigured' };
      try {
        const { sprints } = await data.query.listSprints();
        const sprint = currentSprint(sprints, today);
        if (sprint === null || sprint.startDate === null || sprint.finishDate === null)
          throw new Error('未実装(理由は sprintSituation で決める)');
        const { startDate, finishDate } = sprint;

        const [calendar, workItems, members, page] = await Promise.all([
          data.query.getTeamCalendar(sprint.id),
          data.query.listSprintWorkItems(sprint.path),
          data.query.listTeamMembers(),
          // ページの場所のチーム名は、保存した接続設定のもの(計画の D17)
          data.query.getWikiPage(sprintPagePath(load.settings.team.name, sprint.path)),
        ]);
        const days = businessDays({ startDate, finishDate, today, ...calendar });
        const backlog = sprintBacklog({ tasks: workItems.tasks, parents: workItems.parents, members });
        return {
          kind: 'found',
          sprint: { name: sprint.name, startDate, finishDate, businessDays: days },
          goal: page === null ? null : sprintGoal(page.content),
          progress: sprintProgress(workItems.tasks, days),
          ...backlog,
        };
      } catch (err) {
        // 読んでいる途中で接続設定が消された(DevOps 版は要求のたびに接続設定を読む)
        if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
        throw err;
      }
    },
  };
}
