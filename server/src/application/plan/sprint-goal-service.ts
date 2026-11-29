import { plannableSprints } from '../../domain/sprint/sprint-plan.js';
import { goalOf, newSprintPage, sprintGoal, sprintPagePath, withSprintGoal } from '../../domain/wiki/sprint-page.js';
import { WikiPage } from '../../domain/wiki/wiki-page.js';
import { mergeField } from '../../domain/work-item/field-merge.js';
import { keepBoth } from '../../domain/work-item/keep-both.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';

export type SaveGoalResult =
  /** 保存した。最新がもう同じ値なら保存せずに saved */
  | { kind: 'saved'; goal: string }
  /** 行の先頭に「##」がある(次の節の見出しになる) */
  | { kind: 'invalidGoal'; reason: 'heading' }
  /** 他の人が先にゴールを変えていた。何も保存していない。both は「両方を残して編集」の内容 */
  | { kind: 'conflict'; latest: string; both: string }
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

/** ページの今のゴール。ページか見出しが無ければ '' */
const goalOfPage = (page: WikiPage | null) => (page === null ? '' : (sprintGoal(page.content) ?? ''));

/**
 * 計画のペインでスプリントゴールを保存するユースケース(計画 sprint-goal)。
 * Wiki のスプリントページを読み直し、ゴールの節で元にした値(base)・自分・最新を比べ、ゴールの節だけを書き換える。
 * ページが無ければ、ゴールの節だけのページを作る。保存の直前に他の更新が入ったら(版の競合、作られた、消された)、読み直して 1 回だけ当て直す。
 * 受け取った値は応答の中だけで返し、ログには出さない
 */
export function createSprintGoalService(data: DataSource, settings: SettingsStore, today: () => string) {
  return {
    saveGoal: async (sprintId: string, base: string, input: string): Promise<SaveGoalResult> => {
      const load = await settings.load();
      if (load.kind !== 'saved') return { kind: 'notConfigured' };
      try {
        const check = goalOf(input);
        if (check.kind === 'heading') return { kind: 'invalidGoal', reason: 'heading' };
        const mine = check.goal;
        // 受け取った id は選べるスプリントの一覧と照らし、見つけたスプリントのパスだけでページの場所を決める(計画 sprint-navigation の D9)
        const { sprints } = await data.query.listSprints();
        const found = plannableSprints(sprints, today()).find((p) => p.sprint.id === sprintId);
        if (found === undefined) return { kind: 'sprintNotFound' };
        const path = sprintPagePath(load.settings.team.name, found.sprint.path);

        const attempt = async (retry: boolean): Promise<SaveGoalResult> => {
          const page = await data.wikiPages.get(path);
          const latest = goalOfPage(page);
          const merge = mergeField({ base: base.trim(), mine, latest });
          if (merge === 'unchanged') return { kind: 'saved', goal: latest };
          if (merge === 'conflict') return { kind: 'conflict', latest, both: keepBoth({ mine, latest }) };
          const next = page === null ? WikiPage.create(path, newSprintPage(mine)) : page.replaceContent(withSprintGoal(page.content, mine));
          const saved = await data.wikiPages.save(next);
          if (saved.kind === 'saved') return { kind: 'saved', goal: goalOfPage(saved.value) };
          if (retry) return attempt(false);
          throw new DataSourceError('unavailable', '保存の直前に他の更新が続きました');
        };
        return await attempt(true);
      } catch (err) {
        if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
        throw err;
      }
    },
  };
}
