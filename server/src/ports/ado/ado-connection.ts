import type { ConnectionPort } from '../connection.js';

export interface AdoConnectionOptions {
  /** 組織の REST の根の URL。既定は https://dev.azure.com/<組織>。テストでは偽の DevOps サーバーに向ける */
  organizationBaseUrl?: (organization: string) => string;
  /** Azure CLI の時間切れ(ミリ秒)。既定は 10 秒 */
  cliTimeoutMs?: number;
  /** 書き込みの権限を検証だけの作成で確かめるか(計画の Q3)。false なら書き込みは常に unknown */
  checkWriteByValidateOnly?: boolean;
  /** トークンの再利用の期限を決める時計 */
  now?: () => Date;
}

/**
 * 接続の確認の DevOps 版。トークンは AzureCliCredential(ADR-0006)で、組織のテナントを指定して取る。
 * DevOps へのリダイレクトは追わず、3xx と 203 は認証切れとして扱う(docs/design/security.md)。
 */
export function createAdoConnection(_options: AdoConnectionOptions = {}): ConnectionPort {
  throw new Error('未実装');
}
