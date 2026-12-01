import { reorderDecision } from '../../domain/backlog/backlog-order.js';
import { featureChoices, type FeatureChoiceGroup } from '../../domain/backlog/epic-filter.js';
import { mergeField } from '../../domain/work-item/field-merge.js';
import { keepBoth } from '../../domain/work-item/keep-both.js';
import type { Pbi } from '../../domain/work-item/pbi.js';
import { MEMO_MAX_LENGTH, TITLE_MAX_LENGTH, memoOf, titleOf } from '../../domain/work-item/task-text.js';
import type { ConnectionSettings } from '../../domain/connection/settings.js';
import type { SettingsStore } from '../../ports/connection.js';
import { DataSourceError, type DataSource, type MovePosition } from '../../ports/data-source.js';
import type { PbiFields } from '../../ports/types.js';
import { saveField } from '../work-item/save-field.js';

export type CreatePbiResult =
  | { kind: 'created'; pbi: { id: number } }
  | { kind: 'invalidTitle'; reason: 'empty' }
  | { kind: 'invalidTitle'; reason: 'tooLong'; maxLength: number }
  /** 選んだ Feature が候補に無い(終わった・取り下げた・別の Epic に移った・無い)。何も作っていない */
  | { kind: 'featureNotFound' }
  | { kind: 'notConfigured' };

/** ストーリーを作るときの親の Feature の候補(計画 story-feature-on-create) */
export type FeatureChoicesResult = { kind: 'found'; groups: FeatureChoiceGroup[] } | { kind: 'notConfigured' };

export type ChangePbiTitleResult =
  | { kind: 'saved'; pbi: { id: number; title: string } }
  | { kind: 'invalidTitle'; reason: 'empty' }
  | { kind: 'invalidTitle'; reason: 'tooLong'; maxLength: number }
  /** 他の人が同じ項目を先に変えていた。何も保存していない */
  | { kind: 'conflict'; latest: { title: string } }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/** 説明と完了条件 */
export type PbiTextField = 'description' | 'acceptanceCriteria';

export type ChangePbiTextResult<F extends PbiTextField> =
  | { kind: 'saved'; pbi: { id: number } & Record<F, string> }
  | { kind: 'invalidText'; reason: 'tooLong'; maxLength: number }
  /** both は「両方を残して編集」の内容(計画 conflict-resolution) */
  | { kind: 'conflict'; latest: Record<F, string>; both: string }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

export type MovePbiResult = { kind: 'moved' } | { kind: 'notFound' } | { kind: 'notConfigured' };

export type RemovePbiResult = { kind: 'removed'; pbi: { id: number } } | { kind: 'notFound' } | { kind: 'notConfigured' };

/**
 * PBI を作る・タイトルと説明と完了条件を書く・取り下げるユースケース(計画 pbi-detail)。
 * 状態とスプリントはタスクから自動で決まるので、人が変えられる状態は取り下げだけにする。
 * 受け取った値は応答の中だけで返し、ログには出さない。
 */
