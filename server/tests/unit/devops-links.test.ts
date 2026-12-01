import { describe, expect, it } from 'vitest';
import { sprintBoardUrl, teamIterationsUrl, workItemUrl } from '../../src/domain/connection/devops-links.js';

const 接続先 = { organization: 'my-org', project: { name: 'スクラムアプリ' }, team: { name: 'チーム A' } };

describe('DevOps の画面の URL', () => {
  it('DEVOPS-LINK-1 スプリントのタスクボードの URL は、組織・プロジェクト・チーム・Iteration のパスの段を、それぞれエンコードしてつなぐ', () => {
    // why: 空白や日本語を含むチームやスプリントでも、DevOps の同じスプリントのタスクボードを開けるようにするため(計画 devops-links の D1、D2)
    expect(sprintBoardUrl(接続先, 'スクラムアプリ\\スプリント 12')).toBe(
      'https://dev.azure.com/my-org/%E3%82%B9%E3%82%AF%E3%83%A9%E3%83%A0%E3%82%A2%E3%83%97%E3%83%AA/_sprints/taskboard/' +
        '%E3%83%81%E3%83%BC%E3%83%A0%20A/%E3%82%B9%E3%82%AF%E3%83%A9%E3%83%A0%E3%82%A2%E3%83%97%E3%83%AA/%E3%82%B9%E3%83%97%E3%83%AA%E3%83%B3%E3%83%88%2012',
    );
  });

  it('DEVOPS-LINK-2 名前に / ? # があっても、パスの区切りやクエリにならないようにエンコードする', () => {
    // why: 名前の文字で、開く先が別のチームや別の画面にずれないようにするため
    expect(sprintBoardUrl({ ...接続先, project: { name: 'A/B' }, team: { name: 'T?x#y' } }, 'A/B\\R&D\\S1')).toBe(
      'https://dev.azure.com/my-org/A%2FB/_sprints/taskboard/T%3Fx%23y/A%2FB/R%26D/S1',
    );
  });

  it('DEVOPS-LINK-3 プロジェクトやチームの名前、Iteration のパスに . や .. だけの段か空の段があれば、URL を作らない', () => {
    // why: ブラウザは . と .. の段を上の階層に畳むので、書き換えられた設定ファイルなどで、見ているものと違う画面や別の組織を開かないようにするため(計画 devops-links の D2)
    const プロジェクトが点点 = { ...接続先, project: { name: '..' } };
    const チームが点 = { ...接続先, team: { name: '.' } };
    expect({
      'Iteration のパスの ..': sprintBoardUrl(接続先, 'スクラムアプリ\\..\\S1'),
      'Iteration のパスの .': sprintBoardUrl(接続先, 'スクラムアプリ\\.'),
      'Iteration のパスの空の段': sprintBoardUrl(接続先, 'スクラムアプリ\\\\S1'),
      'プロジェクトの名前の ..': [
        sprintBoardUrl(プロジェクトが点点, 'スクラムアプリ\\S1'),
        teamIterationsUrl(プロジェクトが点点),
        workItemUrl(プロジェクトが点点, 1),
      ],
      'チームの名前の .': [sprintBoardUrl(チームが点, 'スクラムアプリ\\S1'), teamIterationsUrl(チームが点)],
    }).toEqual({
      'Iteration のパスの ..': null,
      'Iteration のパスの .': null,
      'Iteration のパスの空の段': null,
      'プロジェクトの名前の ..': [null, null, null],
      'チームの名前の .': [null, null],
    });
  });

  it('DEVOPS-LINK-4 チームのスプリントの設定の URL は、プロジェクトとチームの名前をエンコードしてつなぐ', () => {
    // why: スプリントが無い・日付が無いときに、チーム管理者がスプリントを作る・選ぶ画面をすぐ開けるようにするため(計画 devops-links の D3)
    expect(teamIterationsUrl(接続先)).toBe(
      'https://dev.azure.com/my-org/%E3%82%B9%E3%82%AF%E3%83%A9%E3%83%A0%E3%82%A2%E3%83%97%E3%83%AA/%E3%83%81%E3%83%BC%E3%83%A0%20A/_settings/work-team?_a=iterations',
    );
  });

  it('DEVOPS-LINK-5 作業項目の URL は、プロジェクトの名前と作業項目の番号でつなぎ、番号が正の整数でなければ作らない', () => {
    // why: ストーリーの履歴やアプリに無い項目を、DevOps の作業項目の画面で見られるようにするため(計画 devops-links の D4)
    expect([workItemUrl(接続先, 122), workItemUrl(接続先, 0), workItemUrl(接続先, 1.5)]).toEqual([
      'https://dev.azure.com/my-org/%E3%82%B9%E3%82%AF%E3%83%A9%E3%83%A0%E3%82%A2%E3%83%97%E3%83%AA/_workitems/edit/122',
      null,
      null,
    ]);
  });
});
