import type { TaskDetail } from '../api/tasks';
import { clock } from './task-edits';

/** お知らせに出す項目。詳細で変えられる項目だけ(計画 external-change-notice の Q3) */
export type ChangedField = 'title' | 'state' | 'sprint' | 'parent' | 'assignee' | 'memo' | 'dependency';
/** 項目の様子。取り込んだ・書きかけを残している・比較パネルを出している */
export type FieldStatus = 'applied' | 'draft' | 'panel';

/** 開いている間に読み直して分かった、他の人の変更。by は最後に変えた人の表示名(読めなければ null)、at は ISO 8601 */
export interface ExternalChange {
  fields: ChangedField[];
  by: string | null;
  at: string;
}

const FIELDS: readonly ChangedField[] = ['title', 'state', 'sprint', 'parent', 'assignee', 'memo', 'dependency'];
const LABELS: Record<ChangedField, string> = {
  title: 'タイトル',
  state: '状態',
  sprint: 'スプリント',
  parent: '親ストーリー',
  assignee: '担当',
  memo: 'メモ',
  dependency: '依存するタスク',
};

/** 画面に出している値を比べられる形にする(担当は表示名と自分か、スプリントは id、親は番号。計画 task-move) */
const shownValue = (task: TaskDetail, field: ChangedField): string => {
  switch (field) {
    case 'assignee':
      return JSON.stringify([task.assignee?.displayName ?? null, task.assignedToMe]);
    case 'sprint':
      return JSON.stringify(task.sprintId);
    case 'parent':
      return JSON.stringify(task.parent?.id ?? null);
    // 依存の先の番号だけで比べる。依存の先の状態が変わっただけでは知らせない(計画 task-dependency の D6)
    case 'dependency':
      return JSON.stringify(task.predecessors.map((p) => p.id).sort((a, b) => a - b));
    default:
      return JSON.stringify(task[field]);
  }
};

/**
 * 前に出していた詳細と、読み直した詳細を比べる(計画 external-change-notice)。
 * 他の人の変更か(byMe)はサーバーが利用者の ID で決める。ここは画面に出している値のどれが変わったかだけを見る。
 * 前に出していた値には自分の保存の結果が入っているので、自分の保存は差分に出ない
 */
export function externalChange(shown: TaskDetail, latest: TaskDetail): ExternalChange | null {
  if (latest.lastChange.byMe) return null;
  const fields = FIELDS.filter((f) => shownValue(shown, f) !== shownValue(latest, f));
  return fields.length === 0 ? null : { fields, by: latest.lastChange.by, at: latest.lastChange.at };
}

/** 「状態とメモ」「タイトル、状態とメモ」 */
const list = (fields: readonly ChangedField[]) => {
  const labels = fields.map((f) => LABELS[f]);
  return labels.length <= 1 ? labels.join('') : `${labels.slice(0, -1).join('、')}と${labels.at(-1)}`;
};

const GUIDE: Record<FieldStatus, string> = {
  applied: 'は取り込み済みです。',
  draft: 'は書きかけを残しています。入力欄を離れると、DevOps の内容と比べます。',
  panel: 'は競合のパネルで選んでください。',
};

/** お知らせの文。案内は、出したときではなく今の項目の様子で書く(書きかけを捨てれば、入力欄には最新が出ている) */
export function changeMessage(change: ExternalChange, statusOf: (field: ChangedField) => FieldStatus): string {
  const time = clock(new Date(change.at));
  const head =
    change.by === null
      ? `DevOps で${list(change.fields)}が変更されました(${time})。`
      : `${change.by} が DevOps で${list(change.fields)}を変更しました(${time})。`;
  const guides = (['applied', 'draft', 'panel'] as const).flatMap((status) => {
    const fields = change.fields.filter((f) => statusOf(f) === status);
    return fields.length === 0 ? [] : [`${list(fields)}${GUIDE[status]}`];
  });
  return head + guides.join('');
}
