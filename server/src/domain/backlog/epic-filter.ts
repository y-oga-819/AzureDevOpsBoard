import type { PortfolioState } from '../../ports/types.js';

/**
 * 一覧のストーリーを、選んだ Epic で絞る(ADR-0020、計画 epic-select)。epicId が null なら絞らない(すべて)。
 * 選んだ Epic の下の Feature のストーリーと、Feature の無いストーリーを、順を変えずに残す。
 * Feature の無いストーリーは別の Epic の残りではなく、アプリで足したばかりのものもあるので残す(Q1)。
 * 親の Feature を読めない(取り下げられたなど)ストーリーも、線表と同じく Feature の無いものとして扱う。
 */
export function storiesInEpic<T extends { featureId: number | null }>(
  stories: readonly T[],
  features: readonly { id: number; epicId: number | null }[],
  epicId: number | null,
): T[] {
  if (epicId === null) return [...stories];
  const epicOf = new Map(features.map((f) => [f.id, f.epicId]));
  return stories.filter((s) => s.featureId === null || !epicOf.has(s.featureId) || epicOf.get(s.featureId) === epicId);
}

/**
 * 接続設定で選べる Epic の候補。終わっていない Epic をバックログの順のまま返す。
 * バックログは未完了のストーリーしか出さないので、終わった Epic を選んでもほとんど何も出ないため(Q4)
 */
export function epicChoices(epics: readonly { id: number; name: string; state: PortfolioState }[]): { id: number; name: string }[] {
  return epics.filter((e) => e.state !== 'done').map(({ id, name }) => ({ id, name }));
}
