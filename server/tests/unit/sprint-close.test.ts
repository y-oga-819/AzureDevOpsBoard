import { describe, expect, it } from 'vitest';
import { closeButton, closeLeavers, isClosed, releaseChange, beforeLastDay } from '../../src/domain/sprint/sprint-close.js';
import type { TaskFields } from '../../src/ports/types.js';

const ルート = 'P';
const S12 = 'P\\S12';
const S13 = 'P\\S13';
type 場所 = Pick<TaskFields, 'state' | 'iterationPath'>;

describe('締めるとき、最新のタスクを外すか', () => {
  it.each([
    { id: 'SPRINT-CLOSE-1 無いタスクは何もしない', 最新: null as 場所 | null, 結果: { kind: 'notFound' } },
    {
      id: 'SPRINT-CLOSE-2 取り下げたタスクは何もしない',
      最新: { state: 'removed' as const, iterationPath: S12 },
      結果: { kind: 'notFound' },
    },
    { id: 'SPRINT-CLOSE-3 完了したタスクはスプリントに残す', 最新: { state: 'done' as const, iterationPath: S12 }, 結果: { kind: 'done' } },
    {
      id: 'SPRINT-CLOSE-4 未着手のタスクはスプリント未設定へ移す',
      最新: { state: 'todo' as const, iterationPath: S12 },
      結果: { kind: 'move', iterationPath: ルート },
    },
    {
      id: 'SPRINT-CLOSE-5 進行中のタスクもスプリント未設定へ移す',
      最新: { state: 'inProgress' as const, iterationPath: S12 },
      結果: { kind: 'move', iterationPath: ルート },
    },
    {
      id: 'SPRINT-CLOSE-6 もうスプリント未設定のタスクは何もしない',
      最新: { state: 'todo' as const, iterationPath: ルート },
      結果: { kind: 'unchanged' },
    },
    {
      id: 'SPRINT-CLOSE-7 別のスプリントに移ったタスクは動かさない',
      最新: { state: 'inProgress' as const, iterationPath: S13 },
      結果: { kind: 'otherSprint' },
    },
  ])('$id', ({ 最新, 結果 }) => {
    // why: 確認ダイアログを開いた後に他の人が完了にしたり別のスプリントへ移したりしても、最新で決めて上書きしないため。進行中も外すのは、締めた後は次の計画で選び直すため(画面イメージ)
    expect(releaseChange(最新, S12, ルート)).toEqual(結果);
  });
});

describe('締めるときに外すタスクの分け方', () => {
  it('SPRINT-CLOSE-8 未完了で親があればストーリーのタスク、親が無ければチームタスクに分け、完了は出さない', () => {
    // why: ストーリーのタスクはスプリント未設定に戻って次の計画で選び直し、チームタスクはタスク置き場へ移る。行き先が違うので分けて見せる(画面イメージ)
    const tasks = [
      { id: 1, title: 'A', state: 'done', parentId: 10 },
      { id: 2, title: 'B', state: 'inProgress', parentId: 10 },
      { id: 3, title: 'C', state: 'todo', parentId: null },
      { id: 4, title: 'D', state: 'todo', parentId: 11 },
      { id: 5, title: 'E', state: 'done', parentId: null },
    ] as const;
    expect(closeLeavers(tasks)).toEqual({
      storyTasks: [
        { id: 2, title: 'B', state: 'inProgress', parentId: 10 },
        { id: 4, title: 'D', state: 'todo', parentId: 11 },
      ],
      teamTasks: [{ id: 3, title: 'C', state: 'todo', parentId: null }],
    });
  });
});

describe('最終日より前に締めるときの一言', () => {
  it.each([
    { id: 'SPRINT-CLOSE-9 最終日より前なら一言添える', 今日: '2026-12-07', 結果: true },
    { id: 'SPRINT-CLOSE-10 最終日は添えない', 今日: '2026-12-08', 結果: false },
    { id: 'SPRINT-CLOSE-11 終わった後は添えない', 今日: '2026-12-09', 結果: false },
  ])('$id', ({ 今日, 結果 }) => {
    // why: レトロは最終日に行うことが多い。前に締めても止めないが、締め忘れと区別できるよう気づけるようにする
    expect(beforeLastDay({ finishDate: '2026-12-08' }, 今日)).toBe(結果);
  });
});

describe('締めたかと、締めるボタン', () => {
  it.each([
    { id: 'SPRINT-CLOSE-12 メモ用のタスクが無ければ締めていない', メモ: null as Pick<TaskFields, 'state'> | null, 結果: false },
    { id: 'SPRINT-CLOSE-13 メモ用のタスクが未着手なら締めていない', メモ: { state: 'todo' as const }, 結果: false },
    { id: 'SPRINT-CLOSE-14 メモ用のタスクが完了なら締めた', メモ: { state: 'done' as const }, 結果: true },
  ])('$id', ({ メモ, 結果 }) => {
    // why: 締めた日時は、メモ用のタスクを完了にしたときに DevOps が記録する日時(ADR-0024)。アプリは記録を別に持たない
    expect(isClosed(メモ)).toBe(結果);
  });

  it.each([
    { id: 'SPRINT-CLOSE-15 始まる前のスプリントは締められない', 今日: '2026-11-24', 締めた: false, 未完了: 3, 結果: false },
    { id: 'SPRINT-CLOSE-16 始まったスプリントは締められる', 今日: '2026-11-25', 締めた: false, 未完了: 3, 結果: true },
    { id: 'SPRINT-CLOSE-17 未完了が無くても、締めていなければ締められる', 今日: '2026-12-09', 締めた: false, 未完了: 0, 結果: true },
    { id: 'SPRINT-CLOSE-18 締めて未完了が無ければ出さない', 今日: '2026-12-09', 締めた: true, 未完了: 0, 結果: false },
    { id: 'SPRINT-CLOSE-19 締めた後に未完了が残っていれば、もう一度締められる', 今日: '2026-12-09', 締めた: true, 未完了: 1, 結果: true },
  ])('$id', ({ 今日, 締めた, 未完了, 結果 }) => {
    // why: 未来のスプリントを締めると計画したタスクが全部外れる。途中で失敗したときや締めた後に足したタスクは、もう一度締めて外せるようにする(冪等)
    expect(closeButton({ startDate: '2026-11-25' }, 今日, 締めた, 未完了)).toBe(結果);
  });
});
