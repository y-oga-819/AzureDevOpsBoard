/** テナントが分からないときにコマンドに入れる文字。利用者が書き換える */
export const TENANT_PLACEHOLDER = '<テナントID>';

/**
 * Azure CLI にログインするコマンド。画面に出し、利用者がターミナルに貼るので、テナント ID は GUID の形のときだけ入れる。
 * 全部 0 の GUID(Microsoft アカウントの組織)は、分からないときと同じに扱う。
 */
export function signInCommand(_tenantId: string | null): string {
  throw new Error('未実装');
}
