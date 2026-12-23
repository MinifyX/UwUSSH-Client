import { listen } from '@tauri-apps/api/event';
import { Button, Hint, Icon, ICONS, Select, Tag } from '@uwusuite/design';
import { useCallback, useEffect, useRef, useState } from 'react';
import { t, useLanguage } from '../lib/i18n';
import type { Workspace } from '../lib/session';
import { useSettings, workspaceName } from '../lib/settings';
import {
  asksOwnPassword,
  blankStatus,
  canKeepEntries,
  canMakeMain,
  hasTwoServers,
  mainSpace,
  otherSpace,
  serverSpaces,
  spaceName,
} from '../lib/spaces';
import {
  NEW_SPACE,
  spaceDiscardNew,
  spaceMakeMain,
  spaceRemove,
  spaceSetDefault,
  spacesStatus,
  spaceUnlock,
  syncDisconnect,
  type SpaceInfo,
  type SpacesStatus,
  type SyncStatus,
} from '../lib/sync';
import { useSpaces } from '../lib/teamCommands';
import { teamsOnServer } from '../lib/teams';
import { LockOverview, LockSignInForm, MoveDone } from './LockSync';
import { Modal } from './Modal';
import { NyuScene } from './nyu/scenes';
import { PasswordConfirm, SpaceProvider, SyncRow, useSpace } from './SyncParts';
import { VaultDialog } from './VaultDialog';

/**
 * Settings → Sync. Syncing nowhere yet: sign in to UwULock. On UwULock: see
 * `LockSync`. Still paired with UwUSync, which is discontinued: a calm note
 * and the move to UwULock (or leaving, without moving).
 *
 * With one server that is the whole page, plus the way to a second one once
 * the first is connected. With two, each gets a section of the same rows
 * under its name, and the page adds what only two servers need: which one is
 * the main server, and where new hosts go.
 */
