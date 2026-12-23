// Teams left from UwUSync: where a host can be filed and what is read-only.
// Runs with `node --test`.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  chosenSpace,
  defaultSpace,
  draftSpace,
  hasPlaces,
  hasTwoServers,
  mainSpace,
  moveBlocker,
  otherSpace,
  serverSpaces,
} from '../src/lib/spaces.ts';
import type { SpaceInfo, SpacesStatus, SyncStatus } from '../src/lib/sync.ts';
import {
  filingGroups,
  groupReadOnly,
  hasTeams,
  hostReadOnly,
  readOnlySpaces,
  teamOfHost,
  teamsOnServer,
  tunnelHosts,
} from '../src/lib/teams.ts';

const STATUS = { vault: 'unlocked', serverUrl: null, lock: { serverUrl: null } } as SyncStatus;

const space = (id: string, over: Partial<SpaceInfo> = {}): SpaceInfo => ({
  id,
  main: false,
  kind: 'server',
  label: `${id}.example.com`,
  locked: false,
  readOnly: false,
  status: STATUS,
  ...over,
});

const team = (id: string, parent: string, over: Partial<SpaceInfo> = {}): SpaceInfo =>
  space(id, { kind: 'team', label: `Team ${id}`, parent, ...over });

const status = (...spaces: SpaceInfo[]): SpacesStatus => ({
  spaces,
  defaults: { private: 'a', business: 'a' },
  canAdd: true,
});

const ONE = status(space('a', { main: true }));
const TEAMS = status(
  space('a', { main: true }),
  team('ops', 'a'),
  team('audit', 'a', { readOnly: true }),
  space('b'),
  team('lab', 'b', { locked: true }),
);

test('without a team nothing about the two servers changes', () => {
  assert.equal(hasTeams(null), false);
  assert.equal(hasTeams(ONE), false);
  assert.equal(hasPlaces(ONE), false);
  assert.equal(draftSpace(ONE, 'a'), undefined);
  assert.equal(readOnlySpaces(ONE).size, 0);
});

test('a team is a place for hosts but never one of the two servers', () => {
  const one = status(space('a', { main: true }), team('ops', 'a'));
  assert.equal(hasTeams(one), true);
  assert.equal(hasTwoServers(one), false);
  assert.equal(hasPlaces(one), true);
  assert.deepEqual(
    serverSpaces(TEAMS).map((s) => s.id),
    ['a', 'b'],
  );
  assert.equal(mainSpace(status(team('ops', 'a', { main: true }), space('a')))?.id, 'a');
  assert.equal(otherSpace(TEAMS, 'a')?.id, 'b');
  // A default that somehow names a team falls back to the main server.
  assert.equal(
    defaultSpace({ ...TEAMS, defaults: { private: 'ops', business: 'b' } }, 'private'),
    'a',
  );
  assert.equal(draftSpace(one, 'ops'), 'ops');
});

test('a new host never lands in a team unasked, a stored one shows its team', () => {
  assert.equal(chosenSpace(TEAMS, null, 'private', null), 'a');
  assert.equal(chosenSpace(TEAMS, null, 'private', 'ops'), 'ops');
  // The personal vault is shut: the other server takes it, not a team.
  const shut = status(space('a', { main: true, locked: true }), team('ops', 'a'), space('b'));
  assert.equal(chosenSpace(shut, null, 'private', null), 'b');
  assert.equal(chosenSpace(TEAMS, { space: 'audit' }, 'private', null), 'audit');
  assert.equal(chosenSpace(TEAMS, { space: 'ops' }, 'private', 'a'), 'a');
});

test('with teams only the host’s own locked place keeps it from moving', () => {
  assert.equal(moveBlocker(TEAMS, { space: 'a' }), null);
  assert.equal(moveBlocker(TEAMS, { space: 'lab' })?.id, 'lab');
  // Two servers and no team: as before, either one shut blocks the move.
  const two = status(space('a', { main: true }), space('b', { locked: true }));
  assert.equal(moveBlocker(two, { space: 'a' })?.id, 'b');
});

test('filing options: per server its personal vault, then its teams', () => {
  const groups = filingGroups(TEAMS);
  assert.deepEqual(
    groups.map((g) => [g.server, g.name]),
    [
      ['a', 'a.example.com'],
      ['b', 'b.example.com'],
    ],
  );
  assert.deepEqual(groups[0]!.options, [
    { id: 'a', kind: 'personal', name: 'a.example.com', blocked: null },
    { id: 'ops', kind: 'team', name: 'Team ops', blocked: null },
    { id: 'audit', kind: 'team', name: 'Team audit', blocked: 'read-only' },
  ]);
  assert.deepEqual(groups[1]!.options, [
    { id: 'b', kind: 'personal', name: 'b.example.com', blocked: null },
    { id: 'lab', kind: 'team', name: 'Team lab', blocked: 'locked' },
  ]);
});

