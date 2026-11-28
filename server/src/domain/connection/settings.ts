import { isGuid } from './guid.js';
import { isOrganizationName, parseOrganizationUrl } from './organization.js';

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
export function validateSettingsInput(input: ConnectionSettingsInput): SettingsValidation {
  const organization = parseOrganizationUrl(input.organizationUrl);
  if (organization.kind === 'invalid') return { kind: 'invalid', field: 'organization' };
  return validate({ ...input, organization: organization.organization });
}

const FILE_VERSION = 1;

function validate(input: { organization: string; project: unknown; team: unknown; pollIntervalSeconds: unknown }): SettingsValidation {
  if (!isOrganizationName(input.organization)) return { kind: 'invalid', field: 'organization' };
  const project = ref(input.project);
  if (project === null) return { kind: 'invalid', field: 'project' };
  const team = ref(input.team);
  if (team === null) return { kind: 'invalid', field: 'team' };
  if (input.pollIntervalSeconds !== 30 && input.pollIntervalSeconds !== 60) return { kind: 'invalid', field: 'pollInterval' };
  return { kind: 'valid', settings: { organization: input.organization, project, team, pollIntervalSeconds: input.pollIntervalSeconds } };
}

/** プロジェクトかチーム。ID は DevOps の URL のパスに入るので GUID の形だけ。名前は表示のためだけ */
function ref(value: unknown): { id: string; name: string } | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, name } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !isGuid(id) || typeof name !== 'string' || name.trim() === '') return null;
  return { id, name };
}

/** 設定ファイルの中身を読む。読んだ値にも保存のときと同じ検査を掛ける(ADR-0012) */
export function parseSettingsFile(text: string): { kind: 'saved'; settings: ConnectionSettings } | { kind: 'unreadable' } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { kind: 'unreadable' };
  }
  if (typeof data !== 'object' || data === null) return { kind: 'unreadable' };
  const { version, organization, project, team, pollIntervalSeconds } = data as Record<string, unknown>;
  if (version !== FILE_VERSION || typeof organization !== 'string') return { kind: 'unreadable' };
  const result = validate({ organization, project, team, pollIntervalSeconds });
  return result.kind === 'valid' ? { kind: 'saved', settings: result.settings } : { kind: 'unreadable' };
}

/** 設定ファイルに書く中身(形式の版を入れる) */
export function serializeSettings(settings: ConnectionSettings): string {
  const { organization, project, team, pollIntervalSeconds } = settings;
  return `${JSON.stringify({ version: FILE_VERSION, organization, project, team, pollIntervalSeconds }, null, 2)}\n`;
}
