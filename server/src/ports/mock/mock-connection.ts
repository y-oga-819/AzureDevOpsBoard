import type { ConnectionSettings } from '../../domain/connection/settings.js';
import type { ConnectionPort, ConnectionSeed, SettingsStore } from '../connection.js';

/** 接続の確認のモック版。seed の値をそのまま返す。Azure CLI も DevOps も呼ばない */
export function createMockConnection(seed: ConnectionSeed): ConnectionPort {
  const findOrganization = (name: string) => seed.organizations.find((o) => o.name.toLowerCase() === name.toLowerCase());
  return {
    signInStatus: async (organization) => {
      if (seed.signedIn === null) {
        return { kind: 'notSignedIn', tenantId: organization === null ? null : (findOrganization(organization)?.tenantId ?? null) };
      }
      return { kind: 'signedIn', account: seed.signedIn.account, expiresAt: seed.signedIn.expiresAt };
    },
    listProjects: async (organization) => {
      const org = findOrganization(organization);
      if (org === undefined) return { kind: 'organizationNotFound' };
      return { kind: 'found', projects: org.projects.map(({ id, name }) => ({ id, name })) };
    },
    listTeams: async (organization, projectId) => {
      const project = findOrganization(organization)?.projects.find((p) => p.id === projectId);
      if (project === undefined) return { kind: 'projectNotFound' };
      return { kind: 'found', teams: project.teams.map(({ id, name }) => ({ id, name })) };
    },
    listEpics: async ({ organization, projectId, teamId }) => {
      const team = findOrganization(organization)
        ?.projects.find((p) => p.id === projectId)
        ?.teams.find((t) => t.id === teamId);
      if (team === undefined) return { kind: 'teamNotFound' };
      const epics = (seed.epics ?? []).filter((e) => e.teamId === teamId).map(({ id, name, state }) => ({ id, name, state }));
      return { kind: 'found', epics };
    },
    checkPermissions: async ({ teamId }) => {
      const permission = seed.permissions.find((p) => p.teamId === teamId) ?? { read: true, write: true };
      return { read: permission.read ? 'allowed' : 'denied', write: permission.write ? 'allowed' : 'denied' };
    },
  };
}

/** 設定をメモリに置く(モック版で使う。開発者の本当の設定ファイルを書き換えないため。ADR-0012) */
export function createMemorySettingsStore(initial: ConnectionSettings | null): SettingsStore {
  let current = initial === null ? null : structuredClone(initial);
  return {
    load: async () => (current === null ? { kind: 'none' } : { kind: 'saved', settings: structuredClone(current) }),
    save: async (settings) => {
      current = structuredClone(settings);
    },
  };
}
