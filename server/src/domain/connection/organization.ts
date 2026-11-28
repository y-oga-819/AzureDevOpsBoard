/** 組織の URL の検査の結果。受け付けたときは組織名と、組織名から組み立て直した URL を持つ */
export type OrganizationUrlResult = { kind: 'valid'; organization: string; url: string } | { kind: 'invalid' };

const ORGANIZATION_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,48}[A-Za-z0-9])?$/;
const VISUALSTUDIO_SUFFIX = '.visualstudio.com';

/**
 * 利用者が入力した組織の URL を検査する(docs/design/security.md)。
 * サーバーはこの URL にトークンを付けて送るので、https://dev.azure.com/<組織> と https://<組織>.visualstudio.com だけを受け付け、
 * URL は入力を使わずに組織名から組み立て直す。
 */
export function parseOrganizationUrl(input: string): OrganizationUrlResult {
  const invalid = { kind: 'invalid' } as const;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return invalid;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return invalid;

  const host = url.hostname.toLowerCase();
  let organization: string | undefined;
  if (host === 'dev.azure.com') {
    // URL の解釈は %2e%2e を .. として畳むので、解釈する前の入力から最初の階層を取る
    organization = decodeSegment(/^\s*https:\/\/[^/?#]*\/([^/?#]*)/i.exec(input)?.[1] ?? '');
  } else if (host.endsWith(VISUALSTUDIO_SUFFIX)) {
    // 組織名にドットは使えないので、<組織>.visualstudio.com の 1 階層だけを受け付ける
    organization = url.hostname.slice(0, -VISUALSTUDIO_SUFFIX.length);
  }
  if (organization === undefined || !isOrganizationName(organization)) return invalid;
  return { kind: 'valid', organization, url: organizationUrl(organization) };
}

function decodeSegment(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

/** 組織名として正しいか(英数字とハイフン、先頭と末尾は英数字、50 文字まで) */
export function isOrganizationName(name: string): boolean {
  return ORGANIZATION_NAME.test(name);
}

/** 組織名から組織の URL を組み立てる */
export function organizationUrl(organization: string): string {
  return `https://dev.azure.com/${organization}`;
}
