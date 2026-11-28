import { DataSourceError, type DataSource } from '../data-source.js';

/**
 * DevOps 版(ADR-0008)。中身は、各ストーリーの「DevOps 版で確かめること」で足す。
 * 足すときは、契約テスト(tests/contract/)に、偽の DevOps サーバーへ seed を入れてこの実装を返すものを加える。
 */
export function createAdoDataSource(): DataSource {
  const notYet = async (): Promise<never> => {
    throw new DataSourceError('notImplemented', 'DevOps 版はまだ使えません。BOARD_DATA_SOURCE=mock で起動してください');
  };
  return {
    query: {
      whoAmI: notYet,
      listTeamMembers: notYet,
      listSprints: notYet,
      listSprintWorkItems: notYet,
      listBacklog: notYet,
      listChangedSince: notYet,
    },
    tasks: { get: notYet, save: notYet, saveAll: notYet, create: notYet },
    pbis: { get: notYet, save: notYet, create: notYet, move: notYet },
    wikiPages: { get: notYet, save: notYet },
  };
}
