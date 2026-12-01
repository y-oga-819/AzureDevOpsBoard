import { mergeField } from '../../domain/work-item/field-merge.js';
import { canBeParent } from '../../domain/work-item/task-move.js';
import { plannableSprints } from '../../domain/sprint/sprint-plan.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource } from '../../ports/data-source.js';
import type { SprintDto } from '../../ports/types.js';
import { saveField } from '../work-item/save-field.js';
import { liveTasks } from './live-tasks.js';
import { writeBackParent } from './parent-write-back.js';

/** タスク詳細のスプリントと親ストーリーの候補(計画 task-move の Q1、Q2) */
export type TaskChoicesView =
  { kind: 'found'; sprints: { id: string; name: string }[]; parents: { id: number; title: string }[] } | { kind: 'notConfigured' };

export type ChangeSprintResult =
  | { kind: 'saved'; task: { id: number; rev: number; sprintId: string | null; sprintName: string | null } }
  /** 他の人が先にスプリントを変えていた。何も保存せず、今のスプリントの名前を返す(チームのスプリントでなければ null) */
  | { kind: 'conflict'; latest: { sprintName: string | null } }
  /** 選んだスプリントがチームのスプリントに無い */
  | { kind: 'sprintNotFound' }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

type ParentView = { id: number; title: string | null } | null;

export type ChangeParentResult =
  | { kind: 'saved'; task: { id: number; rev: number; parent: ParentView } }
  /** 他の人が先に親を変えていた。何も保存せず、今の親を返す */
  | { kind: 'conflict'; latest: { parent: ParentView } }
  /** 選んだストーリーが無いか、完了か取り下げてある */
  | { kind: 'parentNotFound' }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/** Iteration Path のチームのスプリント。ルートやチームの外の Iteration なら null(計画 task-move の D2) */
const sprintOf = (sprints: readonly SprintDto[], iterationPath: string) => sprints.find((s) => s.path === iterationPath) ?? null;

/**
 * タスク詳細でスプリントと親ストーリーを変えるユースケース(計画 task-move)。
 * どちらも画面で見た値(base)と最新を比べ、他の人が先に同じ項目を変えていたら保存しない。保存したら、関わる親のストーリーを書き戻す
 */
export function createTaskMoveService(data: DataSource, settings: SettingsStore, today: () => string, log: (line: string) => void) {
  /** 接続設定を確かめてから処理する。読んでいる途中で接続設定が消されたら notConfigured(DevOps 版は要求のたびに接続設定を読む) */
  const withSettings = async <T>(run: () => Promise<T>): Promise<T | { kind: 'notConfigured' }> => {
    if ((await settings.load()).kind !== 'saved') return { kind: 'notConfigured' };
    try {
      return await run();
    } catch (err) {
      if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
      throw err;
    }
  };

  const parentView = async (id: number | null): Promise<ParentView> => {
    if (id === null) return null;
    const pbi = await data.pbis.get(id);
    return { id, title: pbi?.fields.title ?? null };
  };

  return {
    /** スプリントは実施中とこれからのもの(計画のペインと同じ)、ストーリーは未完了のものをバックログの優先順に。Epic では絞らない(Q2) */
    getChoices: (): Promise<TaskChoicesView> =>
      withSettings(async () => {
        const [{ sprints }, backlog] = await Promise.all([data.query.listSprints(), data.query.listBacklog()]);
        return {
          kind: 'found' as const,
          sprints: plannableSprints(sprints, today()).map(({ sprint }) => ({ id: sprint.id, name: sprint.name })),
          parents: backlog.pbis.filter(canBeParent).map((p) => ({ id: p.id, title: p.title })),
        };
      }),

    /** base は画面で見たスプリントの id、sprintId は選んだスプリントの id(null は未設定) */
    changeSprint: (id: number, base: string | null, sprintId: string | null): Promise<ChangeSprintResult> =>
      withSettings(async () => {
        const { sprints, rootPath } = await data.query.listSprints();
        // 受け取った id は一覧と照らし、見つけたスプリントのパスだけを使う(計画 sprint-navigation の D9)
        const target = sprintId === null ? null : (sprints.find((s) => s.id === sprintId) ?? null);
        if (sprintId !== null && target === null) return { kind: 'sprintNotFound' as const };
        const idOf = (path: string) => sprintOf(sprints, path)?.id ?? null;
        const outcome = await saveField(
          liveTasks(data.tasks),
          id,
          (latest) => mergeField({ base, mine: sprintId, latest: idOf(latest.fields.iterationPath) }),
          (latest) => latest.moveToIteration(target?.path ?? rootPath),
        );
        if (outcome.kind === 'notFound') return outcome;
        if (outcome.kind === 'conflict') {
          return {
            kind: 'conflict' as const,
            latest: { sprintName: sprintOf(sprints, outcome.latest.fields.iterationPath)?.name ?? null },
          };
        }
        const saved = outcome.value;
        // 書き戻すのは、保存したときと、最新が見た値と違っていたとき(他の人が DevOps の画面で変えていれば、ストーリーはまだ書き戻されていない)
        if (saved.fields.parentId !== null && (outcome.written || idOf(saved.fields.iterationPath) !== base)) {
          await writeBackParent(data, saved.fields.parentId, log);
        }
        const now = sprintOf(sprints, saved.fields.iterationPath);
        return { kind: 'saved' as const, task: { id: saved.id, rev: saved.rev, sprintId: now?.id ?? null, sprintName: now?.name ?? null } };
      }),

    /** base は画面で見た親の番号、parentId は選んだストーリーの番号(null はなし。チームタスクにする) */
    changeParent: (id: number, base: number | null, parentId: number | null): Promise<ChangeParentResult> =>
      withSettings(async () => {
        if (parentId !== null) {
          const parent = await data.pbis.get(parentId);
          if (parent === null || !canBeParent(parent.fields)) return { kind: 'parentNotFound' as const };
        }
        const outcome = await saveField(
          liveTasks(data.tasks),
          id,
          (latest) => mergeField({ base, mine: parentId, latest: latest.fields.parentId }),
          // スプリントは変えない(計画 task-move の Q3)
          (latest) => (parentId === null ? latest.detach() : latest.attachTo(parentId)),
        );
        if (outcome.kind === 'notFound') return outcome;
        if (outcome.kind === 'conflict')
          return { kind: 'conflict' as const, latest: { parent: await parentView(outcome.latest.fields.parentId) } };
        const saved = outcome.value;
        // 前の親と新しい親の両方を計算し直す。変わらなければ書かない(writeBackParent)
        for (const pbiId of new Set([base, saved.fields.parentId])) {
          if (pbiId !== null) await writeBackParent(data, pbiId, log);
        }
        return { kind: 'saved' as const, task: { id: saved.id, rev: saved.rev, parent: await parentView(saved.fields.parentId) } };
      }),
  };
}
