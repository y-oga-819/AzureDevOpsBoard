import { describe, expect, it } from 'vitest';
import { parseOrganizationUrl } from '../../src/domain/connection/organization.js';

const name50 = `a${'b'.repeat(48)}c`;
const name51 = `a${'b'.repeat(49)}c`;

describe('組織の URL は Azure DevOps の組織のものだけを受け付ける', () => {
  it.each([
    { id: 'ORGANIZATION-URL-1 dev.azure.com の組織の URL を受け付ける', 入力: 'https://dev.azure.com/my-org', 組織名: 'my-org' },
    {
      id: 'ORGANIZATION-URL-2 前後の空白と末尾のスラッシュを除いて受け付ける',
      入力: '  https://dev.azure.com/my-org/  ',
      組織名: 'my-org',
    },
    {
      id: 'ORGANIZATION-URL-3 プロジェクトや画面の URL を貼っても組織だけを取り出す',
      入力: 'https://dev.azure.com/my-org/スクラムアプリ/_backlogs/backlog?view=1#top',
      組織名: 'my-org',
    },
    {
      id: 'ORGANIZATION-URL-4 visualstudio.com の URL は dev.azure.com の形に直して受け付ける',
      入力: 'https://my-org.visualstudio.com/DefaultCollection',
      組織名: 'my-org',
    },
    { id: 'ORGANIZATION-URL-5 ホスト名の大文字と小文字は区別しない', 入力: 'https://Dev.Azure.com/my-org', 組織名: 'my-org' },
    { id: 'ORGANIZATION-URL-6 組織名の大文字は入力のまま受け付ける', 入力: 'https://dev.azure.com/My-Org', 組織名: 'My-Org' },
    { id: 'ORGANIZATION-URL-7 組織名は 50 文字まで受け付ける', 入力: `https://dev.azure.com/${name50}`, 組織名: name50 },
  ])('$id', ({ 入力, 組織名 }) => {
    // why: 利用者はブラウザのアドレス欄を貼ることが多いので、組織の URL の形が多少違っても組織を取り出せるようにする。トークンを送る先は組織名から組み立て直す
    expect(parseOrganizationUrl(入力)).toEqual({ kind: 'valid', organization: 組織名, url: `https://dev.azure.com/${組織名}` });
  });

  it.each([
    { id: 'ORGANIZATION-URL-8 http の URL は拒否する', 入力: 'http://dev.azure.com/my-org' },
    { id: 'ORGANIZATION-URL-9 他のホストの URL は拒否する', 入力: 'https://example.com/my-org' },
    { id: 'ORGANIZATION-URL-10 dev.azure.com の後ろに名前を足したホストは拒否する', 入力: 'https://dev.azure.com.example.com/my-org' },
    {
      id: 'ORGANIZATION-URL-11 visualstudio.com の後ろに名前を足したホストは拒否する',
      入力: 'https://my-org.visualstudio.com.example.com/',
    },
    { id: 'ORGANIZATION-URL-12 組織名にドットを含む visualstudio.com のホストは拒否する', 入力: 'https://a.b.visualstudio.com/' },
    { id: 'ORGANIZATION-URL-13 ユーザー情報で別のホストに向けた URL は拒否する', 入力: 'https://dev.azure.com@example.com/my-org' },
    { id: 'ORGANIZATION-URL-14 ポートを付けた URL は拒否する', 入力: 'https://dev.azure.com:8443/my-org' },
    { id: 'ORGANIZATION-URL-15 組織名が無い URL は拒否する', 入力: 'https://dev.azure.com/' },
    { id: 'ORGANIZATION-URL-16 組織名に使えない文字があれば拒否する', 入力: 'https://dev.azure.com/my%20org' },
    { id: 'ORGANIZATION-URL-17 組織名の先頭か末尾がハイフンなら拒否する', 入力: 'https://dev.azure.com/-my-org' },
    { id: 'ORGANIZATION-URL-18 組織名が 51 文字以上なら拒否する', 入力: `https://dev.azure.com/${name51}` },
    { id: 'ORGANIZATION-URL-19 解釈すると上の階層を指すパスは拒否する', 入力: 'https://dev.azure.com/%2e%2e/other' },
    { id: 'ORGANIZATION-URL-20 空の入力は拒否する', 入力: '' },
  ])('$id', ({ 入力 }) => {
    // why: サーバーはこの URL の組織に利用者のトークンを付けて送るので、DevOps 以外のホストや別の組織に向く入力を通さないため(docs/design/security.md)
    expect(parseOrganizationUrl(入力)).toEqual({ kind: 'invalid' });
  });
});