export function createPbiEditService(data: DataSource, settings: SettingsStore) {
  /** 接続設定を確かめてから処理する。読んでいる途中で接続設定が消されたら notConfigured(DevOps 版は要求のたびに接続設定を読む) */
  const withSettings = async <T>(run: (saved: ConnectionSettings) => Promise<T>): Promise<T | { kind: 'notConfigured' }> => {
    const load = await settings.load();
    if (load.kind !== 'saved') return { kind: 'notConfigured' };
    try {
      return await run(load.settings);
    } catch (err) {
      if (err instanceof DataSourceError && err.kind === 'notConfigured') return { kind: 'notConfigured' };
      throw err;
    }
  };

  /**
   * 1 つの項目を、元にした値(base)と自分の値と最新の値で比べて保存する。
   * 取り下げてある PBI は書き換えない(一覧から消えた PBI に黙って書き込まない。タスクを作るときと同じ扱い。計画の D12)
   */
  const saveText = (id: number, base: string, mine: string, field: keyof Pick<PbiFields, 'title' | PbiTextField>, apply: (p: Pbi) => Pbi) =>
    saveField(
      data.pbis,
      id,
      (latest) => (latest.fields.state === 'removed' ? 'notFound' : mergeField({ base, mine, latest: latest.fields[field] })),
      apply,
    );

  const changeText = <F extends PbiTextField>(field: F, apply: (p: Pbi, value: string) => Pbi) => {
    return (id: number, base: string, input: string): Promise<ChangePbiTextResult<F>> =>
      withSettings(async () => {
        const check = memoOf(input);
        if (check.kind === 'tooLong') return { kind: 'invalidText' as const, reason: 'tooLong' as const, maxLength: MEMO_MAX_LENGTH };
        const outcome = await saveText(id, base, check.memo, field, (p) => apply(p, check.memo));
        const valueOf = (p: Pbi) => ({ [field]: p.fields[field] }) as Record<F, string>;
        switch (outcome.kind) {
          case 'saved':
            return { kind: 'saved' as const, pbi: { id: outcome.value.id, ...valueOf(outcome.value) } };
          case 'conflict':
            return {
              kind: 'conflict' as const,
              latest: valueOf(outcome.latest),
              both: keepBoth({ mine: check.memo, latest: outcome.latest.fields[field] }),
            };
          case 'notFound':
            return outcome;
        }
      });
  };

  /** 親の Feature の候補。接続設定で選んだ Epic で絞る(計画 story-feature-on-create の D2) */
  const readFeatureChoices = async (epicId: number | null) => {
    const { epics, features } = await data.query.listEpicsAndFeatures();
    return featureChoices(epics, features, epicId);
  };

  return {
    featureChoices: (): Promise<FeatureChoicesResult> =>
      withSettings(async (saved) => ({ kind: 'found' as const, groups: await readFeatureChoices(saved.epic?.id ?? null) })),

    /**
     * PBI を作る。新規の状態で、バックログの最後に入る(計画 pbi-detail の Q3)。
     * 親の Feature を選んでいれば、作る直前に候補を読み直し、候補に無ければ作らない(計画 story-feature-on-create の Q4)
     */
    createPbi: (input: string, featureId: number | null = null): Promise<CreatePbiResult> =>
      withSettings(async (saved) => {
        // タイトルの決まりはタスクと同じ(DevOps の作業項目のタイトル)
        const check = titleOf(input);
        if (check.kind === 'empty') return { kind: 'invalidTitle' as const, reason: 'empty' as const };
        if (check.kind === 'tooLong') return { kind: 'invalidTitle' as const, reason: 'tooLong' as const, maxLength: TITLE_MAX_LENGTH };
        if (featureId !== null) {
          const groups = await readFeatureChoices(saved.epic?.id ?? null);
          if (!groups.some((g) => g.features.some((f) => f.id === featureId))) return { kind: 'featureNotFound' as const };
        }
        const pbi = await data.pbis.create({ title: check.title, featureId });
        return { kind: 'created' as const, pbi: { id: pbi.id } };
      }),

    changeTitle: (id: number, base: string, input: string): Promise<ChangePbiTitleResult> =>
      withSettings(async () => {
        const check = titleOf(input);
        if (check.kind === 'empty') return { kind: 'invalidTitle' as const, reason: 'empty' as const };
        if (check.kind === 'tooLong') return { kind: 'invalidTitle' as const, reason: 'tooLong' as const, maxLength: TITLE_MAX_LENGTH };
        const outcome = await saveText(id, base, check.title, 'title', (p) => p.rename(check.title));
        switch (outcome.kind) {
          case 'saved':
            return { kind: 'saved' as const, pbi: { id: outcome.value.id, title: outcome.value.fields.title } };
          case 'conflict':
            return { kind: 'conflict' as const, latest: { title: outcome.latest.fields.title } };
          case 'notFound':
            return outcome;
        }
      }),

    /** 説明と完了条件は、前後の空白も改行もそのまま残す */
    changeDescription: changeText('description', (p, value) => p.editDescription(value)),
    changeAcceptanceCriteria: changeText('acceptanceCriteria', (p, value) => p.editAcceptanceCriteria(value)),

    /**
     * 取り下げる。今の状態がどれでも(子タスクが進行中でも)取り下げ、子タスクは変えない(計画の Q2)。
     * 保存されている状態が完了の PBI は一覧に無く、取り下げると過去の集計が変わるので、見つからないと返す(計画の D11)。
     * 他の人の変更と比べる値は無いので、保存の直前に他の更新が入ったら読み直して当て直す
     */
    remove: (id: number): Promise<RemovePbiResult> =>
      withSettings(async () => {
        const outcome = await saveField(
          data.pbis,
          id,
          (latest) => (latest.fields.state === 'done' ? 'notFound' : latest.fields.state === 'removed' ? 'unchanged' : 'apply'),
          (latest) => latest.remove(),
        );
        if (outcome.kind === 'notFound') return outcome;
        return { kind: 'removed' as const, pbi: { id } };
      }),

    /**
     * バックログの順番を変える(計画 backlog-reorder)。動かす PBI と基準の PBI の両方が一覧にあるときだけ動かす(D2)。
     * 優先順の数値は直接書かず、ポートの並べ替えに任せる(データの置き場所)
     */
    move: (id: number, position: MovePosition): Promise<MovePbiResult> =>
      withSettings(async () => {
        const targetId = 'before' in position ? position.before : position.after;
        const [moving, target] = await Promise.all([data.pbis.get(id), data.pbis.get(targetId)]);
        const decision = reorderDecision({ moving: moving?.fields.state ?? null, target: target?.fields.state ?? null });
        if (decision === 'notFound') return { kind: 'notFound' as const };
        return await data.pbis.move(id, position);
      }),
  };
}
