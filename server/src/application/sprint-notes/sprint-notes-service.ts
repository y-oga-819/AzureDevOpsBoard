import { adjacentSprints, selectSprint } from '../../domain/sprint/sprint-navigation.js';
import {
  applyItemChanges,
  agendaItems,
  minutesDays,
  minutesEntries,
  minutesOf,
  nextActions,
  type ItemChange,
  type NextAction,
  withMinutes,
} from '../../domain/wiki/sprint-notes.js';
import { sprintPagePath } from '../../domain/wiki/sprint-page.js';
import { WikiPage } from '../../domain/wiki/wiki-page.js';
import { mergeField } from '../../domain/work-item/field-merge.js';
import { keepBoth } from '../../domain/work-item/keep-both.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import type { SprintDto } from '../../ports/types.js';

export type SaveItemsResult =
  /** 保存した(操作が何も変えなければ保存せずに saved)。保存後の議題と NextAction */
  { kind: 'saved'; agenda: string[]; nextActions: NextAction[] } | { kind: 'sprintNotFound' } | { kind: 'notConfigured' };

export type SaveMinutesResult =
  | { kind: 'saved'; text: string }
  /** 行の先頭に「##」がある(節や日の区切りになる) */
  | { kind: 'invalidMinutes'; reason: 'heading' }
  /** 他の人が先にその日の議事録を変えていた。何も保存していない */
  | { kind: 'conflict'; latest: string; both: string }
  /** 議事録を選べない日(議事録が無く、今日でもない) */
  | { kind: 'dayNotFound' }
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

/** 新しいページの先頭の機械用のコメント(データの置き場所。ゴールの新しいページと同じ) */
const NEW_PAGE = '<!-- app: {"v":1,"closedAt":null} -->\n';

const minutesOfPage = (page: WikiPage | null, date: string) =>
  page === null ? '' : (minutesEntries(page.content).find((e) => e.date === date)?.text ?? '');

/**
 * スプリント画面の朝会アジェンダ・NextAction・議事録を保存するユースケース(計画 sprint-notes)。
 * Wiki のスプリントページを読み直して、該当の節だけを書き換える。ページが無ければ作る。
 * 保存の直前に他の更新が入ったら(版の競合、作られた、消された)、読み直して 1 回だけ当て直す。受け取った値はログに出さない
 */
export function createSprintNotesService(data: DataSource, settings: SettingsStore, today: () => string) {
  /** 受け取った id は一覧と照らし、見つけたスプリントの値だけでページの場所を決める(計画 sprint-navigation の D9) */
  const target = async (sprintId: string) => {
    const load = await settings.load();
    if (load.kind !== 'saved') return { kind: 'notConfigured' as const };
    const { sprints } = await data.query.listSprints();
    const selected = selectSprint(sprints, sprintId, today());
    if (selected === null) return { kind: 'sprintNotFound' as const };
    const team = load.settings.team.name;
    const previousRef = adjacentSprints(sprints, { kind: 'sprint', id: sprintId }).previous;
    const previous: SprintDto | undefined = previousRef === null ? undefined : sprints.find((s) => s.id === previousRef.id);
    return {
      kind: 'found' as const,
      sprint: selected.sprint,
      path: sprintPagePath(team, selected.sprint.path),
      previousPath: previous === undefined ? null : sprintPagePath(team, previous.path),
    };
  };

  /** 読み直して当て、版の競合なら 1 回だけやり直す */
  const saveWith = async <T>(
    path: string,
    run: (page: WikiPage | null) => Promise<{ next: WikiPage | null; done: (saved: WikiPage | null) => T }>,
  ) => {
    const attempt = async (retry: boolean): Promise<T> => {
      const page = await data.wikiPages.get(path);
      const { next, done } = await run(page);
      if (next === null) return done(page);
      const saved = await data.wikiPages.save(next);
      if (saved.kind === 'saved') return done(saved.value);
      if (retry) return attempt(false);
      throw new DataSourceError('unavailable', '保存の直前に他の更新が続きました');
    };
    return attempt(true);
  };

  const notConfiguredOnRead = (err: unknown): { kind: 'notConfigured' } => {
    if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
    throw err;
  };

  return {
    /** 議題・NextAction の操作をまとめて当てる(計画 sprint-notes の D2、D3) */
    saveItems: async (sprintId: string, changes: readonly ItemChange[]): Promise<SaveItemsResult> => {
      try {
        const found = await target(sprintId);
        if (found.kind !== 'found') return found;
        const { path, previousPath } = found;
        const touchesAgenda = changes.some((c) => c.list === 'agenda');
        return await saveWith<SaveItemsResult>(path, async (page) => {
          const content = page?.content ?? NEW_PAGE;
          // 議題の節がまだ無いときだけ、前のスプリントのページの議題を写す(D1)
          const needsCarry = touchesAgenda && agendaItems(content) === null && previousPath !== null;
          const carried = needsCarry ? ((await data.wikiPages.get(previousPath)) ?? null) : null;
          const after = applyItemChanges(content, changes, carried?.content ?? null);
          const done = (saved: WikiPage | null) => ({
            kind: 'saved' as const,
            agenda: saved === null ? [] : (agendaItems(saved.content) ?? []),
            nextActions: saved === null ? [] : nextActions(saved.content),
          });
          if (after === (page?.content ?? null) || (page === null && after === NEW_PAGE)) return { next: null, done };
          return { next: page === null ? WikiPage.create(path, after) : page.replaceContent(after), done };
        });
      } catch (err) {
        return notConfiguredOnRead(err);
      }
    },

    /** その日の議事録を保存する。ゴールと同じく、その日の欄で base・自分・最新を比べる(計画 sprint-notes の D4) */
    saveMinutes: async (sprintId: string, date: string, base: string, input: string): Promise<SaveMinutesResult> => {
      try {
        const check = minutesOf(input);
        if (check.kind === 'heading') return { kind: 'invalidMinutes', reason: 'heading' };
        const mine = check.text;
        const found = await target(sprintId);
        if (found.kind !== 'found') return found;
        const { path, sprint } = found;
        return await saveWith<SaveMinutesResult>(path, async (page) => {
          if (!minutesDays(page?.content ?? null, sprint, today()).includes(date)) {
            return { next: null, done: () => ({ kind: 'dayNotFound' }) };
          }
          const latest = minutesOfPage(page, date);
          const merge = mergeField({ base: base.trim(), mine, latest });
          if (merge === 'unchanged') return { next: null, done: () => ({ kind: 'saved', text: latest }) };
          if (merge === 'conflict') return { next: null, done: () => ({ kind: 'conflict', latest, both: keepBoth({ mine, latest }) }) };
          const next =
            page === null
              ? WikiPage.create(path, withMinutes(NEW_PAGE, date, mine))
              : page.replaceContent(withMinutes(page.content, date, mine));
          return { next, done: (saved) => ({ kind: 'saved', text: minutesOfPage(saved, date) }) };
        });
      } catch (err) {
        return notConfiguredOnRead(err);
      }
    },
  };
}
