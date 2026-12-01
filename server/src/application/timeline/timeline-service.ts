import type { SettingsStore } from '../../ports/connection.js';
import type { DataSource } from '../../ports/data-source.js';
import {
  chooseApp,
  featureTimeline,
  featuresOf,
  looseStories,
  storiesAsInBacklog,
  type AppOption,
  type AppSelection,
  type Timeline,
  type TimelineStory,
} from '../../domain/timeline/feature-timeline.js';

/** 線表のリードモデル(計画 feature-timeline の D1)。画面はこれを並べて矢印を引くだけにする */
export type TimelineView =
  | ({ kind: 'found'; epics: AppOption[]; selected: AppSelection | null; looseStories: TimelineStory[] } & Timeline)
  | { kind: 'notConfigured' };

/** 線表のクエリサービス。読むだけで、DevOps には書き込まない */
export function createTimelineService(data: DataSource, settings: SettingsStore) {
  return {
    /** requested は URL の epic(番号の文字列か 'none')。読むのは 2 段(計画の D2) */
    getTimeline: async (requested: string | null): Promise<TimelineView> => {
      const load = await settings.load();
      if (load.kind !== 'saved') return { kind: 'notConfigured' };
      const [{ epics, features }, { sprints }, backlog] = await Promise.all([
        data.query.listEpicsAndFeatures(),
        data.query.listSprints(),
        data.query.listBacklog(),
      ]);
      const { options, selected } = chooseApp(epics, features, requested);
      const loose = looseStories(backlog, features, sprints);
      if (selected === null)
        return { kind: 'found', epics: options, selected, looseStories: loose, features: [], cycles: [], dependency: 'none' };
      const ids = featuresOf(epics, features, selected).map((f) => f.id);
      // Story の状態とスプリントは、バックログ画面と同じく子タスクから計算した値にする(計画 devops-timeline-read の D2)
      const stories = ids.length === 0 ? [] : storiesAsInBacklog(await data.query.listPbisOfFeatures(ids), backlog, sprints);
      return {
        kind: 'found',
        epics: options,
        selected,
        looseStories: loose,
        ...featureTimeline({ epics, features, selected, stories, sprints }),
      };
    },
  };
}