test('filing options: a team goes by its parent, else by the server before it', () => {
  // Out of order, but each names its server.
  const mixed = status(space('a'), space('b'), team('x', 'b'), team('y', 'a'));
  assert.deepEqual(
    filingGroups(mixed).map((g) => g.options.map((o) => o.id)),
    [
      ['a', 'y'],
      ['b', 'x'],
    ],
  );
  const bare = status(space('a'), team('x', ''), space('b'), team('y', 'gone'));
  assert.deepEqual(
    filingGroups(bare).map((g) => g.options.map((o) => o.id)),
    [
      ['a', 'x'],
      ['b', 'y'],
    ],
  );
  // A team before any server has nowhere to go and is left out.
  assert.deepEqual(filingGroups(status(team('x', 'gone'), space('a')))[0]!.options.length, 1);
  assert.deepEqual(filingGroups(status()), []);
});

test('a host in a team this account only reads cannot be changed', () => {
  assert.deepEqual([...readOnlySpaces(TEAMS)], ['audit']);
  assert.equal(hostReadOnly(TEAMS, { space: 'audit' }), true);
  assert.equal(hostReadOnly(TEAMS, { space: 'ops' }), false);
  assert.equal(hostReadOnly(TEAMS, { space: 'lab' }), false);
  assert.equal(hostReadOnly(TEAMS, null), false);
  assert.equal(hostReadOnly(null, { space: 'audit' }), false);
  assert.equal(teamOfHost(TEAMS, { space: 'audit' })?.label, 'Team audit');
  assert.equal(teamOfHost(TEAMS, { space: 'a' }), null);
  assert.equal(teamOfHost(TEAMS, null), null);
});

test('a group with a read-only host cannot be renamed, moved or dissolved', () => {
  const locked = readOnlySpaces(TEAMS);
  const hosts = [
    { space: 'a', workspace: 'private', groupPath: 'Web' },
    { space: 'ops', workspace: 'private', groupPath: 'Web' },
    { space: 'audit', workspace: 'private', groupPath: 'Audit' },
    { space: 'a', workspace: 'business', groupPath: 'Audit' },
    { space: 'audit', workspace: 'business', groupPath: null },
  ];
  assert.equal(groupReadOnly(hosts, locked, 'private', 'Web'), false);
  assert.equal(groupReadOnly(hosts, locked, 'private', 'Audit'), true);
  // The same name in the other workspace is another group.
  assert.equal(groupReadOnly(hosts, locked, 'business', 'Audit'), false);
  // Workspaces off: the list shows both as one group.
  assert.equal(groupReadOnly(hosts, locked, null, 'Audit'), true);
  assert.equal(groupReadOnly(hosts, locked, null, 'Web'), false);
  assert.equal(groupReadOnly(hosts, locked, 'private', 'Empty'), false);
  assert.equal(groupReadOnly(hosts, readOnlySpaces(null), 'private', 'Audit'), false);
});

test('tunnels are added and changed only on hosts that can be written', () => {
  const hosts = [
    { id: '1', space: 'a' },
    { id: '2', space: 'audit' },
    { id: '3', space: 'ops' },
  ];
  assert.deepEqual(
    tunnelHosts(hosts, readOnlySpaces(TEAMS)).map((host) => host.id),
    ['1', '3'],
  );
  assert.equal(tunnelHosts(hosts, readOnlySpaces(null)).length, 3);
  assert.deepEqual(tunnelHosts([hosts[1]], readOnlySpaces(TEAMS)), []);
});

test('the teams that go from this device with their server', () => {
  const ids = (server: string | undefined, from: SpacesStatus | null = TEAMS) =>
    teamsOnServer(from, server).map((entry) => entry.id);
  assert.deepEqual(ids('a'), ['ops', 'audit']);
  assert.deepEqual(ids('b'), ['lab']);
  // No id: the main server, as every sync command means it.
  assert.deepEqual(ids(undefined), ['ops', 'audit']);
  assert.deepEqual(ids('new'), []);
  assert.deepEqual(ids('a', ONE), []);
  assert.deepEqual(ids(undefined, null), []);
  // A team without `parent` belongs to the server listed before it.
  const loose = status(
    space('a', { main: true }),
    space('b'),
    space('t', { kind: 'team', label: 'Team t' }),
  );
  assert.deepEqual(ids('b', loose), ['t']);
  assert.deepEqual(ids('a', loose), []);
});
