import type { MovableTaskState, Person, TaskDto, TaskFields } from '../../ports/types.js';
import { changedFields } from './changed-fields.js';

/**
 * タスクの集約(作業項目 1 件。ADR-0011)。イミュータブルで、読んだときの値(original)を持つ。
 * 項目を変えるメソッドは新しいインスタンスを返し、保存は original と fields の差分だけを送る。
 */
export class Task {
  private constructor(
    readonly id: number,
    /** 読んだときの rev。保存のときに競合を確かめる */
    readonly rev: number,
    readonly changedAt: string,
    readonly original: Readonly<TaskFields>,
    readonly fields: Readonly<TaskFields>,
  ) {}

  static fromDto(dto: TaskDto): Task {
    const fields: TaskFields = {
      title: dto.title,
      state: dto.state,
      assignedTo: dto.assignedTo,
      iterationPath: dto.iterationPath,
      description: dto.description,
      parentId: dto.parentId,
      predecessorIds: [...dto.predecessorIds],
      tags: [...dto.tags],
    };
    return new Task(dto.id, dto.rev, dto.changedAt, fields, fields);
  }

  changedFields(): Partial<TaskFields> {
    return changedFields(this.original, this.fields);
  }

  /** 状態を動かす。取り下げは remove だけで行う(チームタスクかを確かめる経路を 1 つにするため。計画 task-parking) */
  changeState(state: MovableTaskState): Task {
    return this.with({ state });
  }

  rename(title: string): Task {
    return this.with({ title });
  }

  /** 担当が自分か。DevOps の利用者を一意に表す id で比べ、表示名では比べない(計画 task-assignee) */
  isAssignedTo(me: Person): boolean {
    return this.fields.assignedTo !== null && this.fields.assignedTo.id === me.id;
  }

  /**
   * 担当は自分にするか外すかだけ。他人への割り当ては権限外(docs/design/screens.md)。
   * 既に自分なら何も変えない(表示名の違いだけで、DevOps に担当を書き直さないため)
   */
  assignToMe(me: Person): Task {
    return this.isAssignedTo(me) ? this : this.with({ assignedTo: me });
  }

  unassign(): Task {
    return this.with({ assignedTo: null });
  }

  moveToIteration(iterationPath: string): Task {
    return this.with({ iterationPath });
  }

  editMemo(description: string): Task {
    return this.with({ description });
  }

  /** 親の PBI を付ける(チームタスクを PBI の作業にする。計画 task-parking) */
  attachTo(pbiId: number): Task {
    return this.with({ parentId: pbiId });
  }

  /** 親を外してチームタスクにする(タスク詳細で親を「なし」にしたとき。計画 task-move) */
  detach(): Task {
    return this.with({ parentId: null });
  }

  /** 依存の先(先に終わるべきタスク)を足す。もうあれば何も変えない(計画 task-dependency の D2) */
  dependOn(predecessorId: number): Task {
    return this.fields.predecessorIds.includes(predecessorId)
      ? this
      : this.with({ predecessorIds: [...this.fields.predecessorIds, predecessorId] });
  }

  /** 依存の先を外す。もう無ければ何も変えない */
  removeDependency(predecessorId: number): Task {
    return this.fields.predecessorIds.includes(predecessorId)
      ? this.with({ predecessorIds: this.fields.predecessorIds.filter((id) => id !== predecessorId) })
      : this;
  }

  /** 取り下げ。DevOps の状態を Removed にし、他の項目は残す(計画 task-parking の Q1) */
  remove(): Task {
    return this.with({ state: 'removed' });
  }

  toDto(): TaskDto {
    return { id: this.id, rev: this.rev, changedAt: this.changedAt, ...this.fields };
  }

  private with(change: Partial<TaskFields>): Task {
    return new Task(this.id, this.rev, this.changedAt, this.original, { ...this.fields, ...change });
  }
}
