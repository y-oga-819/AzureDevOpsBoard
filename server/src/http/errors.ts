import type { Context } from 'hono';
import { DataSourceError } from '../ports/data-source.js';

/**
 * API のハンドラーが throw した失敗を、決まった状態コードと決まった本文の応答に変える(ADR-0011)。
 * 例外の文言(DevOps の応答の本文を含みうる)は、応答にもログにも出さない(docs/design/security.md)。
 * DevOps の認証切れは signInRequired。起動ごとの値が合わない 401(unauthorized)と画面が見分けられるようにする。
 */
export function errorResponse(err: Error, c: Context, log: (line: string) => void): Response {
  if (err instanceof DataSourceError) {
    log(`Azure DevOps の呼び出しに失敗しました(${err.kind}${err.detail === undefined ? '' : `、${err.detail}`})`);
    switch (err.kind) {
      case 'unauthorized':
        return c.json({ error: 'signInRequired' }, 401);
      case 'forbidden':
        return c.json({ error: 'forbidden' }, 403);
      case 'throttled':
        if (err.retryAfterSeconds !== undefined) c.header('Retry-After', String(err.retryAfterSeconds));
        return c.json(
          { error: 'throttled', ...(err.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: err.retryAfterSeconds }) },
          429,
        );
      case 'unavailable':
        return c.json({ error: 'unavailable' }, 502);
      case 'notImplemented':
        return c.json({ error: 'notImplemented' }, 501);
      case 'notConfigured':
        return c.json({ error: 'notConfigured' }, 409);
      case 'targetNotFound':
        // 画面は接続設定を確かめるよう案内する(計画 sprint-board の D9)
        return c.json({ error: 'connectionTargetNotFound' }, 404);
    }
  }
  log(`API の処理に失敗しました(${err.name})`);
  return c.json({ error: 'internal' }, 500);
}
