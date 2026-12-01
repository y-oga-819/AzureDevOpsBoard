import { isClosed } from '../../domain/sprint/sprint-close.js';
import { plannableSprints } from '../../domain/sprint/sprint-plan.js';
import { adjacentSprints, selectSprint } from '../../domain/sprint/sprint-navigation.js';
import {
  SPRINT_NOTES_TAG,
  agendaOf,
  applyItemChanges,
  goalOf,
  minutesDays,
  minutesOf,
  nextActionsOf,
  sprintNotes,
  sprintNotesTitle,
  withGoal,
  withMinutes,
  type ItemChange,
  type NextAction,
  type SprintNotes,
} from '../../domain/sprint-notes/sprint-notes.js';
import { mergeField } from '../../domain/work-item/field-merge.js';
import { keepBoth } from '../../domain/work-item/keep-both.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import type { SprintDto } from '../../ports/types.js';

/** スプリント画面に出すメモと、DevOps でどのタスクを見ればよいか(計画 sprint-notes の D7) */
export type SprintNotesView = SprintNotes & {
  /** メモ用のタスクの題名。まだ作っていなければ、作るときの題名 */
  taskTitle: string;
};

export type SaveItemsResult =
  /** 保存した(操作が何も変えなければ保存せずに saved)。保存後の議題と NextAction */
  { kind: 'saved'; agenda: string[]; nextActions: NextAction[] } | { kind: 'sprintNotFound' } | { kind: 'notConfigured' };

export type SaveTextResult<K extends string> =
  | ({ kind: 'saved' } & Record<K, string>)
  /** 他の人が先に同じ節(同じ日)を変えていた。何も保存していない。both は「両方を残して編集」の内容 */
  | { kind: 'conflict'; latest: string; both: string }
  | { kind: 'sprintNotFound' }
  | { kind: 'notConfigured' };

export type SaveMinutesResult =
  | SaveTextResult<'text'>
  /** 議事録を選べない日(議事録が無く、今日でもない) */
  | { kind: 'dayNotFound' };

export type SaveGoalResult = SaveTextResult<'goal'>;

/** 説明欄を読んで次の値を決める処理。next が null なら保存しない。done は保存した(か、保存しなかった)説明欄から結果を作る */
type Step<T> = (html: string) => Promise<{ next: string | null; done: (html: string) => T }>;

/**
 * メモ用のタスクを読み直して変え、rev 付きで保存する(計画 sprint-notes の D4、D7)。無ければ作る。
 * 保存の直前に他の更新が入ったら(rev の競合、取り下げられた)、読み直して 1 回だけ当て直す。
 * 作った後に番号の小さい別のメモ用のタスクがあれば(2 人が同時に初めて書いた)、そちらに当て直す。受け取った値はログに出さない
 */
async function writeNotes<T>(data: DataSource, sprint: SprintDto, step: Step<T>): Promise<T> {
  const attempt = async (retry: boolean): Promise<T> => {
    const found = await data.query.findSprintNotes(sprint.path);
    const task = found === null ? null : await data.tasks.get(found.id);
    const html = task?.fields.description ?? '';
    const { next, done } = await step(html);
    if (next === null || next === html) return done(html);
    if (task === null) {
      const created = await data.tasks.create({
        title: sprintNotesTitle(sprint.name),
        parentId: null,
        iterationPath: sprint.path,
        tags: [SPRINT_NOTES_TAG],
        description: next,
      });
      const first = await data.query.findSprintNotes(sprint.path);
      if (first === null || first.id === created.id) return done(created.fields.description);
      if (retry) return attempt(false);
    } else {
      const saved = await data.tasks.save(task.editMemo(next));
      if (saved.kind === 'saved') return done(saved.value.fields.description);
      if (retry) return attempt(false);
    }
    throw new DataSourceError('unavailable', '保存の直前に他の更新が続きました');
  };
  return attempt(true);
}

/** 読めた値を包んで返す。メモを読めない実装(DevOps 版は準備中)なら null(計画 sprint-notes の D6)。読めた値が null(メモが無い)と区別するため包む */
async function readable<T>(read: Promise<T>): Promise<{ value: T } | null> {
  try {
    return { value: await read };
  } catch (err) {
    if (err instanceof DataSourceError && err.kind === 'notImplemented') return null;
    throw err;
  }
}

/**
 * スプリント画面のメモの読み取り。メモを読めない実装なら null(計画 sprint-notes の D6)。
 * closed はメモ用のタスクが完了か(締めたか。ADR-0024、計画 sprint-close の D1)。画面のメモには入れない
 */
export async function readSprintNotes(
  data: DataSource,
  sprints: readonly SprintDto[],
  sprint: SprintDto & { startDate: string; finishDate: string },
  today: string,
): Promise<{ view: SprintNotesView; closed: boolean } | null> {
  const previousRef = adjacentSprints([...sprints], { kind: 'sprint', id: sprint.id }).previous;
  const previous = previousRef === null ? undefined : sprints.find((s) => s.id === previousRef.id);
  const both = await readable(
    Promise.all([data.query.findSprintNotes(sprint.path), previous === undefined ? null : data.query.findSprintNotes(previous.path)]),
  );
  if (both === null) return null;
  const [own, before] = both.value;
  const view = {
    ...sprintNotes(
      own?.description ?? null,
      previous === undefined ? null : { name: previous.name, html: before?.description ?? null },
      sprint,
      today,
    ),
    taskTitle: own?.title ?? sprintNotesTitle(sprint.name),
  };
  return { view, closed: isClosed(own) };
}

