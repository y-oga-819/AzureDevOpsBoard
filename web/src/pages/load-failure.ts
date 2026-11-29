import type { Failure } from '../api/connection';

/** 読み込めなかった理由ごとの案内。文言は接続設定の画面にそろえる(計画の D16)。screen は読み込めなかった画面の名前 */
export function failureMessage(failure: Failure, screen = 'スプリント画面'): string {
  switch (failure.kind) {
    case 'signInRequired':
      return 'ログインが必要か、この組織に参加していません。接続設定でログインの状態を確かめてください';
    case 'forbidden':
      return 'この組織を読む権限がありません';
    case 'throttled':
      return failure.retryAfterSeconds === null
        ? 'DevOps が混み合っています。少し待ってから画面を開き直してください'
        : `DevOps が混み合っています。${failure.retryAfterSeconds} 秒後に画面を開き直してください`;
    case 'unavailable':
      return 'DevOps に接続できません。ネットワークを確かめてから画面を開き直してください';
    case 'sessionExpired':
      return 'アプリが再起動されました。画面を開き直してください';
    case 'targetNotFound':
      return '接続先のチームが見つからないか、見る権限がありません。接続設定を確かめてください';
    case 'notImplemented':
      // バックログ画面は DevOps 版の読み取りがまだ無い(計画 backlog-list)
      if (screen !== 'スプリント画面') return `この接続では、まだ${screen}を使えません(DevOps 版は準備中です)`;
      return `${screen}を読み込めませんでした。画面を開き直してください`;
    case 'invalidOrganizationUrl':
    case 'invalidSettings':
    case 'failed':
      return `${screen}を読み込めませんでした。画面を開き直してください`;
  }
}

/** 「タスクを」「PBI を」。英字で終わる言葉のあとは空ける(文書の書き方にそろえる) */
const withWo = (target: string) => (/[A-Za-z0-9]$/.test(target) ? `${target} を` : `${target}を`);

/**
 * タスクか PBI を変えられなかった理由ごとの知らせ(タスク詳細の担当・状態・タイトル・メモ、PBI の詳細)。カンバンの文言(状態を「動かす」)とは分ける。
 * target は変えようとしたもの(「タスク」「PBI」)
 */
export function saveFailureMessage(failure: Failure, target = 'タスク'): string {
  switch (failure.kind) {
    case 'forbidden':
      return '書き込む権限がありません。PIM で writer を有効にしてから、もう一度操作してください';
    case 'signInRequired':
      return 'ログインが必要か、この組織に参加していません。接続設定でログインの状態を確かめてください';
    case 'notImplemented':
      return `この接続では、まだ${withWo(target)}変えられません(DevOps 版は準備中です)`;
    default:
      return `${withWo(target)}変えられませんでした。少し待ってから、もう一度操作してください`;
  }
}

/**
 * タスクを追加できなかった理由ごとの知らせ(計画 task-create)。
 * 届かない・混み合っている・時間切れでは DevOps で作れていることがあるので、リストを確かめてから送り直してもらう(計画の D10)
 */
export function createFailureMessage(failure: Failure, listName = 'リスト', target = 'タスク'): string {
  switch (failure.kind) {
    case 'forbidden':
      return '書き込む権限がありません。PIM で writer を有効にしてから、もう一度追加してください';
    case 'signInRequired':
    case 'sessionExpired':
      return failureMessage(failure);
    case 'notImplemented':
      return `この接続では、まだ${withWo(target)}追加できません(DevOps 版は準備中です)`;
    default:
      return `${withWo(target)}追加できたか確かめられませんでした。${listName}を確かめてから、もう一度追加してください`;
  }
}
