// 配布用の zip の名前と中身。

export const PACKAGE_DIR_NAME = 'azure-devops-board';

function pad(n) {
  return String(n).padStart(2, '0');
}

/** 例: azure-devops-board-20261201-db0e2fb(作った日は作った PC の日付) */
export function packageName(date, commit) {
  return `${PACKAGE_DIR_NAME}-${packageVersion(date, commit)}`;
}

export function packageVersion(date, commit) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${commit}`;
}

/**
 * zip に入れるもの。from はリポジトリのルートからのパス、to は zip の中のパス。
 * generated は package.mjs が作るもの(サーバーを 1 つにまとめたもの、server/package.json、版の記録)。
 * ソース、テスト、node_modules は入れない。
 */
export function packageEntries() {
  return [
    { from: 'package.json', to: 'package.json' },
    { from: 'launcher/README.txt', to: 'README.txt' },
    { from: 'launcher/start.mjs', to: 'launcher/start.mjs' },
    { from: 'launcher/lib', to: 'launcher/lib' },
    { from: 'web/dist', to: 'web/dist' },
    { generated: 'server-bundle', to: 'server/dist/main.js' },
    { generated: 'server-package-json', to: 'server/package.json' },
    { generated: 'version', to: 'launcher/packaged.json' },
  ];
}
