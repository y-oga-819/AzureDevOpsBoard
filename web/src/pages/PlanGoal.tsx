import { useId, useRef } from 'react';
import { ConflictPanel } from './ConflictPanel';
import { useGoalEdits } from './goal-edits';
import type { ConflictChoice } from './text-edits';

/**
 * 計画のペインのスプリントゴールの仮置き(画面イメージのスプリント計画タブ。計画 sprint-goal)。
 * 書いて離れるか 3 秒止まると、メモ用のタスクの説明欄のゴールの節に保存する(ADR-0024)。ゴールは利用者の入力なので、テキストとして出す
 */
export function PlanGoal({ sprintId, goal }: { sprintId: string; goal: string | null }) {
  const edits = useGoalEdits();
  const state = edits.of(sprintId);
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const conflict = state.conflicts.goal;
  const shown = state.drafts.goal?.value ?? goal ?? '';
  const status =
    goal === null
      ? 'この接続では、まだスプリントゴールを使えません(DevOps 版は準備中です)'
      : `変更は自動で保存されます${state.pending > 0 ? ' ・ 保存しています…' : state.savedAt === null ? '' : ` ・ ${state.savedAt} 保存済み`}`;
  return (
    <div className="plan-goal">
      <label htmlFor={id}>スプリントゴール(最初は仮置きでOK。ストーリーを選んだら確定)</label>
      <textarea
        id={id}
        ref={ref}
        rows={2}
        value={shown}
        disabled={goal === null}
        // 比較パネルがある間は直せない(計画 conflict-resolution)
        readOnly={conflict !== undefined}
        onChange={(e) => edits.edit(sprintId, 'goal', goal ?? '', e.target.value)}
        onBlur={() => edits.leave(sprintId, 'goal')}
      />
      {conflict !== undefined && (
        <ConflictPanel
          label="ゴール"
          mine={shown}
          latest={conflict.latest}
          latestBy={conflict.by}
          canKeepBoth={conflict.both !== null}
          onChoose={(choice: ConflictChoice) => {
            edits.resolve(sprintId, 'goal', choice);
            if (choice === 'both') ref.current?.focus();
          }}
        />
      )}
      {state.error !== null && (
        <div className="notice is-error" role="alert">
          {state.error}
        </div>
      )}
      <div className={goal === null ? 'save-status is-error' : 'save-status'} data-testid="goal-status">
        {status}
      </div>
    </div>
  );
}
