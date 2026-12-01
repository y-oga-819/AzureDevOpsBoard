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
  return {
    ownSaves: { list: () => saves },
    data: {
      ...data,
      tasks: {
        ...data.tasks,
        save: async (task) => remember(task, await data.tasks.save(task)),
        saveAll: async (tasks) => (await data.tasks.saveAll(tasks)).map((result, i) => remember(tasks[i] ?? null, result)),
        create: async (input) => created(await data.tasks.create(input)),
      },
      pbis: {
        ...data.pbis,
        save: async (pbi) => remember(pbi, await data.pbis.save(pbi)),
        create: async (input) => created(await data.pbis.create(input)),
      },
    },
  };
}
