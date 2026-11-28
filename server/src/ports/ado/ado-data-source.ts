import type { SettingsStore } from '../connection.js';
import { DataSourceError, type DataSource } from '../data-source.js';

export interface AdoDataSourceOptions {
  /** 接続設定。要求のたびに読む(ADR-0012) */
  settings: SettingsStore;
  /** 組織の REST の根の URL。既定は https://dev.azure.com/<組織>。テストでは偽の DevOps サーバーに向ける */
  organizationBaseUrl?: (organization: string) => string;
  /** Azure CLI の時間切れ(ミリ秒) */
  cliTimeoutMs?: number;
}

/**
 * DevOps 版(ADR-0008)。中身は、各ストーリーの「DevOps 版で確かめること」で足す。
 * 足したメソッドは、契約テスト(tests/contract/)の readers に流す。
 */
export function createAdoDataSource(options: AdoDataSourceOptions): DataSource {
  void options;
  const notYet = async (): Promise<never> => {
    throw new DataSourceError('notImplemented', 'DevOps 版はまだ使えません。BOARD_DATA_SOURCE=mock で起動してください');
  };
  return {
    query: {
      whoAmI: notYet,
      listTeamMembers: notYet,
      listSprints: notYet,
      getTeamCalendar: notYet,
      listSprintWorkItems: notYet,
      listBacklog: notYet,
      listChangedSince: notYet,
      getWikiPage: notYet,
    },
    tasks: { get: notYet, save: notYet, saveAll: notYet, create: notYet },
    pbis: { get: notYet, save: notYet, create: notYet, move: notYet },
    wikiPages: { get: notYet, save: notYet },
  };
}
