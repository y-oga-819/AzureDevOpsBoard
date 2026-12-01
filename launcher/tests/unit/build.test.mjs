import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildAndRecord, readRecordedFingerprint, sourceFingerprint } from '../../lib/build.mjs';

function ソースのある場所() {
  const root = mkdtempSync(join(tmpdir(), 'launcher-build-'));
  const files = {
    'web/src/main.tsx': 'console.log(1);',
    'web/index.html': '<html></html>',
    'web/vite.config.ts': 'export default {};',
    'web/tsconfig.json': '{}',
    'web/package-lock.json': '{}',
    'server/src/main.ts': 'console.log(2);',
    'server/tsconfig.json': '{}',
    'server/tsconfig.build.json': '{}',
    'server/package-lock.json': '{}',
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

describe('ビルドし直すかはソースの中身で決める', () => {
  it('STARTUP-21 ソースの指紋はファイルの中身が1文字でも変われば変わる', () => {
    // why: 変わったソースを古いビルドのまま動かさないため
    const root = ソースのある場所();
    const before = sourceFingerprint(root);
    writeFileSync(join(root, 'server/src/main.ts'), 'console.log(3);');
    expect(sourceFingerprint(root)).not.toBe(before);
  });

  it('STARTUP-32 ソースの指紋にはビルドの設定とロックファイルの変更も入る', () => {
    // why: ビルドの設定や依存の版が変わると、ソースが同じでもビルドの結果が変わるため
    const root = ソースのある場所();
    const before = sourceFingerprint(root);
    writeFileSync(join(root, 'web/vite.config.ts'), 'export default { base: "/" };');
    const afterConfig = sourceFingerprint(root);
    writeFileSync(join(root, 'server/package-lock.json'), '{"v":2}');
    expect([afterConfig === before, sourceFingerprint(root) === afterConfig]).toEqual([false, false]);
  });

  it('STARTUP-33 ビルドに失敗したらビルドの記録を書かない', () => {
    // why: 失敗したビルドを記録すると、次の起動でビルドを飛ばして壊れたまま動くため
    const root = ソースのある場所();
    const failingBuild = () => {
      throw new Error('ビルドに失敗しました');
    };
    expect(() => buildAndRecord(root, failingBuild)).toThrow('ビルドに失敗しました');
    expect(readRecordedFingerprint(root)).toBeUndefined();
  });

  it('STARTUP-35 ビルドに成功したら今のソースの指紋を記録する', () => {
    // why: 次の起動で、ソースが変わっていなければビルドを飛ばせるようにするため
    const root = ソースのある場所();
    const build = () => mkdirSync(join(root, 'server/dist'), { recursive: true });
    buildAndRecord(root, build);
    expect(readRecordedFingerprint(root)).toBe(sourceFingerprint(root));
  });
});
