import type { PbiDto, PbiFields } from '../../ports/types.js';
import { changedFields } from './changed-fields.js';

/**
 * PBI の集約(作業項目 1 件。ADR-0011)。イミュータブルで、読んだときの値(original)を持つ。
 * 状態とスプリントは子タスクから計算して書き戻す値なので、計算はドメインサービスに置き、ここでは受け取った値を入れるだけにする。
 */
export class Pbi {
  private constructor(
    readonly id: number,
    readonly rev: number,
    readonly changedAt: string,
    readonly original: Readonly<PbiFields>,
    readonly fields: Readonly<PbiFields>,
  ) {}

  static fromDto(dto: PbiDto): Pbi {
    const fields: PbiFields = {
      title: dto.title,
      state: dto.state,
      iterationPath: dto.iterationPath,
      description: dto.description,
      acceptanceCriteria: dto.acceptanceCriteria,
    };
    return new Pbi(dto.id, dto.rev, dto.changedAt, fields, fields);
  }

  changedFields(): Partial<PbiFields> {
    return changedFields(this.original, this.fields);
  }

  rename(title: string): Pbi {
    return this.with({ title });
  }

  editDescription(description: string): Pbi {
    return this.with({ description });
  }

  editAcceptanceCriteria(acceptanceCriteria: string): Pbi {
    return this.with({ acceptanceCriteria });
  }

  /** 取り下げ。状態の中で、これだけは人が決める */
  remove(): Pbi {
    return this.with({ state: 'removed' });
  }

  /** 子タスクから計算した状態とスプリントを入れる(書き戻し) */
  applyComputed(computed: Pick<PbiFields, 'state' | 'iterationPath'>): Pbi {
    return this.with(computed);
  }

  toDto(): PbiDto {
    return { id: this.id, rev: this.rev, changedAt: this.changedAt, ...this.fields };
  }

  private with(change: Partial<PbiFields>): Pbi {
    return new Pbi(this.id, this.rev, this.changedAt, this.original, { ...this.fields, ...change });
  }
}
