// npm start の流れ: 指定を読む → ポートを確かめる → 依存とビルドを揃える → 同じプロセスでサーバーを読み込む → ブラウザを開く
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildAndRecord, readRecordedFingerprint, sourceFingerprint } from './build.mjs';
import { browserCommand, npmCommand } from './commands.mjs';
import { parseOptions } from './options.mjs';
import { answersAsThisApp, appUrl, portInUseMessage, portOwner } from './port.mjs';
import { decidePreparation } from './preparation.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const packagedFile = join(root, 'launcher', 'packaged.json');
const serverMain = join(root, 'server', 'dist', 'main.js');
const webIndex = join(root, 'web', 'dist', 'index.html');

function dependencyStatus(component) {
  const dir = join(root, component);
  const marker = join(dir, 'node_modules', '.package-lock.json');
  if (!existsSync(marker)) return 'missing';
  return statSync(join(dir, 'package-lock.json')).mtimeMs > statSync(marker).mtimeMs ? 'outdated' : 'current';
}

function runNpm(args, component) {
  const npm = npmCommand({ platform: process.platform, npmExecPath: process.env.npm_execpath, nodePath: process.execPath });
  const result = spawnSync(npm.command, [...npm.args, ...args], { cwd: join(root, component), stdio: 'inherit', shell: npm.shell });
  if (result.status !== 0) {
    throw new Error(`失敗しました: npm ${args.join(' ')}(${component})`);
  }
}

function openBrowser(url) {
  const { command, args } = browserCommand(process.platform, url);
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.on('error', () => console.log(`ブラウザを開けませんでした。${url} を開いてください`));
    child.unref();
  } catch {
    console.log(`ブラウザを開けませんでした。${url} を開いてください`);
  }
}

async function waitUntilServing(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await answersAsThisApp(port)) return true;
    await new Promise((done) => setTimeout(done, 200));
  }
  return false;
}

function prepare() {
  const packaged = existsSync(packagedFile);
  const builtFilesPresent = existsSync(serverMain) && existsSync(webIndex);
  const decision = packaged
    ? decidePreparation({ packaged, builtFilesPresent })
    : decidePreparation({
        packaged,
        builtFilesPresent,
        dependencies: { server: dependencyStatus('server'), web: dependencyStatus('web') },
        recordedFingerprint: readRecordedFingerprint(root),
        currentFingerprint: sourceFingerprint(root),
      });
  if (decision.kind === 'broken') throw new Error(decision.message);

  if (packaged) {
    const { version } = JSON.parse(readFileSync(packagedFile, 'utf8'));
    console.log(`版: ${version}`);
    return;
  }
  for (const component of decision.install) {
    console.log(`${component}: 依存関係を入れています…`);
    runNpm(['ci', '--no-audit', '--no-fund'], component);
  }
  if (decision.build) {
    console.log('画面とサーバーをビルドしています…(ソースが変わったときだけ)');
    buildAndRecord(root, () => {
      runNpm(['run', 'build'], 'web');
      runNpm(['run', 'build'], 'server');
    });
  }
}

export async function main() {
  const parsed = parseOptions(process.argv.slice(2), process.env);
  if (!parsed.ok) {
    console.error(parsed.message);
    process.exit(1);
  }
  const { dataSource, port, open } = parsed.options;

  // 依存の導入やビルドより先に確かめる。既に起動しているなら待たせずに済む
  const owner = await portOwner(port);
  if (owner !== 'free') {
    const result = portInUseMessage({ port, owner });
    (result.exitCode === 0 ? console.log : console.error)(result.message);
    if (result.openUrl !== undefined && open) openBrowser(result.openUrl);
    process.exit(result.exitCode);
  }

  try {
    prepare();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  console.log(dataSource === 'mock' ? 'サンプルデータ(DevOps に繋がない)で起動します' : 'Azure DevOps のデータで起動します');
  // サーバーは同じプロセスで読み込む。Ctrl+C でサーバーごと止まり、サーバーの起動の失敗はそのまま終了コードになる
  process.env.BOARD_DATA_SOURCE = dataSource;
  process.env.BOARD_PORT = String(port);
  await import(pathToFileURL(serverMain).href);

  if (open && (await waitUntilServing(port, 15000))) openBrowser(appUrl(port));
}
