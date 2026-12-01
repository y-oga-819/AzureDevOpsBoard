import { isGuid } from '../../domain/connection/guid.js';
import { organizationUrl, parseOrganizationUrl } from '../../domain/connection/organization.js';
import {
  validateSettingsInput,
  type ConnectionSettings,
  type ConnectionSettingsInput,
  type EpicChoice,
  type SettingsField,
} from '../../domain/connection/settings.js';
import { signInCommand } from '../../domain/connection/sign-in-command.js';
import { epicChoices } from '../../domain/backlog/epic-filter.js';
import type { Check, ConnectionPort, Ref, SettingsStore } from '../../ports/connection.js';

/**
 * 接続設定の画面のユースケース。ポートの結果に、画面に出す形(組織の URL、ログインのコマンド、名前の順)を付ける。
 * 画面はここで返したものを出すだけにする(業務ルールを画面に置かない)。
 */

export interface SettingsView {
  organizationUrl: string;
  project: Ref;
  team: Ref;
  pollIntervalSeconds: number;
  /** 選んでいなければ含めない(すべて) */
  epic?: EpicChoice;
}

/** 画面に返す形。組織は URL に組み立て直す。Epic は選んでいるときだけ含める */
const viewOf = ({ organization, project, team, pollIntervalSeconds, epic }: ConnectionSettings): SettingsView => ({
  organizationUrl: organizationUrl(organization),
  project,
  team,
  pollIntervalSeconds,
  ...(epic === undefined ? {} : { epic }),
});

export type SignInView =
  | { kind: 'signedIn'; account: string; expiresAt: string }
  | { kind: 'notSignedIn'; command: string }
  | { kind: 'cliMissing' }
  | { kind: 'cliFailed'; command: string };

/** 入力の検査に通らなかった。DevOps には問い合わせない */
export type InputError = { error: 'invalidOrganizationUrl' } | { error: 'invalidProjectId' } | { error: 'invalidTeamId' };

const byName = (a: Ref, b: Ref) => a.name.localeCompare(b.name, 'ja');

export function createConnectionService(connection: ConnectionPort, settings: SettingsStore) {
  const organizationOf = (url: string): string | InputError => {
    const parsed = parseOrganizationUrl(url);
    return parsed.kind === 'valid' ? parsed.organization : { error: 'invalidOrganizationUrl' };
  };

  return {
    loadSettings: async (): Promise<{ kind: 'saved'; settings: SettingsView } | { kind: 'none' } | { kind: 'unreadable' }> => {
      const loaded = await settings.load();
      if (loaded.kind !== 'saved') return loaded;
      return { kind: 'saved', settings: viewOf(loaded.settings) };
    },

    saveSettings: async (
      input: ConnectionSettingsInput,
    ): Promise<{ kind: 'saved'; settings: SettingsView } | { kind: 'invalid'; field: SettingsField }> => {
      const result = validateSettingsInput(input);
      if (result.kind === 'invalid') return result;
      await settings.save(result.settings);
      return { kind: 'saved', settings: viewOf(result.settings) };
    },

    signIn: async (rawOrganizationUrl: string | null, refresh: boolean): Promise<SignInView | InputError> => {
      const organization = rawOrganizationUrl === null ? null : organizationOf(rawOrganizationUrl);
      if (organization !== null && typeof organization !== 'string') return organization;
      const status = await connection.signInStatus(organization, { refresh });
      switch (status.kind) {
        case 'signedIn':
        case 'cliMissing':
          return status;
        case 'notSignedIn':
          return { kind: 'notSignedIn', command: signInCommand(status.tenantId) };
        case 'cliFailed':
          return { kind: 'cliFailed', command: signInCommand(null) };
      }
    },

    listProjects: async (rawOrganizationUrl: string) => {
      const organization = organizationOf(rawOrganizationUrl);
      if (typeof organization !== 'string') return organization;
      const result = await connection.listProjects(organization);
      return result.kind === 'found' ? { kind: 'found' as const, projects: [...result.projects].sort(byName) } : result;
    },

    listTeams: async (rawOrganizationUrl: string, projectId: string) => {
      const organization = organizationOf(rawOrganizationUrl);
      if (typeof organization !== 'string') return organization;
      if (!isGuid(projectId)) return { error: 'invalidProjectId' } as const;
      const result = await connection.listTeams(organization, projectId);
      return result.kind === 'found' ? { kind: 'found' as const, teams: [...result.teams].sort(byName) } : result;
    },

    /** チームの Epic の候補。終わった Epic は除き、バックログの順のまま返す(計画 epic-select の Q4) */
    listEpics: async (rawOrganizationUrl: string, projectId: string, teamId: string) => {
      const organization = organizationOf(rawOrganizationUrl);
      if (typeof organization !== 'string') return organization;
      if (!isGuid(projectId)) return { error: 'invalidProjectId' } as const;
      if (!isGuid(teamId)) return { error: 'invalidTeamId' } as const;
      const result = await connection.listEpics({ organization, projectId, teamId });
      return result.kind === 'found' ? { kind: 'found' as const, epics: epicChoices(result.epics) } : result;
    },

    checkPermissions: async (
      rawOrganizationUrl: string,
      projectId: string,
      teamId: string,
    ): Promise<{ read: Check; write: Check } | InputError> => {
      const organization = organizationOf(rawOrganizationUrl);
      if (typeof organization !== 'string') return organization;
      if (!isGuid(projectId)) return { error: 'invalidProjectId' };
      if (!isGuid(teamId)) return { error: 'invalidTeamId' };
      return connection.checkPermissions({ organization, projectId, teamId });
    },
  };
}
