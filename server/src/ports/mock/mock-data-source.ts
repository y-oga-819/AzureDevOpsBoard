import { Pbi } from '../../domain/work-item/pbi.js';
import { Task } from '../../domain/work-item/task.js';
import { isSprintNotesTask } from '../../domain/sprint-notes/sprint-notes.js';
import type { DataSource, MovePosition, NewPbi, NewTask, SaveResult } from '../data-source.js';
import type { DataSourceSeed } from '../seed.js';
import type { PbiDto, Person, SprintDto, TaskDto } from '../types.js';

export interface MockDataSourceOptions {
  seed: DataSourceSeed;
  /** 保存したときの「変わった時刻」に使う。テストで固定できるよう引数で受け取る */
  now: () => Date;
  /** 保存した人として残す人。既定はログインしている人(seed.me)。テストで他の人の保存を作れるよう引数で受け取る */
  editor?: () => Person;
}

/**
 * モック版(ADR-0008)。seed をメモリに持ち、DevOps と同じように rev と版で競合を返す。
 * データベースもファイルも持たない(ADR-0004)。インスタンスごとに seed の写しから始まる。
 */
export function createMockDataSource({ seed, now, editor = () => seed.me }: MockDataSourceOptions): DataSource {
  const createdAt = now().toISOString();
  /** タスクを最後に変えた人。サンプルデータには記録が無いので、保存か作成するまでは無い(計画 external-change-notice) */
  const taskEditors = new Map<number, Person>();
  const tasks = new Map<number, TaskDto>(seed.tasks.map((t) => [t.id, { ...structuredClone(t), rev: 1, changedAt: createdAt }]));
  const pbis = new Map<number, PbiDto>(
    seed.pbis.map((p) => [p.id, { ...structuredClone(p), featureId: p.featureId ?? null, rev: 1, changedAt: createdAt }]),
  );
  const backlogOrder = seed.pbis.map((p) => p.id);
  let nextId = Math.max(0, ...tasks.keys(), ...pbis.keys()) + 1;

  const saveTask = (task: Task): SaveResult<Task> => {
    const current = tasks.get(task.id);
    if (current === undefined) return { kind: 'notFound' };
    if (current.rev !== task.rev) return { kind: 'conflict', latest: Task.fromDto(current) };
    const change = task.changedFields();
    if (Object.keys(change).length === 0) return { kind: 'saved', value: Task.fromDto(current) };
    const updated: TaskDto = { ...current, ...change, rev: current.rev + 1, changedAt: now().toISOString() };
    tasks.set(task.id, updated);
    taskEditors.set(task.id, structuredClone(editor()));
    return { kind: 'saved', value: Task.fromDto(updated) };
  };

  /** 読み取りに返すタスク。取り下げたタスクとメモ用のタスクは返さない(ポートの約束。計画 task-parking、sprint-notes の D5) */
  const readable = (t: TaskDto) => t.state !== 'removed' && !isSprintNotesTask(t.tags);
  const live = () => [...tasks.values()].filter(readable);

  return {
    query: {
      whoAmI: async () => structuredClone(seed.me),
      listTeamMembers: async () => structuredClone([...seed.members]),
      listSprints: async () => ({ rootPath: seed.rootPath, sprints: [...seed.sprints].sort(byStartDate).map((s) => ({ ...s })) }),
      getTeamCalendar: async (sprintId) => ({
        workingDays: [...seed.workingDays],
        daysOff: structuredClone([...(seed.teamDaysOff.find((d) => d.sprintId === sprintId)?.daysOff ?? [])]),
      }),
      listSprintWorkItems: async (iterationPath) => {
        const inSprint = live().filter((t) => t.iterationPath === iterationPath);
        const parentIds = new Set(inSprint.map((t) => t.parentId));
        // タスクは seed の順(= タスクの順)、親の PBI はバックログの順
        const parents = backlogOrder.filter((id) => parentIds.has(id)).flatMap((id) => pbis.get(id) ?? []);
        return { tasks: clone(inSprint), parents: clone(parents) };
      },
      listBacklog: async () => {
        const open = backlogOrder
          .map((id) => pbis.get(id))
          .filter((p): p is PbiDto => p !== undefined && p.state !== 'done' && p.state !== 'removed');
        const openIds = new Set(open.map((p) => p.id));
        const all = live();
        return {
          pbis: clone(open),
          tasks: clone(all.filter((t) => t.parentId !== null && openIds.has(t.parentId))),
          teamTasks: clone(all.filter((t) => t.parentId === null && t.state !== 'done')),
        };
      },
      getTask: async (id) => {
        const task = tasks.get(id);
        // 取り下げたタスクは読み取りに返さない(タスク詳細に出さない。計画 task-parking)
        if (task === undefined || !readable(task)) return null;
        const parent = task.parentId === null ? undefined : pbis.get(task.parentId);
        return {
          task: structuredClone(task),
          parent: parent === undefined ? null : structuredClone(parent),
          changedBy: structuredClone(taskEditors.get(id) ?? null),
        };
      },
      listChildTasks: async (pbiId) => clone(live().filter((t) => t.parentId === pbiId)),
      listTasks: async (ids) => {
        const found = ids.flatMap((id) => tasks.get(id) ?? []).filter(readable);
        return clone(found);
      },
      listChangedSince: async (since) => {
        const after = (item: { changedAt: string }) => new Date(item.changedAt).getTime() > since.getTime();
        // 取り下げたタスクは変わったものとして返す(取り下げを取り込むため)。メモ用のタスクは返さない(ADR-0024)
        const changedTasks = [...tasks.values()].filter((t) => after(t) && !isSprintNotesTask(t.tags));
        return { tasks: clone(changedTasks), pbis: clone([...pbis.values()].filter(after)) };
      },
      // Epic と Feature は読み取り専用で変わらないので、seed から毎回作る。モック版にはエリアが無いので、チームの範囲かは seed の値で決める(計画 epic-feature-read)
      listEpicsAndFeatures: async () => ({
        epics: (seed.epics ?? []).flatMap(({ state, inTeamScope = true, ...e }) =>
          state === 'removed' ? [] : [{ ...e, state, inTeamScope }],
        ),
        features: (seed.features ?? []).flatMap(({ state, inTeamScope = true, ...f }) =>
          state === 'removed' ? [] : [{ ...f, predecessorIds: [...f.predecessorIds], state, inTeamScope }],
        ),
      }),
      listPbisOfFeatures: async (featureIds) => {
        const wanted = new Set(featureIds);
        const under = backlogOrder
          .map((id) => pbis.get(id))
          .filter((p): p is PbiDto => p !== undefined && p.state !== 'removed' && p.featureId !== null && wanted.has(p.featureId));
        return clone(under);
      },
      findSprintNotes: async (iterationPath) => {
        const notes = [...tasks.values()]
          .filter((t) => t.state !== 'removed' && t.iterationPath === iterationPath && isSprintNotesTask(t.tags))
          .sort((a, b) => a.id - b.id);
        return notes[0] === undefined ? null : structuredClone(notes[0]);
      },
    },
    tasks: {
      get: async (id) => {
        const dto = tasks.get(id);
        return dto === undefined ? null : Task.fromDto(dto);
      },
      save: async (task) => saveTask(task),
      // DevOps の $batch と同じく、1 件ずつ独立に保存する(全体は 1 つのトランザクションにならない)
      create: async (input: NewTask) => {
        const dto: TaskDto = {
          id: nextId++,
          rev: 1,
          changedAt: now().toISOString(),
          title: input.title,
          state: 'todo',
          assignedTo: null,
          iterationPath: input.iterationPath,
          description: input.description ?? '',
          parentId: input.parentId,
          predecessorIds: [],
          tags: [...(input.tags ?? [])],
        };
        tasks.set(dto.id, dto);
        taskEditors.set(dto.id, structuredClone(editor()));
        return Task.fromDto(dto);
      },
    },
    pbis: {
      get: async (id) => {
        const dto = pbis.get(id);
        return dto === undefined ? null : Pbi.fromDto(dto);
      },
      save: async (pbi) => {
        const current = pbis.get(pbi.id);
        if (current === undefined) return { kind: 'notFound' };
        if (current.rev !== pbi.rev) return { kind: 'conflict', latest: Pbi.fromDto(current) };
        const change = pbi.changedFields();
        if (Object.keys(change).length === 0) return { kind: 'saved', value: Pbi.fromDto(current) };
        const updated: PbiDto = { ...current, ...change, rev: current.rev + 1, changedAt: now().toISOString() };
        pbis.set(pbi.id, updated);
        return { kind: 'saved', value: Pbi.fromDto(updated) };
      },
      create: async (input: NewPbi) => {
        const dto: PbiDto = {
          id: nextId++,
          rev: 1,
          changedAt: now().toISOString(),
          title: input.title,
          state: 'new',
          featureId: input.featureId,
          iterationPath: seed.rootPath,
          description: '',
          acceptanceCriteria: '',
        };
        pbis.set(dto.id, dto);
        backlogOrder.push(dto.id);
        return Pbi.fromDto(dto);
      },
      move: async (id: number, position: MovePosition) => {
        const target = 'before' in position ? position.before : position.after;
        if (!backlogOrder.includes(id) || !backlogOrder.includes(target) || id === target) return { kind: 'notFound' };
        backlogOrder.splice(backlogOrder.indexOf(id), 1);
        const at = backlogOrder.indexOf(target) + ('before' in position ? 0 : 1);
        backlogOrder.splice(at, 0, id);
        return { kind: 'moved' };
      },
    },
  };
}

/** 開始日の順。日付の無いスプリントは最後 */
function byStartDate(a: SprintDto, b: SprintDto): number {
  if (a.startDate === b.startDate) return 0;
  if (a.startDate === null) return 1;
  if (b.startDate === null) return -1;
  return a.startDate < b.startDate ? -1 : 1;
}

function clone<T>(items: T[]): T[] {
  return structuredClone(items);
}
