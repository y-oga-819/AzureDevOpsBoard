import { describe, expect, it } from 'vitest';
import { memoOf, titleOf } from '../../src/domain/work-item/task-text.js';

describe('タスクのタイトルの決まり', () => {
  it('TASK-TITLE-1 前後の空白を除いたタイトルにする', () => {
    // why: 貼り付けで入った前後の空白で、同じタイトルなのに DevOps に保存し直さないため(計画 task-text-autosave の D1)
    expect(titleOf('  ログイン画面　')).toEqual({ kind: 'ok', title: 'ログイン画面' });
  });

  it('TASK-TITLE-2 空か空白だけなら、空と返す', () => {
    // why: DevOps はタイトルが空の作業項目を保存できないので、送る前に止めて元のタイトルに戻すため
    expect([titleOf(''), titleOf(' 　\n')]).toEqual([{ kind: 'empty' }, { kind: 'empty' }]);
  });

  it('TASK-TITLE-3 255 文字までは使え、256 文字は長すぎると返す', () => {
    // why: DevOps のタイトルの上限(255 文字)を超えた値を送って失敗させないため。絵文字も 1 文字と数える(コードポイントで数える)
    expect([titleOf('あ'.repeat(255)).kind, titleOf('あ'.repeat(256)).kind, titleOf('😀'.repeat(255)).kind]).toEqual([
      'ok',
      'tooLong',
      'ok',
    ]);
  });

  it('TASK-TITLE-4 改行はスペースに変える', () => {
    // why: タイトルは 1 行なので、複数行を貼り付けても 1 行にして保存するため
    expect(titleOf('ログイン\r\n画面\nの修正')).toEqual({ kind: 'ok', title: 'ログイン 画面 の修正' });
  });
});

describe('タスクのメモの決まり', () => {
  it('TASK-MEMO-1 メモは 32000 文字まで使え、超えたら長すぎると返し、前後の空白と改行は残す', () => {
    // why: 要求が大きくなりすぎないよう上限を決め、メモの書式(行頭の空白や空行)は書いたとおりに残すため(計画 task-text-autosave の D1)
    expect([memoOf('あ'.repeat(32000)).kind, memoOf('あ'.repeat(32001)), memoOf('  1行目\n\n  2行目\n')]).toEqual([
      'ok',
      { kind: 'tooLong' },
      { kind: 'ok', memo: '  1行目\n\n  2行目\n' },
    ]);
  });
});
