import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const launcherDir = join(dirname(fileURLToPath(import.meta.url)), '../..');
const repoRoot = join(launcherDir, '..');
const cleanups = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()();
});

/** 空いているポートで HTML を返すサーバーを立てる(ポートを先に使っているアプリの代わり) */
async function listenWith(html) {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(html);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  cleanups.push(() => new Promise((done) => server.close(done)));
  return server.address().port;
}

async function freePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}

/** 起動の部品を動かし、終わるまで(または until が真になるまで)の出力を集める */
function runLauncher(cwd, args, until = () => false) {
  const child = spawn(process.execPath, [join(cwd, 'launcher', 'start.mjs'), ...args], {
    cwd,
    env: { ...process.env, BOARD_PORT: '', BOARD_DATA_SOURCE: '', npm_execpath: '' },
  });
  let output = '';
  return new Promise((resolve) => {
    const finish = (exitCode) => resolve({ exitCode, output });
    child.stdout.on('data', (chunk) => {
      output += chunk;
      if (until(output)) {
        child.kill();
        finish('killed');
      }
    });
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('exit', (code) => finish(code));
  });
}

/** 配布物の形の一時フォルダを作る。サーバーの代わりに、受け取った環境変数を返す小さなサーバーを置く */
function packagedLayout() {
  const root = mkdtempSync(join(tmpdir(), 'launcher-packaged-'));
  cpSync(join(launcherDir, 'start.mjs'), join(root, 'launcher', 'start.mjs'));
  cpSync(join(launcherDir, 'lib'), join(root, 'launcher', 'lib'), { recursive: true });
  writeFileSync(join(root, 'launcher', 'packaged.json'), JSON.stringify({ version: '20261201-db0e2fb' }));
  mkdirSync(join(root, 'server', 'dist'), { recursive: true });
  mkdirSync(join(root, 'web', 'dist'), { recursive: true });
  writeFileSync(join(root, 'web', 'dist', 'index.html'), '<html></html>');
  writeFileSync(join(root, 'server', 'package.json'), '{"type":"module"}');
  writeFileSync(
    join(root, 'server', 'dist', 'main.js'),
    `import { createServer } from 'node:http';
const port = Number(process.env.BOARD_PORT);
createServer((_req, res) => res.end('<meta name="application-name" content="azure-devops-board">')).listen(port, '127.0.0.1', () => {
  console.log('stub-started ' + process.env.BOARD_DATA_SOURCE + ' ' + port);
});
`,
  );
  return root;
}

describe('ポートが使用中のときの起動', () => {
  it('STARTUP-29 このアプリが動いているポートで起動すると既に起動していると伝えて終わる', async () => {
    // why: 2 回起動したときに、依存の導入やビルドをせず、動いている方を使ってもらうため
    const port = await listenWith('<meta name="application-name" content="azure-devops-board">');
    const result = await runLauncher(repoRoot, ['--port', String(port), '--no-open']);
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain(`既に起動しています: http://127.0.0.1:${port}`);
  });

  it('STARTUP-30 他のアプリが使っているポートで起動すると案内を出して止まる', async () => {
    // why: 他のアプリのポートで起動に失敗したときに、どうすればよいかが分かるようにするため
    const port = await listenWith('<html><title>別のアプリ</title></html>');
    const result = await runLauncher(repoRoot, ['--port', String(port), '--no-open']);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain(`ポート ${port} は他のアプリが使っています`);
    expect(result.output).toContain(`npm start -- --port ${port + 1}`);
  });
});

describe('配布物からの起動', () => {
  it('DISTRIBUTION-3 配布物の場所で起動すると依存の導入もビルドもせずにDevOps版のサーバーを起動する', async () => {
    // why: 会社のネットワークで npm に出られなくても、展開してすぐ DevOps のデータで使えるようにするため
    const root = packagedLayout();
    const port = await freePort();
    const result = await runLauncher(root, ['--port', String(port), '--no-open'], (out) => out.includes('stub-started'));
    expect(result.output).toContain(`stub-started ado ${port}`);
    expect([existsSync(join(root, 'server', 'node_modules')), existsSync(join(root, 'web', 'node_modules'))]).toEqual([false, false]);
  });

  it('DISTRIBUTION-4 配布物の場所で起動すると版を端末に出す', async () => {
    // why: 利用者ごとに版がずれる(ADR-0003)。問い合わせのときに、どの版かを確かめられるようにするため
    const root = packagedLayout();
    const port = await freePort();
    const result = await runLauncher(root, ['--port', String(port), '--no-open'], (out) => out.includes('stub-started'));
    expect(result.output).toContain('版: 20261201-db0e2fb');
  });
});
