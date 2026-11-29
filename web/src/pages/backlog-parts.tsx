import type { BacklogState, SprintBadge } from '../api/backlog';
import type { TaskState } from '../api/sprint-board';

/** バックログ画面の一覧と右のペインで共有する表示(計画 backlog-list、pbi-detail) */

export const PBI_STATE_LABELS: Record<BacklogState, string> = { new: '新規', approved: '未着手', committed: '進行中', done: '完了' };
export const TASK_STATE_LABELS: Record<TaskState, string> = { todo: '未着手', inProgress: '進行中', done: '完了' };

/** スプリントの丸い番号のバッジ。計画するスプリントは目立たせ、重ねたときと読み上げで名前を出す(計画 backlog-list の Q3、Q4) */
export function SprintBadges({ sprints }: { sprints: readonly SprintBadge[] }) {
  return sprints.map((sprint) => (
    <span
      key={sprint.name}
      role="img"
      className={sprint.isPlanning ? 'sprint-badge is-planning' : 'sprint-badge'}
      aria-label={sprint.isPlanning ? `${sprint.name}(計画するスプリント)` : sprint.name}
      title={sprint.name}
    >
      {sprint.label}
    </span>
  ));
}
