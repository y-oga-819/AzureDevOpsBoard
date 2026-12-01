import { organizationUrl } from './organization.js';

/**
 * DevOps の画面へのリンクを組み立てる先(計画 devops-links)。組織名は接続設定で検査済み。
 * プロジェクトとチームの名前は、DevOps の画面の URL が名前で指すので使う(API の呼び出しは id で行う)
 */
export interface DevOpsLinkTarget {
  organization: string;
  project: { name: string };
  team: { name: string };
}

/**
 * URL のパスの 1 段にする。ブラウザは . と .. の段を上の階層に畳み、空の段は別の画面になるので、そのときは null を返す。
 * / ? # などはエンコードして、段の区切りやクエリにしない
 */
const segment = (name: string): string | null => (name === '' || name === '.' || name === '..' ? null : encodeURIComponent(name));

const segments = (names: readonly string[]): string | null => {
  const parts = names.map(segment);
  return parts.some((p) => p === null) ? null : parts.join('/');
};

/** プロジェクトまでの URL。ホストは組織名から組み立てる dev.azure.com に固定する */
const projectUrl = (target: DevOpsLinkTarget): string | null => {
  const project = segment(target.project.name);
  return project === null ? null : `${organizationUrl(target.organization)}/${project}`;
};

/**
 * スプリントのタスクボード(計画 devops-links の D1)。Iteration のパス(例 `スクラムアプリ\スプリント 12`)は、
 * 先頭のプロジェクトの段も含めて、段ごとに URL の段にする。作れない名前なら null(リンクを出さない)
 */
export function sprintBoardUrl(target: DevOpsLinkTarget, iterationPath: string): string | null {
  const base = projectUrl(target);
  const path = segments([target.team.name, ...iterationPath.split('\\')]);
  return base === null || path === null ? null : `${base}/_sprints/taskboard/${path}`;
}

/** チームの設定のスプリント(Iteration)の画面(計画 devops-links の D3)。作れない名前なら null */
export function teamIterationsUrl(target: DevOpsLinkTarget): string | null {
  const base = projectUrl(target);
  const team = segment(target.team.name);
  return base === null || team === null ? null : `${base}/${team}/_settings/work-team?_a=iterations`;
}

/** 作業項目の画面(計画 devops-links の D4)。番号が正の整数でなければ null */
export function workItemUrl(target: DevOpsLinkTarget, id: number): string | null {
  const base = projectUrl(target);
  return base === null || !Number.isSafeInteger(id) || id <= 0 ? null : `${base}/_workitems/edit/${id}`;
}
