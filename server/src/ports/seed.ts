import type { PbiFields, Person, SprintDto, TaskFields } from './types.js';

/**
 * 実装に入れておくデータ。モック版はこれをメモリに持ち、DevOps 版の契約テストは偽の DevOps サーバーにこれを入れる。
 * 配列の順番が、PBI のバックログの順番になる。
 */
export interface DataSourceSeed {
  me: Person;
  members: readonly Person[];
  rootPath: string;
  sprints: readonly SprintDto[];
  pbis: readonly (PbiFields & { id: number })[];
  tasks: readonly (TaskFields & { id: number })[];
  wikiPages: readonly { path: string; content: string }[];
}
