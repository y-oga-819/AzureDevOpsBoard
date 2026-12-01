import { describe, expect, it } from 'vitest';
import { decidePreparation } from '../../lib/preparation.mjs';

const 依存あり = { server: 'current', web: 'current' };

describe('起動の前に依存を入れるかビルドするかを決める', () => {
  it('STARTUP-14 依存が無ければ入れてからビルドする', () => {
    // why: clone した直後は依存もビルドも無い
    expect(
      decidePreparation({
        packaged: false,
        dependencies: { server: 'missing', web: 'current' },
        builtFilesPresent: true,
        recordedFingerprint: 'a',
        currentFingerprint: 'a',
      }),
    ).toEqual({ kind: 'prepare', install: ['server'], build: true });
  });

  it('STARTUP-15 ロックファイルが依存より新しければ入れ直してからビルドする', () => {
    // why: git pull で依存の版が上がったら、古い依存のままビルドすると壊れるため
    expect(
      decidePreparation({
        packaged: false,
        dependencies: { server: 'current', web: 'outdated' },
        builtFilesPresent: true,
        recordedFingerprint: 'a',
        currentFingerprint: 'a',
      }),
    ).toEqual({ kind: 'prepare', install: ['web'], build: true });
  });

  it('STARTUP-16 ビルドの記録が無ければビルドする', () => {
    // why: どのソースからビルドしたか分からないものは使わない
    expect(
      decidePreparation({
        packaged: false,
        dependencies: 依存あり,
        builtFilesPresent: true,
        recordedFingerprint: undefined,
        currentFingerprint: 'a',
      }),
    ).toEqual({ kind: 'prepare', install: [], build: true });
  });

  it('STARTUP-17 ソースが前回のビルドから変わっていればビルドする', () => {
    // why: git pull で新しくなったソースを、古いビルドのまま動かさないため
    expect(
      decidePreparation({
        packaged: false,
        dependencies: 依存あり,
        builtFilesPresent: true,
        recordedFingerprint: 'a',
        currentFingerprint: 'b',
      }),
    ).toEqual({ kind: 'prepare', install: [], build: true });
  });

  it('STARTUP-18 ソースが前回のビルドから変わっていなければビルドを飛ばす', () => {
    // why: 会議の前の起動を待たせないため。ビルドは起動のたびに数秒かかる
    expect(
      decidePreparation({
        packaged: false,
        dependencies: 依存あり,
        builtFilesPresent: true,
        recordedFingerprint: 'a',
        currentFingerprint: 'a',
      }),
    ).toEqual({ kind: 'prepare', install: [], build: false });
  });

  it('STARTUP-19 配布物なら依存の導入もビルドもしない', () => {
    // why: 配布物はビルド済みで、会社のネットワークから npm に出られなくても起動できるようにするため
    expect(decidePreparation({ packaged: true, builtFilesPresent: true })).toEqual({ kind: 'prepare', install: [], build: false });
  });

  it('STARTUP-20 配布物にビルド済みのものが無ければ壊れていると伝える', () => {
    // why: 配布物にはソースが無くビルドし直せない。展開の失敗に気づけるようにするため
    const result = decidePreparation({ packaged: true, builtFilesPresent: false });
    expect(result.kind).toBe('broken');
    expect(result.message).toContain('展開し直して');
  });

  it('STARTUP-34 ビルド済みのものが消えていれば記録が同じでもビルドする', () => {
    // why: dist を消したあとに、記録だけを見てビルドを飛ばさないため
    expect(
      decidePreparation({
        packaged: false,
        dependencies: 依存あり,
        builtFilesPresent: false,
        recordedFingerprint: 'a',
        currentFingerprint: 'a',
      }),
    ).toEqual({ kind: 'prepare', install: [], build: true });
  });
});