export function SyncSettings({ offerSecond = true }: { offerSecond?: boolean }) {
  useLanguage();
  const [spaces, setSpaces] = useState<SpacesStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [makingMain, setMakingMain] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  // The second server while it is set up: thrown away unless it got as far
  // as being connected.
  const pending = useRef(false);

  const refresh = useCallback(() => {
    void spacesStatus()
      .then((found) => {
        setSpaces(found);
        setError(null);
      })
      .catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    refresh();
    const stops = [listen('sync:status', refresh), listen('spaces:changed', refresh)];
    // "vor 2 Minuten" moves on by itself.
    const timer = window.setInterval(refresh, 20_000);
    return () => {
      window.clearInterval(timer);
      for (const stop of stops) void stop.then((unlisten) => unlisten());
      // Settings closed halfway through the second server's setup.
      if (pending.current) {
        pending.current = false;
        void spaceDiscardNew().catch(() => undefined);
      }
    };
  }, [refresh]);

  const main = spaces ? mainSpace(spaces) : null;
  if (!spaces || !main) {
    return <p className="setting-description">{error ?? t('Wird geladen…')}</p>;
  }

  if (adding) {
    const finish = () => {
      pending.current = false;
      setAdding(false);
      refresh();
    };
    return (
      <SpaceProvider value={{ space: NEW_SPACE, second: true, leave: null, after: null }}>
        <SpaceView
          key="new"
          status={blankStatus(main.status)}
          refresh={refresh}
          onRegistered={() => {
            pending.current = false;
          }}
          onFinished={finish}
          onCancel={() => {
            pending.current = false;
            void spaceDiscardNew().catch(() => undefined);
            setAdding(false);
          }}
        />
      </SpaceProvider>
    );
  }

  if (!hasTwoServers(spaces)) {
    const second =
      offerSecond && spaces.canAdd ? (
        <SyncRow
          label={t('Zweiter Server')}
          control={
            <Button
              size="sm"
              icon={ICONS.add}
              onClick={() => {
                pending.current = true;
                setAdding(true);
              }}
            >
              {t('Zweiten Server verbinden…')}
            </Button>
          }
        >
          <p className="setting-description">
            {t(
              'Für Hosts, die getrennt bleiben sollen – etwa private und die der Arbeit. Jeder Host liegt auf genau einem Server.',
            )}
          </p>
        </SyncRow>
      ) : null;
    return (
      <SpaceProvider value={{ space: undefined, second: false, leave: null, after: second }}>
        <SpaceView key="main" status={main.status} refresh={refresh} />
      </SpaceProvider>
    );
  }

  const target = (id: string | null) =>
    serverSpaces(spaces).find((space) => space.id === id) ?? null;
  const toMain = target(makingMain);
  const toRemove = target(removing);

  return (
    <div className="sync-spaces">
      {/* Teams are spaces too; they have their own page. */}
      {serverSpaces(spaces).map((space) => (
        <section key={space.id} className="sync-space" aria-label={spaceTitle(space)}>
          <header className="sync-space-head">
            <Icon icon={ICONS.server} className="text-muted" />
            <b>{spaceTitle(space)}</b>
            {space.status.backend !== 'none' && (
              <Tag>{space.status.backend === 'uwulock' ? 'UwULock' : 'UwUSync'}</Tag>
            )}
            {space.main && <Tag tone="pink">{t('Hauptserver')}</Tag>}
            <span className="spacer" />
            {!space.main && (
              <Button
                size="sm"
                disabled={!canMakeMain(space, spaces)}
                title={
                  canMakeMain(space, spaces)
                    ? undefined
                    : t('Dafür müssen beide Server verbunden und entsperrt sein.')
                }
                onClick={() => setMakingMain(space.id)}
              >
                {t('Als Hauptserver festlegen…')}
              </Button>
            )}
          </header>
          <SpaceProvider
            value={{
              space: space.id,
              second: false,
              leave: () => setRemoving(space.id),
              after: null,
            }}
          >
            {asksOwnPassword(space, spaces) ? (
              <LockedSpace space={space} onChanged={refresh} />
            ) : (
              <SpaceView status={space.status} refresh={refresh} />
            )}
          </SpaceProvider>
        </section>
      ))}

      <DefaultServers spaces={spaces} onChanged={refresh} />

      {toMain && (
        <MakeMainDialog
          space={toMain}
          onCancel={() => setMakingMain(null)}
          onDone={() => {
            setMakingMain(null);
            refresh();
          }}
        />
      )}
      {toRemove && (
        <RemoveDialog
          space={toRemove}
          spaces={spaces}
          onCancel={() => setRemoving(null)}
          onDone={() => {
            setRemoving(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

/** A server's name on the page; one that is connected nowhere says so. */
function spaceTitle(space: SpaceInfo): string {
  return spaceName(space) || t('Nicht verbunden');
}

// ── Two servers ───────────────────────────────────────────────────────────

/**
 * A second server whose vault the main key did not open (its password was
 * changed elsewhere, say): that server's own password opens it once and the
 * app remembers it again.
 */
function LockedSpace({ space, onChanged }: { space: SpaceInfo; onChanged: () => void }) {
  useLanguage();
  const [asking, setAsking] = useState(false);
  const name = spaceTitle(space);
  return (
    <>
      <SyncRow
        label={t('Gesperrt')}
        dot="offline"
        control={
          <Button size="sm" icon={ICONS.unlocked} onClick={() => setAsking(true)}>
            {t('Entsperren…')}
          </Button>
        }
      >
        <p className="setting-description">
          {t(
            'UwUSSH konnte diesen Server nicht mit dem Passwort des Hauptservers öffnen. Gib einmal sein eigenes Master-Passwort ein. Bis dahin fehlen seine Hosts in der Liste.',
          )}
        </p>
      </SyncRow>
      {asking && (
        <PasswordConfirm
          title={t('{server} entsperren', { server: name })}
          lead={t(
            'Das Master-Passwort dieses Servers, nicht das des Hauptservers. Danach öffnet wieder ein Passwort beide.',
          )}
          action={t('Entsperren')}
          tone="normal"
          passwordLabel={t('Master-Passwort von {server}', { server: name })}
          run={(password) => spaceUnlock(space.id, password)}
          onCancel={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            onChanged();
          }}
        />
      )}
    </>
  );
}

/** Where new hosts go, per workspace. Hosts that exist stay where they are. */
function DefaultServers({ spaces, onChanged }: { spaces: SpacesStatus; onChanged: () => void }) {
  useLanguage();
  const settings = useSettings();
  const [error, setError] = useState<string | null>(null);
  const workspaces: Workspace[] = settings.workspaces ? ['private', 'business'] : ['private'];

  const choose = (workspace: Workspace, space: string) => {
    setError(null);
    void spaceSetDefault(workspace, space)
      .catch((e) => setError(failureText(asSyncFailure(e))))
      .finally(onChanged);
  };

  return (
    <section className="sync-space" aria-label={t('Neue Hosts')}>
      <header className="sync-space-head">
        <b>{t('Neue Hosts')}</b>
      </header>
      {workspaces.map((workspace) => {
        const label = settings.workspaces
          ? t('Neue Hosts in {workspace}', { workspace: workspaceName(workspace, settings) })
          : t('Neue Hosts speichern auf');
        return (
          <SyncRow
            key={workspace}
            label={label}
            control={
              <Select
                className="w-56"
                aria-label={label}
                value={spaces.defaults[workspace]}
                onChange={(event) => choose(workspace, event.target.value)}
              >
                {serverSpaces(spaces).map((space) => (
                  <option key={space.id} value={space.id} disabled={space.readOnly}>
                    {spaceTitle(space)}
                  </option>
                ))}
              </Select>
            }
          />
        );
      })}
      <p className="setting-description">
        {t(
          'Gilt für neue und importierte Hosts. Vorhandene bleiben, wo sie sind – im Host-Dialog ziehst du einen einzelnen um.',
        )}
      </p>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** What changes when another server becomes the main one, before it does. */
function MakeMainDialog({
  space,
  onCancel,
  onDone,
}: {
  space: SpaceInfo;
  onCancel: () => void;
  onDone: () => void;
}) {
  useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = spaceTitle(space);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await spaceMakeMain(space.id);
      onDone();
    } catch (e) {
      setError(failureText(asSyncFailure(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('{server} als Hauptserver festlegen?', { server: name })}
      onCancel={() => !busy && onCancel()}
      footer={
        <>
          <Button data-autofocus onClick={onCancel} disabled={busy}>
            {t('Abbrechen')}
          </Button>
          <Button
            variant="primary"
            data-secondary
            busy={busy}
            disabled={busy}
            onClick={() => void run()}
          >
            {busy ? t('Einen Moment…') : t('Als Hauptserver festlegen')}
          </Button>
        </>
      }
    >
      <p className="dialog-lead">
        {t(
          'Deine persönlichen Dinge ziehen auf diesen Server um: Tastenkürzel, gespeicherte Texte und die KI-Einstellungen. Hosts bleiben, wo sie sind.',
        )}
      </p>
      <Hint tone="warning">
        {t('Ab dann öffnet das Master-Passwort von {server} UwUSSH – nicht mehr das bisherige.', {
          server: name,
        })}
      </Hint>
      <p className="setting-description">
        {t(
          'Lege auf deinen anderen Geräten denselben Hauptserver fest, sonst teilen sie Kürzel und Texte nicht mehr.',
        )}
      </p>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}

/**
 * Disconnecting one of two servers: its entries either go from this device,
 * or come along to the server that stays.
 */
function RemoveDialog({
  space,
  spaces,
  onCancel,
  onDone,
}: {
  space: SpaceInfo;
  spaces: SpacesStatus;
  onCancel: () => void;
  onDone: () => void;
}) {
  useLanguage();
  const keepable = canKeepEntries(space, spaces);
  const [keep, setKeep] = useState(false);
  const name = spaceTitle(space);
  const other = otherSpace(spaces, space.id);
  const otherName = other ? spaceTitle(other) : '';

  return (
    <PasswordConfirm
      title={t('{server} trennen?', { server: name })}
      lead={t(
        'Dieses Gerät synchronisiert dann nicht mehr mit diesem Server. Auf dem Server und auf deinen anderen Geräten bleibt alles, wie es ist.',
      )}
      action={t('Trennen')}
      passwordLabel={t('Master-Passwort von {server}', { server: name })}
      run={(password) => spaceRemove(space.id, password, keep && keepable)}
      onCancel={onCancel}
      onDone={onDone}
    >
      <fieldset className="sync-remove-choice">
        <legend>{t('Was passiert mit den Einträgen dieses Servers?')}</legend>
        <label className="check">
          <input type="radio" name="sync-remove" checked={!keep} onChange={() => setKeep(false)} />
          <span>
            <b>{t('Einträge von diesem Gerät entfernen')}</b>
            <small>{t('Hosts, Keys und Passwörter dieses Servers verschwinden hier.')}</small>
          </span>
        </label>
        <label className="check" data-disabled={keepable ? undefined : true}>
          <input
            type="radio"
            name="sync-remove"
            checked={keep && keepable}
            disabled={!keepable}
            onChange={() => setKeep(true)}
          />
          <span>
            <b>{t('Auf den anderen Server übernehmen')}</b>
            <small>
              {keepable
                ? t('Sie ziehen zu {server} um und synchronisieren von da an dort.', {
                    server: otherName,
                  })
                : t('Dafür müssen beide Server entsperrt sein.')}
            </small>
          </span>
        </label>
      </fieldset>
      <TeamsGoNote server={space.id} />
      {space.main && other && (
        <Hint tone="warning">
          {t(
            'Das ist dein Hauptserver. Danach ist {server} der Hauptserver: Tastenkürzel, Texte und KI-Einstellungen ziehen dorthin, und sein Master-Passwort öffnet UwUSSH.',
            { server: otherName },
          )}
        </Hint>
      )}
    </PasswordConfirm>
  );
}

// ── One server ────────────────────────────────────────────────────────────

/**
 * The pages of one server, whichever the scope around it names. While the
 * second server is being set up (`onCancel` and the others are set), it is
 * the intro and its forms only, and finishing hands back to the page.
 */
function SpaceView({
  status,
  refresh,
  onCancel,
  onRegistered,
  onFinished,
}: {
  status: SyncStatus;
  refresh: () => void;
  onCancel?: () => void;
  /** The second server is connected: nothing to throw away any more. */
  onRegistered?: () => void;
  /** And the person has seen what there was to see. */
  onFinished?: () => void;
}) {
  useLanguage();
  const { second } = useSpace();
  const [signingIn, setSigningIn] = useState(false);
  const [moved, setMoved] = useState(false);

  if (moved) {
    return (
      <MoveDone
        onDone={() => {
          setMoved(false);
          refresh();
        }}
      />
    );
  }

  if (status.backend === 'uwulock') {
    return <LockOverview status={status} onChanged={refresh} />;
  }

  if (signingIn) {
    return (
      <LockSignInForm
        mode={status.paired ? 'move' : 'sign-in'}
        status={status}
        onBack={() => setSigningIn(false)}
        onDone={(outcome) => {
          onRegistered?.();
          setSigningIn(false);
          if (outcome.kind === 'moved') setMoved(true);
          else if (onFinished) onFinished();
          else refresh();
        }}
      />
    );
  }

  if (status.paired) {
    return <UwUSyncEnded status={status} onMove={() => setSigningIn(true)} onChanged={refresh} />;
  }

  return (
    <div className="sync-intro">
      {second ? (
        <>
          <p className="setting-label">{t('Zweiten Server verbinden')}</p>
          <p className="setting-description">
            {t(
              'Der zweite Server hat sein eigenes Konto und sein eigenes Master-Passwort. Im Alltag öffnet das Passwort des Hauptservers beide.',
            )}
          </p>
        </>
      ) : (
        <NyuScene name="welcome" className="sync-scene" />
      )}
      <p className="dialog-lead">
        {t(
          'Mit deinem UwULock-Konto bleiben Hosts, Gruppen, Keys und Passwörter auf allen deinen Geräten gleich – im selben Konto wie deine Passwörter, Ende-zu-Ende-verschlüsselt. Der Server sieht davon nur verschlüsselte Blöcke.',
        )}
      </p>
      <div className="sync-choices">
        <button className="sync-choice" onClick={() => setSigningIn(true)}>
          <Icon icon={ICONS.vault} size="lg" />
          <span>
            <b>{t('Mit UwULock anmelden')}</b>
            <small>
              {t(
                'Jedes Gerät gleich: Server-Adresse, E-Mail und Master-Passwort deines UwULock-Kontos, dazu die Zwei-Faktor-Anmeldung, falls eingerichtet.',
              )}
            </small>
          </span>
        </button>
      </div>
      <p className="setting-description">
        {t('Einen Server aufsetzen: siehe github.com/MinifyX/UwULock-Server.')}
      </p>
      {onCancel && (
        <div className="sync-actions">
          <Button data-secondary onClick={onCancel}>
            {t('Abbrechen')}
          </Button>
        </div>
      )}
    </div>
  );
}

// ── Still on UwUSync ──────────────────────────────────────────────────────

/**
 * A device still paired with UwUSync. It doesn't sync any more, and nothing
 * here is wrong: everything is still on this device. The move takes it to
 * UwULock; leaving keeps it here without any sync.
 */
function UwUSyncEnded({
  status,
  onMove,
  onChanged,
}: {
  status: SyncStatus;
  onMove: () => void;
  onChanged: () => void;
}) {
  useLanguage();
  const { space, leave, after } = useSpace();
  const [leaving, setLeaving] = useState(false);

  return (
    <>
      <Hint tone="info" role="status">
        {t(
          'UwUSync gibt es nicht mehr, darum synchronisiert dieses Gerät gerade nicht mit {server}. Deine Hosts, Keys und Passwörter sind alle noch hier.',
          { server: status.serverUrl ?? 'UwUSync' },
        )}
      </Hint>

      <SyncRow
        label={t('Zu UwULock umziehen')}
        control={
          <Button size="sm" variant="primary" icon={ICONS.export} onClick={onMove}>
            {t('Umziehen…')}
          </Button>
        }
      >
        <p className="setting-description">
          {t(
            'Melde dich mit deinem UwULock-Konto an, dann kommt alles von diesem Gerät mit und deine Geräte sind wieder gleich. Danach öffnet das Master-Passwort deines UwULock-Kontos den Tresor hier. Noch kein UwULock? Einen Server aufsetzen: siehe github.com/MinifyX/UwULock-Server.',
          )}
        </p>
        <TeamsGoNote server={space} />
      </SyncRow>

      <SyncRow
        label={t('Trennen')}
        control={
          <Button
            size="sm"
            variant="danger"
            icon={ICONS.disconnect}
            onClick={() => (leave ? leave() : setLeaving(true))}
          >
            {t('Trennen…')}
          </Button>
        }
      >
        <p className="setting-description">
          {leave
            ? t(
                'Dieses Gerät synchronisiert nicht mehr mit diesem Server. Du entscheidest, ob seine Einträge hier bleiben.',
              )
            : t(
                'Ohne Sync weitermachen: Hosts und Tresor bleiben hier, das Master-Passwort allein öffnet ihn wieder.',
              )}
        </p>
      </SyncRow>

      {after}

      {leaving && (
        <PasswordConfirm
          title={t('Von UwUSync trennen?')}
          lead={t(
            'Der Tresor wird wieder nur mit dem Master-Passwort verschlüsselt. Alles bleibt auf diesem Gerät.',
          )}
          action={t('Trennen')}
          run={(password) => syncDisconnect(password, space)}
          onCancel={() => setLeaving(false)}
          onDone={() => {
            setLeaving(false);
            onChanged();
          }}
        >
          <TeamsGoNote server={space} />
        </PasswordConfirm>
      )}
    </>
  );
}

/** Teams lived on UwUSync: they leave this device with it. */
function TeamsGoNote({ server }: { server: string | undefined }) {
  useLanguage();
  const teams = teamsOnServer(useSpaces(), server);
  if (teams.length === 0) return null;
  const names = teams.map((team) => team.label.trim()).join(', ');
  return (
    <Hint tone="warning">
      {teams.length === 1
        ? t(
            'Das Team {team} gab es nur auf UwUSync. Es verschwindet dabei von diesem Gerät.',
            { team: names },
          )
        : t(
            'Die Teams {teams} gab es nur auf UwUSync. Sie verschwinden dabei von diesem Gerät.',
            { teams: names },
          )}
    </Hint>
  );
}
