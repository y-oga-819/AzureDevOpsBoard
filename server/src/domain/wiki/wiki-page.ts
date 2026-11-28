import type { WikiPageDto } from '../../ports/types.js';

/**
 * Wiki のページの集約(1 ページ。ADR-0011)。本文は Markdown のまま持ち、見出しで区切るのは別のドメインの関数(ADR-0005)。
 * version は読んだときの版(ETag)。まだ保存していない新しいページは null。
 */
export class WikiPage {
  private constructor(
    readonly path: string,
    readonly content: string,
    readonly version: string | null,
  ) {}

  static create(path: string, content: string): WikiPage {
    return new WikiPage(path, content, null);
  }

  static fromDto(dto: WikiPageDto): WikiPage {
    return new WikiPage(dto.path, dto.content, dto.version);
  }

  replaceContent(content: string): WikiPage {
    return new WikiPage(this.path, content, this.version);
  }
}
