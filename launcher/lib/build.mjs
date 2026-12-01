// ソースの指紋と、ビルドの記録。
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** 指紋の対象。ここに無いファイルが変わってもビルドし直さない */
const FINGERPRINT_TARGETS = {
  web: ['src', 'index.html', 'vite.config.ts', 'tsconfig.json', 'package-lock.json'],
  server: ['src', 'tsconfig.json', 'tsconfig.build.json', 'package-lock.json'],
};

const RECORD_FILE = join('server', 'dist', '.source-fingerprint');

function filesUnder(path) {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path)
    .sort()
    .flatMap((name) => filesUnder(join(path, name)));
}

/** ソースの中身の指紋(SHA-256)。ファイルの名前と中身から作り、更新時刻は見ない */
export function sourceFingerprint(root) {
  const hash = createHash('sha256');
  for (const [component, targets] of Object.entries(FINGERPRINT_TARGETS)) {
    for (const target of targets) {
      for (const file of filesUnder(join(root, component, target))) {
        hash.update(relative(root, file).split(sep).join('/'));
        hash.update('\0');
        hash.update(readFileSync(file));
        hash.update('\0');
      }
    }
  }
  return hash.digest('hex');
}

export function readRecordedFingerprint(root) {
  const path = join(root, RECORD_FILE);
  return existsSync(path) ? readFileSync(path, 'utf8').trim() : undefined;
}

/** ビルドして、成功したときだけ指紋を記録する。指紋はビルドの前に取る(ビルド中にソースが変わっても、次の起動でビルドし直すように) */
export function buildAndRecord(root, build) {
  const fingerprint = sourceFingerprint(root);
  build();
  writeFileSync(join(root, RECORD_FILE), `${fingerprint}\n`);
}
