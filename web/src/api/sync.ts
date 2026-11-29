import { ApiFailure, failureOf } from './connection';

/** 外の変更の取り込みの結果(GET /api/sync。計画 external-changes-sync) */
export type SyncResult =
  /** cursor は次に送り返す起点(中身は解釈しない)。changedCount が null なら、数えずに全部読み直す */
  { kind: 'synced'; cursor: string; changedCount: number | null; intervalSeconds: number } | { kind: 'notConfigured' };

/** 起点より後に他の人が変えた作業項目を数える。cursor が null なら起点を作り直す。失敗したら ApiFailure を throw する */
export async function fetchSync(cursor: string | null): Promise<SyncResult> {
  let response: Response;
  try {
    response = await fetch(cursor === null ? '/api/sync' : `/api/sync?cursor=${encodeURIComponent(cursor)}`, {
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiFailure({ kind: 'failed' });
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiFailure(failureOf(response.status, body));
  return body as SyncResult;
}
