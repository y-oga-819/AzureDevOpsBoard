import { isGuid } from './guid.js';

/** テナントが分からないときにコマンドに入れる文字。利用者が書き換える */
export const TENANT_PLACEHOLDER = '<テナントID>';

const EMPTY_TENANT = '00000000-0000-0000-0000-000000000000';

/**
 * Azure CLI にログインするコマンド。画面に出し、利用者がターミナルに貼るので、テナント ID は GUID の形のときだけ入れる。
 * 全部 0 の GUID(Microsoft アカウントの組織)は、分からないときと同じに扱う。
 */
export function signInCommand(tenantId: string | null): string {
  const tenant = tenantId !== null && isGuid(tenantId) && tenantId !== EMPTY_TENANT ? tenantId : TENANT_PLACEHOLDER;
  return `az login --tenant ${tenant} --allow-no-subscriptions`;
}
