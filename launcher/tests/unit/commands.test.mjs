import { describe, expect, it } from 'vitest';
import { browserCommand, npmCommand } from '../../lib/commands.mjs';

describe('ブラウザを開くコマンドはOSで決まる', () => {
  it('STARTUP-24 Windowsではstartでブラウザを開く', () => {
    // why: Windows には open が無い。start は cmd の組み込みなので cmd を通す。最初の "" はウィンドウの題名
    expect(browserCommand('win32', 'http://127.0.0.1:4870')).toEqual({
      command: 'cmd',
      args: ['/c', 'start', '""', 'http://127.0.0.1:4870'],
    });
  });

  it('STARTUP-25 macOSではopenでブラウザを開く', () => {
    // why: macOS の既定のブラウザで開くため
    expect(browserCommand('darwin', 'http://127.0.0.1:4870')).toEqual({ command: 'open', args: ['http://127.0.0.1:4870'] });
  });

  it('STARTUP-26 Linuxではxdg-openでブラウザを開く', () => {
    // why: デスクトップ環境の既定のブラウザで開くため
    expect(browserCommand('linux', 'http://127.0.0.1:4870')).toEqual({ command: 'xdg-open', args: ['http://127.0.0.1:4870'] });
  });
});

describe('npmの呼び方', () => {
  it('STARTUP-27 npm startから起動されたらnpmの本体をNode.jsで直接呼ぶ', () => {
    // why: Windows でシェルを通すと、空白を含むパス(C:\Program Files\nodejs)で失敗する。npm の本体を Node.js で直接呼べばシェルが要らない
    expect(
      npmCommand({
        platform: 'win32',
        npmExecPath: 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js',
        nodePath: 'C:\\Program Files\\nodejs\\node.exe',
      }),
    ).toEqual({
      command: 'C:\\Program Files\\nodejs\\node.exe',
      args: ['C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js'],
      shell: false,
    });
  });

  it('STARTUP-28 npmを通さず起動されたらWindowsではnpm.cmdをシェルで呼ぶ', () => {
    // why: Windows の npm は .cmd で、Node.js はシェルを通さないと .cmd を起動しない
    expect(npmCommand({ platform: 'win32', npmExecPath: undefined, nodePath: 'C:\\node\\node.exe' })).toEqual({
      command: 'npm.cmd',
      args: [],
      shell: true,
    });
  });
});
