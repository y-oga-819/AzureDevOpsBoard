import { describe, expect, it } from 'vitest';
import { parseOptions } from '../../lib/options.mjs';

describe('起動の指定は引数と環境変数から決まる', () => {
  it('STARTUP-1 何も指定しなければDevOps版をポート4870で起動しブラウザを開く', () => {
    // why: 利用者は DevOps のデータを見るために起動する。何も書かずにサンプルデータで会議を始めないため
    expect(parseOptions([], {})).toEqual({ ok: true, options: { dataSource: 'ado', port: 4870, open: true } });
  });

  it('STARTUP-2 --mockを付けるとサンプルデータ版で起動する', () => {
    // why: DevOps に繋がない環境で画面を見せたり試したりするため
    expect(parseOptions(['--mock'], {})).toEqual({ ok: true, options: { dataSource: 'mock', port: 4870, open: true } });
  });

  it('STARTUP-3 --portで別のポートを指定できる', () => {
    // why: 4870 を他のアプリが使っているときに、シェルごとに書き方の違う環境変数を使わずに逃げられるようにするため
    expect(parseOptions(['--port', '4871'], {})).toEqual({ ok: true, options: { dataSource: 'ado', port: 4871, open: true } });
  });

  it('STARTUP-4 環境変数のBOARD_PORTとBOARD_DATA_SOURCEも使え、--portの方を優先する', () => {
    // why: 開発する人は今まで環境変数で指定していた。その場で打った引数の方が意図に近い
    expect(parseOptions(['--port', '5000'], { BOARD_PORT: '4999', BOARD_DATA_SOURCE: 'mock' })).toEqual({
      ok: true,
      options: { dataSource: 'mock', port: 5000, open: true },
    });
  });

  it('STARTUP-5 --no-openを付けるとブラウザを開かない', () => {
    // why: 既にブラウザで開いているときや、テストで起動するときに余計なタブを開かないため
    expect(parseOptions(['--no-open'], {})).toEqual({ ok: true, options: { dataSource: 'ado', port: 4870, open: false } });
  });

  it.each([
    { id: 'STARTUP-6 ポートが0なら使い方を出して止まる', ポート: '0' },
    { id: 'STARTUP-7 ポートが65536なら使い方を出して止まる', ポート: '65536' },
    { id: 'STARTUP-8 ポートが数字でなければ使い方を出して止まる', ポート: 'abc' },
  ])('$id', ({ ポート }) => {
    // why: 誤ったポートでサーバーを起動すると、分かりにくいエラーで落ちるため
    const result = parseOptions(['--port', ポート], {});
    expect(result.ok).toBe(false);
    expect(result.message).toContain('1〜65535');
    expect(result.message).toContain('npm start -- --port 4871');
  });

  it('STARTUP-9 知らない指定があれば使い方を出して止まる', () => {
    // why: 打ち間違い(--mok など)を黙って無視すると、DevOps 版で起動したことに気づかないため
    const result = parseOptions(['--mok'], {});
    expect(result.ok).toBe(false);
    expect(result.message).toContain('--mok');
    expect(result.message).toContain('--mock');
  });
});
