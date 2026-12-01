// Node.js の版の確認。start.mjs が最初に読み込むので、古い Node.js でも読める書き方にとどめる。

export const MINIMUM_NODE_VERSION = '22.12.0';

function parts(version) {
  return version
    .replace(/^v/, '')
    .split('.')
    .map((n) => Number(n));
}

/**
 * @param {string} version process.version(例: v22.12.0)
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
export function checkNodeVersion(version) {
  const actual = parts(version);
  const minimum = parts(MINIMUM_NODE_VERSION);
  for (let i = 0; i < minimum.length; i += 1) {
    if (actual[i] > minimum[i]) return { ok: true };
    if (actual[i] < minimum[i]) {
      return {
        ok: false,
        message: `Node.js ${version} では動きません。${MINIMUM_NODE_VERSION} 以上(LTS の版)を https://nodejs.org/ から入れ直してください`,
      };
    }
  }
  return { ok: true };
}
