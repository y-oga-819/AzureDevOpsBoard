// 起動の前に、依存を入れるか、ビルドするかを決める(判断だけ。ファイルは触らない)。

/**
 * @param {{
 *   packaged: boolean,
 *   builtFilesPresent: boolean,
 *   dependencies?: Record<'server' | 'web', 'missing' | 'outdated' | 'current'>,
 *   recordedFingerprint?: string,
 *   currentFingerprint?: string,
 * }} state
 * @returns {{ kind: 'prepare', install: string[], build: boolean } | { kind: 'broken', message: string }}
 */
export function decidePreparation(state) {
  if (state.packaged) {
    if (!state.builtFilesPresent) {
      return {
        kind: 'broken',
        message: 'ビルド済みのファイルが見つかりません。zip の展開に失敗したかもしれません。zip を展開し直してから起動してください',
      };
    }
    return { kind: 'prepare', install: [], build: false };
  }
  const install = Object.entries(state.dependencies ?? {})
    .filter(([, status]) => status !== 'current')
    .map(([name]) => name);
  const build =
    install.length > 0 ||
    !state.builtFilesPresent ||
    state.recordedFingerprint === undefined ||
    state.recordedFingerprint !== state.currentFingerprint;
  return { kind: 'prepare', install, build };
}
