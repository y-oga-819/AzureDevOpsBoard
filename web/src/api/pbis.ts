import { ApiFailure, failureOf } from './connection';

/**
 * PBI を変える API(/api/pbis。計画 pbi-detail)の応答の形。rev は送らず、元にした値(base)で競合をサーバーが決める。
 * 決まり(タイトルの空と長さ、説明と完了条件の長さ)はサーバーが決めて返す。
 */

export type CreatePbiResult =
  | { kind: 'created'; pbi: { id: number } }
  | { kind: 'invalidTitle'; reason: 'empty' }
  | { kind: 'invalidTitle'; reason: 'tooLong'; maxLength: number }
  /** 選んだ Feature が候補に無くなっていた。何も作っていない */
  | { kind: 'featureNotFound' }
  | { kind: 'notConfigured' };

/** ストーリーを作るときの親の Feature の候補。Epic ごとのまとまりで、epic が null は Epic の無い Feature(計画 story-feature-on-create) */
export type FeatureChoices =
  | { kind: 'found'; groups: { epic: { id: number; name: string } | null; features: { id: number; name: string }[] }[] }
  | { kind: 'notConfigured' };

export type ChangePbiTitleResult =
  /** title はサーバーが整えた値 */
  | { kind: 'saved'; pbi: { id: number; title: string } }
  | { kind: 'invalidTitle'; reason: 'empty' }
  | { kind: 'invalidTitle'; reason: 'tooLong'; maxLength: number }
  | { kind: 'conflict'; latest: { title: string } }
  /** PBI が無いか、取り下げてある */
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/** 説明と完了条件 */
export type PbiTextField = 'description' | 'acceptanceCriteria';

export type ChangePbiTextResult<F extends PbiTextField> =
  | { kind: 'saved'; pbi: { id: number } & Record<F, string> }
  | { kind: 'invalidText'; reason: 'tooLong'; maxLength: number }
  /** both は「両方を残して編集」で入力欄に入れる内容 */
  | { kind: 'conflict'; latest: Record<F, string>; both: string }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

export type RemovePbiResult = { kind: 'removed'; pbi: { id: number } } | { kind: 'notFound' } | { kind: 'notConfigured' };

async function call<T>(path: string, method: 'GET' | 'POST' | 'PATCH', body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      method,
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiFailure({ kind: 'failed' });
  }
  const parsed: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiFailure(failureOf(response.status, parsed));
  return parsed as T;
}

/** PBI を作る。バックログの最後に入る。featureId は親の Feature(null なら親なし) */
export const createPbi = (title: string, featureId: number | null) => call<CreatePbiResult>('/api/pbis', 'POST', { title, featureId });

/** ストーリーを作るときの親の Feature の候補を読む */
export const fetchFeatureChoices = () => call<FeatureChoices>('/api/pbis/feature-choices', 'GET');

/** タイトルを変える。base は書き始めたときに元にした値 */
export const changePbiTitle = (id: number, base: string, title: string) =>
  call<ChangePbiTitleResult>(`/api/pbis/${id}/title`, 'PATCH', { base, title });

export const changePbiDescription = (id: number, base: string, description: string) =>
  call<ChangePbiTextResult<'description'>>(`/api/pbis/${id}/description`, 'PATCH', { base, description });

export const changePbiAcceptanceCriteria = (id: number, base: string, acceptanceCriteria: string) =>
  call<ChangePbiTextResult<'acceptanceCriteria'>>(`/api/pbis/${id}/acceptance-criteria`, 'PATCH', { base, acceptanceCriteria });

/** 取り下げる */
export const removePbi = (id: number) => call<RemovePbiResult>(`/api/pbis/${id}/remove`, 'POST');

/** 並べ替えの位置。基準の PBI の前か後ろ(計画 backlog-reorder の D1) */
export type MovePosition = { before: number } | { after: number };

/** 並べ替えの結果。notFound は、動かす PBI か基準の PBI が一覧に無くなっていた(何も書いていない) */
export type MovePbiResult = { kind: 'moved' } | { kind: 'notFound' } | { kind: 'notConfigured' };

/** バックログの順番を変える */
export const movePbi = (id: number, position: MovePosition) => call<MovePbiResult>(`/api/pbis/${id}/move`, 'POST', position);
