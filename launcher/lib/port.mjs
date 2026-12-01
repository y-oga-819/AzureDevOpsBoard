// ポートが空いているか、使っているのがこのアプリかを確かめる。
import { createServer } from 'node:net';

/** 画面の HTML(web/index.html)に入れている目印 */
export const APP_MARKER = '<meta name="application-name" content="azure-devops-board"';

export function hasAppMarker(html) {
  return html.includes(APP_MARKER);
}

export function appUrl(port) {
  // localhost は ::1 に解決されることがあり、127.0.0.1 だけで待ち受けるサーバーに届かないので使わない
  return `http://127.0.0.1:${port}`;
}

/** @returns {Promise<'free' | 'this-app' | 'other'>} */
export async function portOwner(port) {
  const free = await new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
  if (free) return 'free';
  return (await answersAsThisApp(port)) ? 'this-app' : 'other';
}

export async function answersAsThisApp(port) {
  try {
    const res = await fetch(`${appUrl(port)}/`, { signal: AbortSignal.timeout(2000) });
    return hasAppMarker(await res.text());
  } catch {
    return false;
  }
}

/** @returns {{ exitCode: number, openUrl: string | undefined, message: string }} */
export function portInUseMessage({ port, owner }) {
  if (owner === 'this-app') {
    return { exitCode: 0, openUrl: appUrl(port), message: `既に起動しています: ${appUrl(port)} をブラウザで開いてください` };
  }
  return {
    exitCode: 1,
    openUrl: undefined,
    message: `ポート ${port} は他のアプリが使っています。別のポートで起動してください(例: npm start -- --port ${port + 1})`,
  };
}
