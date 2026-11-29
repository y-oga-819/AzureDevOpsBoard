import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import { backlogList, teamTaskList, type BacklogRow, type BacklogTeamTask } from '../../domain/backlog/backlog-list.js';
import { planningSprint } from '../../domain/sprint/planning-sprint.js';
import { sprintGoal, sprintPagePath } from '../../domain/wiki/sprint-page.js';
import {
  planCards,
  plannableSprints,
  previousLeftover,
  type PlanCard,
  type PlanTask,
  type PlanTiming,
} from '../../domain/sprint/sprint-plan.js';

/** 計画のペイン(計画 sprint-planning-tab)。selected が null なら選べるスプリントが無い */
export interface PlanView {
  sprints: { id: string; name: string; startDate: string; finishDate: string; timing: PlanTiming }[];
  selected: { id: string; name: string } | null;
  cards: PlanCard[];
  teamTasks: PlanTask[];
  previous: { name: string; openCount: number } | null;
  /** 選んだスプリントのゴール(Wiki のスプリントページ)。無ければ ''。Wiki を読めなかったら null(計画 sprint-goal の D11) */
  goal: string | null;
}

/** バックログ画面のリードモデル(ADR-0011)。画面はこれを出すだけにする。teamTasks は一覧の下のチームタスク(計画 task-parking)、plan は右の計画のペイン */
export type BacklogView = { kind: 'found'; pbis: BacklogRow[]; teamTasks: BacklogTeamTask[]; plan: PlanView } | { kind: 'notConfigured' };

/**
 * バックログ画面のクエリサービス(計画 backlog-list)。読むだけで、DevOps には書き込まない。
 * 保存されている PBI の状態がタスクとずれていても、計算した状態を返すだけにする(2026-11-29 Yuki が決めた。計画の Q1)
 */
export function createBacklogService(data: DataSource, settings: SettingsStore, log: (line: string) => void = () => {}) {
  /**
   * 選んだスプリントのゴール。Wiki の権限が無いか応答を読めなければ null にし、バックログ全体は失敗にしない(計画 sprint-goal の D11)。
   * 認証切れや混み合いは、ほかの読み取りも失敗するので今までどおり throw する
   */
  const readGoal = async (teamName: string, sprintPath: string): Promise<string | null> => {
    try {
      const page = await data.query.getWikiPage(sprintPagePath(teamName, sprintPath));
      return page === null ? '' : (sprintGoal(page.content) ?? '');
    } catch (err) {
      if (err instanceof DataSourceError && (err.kind === 'forbidden' || err.kind === 'unavailable')) {
        log(`スプリントゴールを読めませんでした(${err.kind}${err.detail === undefined ? '' : `、${err.detail}`})`);
        return null;
      }
      throw err;
    }
  };

  return {
    /**
     * today は利用者の PC の日付(YYYY-MM-DD)。sprintId は計画のペインで選んだスプリント。
     * 選べるスプリントに無ければ既定(計画するスプリント)にする。選んだスプリントで、一覧のバッジの青と足す先も決める(計画 sprint-planning-tab の D1)
     */
    getBacklog: async (today: string, sprintId: string | null = null): Promise<BacklogView> => {
      const load = await settings.load();
      if (load.kind !== 'saved') return { kind: 'notConfigured' };
      try {
        // ゴールの Wiki のページは、スプリントの一覧のあとに読み、一覧の読み取りと並べる(待つ段を増やさない。計画 sprint-goal)
        const sprintsAndGoal = data.query.listSprints().then(async ({ sprints, rootPath }) => {
          const options = plannableSprints(sprints, today);
          const chosen = options.find((p) => p.sprint.id === sprintId)?.sprint ?? planningSprint(sprints, today);
          const goal = chosen === null ? '' : await readGoal(load.settings.team.name, chosen.path);
          return { sprints, rootPath, options, chosen, goal };
        });
        const [backlog, { sprints, rootPath, options, chosen, goal }] = await Promise.all([data.query.listBacklog(), sprintsAndGoal]);
        const planningSprintPath = chosen?.path ?? null;
        return {
          kind: 'found',
          pbis: backlogList({ pbis: backlog.pbis, tasks: backlog.tasks, sprints, rootPath, planningSprintPath }),
          teamTasks: teamTaskList({ tasks: backlog.teamTasks, sprints, rootPath, planningSprintPath }),
          plan: {
            sprints: options.map(({ sprint, timing }) => ({
              id: sprint.id,
              name: sprint.name,
              startDate: sprint.startDate,
              finishDate: sprint.finishDate,
              timing,
            })),
            selected: chosen === null ? null : { id: chosen.id, name: chosen.name },
            ...(chosen === null
              ? { cards: [], teamTasks: [] }
              : planCards({
                  pbis: backlog.pbis,
                  tasks: backlog.tasks,
                  teamTasks: backlog.teamTasks,
                  sprints,
                  rootPath,
                  sprintPath: chosen.path,
                })),
            previous: chosen === null ? null : previousLeftover(sprints, chosen.path, [...backlog.tasks, ...backlog.teamTasks], today),
            goal,
          },
        };
      } catch (err) {
        // 読んでいる途中で接続設定が消された(DevOps 版は要求のたびに接続設定を読む)
        if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
        throw err;
      }
    },
  };
}
