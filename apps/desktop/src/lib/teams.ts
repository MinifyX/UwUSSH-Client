/**
 * Teams: what the pages work out from `spaces_status`. A team lived on
 * UwUSync, which is discontinued; what it held stays on this device as a
 * space of its own, without sync. Hosts in a team this account only reads
 * stay read-only.
 *
 * No Tauri in here, so `node --test` can run it.
 */

// With its extension: Node runs this file as it is.
import { serverSpaces, spaceName } from './spaces.ts';
import type { SpaceInfo, SpacesStatus } from './sync';

// ── Where a host is filed ───────────────────────────────────────────────────

export function isTeam(space: SpaceInfo): boolean {
  return space.kind === 'team';
}

/** A team exists on this device: the host dialog then asks where a host is filed. */
export function hasTeams(status: SpacesStatus | null): boolean {
  return status !== null && status.spaces.some(isTeam);
}

export type FilingOption = {
  /** The space a host is saved into. */
  id: string;
  kind: 'personal' | 'team';
  /** The team's name; for the personal vault the server's. */
  name: string;
  /** Why nothing can be filed here right now. */
  blocked: 'read-only' | 'locked' | null;
};

export type FilingGroup = { server: string; name: string; options: FilingOption[] };

function blocked(space: SpaceInfo): FilingOption['blocked'] {
  if (space.readOnly) return 'read-only';
  return space.locked ? 'locked' : null;
}

/**
 * The places a host can be filed: per server its personal vault, then its
 * teams. A team names its server in `parent`; one that does not belongs to
 * the server listed before it.
 */
export function filingGroups(status: SpacesStatus): FilingGroup[] {
  const servers = serverSpaces(status);
  const groups = new Map<string, FilingGroup>();
  for (const server of servers) {
    const name = spaceName(server);
    groups.set(server.id, {
      server: server.id,
      name,
      options: [{ id: server.id, kind: 'personal', name, blocked: blocked(server) }],
    });
  }
  let last: string | null = null;
  for (const space of status.spaces) {
    if (!isTeam(space)) {
      last = space.id;
      continue;
    }
    const home = groups.get(space.parent ?? '') ?? groups.get(last ?? '');
    home?.options.push({
      id: space.id,
      kind: 'team',
      name: space.label.trim(),
      blocked: blocked(space),
    });
  }
  return servers.map((server) => groups.get(server.id)!);
}

/** The spaces nothing may be written into: their hosts cannot be changed. */
export function readOnlySpaces(status: SpacesStatus | null): ReadonlySet<string> {
  return new Set((status?.spaces ?? []).filter((space) => space.readOnly).map((space) => space.id));
}

/** The team a host lives in, if it lives in one. */
export function teamOfHost(
  status: SpacesStatus | null,
  host: { space: string } | null,
): SpaceInfo | null {
  if (!status || !host) return null;
  return status.spaces.find((space) => space.id === host.space && isTeam(space)) ?? null;
}

/** A stored host in a place this account only reads: it opens, but nothing in it changes. */
export function hostReadOnly(status: SpacesStatus | null, host: { space: string } | null): boolean {
  return host !== null && readOnlySpaces(status).has(host.space);
}

/**
 * A group with a host this account only reads: renaming, moving or
 * dissolving the group would change that host, so the group stays as it is.
 * `workspace` null: workspaces are off and the list shows both as one.
 */
export function groupReadOnly(
  hosts: readonly { space: string; workspace: string; groupPath: string | null }[],
  readOnly: ReadonlySet<string>,
  workspace: string | null,
  group: string,
): boolean {
  return hosts.some(
    (host) =>
      host.groupPath === group &&
      (workspace === null || host.workspace === workspace) &&
      readOnly.has(host.space),
  );
}

/**
 * The hosts whose tunnels can be added, changed and deleted. A tunnel is
 * stored with its host, so the ones of a read-only host only start and stop.
 */
export function tunnelHosts<T extends { space: string }>(
  hosts: readonly T[],
  readOnly: ReadonlySet<string>,
): T[] {
  return hosts.filter((host) => !readOnly.has(host.space));
}

/**
 * The teams of one server that are open on this device: they go from it
 * together with the server. `server` undefined means the main one. A team
 * names its server in `parent`; one that does not belongs to the server
 * listed before it.
 */
export function teamsOnServer(
  status: SpacesStatus | null,
  server: string | undefined,
): SpaceInfo[] {
  if (!status) return [];
  const home = server ?? status.spaces.find((space) => space.main && !isTeam(space))?.id;
  if (home === undefined) return [];
  const teams: SpaceInfo[] = [];
  let last: string | null = null;
  for (const space of status.spaces) {
    if (!isTeam(space)) last = space.id;
    else if ((space.parent ?? last) === home) teams.push(space);
  }
  return teams;
}
