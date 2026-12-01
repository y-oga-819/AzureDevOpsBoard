import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/http/app.js';
import { createMemorySettingsStore, createMockConnection } from '../../src/ports/mock/mock-connection.js';
import { sampleConnectionSeed, sampleSettings } from '../../src/ports/mock/sample-connection-seed.js';
import { createMockDataSource } from '../../src/ports/mock/mock-data-source.js';
import { sampleSeed } from '../../src/ports/mock/sample-seed.js';

const PORT = 4870;
const TOKEN = 'test-session-token';
const staticRoot = mkdtempSync(join(tmpdir(), 'board-web-'));
writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>バックログ</title>');
const data = createMockDataSource({ seed: sampleSeed('2026-11-27'), now: () => new Date('2026-11-27T01:00:00.000Z') });
const connection = createMockConnection(sampleConnectionSeed(new Date('2026-11-27T01:00:00.000Z')));
const settings = createMemorySettingsStore(sampleSettings);
const app = createApp({ port: PORT, sessionToken: TOKEN, staticRoot, dataSource: 'mock', data, connection, settings });

const local = { host: `127.0.0.1:${PORT}` };
const withSession = { ...local, cookie: `board_session=${TOKEN}` };

describe('Host が自分のポートの localhost / 127.0.0.1 でなければ拒否する', () => {
  it.each([
    { id: 'HTTP-GUARD-1 Host が自分のポートの 127.0.0.1 なら通す', host: `127.0.0.1:${PORT}`, 期待する状態: 200 },
    { id: 'HTTP-GUARD-2 Host が自分のポートの localhost なら通す', host: `localhost:${PORT}`, 期待する状態: 200 },
    { id: 'HTTP-GUARD-3 Host が他の名前なら拒否する', host: `evil.example:${PORT}`, 期待する状態: 403 },
    { id: 'HTTP-GUARD-4 Host が別のポートなら拒否する', host: '127.0.0.1:9999', 期待する状態: 403 },
  ])('$id', async ({ host, 期待する状態 }) => {
    // why: 悪意のあるサイトが自分の名前を 127.0.0.1 に向け直す(DNS リバインディング)と、ブラウザは Host にその名前を入れて送ってくるため
    const res = await app.request('/api/health', { headers: { host, cookie: `board_session=${TOKEN}` } });
    expect(res.status).toBe(期待する状態);
  });
});

describe('Origin が付いていれば、自分のポートでなければ拒否する', () => {
  it.each([
    { id: 'HTTP-GUARD-5 Origin が自分のポートなら通す', origin: `http://localhost:${PORT}`, 期待する状態: 200 },
    { id: 'HTTP-GUARD-6 Origin が他のサイトなら拒否する', origin: 'https://evil.example', 期待する状態: 403 },
  ])('$id', async ({ origin, 期待する状態 }) => {
    // why: 他のサイトのページから利用者の権限で DevOps を書き換えられないようにするため(CSRF)
    const res = await app.request('/api/health', { headers: { ...withSession, origin } });
    expect(res.status).toBe(期待する状態);
  });
});

describe('API は起動ごとの値の Cookie を持つ画面からだけ呼べる', () => {
  it('HTTP-GUARD-7 起動ごとの値の Cookie が無い API の要求は拒否する', async () => {
    // why: ポート番号を知っているだけの、ブラウザ以外のプロセスから呼ばれないようにするため
    const res = await app.request('/api/health', { headers: local });
    expect(res.status).toBe(401);
  });

  it('HTTP-GUARD-8 起動ごとの値が違う API の要求は拒否する', async () => {
    // why: 前回の起動の値や推測した値では呼べないようにするため
    const res = await app.request('/api/health', { headers: { ...local, cookie: 'board_session=other' } });
    expect(res.status).toBe(401);
  });

  it.each([
    { id: 'HTTP-GUARD-9 トップを開くと起動ごとの値を HttpOnly と SameSite=Strict の Cookie で受け取る', path: '/' },
    { id: 'HTTP-GUARD-10 index.html を直接開いても起動ごとの値を受け取る', path: '/index.html' },
    { id: 'HTTP-GUARD-11 画面の他のパスを開いても起動ごとの値を受け取る', path: '/sprint/12' },
  ])('$id', async ({ path }) => {
    // why: 画面のスクリプトからは値を読めず、他のサイトからの要求には付かないようにするため。どの入口から開いても API を呼べるようにするため
    const res = await app.request(path, { headers: local });
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain(`board_session=${TOKEN}`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
  });
});

describe('パスの振り分けとキャッシュ', () => {
  it('HTTP-ROUTE-1 ヘルスチェックはデータの取り口の種類を返す', async () => {
    // why: 利用者や開発者が、モック版で動いているのか DevOps 版で動いているのかを確かめられるようにするため
    const res = await app.request('/api/health', { headers: withSession });
    expect(await res.json()).toEqual({ status: 'ok', dataSource: 'mock' });
  });

  it('HTTP-ROUTE-2 API の応答は保存させない', async () => {
    // why: 古い状態や他の人向けの応答を、ブラウザや途中のキャッシュが返さないようにするため
    const res = await app.request('/api/health', { headers: withSession });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('HTTP-ROUTE-3 /api の下の未知のパスは画面ではなく API の 404 を返す', async () => {
    // why: API の呼び間違いが 200 の HTML として返ると、画面側で原因が分からなくなるため
    const res = await app.request('/api/no-such-api', { headers: withSession });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });

  it('HTTP-ROUTE-4 未知の画面のパスは index.html を返し、毎回確かめさせる', async () => {
    // why: 画面のルーティングは画面側で行い、更新の直後に古い index.html から消えたファイルを読みに行かないようにするため
    const res = await app.request('/sprint/12', { headers: local });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<title>バックログ</title>');
    expect(res.headers.get('cache-control')).toBe('no-cache');
  });
});

describe('画面では、ページの中に書いたスクリプトと外のサイトの読み込みを動かさない', () => {
  it('HTTP-CSP-1 画面の応答に、ページの中に書いたスクリプトと外のサイトの読み込みを止める Content-Security-Policy を付ける', async () => {
    // why: 説明・メモの HTML を書式付きで出す(ADR-0023)ので、作り直しに抜けがあってもスクリプトが動かないよう、二重に守るため。
    // 他のサイトがアプリの画面を枠に入れて押させること(クリックジャッキング)も止める
    const paths = ['/', '/index.html', '/backlog'];
    const policies = await Promise.all(
      paths.map(async (p) => (await app.request(p, { headers: local })).headers.get('content-security-policy')),
    );
    const policy =
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
    expect(policies).toEqual([policy, policy, policy]);
  });
});
