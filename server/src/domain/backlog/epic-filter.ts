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

/** ストーリーを作るときの親の Feature の候補の、1 つの Epic のまとまり。epic が null は Epic の無い Feature */
export interface FeatureChoiceGroup {
  epic: { id: number; name: string } | null;
  features: { id: number; name: string }[];
}

/**
 * ストーリーを作るときに選べる親の Feature(計画 story-feature-on-create)。チームの範囲の、終わっていない Feature を返す。
 * epicId(接続設定で選んだ Epic)があれば、その Epic の Feature だけにする。別の Epic や Epic の無い Feature に付けると、作ったストーリーが絞った一覧から消えるため(ADR-0021)。
 * Epic ごとに Epic のバックログの順でまとめ、まとまりの中は Feature のバックログの順。Epic の無い Feature(読んだ一覧に親の Epic が無いものも)は最後にまとめる。
 * 取り下げた Feature はポートが返さないので、ここでは見ない。
 */
export function featureChoices(
  epics: readonly { id: number; title: string }[],
  features: readonly { id: number; title: string; state: PortfolioState; epicId: number | null; inTeamScope: boolean }[],
  epicId: number | null,
): FeatureChoiceGroup[] {
  const known = new Set(epics.map((e) => e.id));
  const epicOf = (f: { epicId: number | null }) => (f.epicId !== null && known.has(f.epicId) ? f.epicId : null);
  const open = features.filter((f) => f.inTeamScope && f.state !== 'done' && (epicId === null || epicOf(f) === epicId));
  const pick = (id: number | null) => open.filter((f) => epicOf(f) === id).map((f) => ({ id: f.id, name: f.title }));
  const groups: FeatureChoiceGroup[] = epics.map((e) => ({ epic: { id: e.id, name: e.title }, features: pick(e.id) }));
  groups.push({ epic: null, features: pick(null) });
  return groups.filter((g) => g.features.length > 0);
}
