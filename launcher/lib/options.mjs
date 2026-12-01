// 起動の指定(引数と環境変数)を読む。
// 環境変数 BOARD_PORT と BOARD_DATA_SOURCE は開発する人が使ってきたもの。利用者向けには引数で案内する。

export const DEFAULT_PORT = 4870;

const USAGE = [
  '使い方: npm start -- [--mock] [--port <番号>] [--no-open]',
  '  --mock          DevOps に繋がず、サンプルデータで起動する',
  '  --port <番号>   待ち受けるポート(既定 4870。1〜65535)。例: npm start -- --port 4871',
  '  --no-open       起動してもブラウザを開かない',
].join('\n');

function parsePort(text) {
  if (!/^\d+$/.test(text)) return undefined;
  const port = Number(text);
  return port >= 1 && port <= 65535 ? port : undefined;
}

/**
 * @param {string[]} argv 引数(node と start.mjs を除いたもの)
 * @param {Record<string, string | undefined>} env 環境変数
 * @returns {{ ok: true, options: { dataSource: 'ado' | 'mock', port: number, open: boolean } } | { ok: false, message: string }}
 */
export function parseOptions(argv, env) {
  let dataSource = env.BOARD_DATA_SOURCE === 'mock' ? 'mock' : 'ado';
  let portText = env.BOARD_PORT !== undefined && env.BOARD_PORT !== '' ? env.BOARD_PORT : String(DEFAULT_PORT);
  let open = true;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--mock') dataSource = 'mock';
    else if (arg === '--no-open') open = false;
    else if (arg === '--port') {
      portText = argv[i + 1] ?? '';
      i += 1;
    } else if (arg.startsWith('--port=')) portText = arg.slice('--port='.length);
    else return { ok: false, message: `知らない指定です: ${arg}\n${USAGE}` };
  }

  const port = parsePort(portText);
  if (port === undefined) return { ok: false, message: `ポートは 1〜65535 の数字で指定してください(指定: ${portText})\n${USAGE}` };
  return { ok: true, options: { dataSource, port, open } };
}
