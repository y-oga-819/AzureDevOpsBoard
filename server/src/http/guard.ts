import { getCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';

/** 起動ごとの値を載せる Cookie の名前 */
export const SESSION_COOKIE = 'board_session';

export interface GuardOptions {
  /** 待ち受けているポート。Host と Origin はこのポートの localhost / 127.0.0.1 だけを許す */
  port: number;
  /** 起動ごとに作るランダムな値。API はこれを Cookie で持たない要求を拒否する */
  sessionToken: string;
}

const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost'];

export function allowedHosts(port: number): string[] {
  return LOOPBACK_HOSTS.map((h) => `${h}:${port}`);
}

export function allowedOrigins(port: number): string[] {
  return allowedHosts(port).map((h) => `http://${h}`);
}

/**
 * DNS リバインディングと他のサイトからの要求を拒否する(docs/design/security.md)。
 * Host が自分のポートの localhost / 127.0.0.1 でなければ拒否し、Origin が付いていれば同じく検査する。
 */
export function hostOriginGuard(port: number) {
  const hosts = new Set(allowedHosts(port));
  const origins = new Set(allowedOrigins(port));
  return createMiddleware(async (c, next) => {
    const host = c.req.header('host');
    if (!host || !hosts.has(host.toLowerCase())) {
      return c.text('Forbidden', 403);
    }
    const origin = c.req.header('origin');
    if (origin !== undefined && !origins.has(origin.toLowerCase())) {
      return c.text('Forbidden', 403);
    }
    await next();
  });
}

/** API の要求に、起動ごとの値の Cookie があるかを確かめる */
export function sessionGuard(sessionToken: string) {
  return createMiddleware(async (c, next) => {
    if (getCookie(c, SESSION_COOKIE) !== sessionToken) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    await next();
  });
}
