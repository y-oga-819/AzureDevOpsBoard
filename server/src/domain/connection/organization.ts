/** 組織の URL の検査の結果。受け付けたときは組織名と、組織名から組み立て直した URL を持つ */
export type OrganizationUrlResult = { kind: 'valid'; organization: string; url: string } | { kind: 'invalid' };

/**
 * 利用者が入力した組織の URL を検査する(docs/design/security.md)。
 * サーバーはこの URL にトークンを付けて送るので、https://dev.azure.com/<組織> と https://<組織>.visualstudio.com だけを受け付け、
 * URL は入力を使わずに組織名から組み立て直す。
 */
export function parseOrganizationUrl(_input: string): OrganizationUrlResult {
  throw new Error('未実装');
}

/** 組織名として正しいか(英数字とハイフン、先頭と末尾は英数字、50 文字まで) */
export function isOrganizationName(_name: string): boolean {
  throw new Error('未実装');
}

/** 組織名から組織の URL を組み立てる */
export function organizationUrl(_organization: string): string {
  throw new Error('未実装');
}
