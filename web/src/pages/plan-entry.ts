/**
 * ほかの画面から計画のペインへ入るときに、画面の移動の履歴の state で渡す値(計画 plan-entry の D4)。
 * スプリントの id をアドレスに出さないため。バックログ画面は受け取ったらすぐ消す
 */
export interface PlanEntryState {
  planSprint: string;
}

/** 履歴の state から、計画するスプリントの id を取り出す。形が違えば(画面の外からも書けるため)使わない */
export function planSprintOf(state: unknown): string | null {
  if (typeof state !== 'object' || state === null || !('planSprint' in state)) return null;
  const { planSprint } = state;
  return typeof planSprint === 'string' && planSprint !== '' ? planSprint : null;
}
