// OS ごとに違うコマンドの組み立て。

/** 既定のブラウザで URL を開くコマンド */
export function browserCommand(platform, url) {
  if (platform === 'win32') return { command: 'cmd', args: ['/c', 'start', '""', url] };
  if (platform === 'darwin') return { command: 'open', args: [url] };
  return { command: 'xdg-open', args: [url] };
}

/**
 * npm を呼ぶコマンド。npm start から起動されたときは npm の本体(npm_execpath)を Node.js で直接呼び、シェルを通さない。
 * Windows でシェルを通すと、空白を含むパス(C:\Program Files\nodejs)で失敗するため。
 */
export function npmCommand({ platform, npmExecPath, nodePath }) {
  if (npmExecPath !== undefined && npmExecPath !== '' && /\.(c|m)?js$/.test(npmExecPath)) {
    return { command: nodePath, args: [npmExecPath], shell: false };
  }
  if (platform === 'win32') return { command: 'npm.cmd', args: [], shell: true };
  return { command: 'npm', args: [], shell: false };
}
