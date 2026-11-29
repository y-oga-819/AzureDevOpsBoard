import { describe, expect, it } from 'vitest';
import { mergeAssignee } from '../../src/domain/work-item/assignee-merge.js';
import type { Person } from '../../src/ports/types.js';

const 自分: Person = { id: 'me-id', displayName: 'dev1' };
const 他の人: Person = { id: 'other-id', displayName: 'dev2' };
const 別の他の人: Person = { id: 'another-id', displayName: 'dev3' };

describe('担当の 3 者比較', () => {
  it('ASSIGNEE-MERGE-1 最新の担当が画面で見たときのままなら、自分の操作を当てる', () => {
    // why: 他の人が別の項目だけを変えたときは、担当の操作をやり直させずに当てるため(ADR-0009)。他の人は画面に出ている表示名で比べる(計画 conflict-resolution の Q3)
    expect([
      mergeAssignee({ base: 'none', mine: 'me', latest: null, me: 自分 }),
      mergeAssignee({ base: { other: 'dev2' }, mine: 'me', latest: 他の人, me: 自分 }),
      mergeAssignee({ base: 'me', mine: 'none', latest: 自分, me: 自分 }),
    ]).toEqual(['apply', 'apply', 'apply']);
  });

  it('ASSIGNEE-MERGE-2 最新がもう自分の操作の結果なら、保存しない', () => {
    // why: 同じ値を書いても DevOps の履歴が増えるだけなので送らないため
    expect([
      mergeAssignee({ base: 'none', mine: 'me', latest: 自分, me: 自分 }),
      mergeAssignee({ base: { other: 'dev2' }, mine: 'me', latest: 自分, me: 自分 }),
      mergeAssignee({ base: 'me', mine: 'none', latest: null, me: 自分 }),
      mergeAssignee({ base: 'none', mine: 'none', latest: null, me: 自分 }),
      mergeAssignee({ base: 'me', mine: 'me', latest: 自分, me: 自分 }),
    ]).toEqual(['unchanged', 'unchanged', 'unchanged', 'unchanged', 'unchanged']);
  });

  it('ASSIGNEE-MERGE-3 先に担当が変わっていたら、競合とする(見た人と別の他の人になっていても)', () => {
    // why: 他の人が取ったタスクや外したタスクを、古い画面の操作で黙って取り直さないため。dev2 と話して取ろうとしたのに dev3 の担当を取ることもしない(ADR-0009)
    expect([
      mergeAssignee({ base: 'none', mine: 'me', latest: 他の人, me: 自分 }),
      mergeAssignee({ base: { other: 'dev2' }, mine: 'me', latest: 別の他の人, me: 自分 }),
      mergeAssignee({ base: { other: 'dev2' }, mine: 'me', latest: null, me: 自分 }),
      mergeAssignee({ base: 'none', mine: 'none', latest: 自分, me: 自分 }),
      mergeAssignee({ base: { other: 'dev2' }, mine: 'none', latest: 自分, me: 自分 }),
      mergeAssignee({ base: 'me', mine: 'me', latest: null, me: 自分 }),
    ]).toEqual(['conflict', 'conflict', 'conflict', 'conflict', 'conflict', 'conflict']);
  });

  it('ASSIGNEE-MERGE-4 他の人の担当は外さない', () => {
    // why: 他人の担当を変えるのは権限外(docs/design/screens.md、計画 task-assignee の D11)
    expect([
      mergeAssignee({ base: 'me', mine: 'none', latest: 他の人, me: 自分 }),
      mergeAssignee({ base: { other: 'dev2' }, mine: 'none', latest: 他の人, me: 自分 }),
    ]).toEqual(['conflict', 'conflict']);
  });
});
