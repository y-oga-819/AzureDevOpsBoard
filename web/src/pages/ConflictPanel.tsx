import { useId } from 'react';
import type { ConflictChoice } from './text-edits';

/**
 * 同じ項目が先に変わっていたときの比較パネル(画面イメージのタスク詳細「メモが競合しています」。計画 conflict-resolution)。
 * 内容は利用者の入力なので、HTML にせずテキストとして出す(セキュリティで守ること)
 */
export function ConflictPanel({
  label,
  mine,
  latest,
  latestBy,
  canKeepBoth,
  onChoose,
}: {
  label: string;
  mine: string;
  latest: string;
  /** 最新を書いた人の表示名。分からなければ出さない */
  latestBy: string | null;
  canKeepBoth: boolean;
  onChoose: (choice: ConflictChoice) => void;
}) {
  const headId = useId();
  const mineId = useId();
  const latestId = useId();
  return (
    <div className="conflict" role="group" aria-labelledby={headId}>
      <div id={headId} className="conflict-head">
        {label}が競合しています
      </div>
      <div className="conflict-cols">
        <div className="conflict-col">
          <div id={mineId} className="conflict-label">
            あなたの編集
          </div>
          <div className="conflict-text" aria-labelledby={mineId}>
            {mine}
          </div>
        </div>
        <div className="conflict-col">
          <div id={latestId} className="conflict-label">
            {latestBy === null ? 'DevOps の最新' : `DevOps の最新(${latestBy})`}
          </div>
          <div className="conflict-text" aria-labelledby={latestId}>
            {latest}
          </div>
        </div>
      </div>
      <div className="conflict-actions">
        {canKeepBoth && (
          <button type="button" className="is-primary" onClick={() => onChoose('both')}>
            両方を残して編集
          </button>
        )}
        <button type="button" onClick={() => onChoose('latest')}>
          DevOps の内容を使う
        </button>
        <button type="button" onClick={() => onChoose('mine')}>
          自分の内容で上書き
        </button>
      </div>
    </div>
  );
}
