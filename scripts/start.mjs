#!/usr/bin/env node
// 利用者向けの起動(npm start)。mise を使わずに動く(docs/adr/0002-task-runner-mise.md)。
//   1. server/ と web/ の依存が無いか、ロックファイルが新しければ入れる
//   2. 画面とサーバーをビルドする
//   3. サーバーを起動する(127.0.0.1 だけで待ち受ける)
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) {
    console.error(`失敗しました: ${cmd} ${args.join(' ')}(${cwd})`);
    process.exit(result.status ?? 1);
  }
}

function needsInstall(dir) {
  const marker = join(dir, 'node_modules', '.package-lock.json');
  if (!existsSync(marker)) return true;
  return statSync(join(dir, 'package-lock.json')).mtimeMs > statSync(marker).mtimeMs;
}

for (const name of ['server', 'web']) {
  const dir = join(root, name);
  if (needsInstall(dir)) {
    console.log(`${name}: 依存関係を入れています…`);
    run(npm, ['ci', '--no-audit', '--no-fund'], dir);
  }
}

console.log('画面とサーバーをビルドしています…');
run(npm, ['run', 'build'], join(root, 'web'));
run(npm, ['run', 'build'], join(root, 'server'));

run(process.execPath, [join(root, 'server', 'dist', 'main.js')], root);
