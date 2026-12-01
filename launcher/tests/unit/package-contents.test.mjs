import { describe, expect, it } from 'vitest';
import { packageEntries, packageName } from '../../lib/package-contents.mjs';

describe('配布物の名前と中身', () => {
  it('DISTRIBUTION-1 配布物の名前には作った日とコミットが入る', () => {
    // why: 利用者ごとに版がずれる(ADR-0003)。どの版を使っているかを名前と起動時の表示で分かるようにするため
    expect(packageName(new Date(2026, 11, 1, 9, 30), 'db0e2fb')).toBe('azure-devops-board-20261201-db0e2fb');
  });

  it('DISTRIBUTION-2 配布物にはビルド済みの画面と1つにまとめたサーバーと使い方が入りソースと依存は入らない', () => {
    // why: 展開してすぐ起動できるようにし、Windows の長いパスやウイルス対策の検査で遅くなる node_modules を配らないため
    expect(packageEntries()).toEqual([
      { from: 'package.json', to: 'package.json' },
      { from: 'launcher/README.txt', to: 'README.txt' },
      { from: 'launcher/start.mjs', to: 'launcher/start.mjs' },
      { from: 'launcher/lib', to: 'launcher/lib' },
      { from: 'web/dist', to: 'web/dist' },
      { generated: 'server-bundle', to: 'server/dist/main.js' },
      { generated: 'server-package-json', to: 'server/package.json' },
      { generated: 'version', to: 'launcher/packaged.json' },
    ]);
  });
});
