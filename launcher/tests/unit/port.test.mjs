import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hasAppMarker, portInUseMessage } from '../../lib/port.mjs';

describe('ポートが使用中のときの案内', () => {
  it('STARTUP-22 このアプリが既に動いていればそのURLを開くよう伝える', () => {
    // why: 2 回起動したときに、エラーと思わせず、動いている方を使ってもらうため
    expect(portInUseMessage({ port: 4870, owner: 'this-app' })).toEqual({
      exitCode: 0,
      openUrl: 'http://127.0.0.1:4870',
      message: '既に起動しています: http://127.0.0.1:4870 をブラウザで開いてください',
    });
  });

  it('STARTUP-23 他のアプリが使っていれば次のポートを例に指定の仕方を伝える', () => {
    // why: 環境変数の書き方は OS とシェルで違うので、どこでも同じに打てる引数で案内する
    expect(portInUseMessage({ port: 4870, owner: 'other' })).toEqual({
      exitCode: 1,
      openUrl: undefined,
      message: 'ポート 4870 は他のアプリが使っています。別のポートで起動してください(例: npm start -- --port 4871)',
    });
  });

  it('STARTUP-31 画面のHTMLにはこのアプリの目印が入っている', () => {
    // why: ポートを使っているのがこのアプリかを、画面の HTML の目印で見分けている。目印を消すと、2 回目の起動が他のアプリ扱いになる
    const here = dirname(fileURLToPath(import.meta.url));
    const html = readFileSync(join(here, '../../../web/index.html'), 'utf8');
    expect(hasAppMarker(html)).toBe(true);
  });
});
