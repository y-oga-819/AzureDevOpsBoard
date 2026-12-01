import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import type { Person } from '../../ports/types.js';
import { businessDays, type BusinessDays } from '../../domain/sprint/business-days.js';
import { sprintBacklog, type CompletedPbi, type PbiLane, type TeamLane } from '../../domain/sprint/sprint-backlog.js';
import { adjacentSprints, selectSprint, sprintsAroundToday, type SprintRef } from '../../domain/sprint/sprint-navigation.js';
import { sprintProgress, type SprintProgress } from '../../domain/sprint/sprint-progress.js';
import { sprintSituation, type NoCurrentSprintReason } from '../../domain/sprint/sprint-situation.js';
import { sprintNotes, type SprintNotes } from '../../domain/wiki/sprint-notes.js';
import { sprintGoal, sprintPagePath } from '../../domain/wiki/sprint-page.js';

/**
 * スプリント画面のリードモデル(ADR-0011)。画面はこれを出すだけにし、件数や割合を計算し直さない。
 * 例外は、人で絞り込んだときの列の件数(見えているカードを数えるだけ。計画 sprint-board の D5)。
 */
export type SprintBoardView =
  | {
      kind: 'found';
      sprint: { id: string; name: string; startDate: string; finishDate: string; businessDays: BusinessDays };
      /** Wiki のスプリントページのゴール。無ければ null */
      goal: string | null;
      /** 朝会アジェンダ・NextAction・議事録(計画 sprint-notes) */
      notes: SprintNotes;
      progress: SprintProgress;
      people: Person[];
      lanes: PbiLane[];
      teamLane: TeamLane;
      completedPbis: CompletedPbi[];
      /** 並びで前後のスプリント(計画 sprint-navigation)。画面はこの id を送り返すだけ */
      previous: SprintRef | null;
      next: SprintRef | null;
      /** 今日のスプリント(currentSprint が選ぶもの)か */
      isCurrent: boolean;
      planNext: PlanNext;
    }
  /** 今日を含むスプリントが無い。today はサーバーが使った今日(計画 sprint-empty-state の D7) */
  | {
      kind: 'noCurrentSprint';
      today: string;
      reason: NoCurrentSprintReason;
      previous: SprintRef | null;
      next: SprintRef | null;
      planNext: PlanNext;
    }
  /** 指定したスプリントが一覧に無いか、正しい期間が無い(計画 sprint-navigation の D5) */
  | { kind: 'sprintNotFound' }
  /** 接続設定がまだ無い。画面は接続設定へ移る(計画の D9) */
  | { kind: 'notConfigured' };

/**
 * 次に計画するスプリント(計画 plan-entry の D1)。今日より後に始まる最初の日付のあるスプリントで、見ているスプリントによらない。
 * 無ければ null。画面は「次のスプリントを計画」「スプリント N の計画を始める」の行き先にし、id はバックログ画面へ渡すだけ
 */
export type PlanNext = { id: string; name: string } | null;

const planNextOf = (sprints: Parameters<typeof sprintsAroundToday>[0], today: string): PlanNext => {
  const after = sprintsAroundToday(sprints, today).after;
  return after === null ? null : { id: after.id, name: after.name };
};

/** スプリント画面のクエリサービス。ポートの DTO とドメインの純粋関数から、リードモデルを組み立てる */
export function createSprintBoardService(data: DataSource, settings: SettingsStore) {
  return {
    /** today は利用者の PC の日付(YYYY-MM-DD)。sprintId は見るスプリント(無ければ今日のスプリント) */
    getSprintBoard: async (today: string, sprintId?: string): Promise<SprintBoardView> => {
      // 接続設定は要求のたびに読む。無いか読めなければ、画面は接続設定へ移る(計画の D9)
      const load = await settings.load();
      if (load.kind !== 'saved') return { kind: 'notConfigured' };
      try {
        const { sprints } = await data.query.listSprints();
        let selected;
        if (sprintId === undefined) {
          const situation = sprintSituation(sprints, today);
          if (situation.kind === 'none') {
            const around = adjacentSprints(sprints, { kind: 'today', today });
            return { kind: 'noCurrentSprint', today, reason: situation.reason, ...around, planNext: planNextOf(sprints, today) };
          }
          selected = { sprint: situation.sprint, isCurrent: true };
        } else {
          // 受け取った id は一覧と照らし、見つけたスプリントの値だけを使う(計画 sprint-navigation の D9)
          selected = selectSprint(sprints, sprintId, today);
          if (selected === null) return { kind: 'sprintNotFound' };
        }
        const { sprint, isCurrent } = selected;
        const { startDate, finishDate } = sprint;
        const around = adjacentSprints(sprints, { kind: 'sprint', id: sprint.id });
        // 議題の引き継ぎに使う、並びで 1 つ前のスプリント(計画 sprint-notes の D1)
        const previous = around.previous === null ? undefined : sprints.find((s) => s.id === around.previous?.id);
        const team = load.settings.team.name;

        const [calendar, workItems, members, page, previousPage] = await Promise.all([
          data.query.getTeamCalendar(sprint.id),
          data.query.listSprintWorkItems(sprint.path),
          data.query.listTeamMembers(),
          // ページの場所のチーム名は、保存した接続設定のもの(計画の D17)
          data.query.getWikiPage(sprintPagePath(team, sprint.path)),
          previous === undefined ? null : data.query.getWikiPage(sprintPagePath(team, previous.path)),
        ]);
        const days = businessDays({ startDate, finishDate, today, ...calendar });
        const backlog = sprintBacklog({ tasks: workItems.tasks, parents: workItems.parents, members });
        return {
          kind: 'found',
          sprint: { id: sprint.id, name: sprint.name, startDate, finishDate, businessDays: days },
          goal: page === null ? null : sprintGoal(page.content),
          notes: sprintNotes(
            page?.content ?? null,
            previous === undefined ? null : { name: previous.name, content: previousPage?.content ?? null },
            { startDate, finishDate },
            today,
          ),
          progress: sprintProgress(workItems.tasks, days, startDate <= today && today <= finishDate),
          ...backlog,
          ...around,
          isCurrent,
          planNext: planNextOf(sprints, today),
        };
      } catch (err) {
        // 読んでいる途中で接続設定が消された(DevOps 版は要求のたびに接続設定を読む)
        if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
        throw err;
      }
    },
  };
}
