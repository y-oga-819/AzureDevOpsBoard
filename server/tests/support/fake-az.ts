import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 偽の Azure CLI を PATH の先頭に置く(テスト用)。管理外の依存の一番外側は az のプロセスなので、
 * 本物の AzureCliCredential を通したまま、az の出力・終了コード・待ち時間をテストが決める。
 */
export type FakeAzMode = 'ok' | 'notLoggedIn' | 'hang' | 'error';

export interface FakeAzToken {
  account: string;
  tenantId: string;
  /** 有効期限(ISO 8601。秒まで) */
  expiresAt: string;
}

const here = dirname(fileURLToPath(import.meta.url));
const fakeAzDir = resolve(here, 'fake-az');
const nodeDir = dirname(process.execPath);

/** テストで使うトークンの文字列。中身は JWT の形で、upn と tid を持つ(署名は無い) */
export function fakeToken({ account, tenantId }: { account: string; tenantId: string }): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none', typ: 'JWT' })}.${part({ upn: account, tid: tenantId })}.fake-signature`;
}

export class FakeAz {
  private readonly stateFile: string;
  private readonly originalPath = process.env.PATH;

  constructor() {
    this.stateFile = join(mkdtempSync(join(tmpdir(), 'fake-az-')), 'state.json');
    this.set('notLoggedIn', []);
    process.env.FAKE_AZ_STATE = this.stateFile;
    process.env.PATH = [fakeAzDir, nodeDir, this.originalPath].join(delimiter);
  }

  /** ログインしているテナントのトークン。最初のものが既定のテナントになる */
  set(mode: FakeAzMode, tokens: readonly FakeAzToken[]): void {
    const state = {
      mode,
      defaultTenant: tokens[0]?.tenantId ?? null,
      tokens: Object.fromEntries(
        tokens.map((t) => [
          t.tenantId,
          { accessToken: fakeToken(t), expiresOnSeconds: Math.floor(new Date(t.expiresAt).getTime() / 1000) },
        ]),
      ),
    };
    writeFileSync(this.stateFile, JSON.stringify(state));
  }

  /** az が入っていない PC にする(PATH に az が無い) */
  uninstall(): void {
    process.env.PATH = mkdtempSync(join(tmpdir(), 'no-az-'));
  }

  restore(): void {
    process.env.PATH = this.originalPath;
    delete process.env.FAKE_AZ_STATE;
  }
}
