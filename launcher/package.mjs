#!/usr/bin/env node
// 配布用の zip を作る(mise run package)。作るのは開発する人で、zip コマンド(macOS と Linux には最初からある)を使う。
//   1. 画面をビルドする(web/dist)
//   2. サーバーを esbuild で依存ごと 1 つのファイルにまとめる(node_modules を配らないため)
//   3. release/azure-devops-board/ に並べ、版の記録を書く
//   4. 展開した状態で一度起動し、画面と API が返ることを確かめる
//   5. release/azure-devops-board-<日付>-<コミット>.zip にする
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { PACKAGE_DIR_NAME, packageEntries, packageName, packageVersion } from './lib/package-contents.mjs';
import { appUrl, hasAppMarker } from './lib/port.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const releaseDir = join(root, 'release');
const stage = join(releaseDir, PACKAGE_DIR_NAME);

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`失敗しました: ${command} ${args.join(' ')}`);
}

function git(args) {
  return spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim();
}

async function freePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}

/** 展開した状態で起動し、check が通るまで待つ。終わったらサーバーを止める */
async function smokeTest(label, args, env, check) {
  const port = await freePort();
  const child = spawn(process.execPath, [join(stage, 'launcher', 'start.mjs'), ...args, '--port', String(port), '--no-open'], {
    cwd: stage,
    env: { ...process.env, ...env, npm_execpath: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  try {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      try {
        if (await check(port)) {
          console.log(`確かめました: ${label}`);
          return;
        }
      } catch {
        // まだ起動していない
      }
      await new Promise((done) => setTimeout(done, 300));
    }
    throw new Error(`配布物の起動を確かめられませんでした(${label})。\n${output}`);
  } finally {
    child.kill();
  }
}

async function pageHasMarker(port) {
  const res = await fetch(`${appUrl(port)}/`);
  return res.ok && hasAppMarker(await res.text());
}

/** DevOps 版で、画面から受け取った値を付けて接続設定の API を呼ぶ(依存をまとめたサーバーの DevOps 版の部品が読み込めているか) */
async function connectionSettingsAnswers(port) {
  const page = await fetch(`${appUrl(port)}/`);
  const cookie = (page.headers.get('set-cookie') ?? '').split(';')[0];
  const res = await fetch(`${appUrl(port)}/api/connection/settings`, { headers: { cookie } });
  return res.ok && typeof (await res.json()) === 'object';
}

async function main() {
  const date = new Date();
  const modified = git(['status', '--porcelain']) !== '';
  const commit = `${git(['rev-parse', '--short', 'HEAD'])}${modified ? '-modified' : ''}`;
  if (modified) console.warn('警告: コミットしていない変更があります。版の名前に -modified を付けます');

  console.log('画面をビルドしています…');
  run('npm', ['run', 'build'], join(root, 'web'));

  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });

  for (const entry of packageEntries()) {
    const to = join(stage, entry.to);
    mkdirSync(dirname(to), { recursive: true });
    if ('from' in entry) {
      cpSync(join(root, entry.from), to, { recursive: true });
    } else if (entry.generated === 'server-bundle') {
      console.log('サーバーを 1 つのファイルにまとめています…');
      await build({
        entryPoints: [join(root, 'server', 'src', 'main.ts')],
        tsconfig: join(root, 'server', 'tsconfig.json'),
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node22',
        outfile: to,
        // まとめた依存の中に CommonJS の require が残るため、ESM の中で require を使えるようにする
        banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
        logLevel: 'warning',
      });
    } else if (entry.generated === 'server-package-json') {
      writeFileSync(to, `${JSON.stringify({ name: 'board-server', private: true, type: 'module' }, null, 2)}\n`);
    } else if (entry.generated === 'version') {
      writeFileSync(to, `${JSON.stringify({ version: packageVersion(date, commit) }, null, 2)}\n`);
    }
  }

  const settingsDir = mkdtempSync(join(tmpdir(), 'board-package-settings-'));
  try {
    await smokeTest('サンプルデータ版で画面が返る', ['--mock'], {}, pageHasMarker);
    await smokeTest('DevOps 版で接続設定の API が返る', [], { BOARD_SETTINGS_DIR: settingsDir }, connectionSettingsAnswers);
  } finally {
    rmSync(settingsDir, { recursive: true, force: true });
  }

  const zipName = `${packageName(date, commit)}.zip`;
  rmSync(join(releaseDir, zipName), { force: true });
  run('zip', ['-qrX', zipName, PACKAGE_DIR_NAME], releaseDir);
  console.log(`作りました: release/${zipName}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
