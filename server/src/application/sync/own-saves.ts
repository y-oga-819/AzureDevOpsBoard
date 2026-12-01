import type { OwnSave } from '../../domain/sync/external-changes.js';
import type { DataSource, SaveResult } from '../../ports/data-source.js';

/**
 * このアプリで保存した作業項目の版(計画 external-changes-sync の D2)。サーバーのメモリにだけ持ち、再起動で消える(ADR-0004)。
 * データソースの保存を包む 1 か所で覚えるので、どの API から保存しても覚える。
 */
export interface OwnSaves {
  list(): readonly OwnSave[];
}

type Saved = { id: number; rev: number; changedAt: string };

export function recordOwnSaves(data: DataSource): { data: DataSource; ownSaves: OwnSaves } {
  const saves: OwnSave[] = [];
  const remember = <T extends Saved>(base: Saved | null, result: SaveResult<T>) => {
    // 何も書かなかった保存(読んだ版をそのまま返す)は覚えない。同じ版を元に同じ版を保存した記録になるため(計画 devops-process-config の D7)
    if (result.kind === 'saved' && result.value.rev !== base?.rev) {
      saves.push({ id: result.value.id, rev: result.value.rev, baseRev: base?.rev ?? null, baseChangedAt: base?.changedAt ?? null });
    }
    return result;
  };
  const created = <T extends Saved>(item: T) => {
    saves.push({ id: item.id, rev: item.rev, baseRev: null, baseChangedAt: null });
    return item;
  };
  /**
   * 保存の結果では版の分からないストーリーにも版が付く書き込み。書く前と後にそのストーリーを読み、
   * 版がちょうど 1 つ上がっていたら自分の変更として覚える。2 つ以上なら他の人の変更が混ざっているので覚えない。
   * DevOps では、親子のリンクを付け外しすると相手の親のストーリーに(計画 devops-work-item-create の D8)、並べ替えると動かしたストーリーに(計画 devops-backlog-reorder の D4)版が付く
   */
  const withBumpedPbis = async <R>(pbiIds: readonly (number | null)[], write: () => Promise<R>, wrote: (result: R) => boolean) => {
    const ids = [...new Set(pbiIds.filter((id): id is number => id !== null))];
    const before = await Promise.all(ids.map((id) => data.pbis.get(id)));
    const result = await write();
    if (!wrote(result)) return result;
    for (const parent of before) {
      if (parent === null) continue;
      const after = await data.pbis.get(parent.id);
      if (after !== null && after.rev === parent.rev + 1) {
        saves.push({ id: parent.id, rev: after.rev, baseRev: parent.rev, baseChangedAt: parent.changedAt });
      }
    }
    return result;
  };
  return {
    ownSaves: { list: () => saves },
    data: {
      ...data,
      tasks: {
        ...data.tasks,
        save: async (task) => {
          const parentChanged = task.changedFields().parentId !== undefined;
          const parents = parentChanged ? [task.original.parentId, task.fields.parentId] : [];
          return remember(
            task,
            await withBumpedPbis(
              parents,
              () => data.tasks.save(task),
              (result) => result.kind === 'saved',
            ),
          );
        },
        saveAll: async (tasks) => (await data.tasks.saveAll(tasks)).map((result, i) => remember(tasks[i] ?? null, result)),
        create: async (input) =>
          created(
            await withBumpedPbis(
              [input.parentId],
              () => data.tasks.create(input),
              () => true,
            ),
          ),
      },
      pbis: {
        ...data.pbis,
        save: async (pbi) => remember(pbi, await data.pbis.save(pbi)),
        create: async (input) => created(await data.pbis.create(input)),
        move: async (id, position) =>
          withBumpedPbis(
            [id],
            () => data.pbis.move(id, position),
            (result) => result.kind === 'moved',
          ),
      },
    },
  };
}
