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
  type Read = (id: number) => Promise<Saved | null>;
  const readPbi: Read = (id) => data.pbis.get(id);
  const readTask: Read = (id) => data.tasks.get(id);
  /**
   * 保存の結果では版の分からない作業項目にも版が付く書き込み。書く前と後にその作業項目を読み、
   * 版がちょうど 1 つ上がっていたら自分の変更として覚える。2 つ以上なら他の人の変更が混ざっているので覚えない。
   * DevOps では、親子のリンクを付け外しすると相手の親のストーリーに(計画 devops-work-item-create の D8)、並べ替えると動かしたストーリーに(計画 devops-backlog-reorder の D4)、
   * 依存のリンクを付け外しすると依存の先のタスクに(計画 devops-task-dependency の D3)版が付く
   */
  const withBumped = async <R>(
    targets: readonly { id: number | null; read: Read }[],
    write: () => Promise<R>,
    wrote: (result: R) => boolean,
  ) => {
    const unique = targets.filter(
      (t, i): t is { id: number; read: Read } => t.id !== null && targets.findIndex((o) => o.id === t.id && o.read === t.read) === i,
    );
    const before = await Promise.all(unique.map(async (t) => ({ read: t.read, item: await t.read(t.id) })));
    const result = await write();
    if (!wrote(result)) return result;
    for (const { read, item } of before) {
      if (item === null) continue;
      const after = await read(item.id);
      if (after !== null && after.rev === item.rev + 1) {
        saves.push({ id: item.id, rev: after.rev, baseRev: item.rev, baseChangedAt: item.changedAt });
      }
    }
    return result;
  };
  const pbisAt = (ids: readonly (number | null)[]) => ids.map((id) => ({ id, read: readPbi }));
  return {
    ownSaves: { list: () => saves },
    data: {
      ...data,
      tasks: {
        ...data.tasks,
        save: async (task) => {
          const changed = task.changedFields();
          const parents = changed.parentId !== undefined ? [task.original.parentId, task.fields.parentId] : [];
          // 足した依存の先と外した依存の先(どちらかにだけある番号)
          const before = task.original.predecessorIds;
          const after = task.fields.predecessorIds;
          const predecessors = [...before.filter((id) => !after.includes(id)), ...after.filter((id) => !before.includes(id))];
          return remember(
            task,
            await withBumped(
              [...pbisAt(parents), ...predecessors.map((id) => ({ id, read: readTask }))],
              () => data.tasks.save(task),
              (result) => result.kind === 'saved',
            ),
          );
        },
        create: async (input) =>
          created(
            await withBumped(
              pbisAt([input.parentId]),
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
          withBumped(
            pbisAt([id]),
            () => data.pbis.move(id, position),
            (result) => result.kind === 'moved',
          ),
      },
    },
  };
}
