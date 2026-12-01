import { describe, expect, it } from 'vitest';
import { checkNodeVersion } from '../../lib/node-version.mjs';

describe('Node.jsの版が古ければ起動しない', () => {
  it.each([
    { id: 'STARTUP-10 Node.js 22.12.0なら起動できる', 版: 'v22.12.0' },
    { id: 'STARTUP-11 Node.js 26なら起動できる', 版: 'v26.13.1' },
  ])('$id', ({ 版 }) => {
    // why: サーバーと画面のビルドが 22.12 以上を前提にしている(package.json の engines)
    expect(checkNodeVersion(版)).toEqual({ ok: true });
  });

  it.each([
    { id: 'STARTUP-12 Node.js 22.11なら入れ直しの案内を出す', 版: 'v22.11.0' },
    { id: 'STARTUP-13 Node.js 20なら入れ直しの案内を出す', 版: 'v20.18.1' },
  ])('$id', ({ 版 }) => {
    // why: 古い版のまま進むと、途中で分かりにくい構文のエラーで落ちるため
    const result = checkNodeVersion(版);
    expect(result.ok).toBe(false);
    expect(result.message).toContain(版);
    expect(result.message).toContain('22.12.0');
    expect(result.message).toContain('https://nodejs.org/');
  });
});
