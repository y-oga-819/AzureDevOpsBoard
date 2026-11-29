import { describe, expect, it } from 'vitest';
import { attachDecision, isOpenTeamTask, iterationAfterAttach, removeDecision } from '../../src/domain/work-item/parking.js';
import type { TaskFields } from '../../src/ports/types.js';

const ルート = 'スクラムアプリ';
const スプリント12 = 'スクラムアプリ\\スプリント 12';
type 場所 = Pick<TaskFields, 'parentId' | 'state'>;
const チームタスク: 場所 = { parentId: null, state: 'todo' };

describe('バックログ画面に出すチームタスク', () => {
  it.each([
    { id: 'PARKING-RULE-1 親が無い未着手のタスクは出す', タスク: チームタスク, 期待: true },
    { id: 'PARKING-RULE-2 親が無い進行中のタスクは出す', タスク: { ...チームタスク, state: 'inProgress' as const }, 期待: true },
    { id: 'PARKING-RULE-3 親が無くても、完了したタスクは出さない', タスク: { ...チームタスク, state: 'done' as const }, 期待: false },
    { id: 'PARKING-RULE-4 親が無くても、取り下げたタスクは出さない', タスク: { ...チームタスク, state: 'removed' as const }, 期待: false },
    { id: 'PARKING-RULE-5 親の PBI があれば出さない', タスク: { ...チームタスク, parentId: 125 }, 期待: false },
  ])('$id', ({ タスク, 期待 }) => {
    // why: バックログ画面のチームタスクは「PBI にしないが、まだやる作業」の一覧。片付いた作業(完了・取り下げ)が残り続けると埋もれるため(計画 task-parking の D11)。スプリントの有無は問わない(計画の D14)
    expect(isOpenTeamTask(タスク)).toBe(期待);
  });
});

describe('チームタスクに親を付けてよいか', () => {
  it.each([
    { id: 'PARKING-RULE-7 未完了のチームタスクなら親を付ける', 最新のタスク: チームタスク, 結果: 'attach' },
    {
      id: 'PARKING-RULE-8 もうその PBI の子なら、付けたものとする',
      最新のタスク: { ...チームタスク, parentId: 127 },
      結果: 'alreadyAttached',
    },
    { id: 'PARKING-RULE-9 別の PBI の子なら、チームタスクでない', 最新のタスク: { ...チームタスク, parentId: 125 }, 結果: 'notTeamTask' },
    {
      id: 'PARKING-RULE-11 完了していれば、チームタスクでない',
      最新のタスク: { ...チームタスク, state: 'done' as const },
      結果: 'notTeamTask',
    },
    {
      id: 'PARKING-RULE-12 取り下げてあれば、もうその PBI の子でも見つからない',
      最新のタスク: { ...チームタスク, parentId: 127, state: 'removed' as const },
      結果: 'notFound',
    },
    { id: 'PARKING-RULE-13 タスクが無ければ見つからない', 最新のタスク: null as 場所 | null, 結果: 'notFound' },
  ])('$id', ({ 最新のタスク, 結果 }) => {
    // why: 画面で見たあとに他の人が動かしたり消したりしたタスクに、黙って親を付けないため。二重に届いた操作は失敗に見せない(計画 task-parking の D4、D5)
    expect(attachDecision(最新のタスク, 127).kind).toBe(結果);
  });
});

describe('チームタスクを取り下げてよいか', () => {
  it.each([
    { id: 'PARKING-RULE-14 未完了のチームタスクなら取り下げる', 最新のタスク: チームタスク, 結果: 'remove' },
    {
      id: 'PARKING-RULE-15 もう取り下げてあれば、PBI の子でも取り下げ済みとする',
      最新のタスク: { ...チームタスク, parentId: 125, state: 'removed' as const },
      結果: 'alreadyRemoved',
    },
    { id: 'PARKING-RULE-16 別の PBI の子なら、チームタスクでない', 最新のタスク: { ...チームタスク, parentId: 125 }, 結果: 'notTeamTask' },
    { id: 'PARKING-RULE-17 タスクが無ければ見つからない', 最新のタスク: null as 場所 | null, 結果: 'notFound' },
  ])('$id', ({ 最新のタスク, 結果 }) => {
    // why: 画面で見たあとに他の人が PBI に付けたタスクを、チームタスクの × で黙って取り下げないため(計画 task-parking の D4)
    expect(removeDecision(最新のタスク).kind).toBe(結果);
  });
});

describe('親を付けたタスクを入れるスプリント', () => {
  it.each([
    { id: 'PARKING-RULE-6 スプリント未設定のタスクは、足す先のスプリントに入れる', 今: ルート, 足す先: スプリント12, 期待: スプリント12 },
    {
      id: 'PARKING-RULE-10 スプリントに入っているタスクは、足す先がルートでもそのスプリントのまま',
      今: スプリント12,
      足す先: ルート,
      期待: スプリント12,
    },
  ])('$id', ({ 今, 足す先, 期待 }) => {
    // why: スプリントで進めている作業を PBI に移したときに、スプリントから黙って外さないため(2026-11-29 Yuki。計画 task-parking の D14)
    expect(iterationAfterAttach(今, ルート, 足す先)).toBe(期待);
  });
});
