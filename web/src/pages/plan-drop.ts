import { dropPbi } from '../api/plan';

/** 計画に入れた結果の知らせ。null は知らせない(接続設定が無い。画面は接続設定へ移る) */
export type Notice = { kind: 'done' | 'error'; message: string } | null;

/**
 * PBI を計画に入れ、結果の知らせを返す。計画のペインへのドロップと、PBI の詳細の「スプリント 13 に追加」が同じ文言を使う(計画 plan-entry)。
 * 送れなかったときは ApiFailure を throw する
 */
export async function sendPbi(sprint: { id: string; name: string }, pbiId: number): Promise<Notice> {
  const result = await dropPbi(sprint.id, pbiId);
  switch (result.kind) {
    case 'saved':
      if (result.added === 0 && result.skipped === 0) {
        return { kind: 'error', message: `#${pbiId} には、スプリント未設定の未完了のタスクがありません。左の一覧でタスクを足してください` };
      }
      return {
        kind: result.skipped === 0 ? 'done' : 'error',
        message:
          `#${pbiId} のタスクを ${result.added} 件、${sprint.name} に入れました` +
          (result.skipped === 0 ? '' : `。${result.skipped} 件は他の人が先に動かしたため入れていません`),
      };
    case 'decomposed':
      return { kind: 'done', message: `#${pbiId} にはタスクが無いため、「タスク分解」を作って${sprint.name} に入れました` };
    case 'parentNotFound':
      return { kind: 'error', message: `#${pbiId} が見つかりません。DevOps で完了・取り下げにされたか、消された可能性があります` };
    case 'sprintNotFound':
      return { kind: 'error', message: 'スプリントが見つかりません。画面を開き直してください' };
    case 'notConfigured':
      return null;
  }
}
