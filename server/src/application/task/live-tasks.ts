import type { Task } from '../../domain/work-item/task.js';
import type { TaskRepository } from '../../ports/data-source.js';
import type { WorkItemRepository } from '../work-item/save-field.js';

/**
 * 取り下げたタスクを「無い」として扱うリポジトリ。タスク詳細からの変更(タイトル、メモ、状態、担当)に使う。
 * 取り下げたタスクを詳細から黙って書き換えないため(計画 task-parking の D13)。取り下げはチームタスクの操作だけで行う
 */
export function liveTasks(tasks: TaskRepository): WorkItemRepository<Task> {
  return {
    get: async (id) => {
      const task = await tasks.get(id);
      return task === null || task.fields.state === 'removed' ? null : task;
    },
    save: (task) => tasks.save(task),
  };
}
