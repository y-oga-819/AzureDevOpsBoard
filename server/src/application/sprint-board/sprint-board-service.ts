import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import type { Person } from '../../ports/types.js';
import { sprintBoardUrl, teamIterationsUrl } from '../../domain/connection/devops-links.js';
import { businessDays, type BusinessDays } from '../../domain/sprint/business-days.js';
import {
  outsidePredecessorIds,
  sprintBacklog,
  type CompletedPbi,
  type PbiLane,
  type TeamLane,
} from '../../domain/sprint/sprint-backlog.js';
import { adjacentSprints, selectSprint, sprintsAroundToday, type SprintRef } from '../../domain/sprint/sprint-navigation.js';
import { sprintProgress, type SprintProgress } from '../../domain/sprint/sprint-progress.js';
import { sprintSituation, type NoCurrentSprintReason } from '../../domain/sprint/sprint-situation.js';
import { closeButton } from '../../domain/sprint/sprint-close.js';
import { readSprintNotes, type SprintNotesView } from '../sprint-notes/sprint-notes-service.js';

/**
 * スプリント画面のリードモデル(ADR-0011)。画面はこれを出すだけにし、件数や割合を計算し直さない。
 * 例外は、人で絞り込んだときの列の件数(見えているカードを数えるだけ。計画 sprint-board の D5)。
 */
export type SprintBoardView =
  | {
      kind: 'found';
      sprint: { id: string; name: string; startDate: string; finishDate: string; businessDays: BusinessDays };
      /** ゴール・朝会アジェンダ・NextAction・議事録(メモ用のタスク)。メモを読めない実装なら null(計画 sprint-notes の D6) */
      notes: SprintNotesView | null;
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
      /**
       * 締めたかと、「スプリントを締める」を出すか(計画 sprint-close)。メモを読めない接続なら null
       */
      close: { closed: boolean; canClose: boolean } | null;
      /** 見ているスプリントの DevOps のタスクボード。作れない名前なら null(計画 devops-links の D1、D2) */
      devOpsUrl: string | null;
    }
  /** 今日を含むスプリントが無い。today はサーバーが使った今日(計画 sprint-empty-state の D7) */
  | {
      kind: 'noCurrentSprint';
      today: string;
      reason: NoCurrentSprintReason;
      previous: SprintRef | null;
      next: SprintRef | null;
      planNext: PlanNext;
      devOps: DevOpsEmptyLink;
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

/**
 * 空の状態から開く DevOps の画面(計画 devops-links の D3)。次に始まるスプリントがあればそのタスクボード、無ければチームの設定。
 * 作れない名前なら null
 */
export type DevOpsEmptyLink = { kind: 'sprint' | 'teamSettings'; url: string } | null;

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
            // 始まる前と合間は、案内に出している次のスプリント(sprintSituation と同じ並びで決める)を開く。
            // 無い・日付が無い・全部終わったは、スプリントを作る・直すチームの設定を開く
            const upcoming = sprintsAroundToday(sprints, today).after;
            const url = upcoming === null ? teamIterationsUrl(load.settings) : sprintBoardUrl(load.settings, upcoming.path);
            const devOps: DevOpsEmptyLink = url === null ? null : { kind: upcoming === null ? 'teamSettings' : 'sprint', url };
            return { kind: 'noCurrentSprint', today, reason: situation.reason, ...around, planNext: planNextOf(sprints, today), devOps };
          }
          selected = { sprint: situation.sprint, isCurrent: true };
        } else {
          // 受け取った id は一覧と照らし、見つけたスプリントの値だけを使う(計画 sprint-navigation の D9)
          selected = selectSprint(sprints, sprintId, today);
          if (selected === null) return { kind: 'sprintNotFound' };
        }
        const { sprint, isCurrent } = selected;
        const { startDate, finishDate } = sprint;

        const [calendar, workItems, members, notesRead] = await Promise.all([
          data.query.getTeamCalendar(sprint.id),
          data.query.listSprintWorkItems(sprint.path),
          data.query.listTeamMembers(),
          readSprintNotes(data, sprints, sprint, today),
        ]);
        const days = businessDays({ startDate, finishDate, today, ...calendar });
        const notes = notesRead?.view ?? null;
        const closeOf = () => {
          // 締めたかはメモ用のタスクで決まるので、メモを読めない実装ではボタンを出さない(計画 devops-sprint-close の D2)
          if (notesRead === null) return null;
          const { closed } = notesRead;
          const open = workItems.tasks.filter((t) => t.state === 'todo' || t.state === 'inProgress').length;
          return { closed, canClose: closeButton(sprint, today, closed, open) };
        };
        // スプリントのタスクに無い依存の先だけを読む。依存の無いスプリントでは呼ばない(計画 task-dependency の D1)
        const outside = outsidePredecessorIds(workItems.tasks);
        const predecessors = outside.length === 0 ? [] : await data.query.listTasks(outside);
        const backlog = sprintBacklog({
          tasks: workItems.tasks,
          parents: workItems.parents,
          members,
          predecessorStates: new Map(predecessors.map((t) => [t.id, t.state])),
        });
        return {
          kind: 'found',
          sprint: { id: sprint.id, name: sprint.name, startDate, finishDate, businessDays: days },
          notes,
          progress: sprintProgress(workItems.tasks, days, startDate <= today && today <= finishDate),
          ...backlog,
          ...adjacentSprints(sprints, { kind: 'sprint', id: sprint.id }),
          isCurrent,
          planNext: planNextOf(sprints, today),
          close: closeOf(),
          devOpsUrl: sprintBoardUrl(load.settings, sprint.path),
        };
      } catch (err) {
        // 読んでいる途中で接続設定が消された(DevOps 版は要求のたびに接続設定を読む)
        if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
        throw err;
      }
    },
  };
}
