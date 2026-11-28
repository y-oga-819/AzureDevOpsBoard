/** 接続設定(ADR-0012)。組織は名前だけを持ち、URL は使うたびに組み立てる */
export interface ConnectionSettings {
  organization: string;
  /** name は表示のためだけ。DevOps の呼び出しは id で行う */
  project: { id: string; name: string };
  team: { id: string; name: string };
  pollIntervalSeconds: PollIntervalSeconds;
}

export type PollIntervalSeconds = 30 | 60;

/** 画面から保存するときの入力 */
export interface ConnectionSettingsInput {
  organizationUrl: string;
  project: { id: string; name: string } | null;
  team: { id: string; name: string } | null;
  pollIntervalSeconds: number;
}

export type SettingsField = 'organization' | 'project' | 'team' | 'pollInterval';

export type SettingsValidation = { kind: 'valid'; settings: ConnectionSettings } | { kind: 'invalid'; field: SettingsField };

/** 画面からの入力を検査する。組織の URL は組織名にして持つ */
export function validateSettingsInput(_input: ConnectionSettingsInput): SettingsValidation {
  throw new Error('未実装');
}

/** 設定ファイルの中身を読む。読んだ値にも保存のときと同じ検査を掛ける(ADR-0012) */
export function parseSettingsFile(_text: string): { kind: 'saved'; settings: ConnectionSettings } | { kind: 'unreadable' } {
  throw new Error('未実装');
}

/** 設定ファイルに書く中身(形式の版を入れる) */
export function serializeSettings(_settings: ConnectionSettings): string {
  throw new Error('未実装');
}
