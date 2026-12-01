import type { ConnectionSettings } from '../domain/connection/settings.js';
import type { PortfolioState } from './types.js';

/**
 * 接続設定の画面が使うポート(計画: docs/plans/connection-settings.md)。
 * DataSource(BoardQuery とリポジトリ)は「設定したチーム」を前提にするので、まだ設定していない組織やプロジェクトを引数で受け取るものは、ここに分ける。
 * 失敗の返し方は DataSource と同じ(ADR-0011): 見つからないは戻り値、認証切れ・権限不足・スロットリング・届かないは DataSourceError を throw する。
 */
export interface ConnectionPort {
  /** 組織が分かっていれば、その組織のテナントでトークンを取る。refresh なら再利用中のトークンを捨てて取り直す */
  signInStatus(organization: string | null, options?: { refresh: boolean }): Promise<SignInStatus>;
  listProjects(organization: string): Promise<{ kind: 'found'; projects: Ref[] } | { kind: 'organizationNotFound' }>;
  listTeams(organization: string, projectId: string): Promise<{ kind: 'found'; teams: Ref[] } | { kind: 'projectNotFound' }>;
  checkPermissions(target: ConnectionTarget): Promise<PermissionCheck>;
  /**
   * チームの範囲の Epic を、状態とともにバックログの順で。取り下げた Epic は返さない(計画 epic-select)。
   * 範囲は BoardQuery.listEpicsAndFeatures の inTeamScope と同じ(チームのエリアの Epic と、チームのストーリーの Feature の親の Epic)
   */
  listEpics(target: ConnectionTarget): Promise<{ kind: 'found'; epics: EpicRef[] } | { kind: 'teamNotFound' }>;
}

export interface EpicRef {
  id: number;
  name: string;
  state: PortfolioState;
}

export type SignInStatus =
  | { kind: 'signedIn'; account: string; expiresAt: string }
  /** tenantId は組織のテナント。分からなければ null。コマンドはドメインの関数で組み立てる */
  | { kind: 'notSignedIn'; tenantId: string | null }
  | { kind: 'cliMissing' }
  /** az が時間内に応答しない、その他の失敗 */
  | { kind: 'cliFailed' };

export interface Ref {
  id: string;
  name: string;
}

export interface ConnectionTarget {
  organization: string;
  projectId: string;
  teamId: string;
}

export type Check = 'allowed' | 'denied' | 'unknown';

export interface PermissionCheck {
  read: Check;
  write: Check;
}

export type SettingsLoad = { kind: 'saved'; settings: ConnectionSettings } | { kind: 'none' } | { kind: 'unreadable' };

/** 接続設定の読み書き(ADR-0012)。要求のたびに読む */
export interface SettingsStore {
  load(): Promise<SettingsLoad>;
  save(settings: ConnectionSettings): Promise<void>;
}

/**
 * 接続の確認の実装に入れておくデータ。モック版はこれをメモリに持ち、DevOps 版の契約テストは偽の DevOps サーバーと偽の az に入れる。
 */
export interface ConnectionSeed {
  /** null なら Azure CLI にログインしていない */
  signedIn: { account: string; tenantId: string; expiresAt: string } | null;
  organizations: readonly {
    name: string;
    tenantId: string;
    projects: readonly (Ref & { teams: readonly Ref[] })[];
  }[];
  /** チームごとの権限。無いチームは読み書きできる */
  permissions: readonly { teamId: string; read: boolean; write: boolean }[];
  /** チームごとの Epic(チームの範囲のもの)。配列の順番がバックログの順番。省くと無い */
  epics?: readonly (EpicRef & { teamId: string })[];
}
