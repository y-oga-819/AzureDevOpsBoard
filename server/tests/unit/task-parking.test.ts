import { describe, expect, it } from 'vitest';
import { attachDecision, isParked, removeDecision } from '../../src/domain/work-item/parking.js';
import type { TaskFields } from '../../src/ports/types.js';

const ルート = 'スクラムアプリ';
const スプリント12 = 'スクラムアプリ\\スプリント 12';
type 場所 = Pick<TaskFields, 'parentId' | 'iterationPath' | 'state'>;
const 置き場: 場所 = { parentId: null, iterationPath: ルート, state: 'todo' };

describe('タスク置き場にあるタスク', () => {
  it.each([
    { id: 'PARKING-RULE-1 親が無くルートにある未着手のタスクは置き場にある', タスク: 置き場, 期待: true },
    { id: 'PARKING-RULE-2 親が無くルートにある進行中のタスクは置き場にある', タスク: { ...置き場, state: 'inProgress' }, 期待: true },
    { id: 'PARKING-RULE-3 親が無くルートにあっても、完了したタスクは置き場に無い', タスク: { ...置き場, state: 'done' }, 期待: false },
    { id: 'PARKING-RULE-4 親が無くルートにあっても、取り下げたタスクは置き場に無い', タスク: { ...置き場, state: 'removed' }, 期待: false },
    { id: 'PARKING-RULE-5 親の PBI があれば置き場に無い', タスク: { ...置き場, parentId: 125 }, 期待: false },
    {
      id: 'PARKING-RULE-6 スプリントに入っていれば(チームタスク)置き場に無い',
      タスク: { ...置き場, iterationPath: スプリント12 },
      期待: false,
    },
  ] satisfies { id: string; タスク: 場所; 期待: boolean }[])('$id', ({ タスク, 期待 }) => {
    // why: 置き場は「PBI にしないが、まだやる作業」を置く所。片付いた作業(完了・取り下げ)が残り続けると、置き場が埋もれるため(計画 task-parking の D11)
    expect(isParked(タスク, ルート)).toBe(期待);
  });
});

describe('置き場のタスクに親を付けてよいか', () => {
  it.each([
    { id: 'PARKING-RULE-7 置き場にあれば親を付ける', 最新のタスク: 置き場, 結果: 'attach' },
    { id: 'PARKING-RULE-8 もうその PBI の子なら、付けたものとする', 最新のタスク: { ...置き場, parentId: 127 }, 結果: 'alreadyAttached' },
    { id: 'PARKING-RULE-9 別の PBI の子なら、置き場に無い', 最新のタスク: { ...置き場, parentId: 125 }, 結果: 'notParked' },
    {
      id: 'PARKING-RULE-10 チームタスクとしてスプリントにあれば、置き場に無い',
      最新のタスク: { ...置き場, iterationPath: スプリント12 },
      結果: 'notParked',
    },
    { id: 'PARKING-RULE-11 完了していれば、置き場に無い', 最新のタスク: { ...置き場, state: 'done' }, 結果: 'notParked' },
    {
      id: 'PARKING-RULE-12 取り下げてあれば、もうその PBI の子でも見つからない',
      最新のタスク: { ...置き場, parentId: 127, state: 'removed' },
      結果: 'notFound',
    },
    { id: 'PARKING-RULE-13 タスクが無ければ見つからない', 最新のタスク: null, 結果: 'notFound' },
  ] satisfies { id: string; 最新のタスク: 場所 | null; 結果: string }[])('$id', ({ 最新のタスク, 結果 }) => {
    // why: 画面で見たあとに他の人が動かしたり消したりしたタスクに、黙って親を付けないため。二重に届いた操作は失敗に見せない(計画 task-parking の D4、D5)
    expect(attachDecision(最新のタスク, 127, ルート).kind).toBe(結果);
  });
});

describe('置き場のタスクを取り下げてよいか', () => {
  it.each([
    { id: 'PARKING-RULE-14 置き場にあれば取り下げる', 最新のタスク: 置き場, 結果: 'remove' },
    {
      id: 'PARKING-RULE-15 もう取り下げてあれば、PBI の子でも取り下げ済みとする',
      最新のタスク: { ...置き場, parentId: 125, state: 'removed' },
      結果: 'alreadyRemoved',
    },
    { id: 'PARKING-RULE-16 別の PBI の子なら、置き場に無い', 最新のタスク: { ...置き場, parentId: 125 }, 結果: 'notParked' },
    { id: 'PARKING-RULE-17 タスクが無ければ見つからない', 最新のタスク: null, 結果: 'notFound' },
  ] satisfies { id: string; 最新のタスク: 場所 | null; 結果: string }[])('$id', ({ 最新のタスク, 結果 }) => {
    // why: 画面で見たあとに他の人が PBI に付けたタスクを、置き場の × で黙って取り下げないため(計画 task-parking の D4)
    expect(removeDecision(最新のタスク, ルート).kind).toBe(結果);
  });
});