/** 計画のペインのゴール。無ければ ''。メモを読めない実装なら null(計画 sprint-notes の D6) */
export async function readSprintGoal(data: DataSource, sprint: SprintDto): Promise<string | null> {
  const notes = await readable(data.query.findSprintNotes(sprint.path));
  return notes === null ? null : goalOf(notes.value?.description ?? '');
}

/**
 * スプリントのメモを保存するユースケース(計画 sprint-notes)。
 * 議題・NextAction は操作を最新の説明欄に当て、ゴールと議事録は元にした値(base)・自分・最新の 3 者で比べる
 */
export function createSprintNotesService(data: DataSource, settings: SettingsStore, today: () => string) {
  /** 受け取った id はスプリントの一覧と照らし、見つけたスプリントの値だけを使う(計画 sprint-navigation の D9) */
  const target = async (sprintId: string) => {
    const load = await settings.load();
    if (load.kind !== 'saved') return { kind: 'notConfigured' as const };
    const { sprints } = await data.query.listSprints();
    const selected = selectSprint(sprints, sprintId, today());
    if (selected === null) return { kind: 'sprintNotFound' as const };
    const previousRef = adjacentSprints(sprints, { kind: 'sprint', id: sprintId }).previous;
    const previous = previousRef === null ? undefined : sprints.find((s) => s.id === previousRef.id);
    return { kind: 'found' as const, sprint: selected.sprint, previous };
  };

  const notConfiguredOnRead = (err: unknown): { kind: 'notConfigured' } => {
    if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
    throw err;
  };

  /** 節の文字を 3 者比較で保存する。read は説明欄から今の値、write は書き換えた説明欄 */
  const saveText = async <K extends string>(
    sprint: SprintDto,
    key: K,
    base: string,
    input: string,
    read: (html: string) => string,
    write: (html: string, text: string) => string,
  ): Promise<SaveTextResult<K>> => {
    const mine = input.trim();
    const saved = (text: string) => ({ kind: 'saved', [key]: text }) as SaveTextResult<K>;
    return writeNotes<SaveTextResult<K>>(data, sprint, async (html) => {
      const latest = read(html);
      const merge = mergeField({ base: base.trim(), mine, latest });
      if (merge === 'unchanged') return { next: null, done: () => saved(latest) };
      if (merge === 'conflict') return { next: null, done: () => ({ kind: 'conflict', latest, both: keepBoth({ mine, latest }) }) };
      return { next: write(html, mine), done: (after) => saved(read(after)) };
    });
  };

  return {
    /** 議題・NextAction の操作をまとめて当てる(計画 sprint-notes の D7) */
    saveItems: async (sprintId: string, changes: readonly ItemChange[]): Promise<SaveItemsResult> => {
      try {
        const found = await target(sprintId);
        if (found.kind !== 'found') return found;
        const { sprint, previous } = found;
        return await writeNotes<SaveItemsResult>(data, sprint, async (html) => {
          // 議題の節がまだ無いときだけ、前のスプリントの議題を写す
          const needsCarry = changes.some((c) => c.list === 'agenda') && agendaOf(html) === null && previous !== undefined;
          const carried = needsCarry ? await data.query.findSprintNotes(previous.path) : null;
          const next = applyItemChanges(html, changes, carried === null ? null : (agendaOf(carried.description) ?? []));
          return {
            next,
            done: (after) => ({ kind: 'saved', agenda: agendaOf(after) ?? [], nextActions: nextActionsOf(after) }),
          };
        });
      } catch (err) {
        return notConfiguredOnRead(err);
      }
    },

    /** その日の議事録を保存する(計画 sprint-notes の D7) */
    saveMinutes: async (sprintId: string, date: string, base: string, input: string): Promise<SaveMinutesResult> => {
      try {
        const found = await target(sprintId);
        if (found.kind !== 'found') return found;
        const { sprint } = found;
        const days = minutesDays((await data.query.findSprintNotes(sprint.path))?.description ?? null, sprint, today());
        if (!days.includes(date)) return { kind: 'dayNotFound' };
        const read = (html: string) => minutesOf(html).find((e) => e.date === date)?.text ?? '';
        return await saveText(sprint, 'text', base, input, read, (html, text) => withMinutes(html, date, text));
      } catch (err) {
        return notConfiguredOnRead(err);
      }
    },

    /** 計画のペインでスプリントゴールを保存する。計画できるスプリントだけ(計画 sprint-goal、sprint-notes) */
    saveGoal: async (sprintId: string, base: string, input: string): Promise<SaveGoalResult> => {
      try {
        const load = await settings.load();
        if (load.kind !== 'saved') return { kind: 'notConfigured' };
        const { sprints } = await data.query.listSprints();
        const found = plannableSprints(sprints, today()).find((p) => p.sprint.id === sprintId);
        if (found === undefined) return { kind: 'sprintNotFound' };
        return await saveText(found.sprint, 'goal', base, input, goalOf, withGoal);
      } catch (err) {
        return notConfiguredOnRead(err);
      }
    },
  };
}
