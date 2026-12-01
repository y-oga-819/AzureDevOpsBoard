import { isGuid } from './guid.js';
import { isOrganizationName, parseOrganizationUrl } from './organization.js';

/** 接続設定(ADR-0012)。組織は名前だけを持ち、URL は使うたびに組み立てる */
export interface ConnectionSettings {
  organization: string;
  /** DevOps の呼び出しは id で行う。name は表示と、DevOps の画面へのリンク(名前で指す。計画 devops-links)に使う */
  project: { id: string; name: string };
  team: { id: string; name: string };
  pollIntervalSeconds: PollIntervalSeconds;
  /** バックログを絞る Epic(ADR-0020)。省くと絞らない(すべて)。name は表示のためだけで、絞り込みは id で行う */
  epic?: EpicChoice;
}

export interface EpicChoice {
  id: number;
  name: string;
}

export type PollIntervalSeconds = 30 | 60;

/** 画面から保存するときの入力 */
export interface ConnectionSettingsInput {
  organizationUrl: string;
  project: { id: string; name: string } | null;
  team: { id: string; name: string } | null;
  pollIntervalSeconds: number;
  /** 省くか null なら選ばない(すべて) */
  epic?: EpicChoice | null | undefined;
}

export type SettingsField = 'organization' | 'project' | 'team' | 'pollInterval' | 'epic';

export type SettingsValidation = { kind: 'valid'; settings: ConnectionSettings } | { kind: 'invalid'; field: SettingsField };

/** 画面からの入力を検査する。組織の URL は組織名にして持つ */
export function validateSettingsInput(input: ConnectionSettingsInput): SettingsValidation {
  const organization = parseOrganizationUrl(input.organizationUrl);
  if (organization.kind === 'invalid') return { kind: 'invalid', field: 'organization' };
  return validate({ ...input, organization: organization.organization });
}

/** 版 2 で Epic を足した。版 1 は Epic を選ばない設定として読む(計画 epic-select の D2) */
const FILE_VERSION = 2;
const READABLE_VERSIONS: readonly unknown[] = [1, 2];

function validate(input: {
  organization: string;
  project: unknown;
  team: unknown;
  pollIntervalSeconds: unknown;
  epic?: unknown;
}): SettingsValidation {
  if (!isOrganizationName(input.organization)) return { kind: 'invalid', field: 'organization' };
  const project = ref(input.project);
  if (project === null) return { kind: 'invalid', field: 'project' };
  const team = ref(input.team);
  if (team === null) return { kind: 'invalid', field: 'team' };
  if (input.pollIntervalSeconds !== 30 && input.pollIntervalSeconds !== 60) return { kind: 'invalid', field: 'pollInterval' };
  const settings: ConnectionSettings = { organization: input.organization, project, team, pollIntervalSeconds: input.pollIntervalSeconds };
  if (input.epic === undefined || input.epic === null) return { kind: 'valid', settings };
  const epic = epicChoice(input.epic);
  if (epic === null) return { kind: 'invalid', field: 'epic' };
  return { kind: 'valid', settings: { ...settings, epic } };
}

/** Epic。番号は DevOps の問い合わせ(WIQL)の条件に入るので、正の整数だけ。名前は表示のためだけ */
function epicChoice(value: unknown): EpicChoice | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, name } = value as Record<string, unknown>;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || typeof name !== 'string' || name.trim() === '') return null;
  return { id, name };
}

/** プロジェクトかチーム。ID は DevOps の API の URL のパスに入るので GUID の形だけ。名前は表示と DevOps の画面へのリンクに使う(リンクでは段ごとにエンコードする) */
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
  const { version, organization, project, team, pollIntervalSeconds, epic } = data as Record<string, unknown>;
  if (!READABLE_VERSIONS.includes(version) || typeof organization !== 'string') return { kind: 'unreadable' };
  // 版 1 には Epic が無い。あっても読まない
  const result = validate({ organization, project, team, pollIntervalSeconds, epic: version === 1 ? undefined : epic });
  return result.kind === 'valid' ? { kind: 'saved', settings: result.settings } : { kind: 'unreadable' };
}

/** 設定ファイルに書く中身(形式の版を入れる) */
export function serializeSettings(settings: ConnectionSettings): string {
  const { organization, project, team, pollIntervalSeconds, epic } = settings;
  return `${JSON.stringify({ version: FILE_VERSION, organization, project, team, pollIntervalSeconds, epic: epic ?? null }, null, 2)}\n`;
}
