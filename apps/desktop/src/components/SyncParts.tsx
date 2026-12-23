import { Button, Hint, PasswordInput, StatusDot, type StatusState } from '@uwusuite/design';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { locale, t, useLanguage } from '../lib/i18n';
import {
  asSyncFailure,
  lockAppSyncOff,
  type SpaceRef,
  type SyncFailure,
  type SyncStatus,
} from '../lib/sync';
import { useSpaces } from '../lib/teamCommands';
import { teamsOnServer } from '../lib/teams';
import { Modal } from './Modal';

// What the sync pages share: SyncSettings (the servers, and a device still on
// UwUSync) and LockSync (UwULock).

/**
 * Which server the sync pages inside talk to. With one server nothing sets
 * this and every command means the main one, as it always did.
 */
export type SpaceScope = {
  /** Passed to every command: nothing for main, an id, or `'new'`. */
  space: SpaceRef;
  /** The second server is being set up: its forms say what differs. */
  second: boolean;
  /**
   * With two servers, leaving one asks what becomes of its entries: the
   * pages call this instead of their own "disconnect" question.
   */
  leave: (() => void) | null;
  /** One more row under a connected server's own: the way to a second one. */
  after: ReactNode;
};

const MAIN_SCOPE: SpaceScope = { space: undefined, second: false, leave: null, after: null };
const SpaceContext = createContext<SpaceScope>(MAIN_SCOPE);
export const SpaceProvider = SpaceContext.Provider;
export const useSpace = () => useContext(SpaceContext);

/** A failure in words the person can act on. */
export function failureText(failure: SyncFailure): string {
  switch (failure.kind) {
    case 'vault-locked':
      return t('Der Tresor ist gesperrt.');
    case 'password-wrong':
      return t('Das Master-Passwort war falsch.');
    case 'unreachable':
      return t('Der Server ist nicht erreichbar: {reason}', { reason: failure.message });
    case 'refused':
      return t('Der Server hat abgelehnt: {reason}', { reason: failure.message });
    case 'sign-in':
      return t('Die Anmeldung bei UwULock ist abgelaufen. Melde dich neu an.');
    case 'switched-off':
      return APP_SYNC_OFF();
    case 'login-refused':
      return t('UwULock lehnt die Anmeldung ab: {reason}', { reason: failure.message });
    case 'keys-lost':
      return t(
        'Der Schlüssel deines UwULock-Kontos für UwU-Apps lässt sich nicht mehr öffnen: Ein offizieller Bitwarden-Client hat die Schlüssel des Kontos ersetzt. Im UwULock-Web-Tresor kannst du ihn neu anlegen.',
      );
    case 'no-key-pair':
      return t(
        'Dein UwULock-Konto ist noch nicht fertig eingerichtet. Melde dich einmal im UwULock-Web-Tresor an.',
      );
    case 'weaker-kdf':
      return t(
        'UwULock verlangt eine schwächere Schlüsselableitung als bei der letzten Anmeldung dieses Kontos ({reason}). UwUSSH hat deshalb nichts abgeschickt: Damit ließe sich dein Master-Passwort leichter erraten. Hast du sie selbst gesenkt, melde dich hier unter Sync von UwULock ab und neu an.',
        { reason: failure.message },
      );
    case 'space-left':
      return t(
        'UwULock bietet für deine UwUSSH-Daten einen alten Schlüssel an, den dieses Gerät schon durch einen neuen ersetzt hat. So sähe es aus, wenn der Server ein ausgesperrtes Gerät wieder mitlesen lassen wollte – UwUSSH meldet sich deshalb nicht an. Frag bei der Person nach, die den Server betreibt.',
      );
    default:
      return failure.message;
  }
}

/** What UwUSSH says when the UwULock Server has app sync switched off. */
export const APP_SYNC_OFF = () =>
  t(
    'Dieser UwULock-Server hat den App-Sync abgeschaltet. Wer den Server betreibt, kann ihn im Admin-Portal unter Funktionen wieder einschalten.',
  );

/**
 * Whether the UwULock Server at `server` has app sync switched off, asked a
 * moment after the address stops changing. False while nothing is known.
 */
export function useAppSyncOff(server: string | null): boolean {
  const [off, setOff] = useState<{ server: string; off: boolean } | null>(null);
  const address = server?.trim() ?? '';
  useEffect(() => {
    if (!address) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void lockAppSyncOff(address)
        .then((found) => current && setOff({ server: address, off: found }))
        .catch(() => undefined);
    }, 400);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [address]);
  return off !== null && off.server === address && off.off;
}

/** "vor 3 Minuten", in the app's language. */
export function ago(ms: number): string {
  const seconds = Math.round((ms - Date.now()) / 1000);
  const format = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  const abs = Math.abs(seconds);
  if (abs < 45) return t('gerade eben');
  if (abs < 3600) return format.format(Math.round(seconds / 60), 'minute');
  if (abs < 86_400) return format.format(Math.round(seconds / 3600), 'hour');
  return format.format(Math.round(seconds / 86_400), 'day');
}

/**
 * What the last pass did, and what is wrong: the status line under
 * "Verbunden mit …", for either way of syncing.
 */
export function PassDetails({ status }: { status: SyncStatus }) {
  useLanguage();
  const last = status.last;
  const report = last?.report;
  const locked = status.vault !== 'unlocked';

  let line: ReactNode;
  if (locked) {
    line = t('Pausiert, bis der Tresor offen ist.');
  } else if (status.running) {
    line = t('Synchronisiert gerade…');
  } else if (last?.error) {
    line = (
      <span className="text-warning-ink">
        {t('Letzter Versuch {when} fehlgeschlagen: {reason}', {
          when: ago(last.atMs),
          reason: last.error,
        })}
      </span>
    );
  } else if (report && last) {
    line = t('Zuletzt {when}: {pulled} geholt, {pushed} gesendet.', {
      when: ago(last.atMs),
      pulled: report.pulled,
      pushed: report.pushed,
    });
  } else if (status.lastSyncMs) {
    line = t('Zuletzt {when}.', { when: ago(status.lastSyncMs) });
  } else {
    line = t('Noch nicht synchronisiert.');
  }

  return (
    <>
      <p className="setting-description">{line}</p>
      {status.withheld.records > 0 && (
        <Hint tone="warning" role="alert" className="mt-1">
          {t(
            'Der Server liefert nicht den neuesten Stand – er hält Daten zurück oder spielt alte Versionen ein.',
          )}{' '}
          {status.withheld.records === 1
            ? t('1 Eintrag, den ein anderes Gerät hat, fehlt hier oder ist veraltet.')
            : t('{n} Einträge, die andere Geräte haben, fehlen hier oder sind veraltet.', {
                n: status.withheld.records,
              })}{' '}
          {status.withheld.hostKeys &&
            t(
              'Host-Schlüsseln aus dem Sync wird bis dahin nicht vertraut – beim nächsten Verbinden fragt UwUSSH wieder nach.',
            )}
        </Hint>
      )}
      {status.pending > 0 && !locked && (
        <p className="setting-description">
          {status.pending === 1
            ? t('1 Änderung wartet auf den Server.')
            : t('{n} Änderungen warten auf den Server.', { n: status.pending })}
        </p>
      )}
      {report && report.apply.rejected > 0 && (
        <Hint tone="warning" className="mt-1">
          {t(
            '{n} Einträge vom Server ließen sich nicht öffnen und wurden verworfen. Das sollte nie passieren – prüfe den Server.',
            { n: report.apply.rejected },
          )}
        </Hint>
      )}
    </>
  );
}

/**
 * The state dot before "Verbunden mit …" (@uwusuite/design's StatusDot):
 * grey while paused, amber when something needs attention, pink while a pass
 * runs, mint otherwise. The text next to it says the same.
 */
export function syncDot(status: SyncStatus): StatusState {
  if (status.backend === 'uwusync') return 'error';
  if (status.vault !== 'unlocked') return 'offline';
  if (status.last?.error || status.withheld.records > 0 || status.lock.needsSignIn) return 'error';
  if (status.running) return 'connecting';
  return 'online';
}

/**
 * One line of the sync pages, laid out like the package's SettingRow, but
 * with room for several lines of state under the label (SettingRow's
 * description is a single paragraph). `setting-row` stays as the end-to-end
 * tests' hook.
 */
export function SyncRow({
  label,
  dot,
  children,
  control,
}: {
  label: ReactNode;
  /** A state dot before the label. */
  dot?: StatusState;
  children?: ReactNode;
  control?: ReactNode;
}) {
  return (
    <div className="setting-row flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-hairline py-3.5 last:border-b-0">
      <div className="flex min-w-[220px] flex-1 flex-col gap-0.5">
        <p className="flex items-center gap-2 text-body font-semibold">
          {dot && <StatusDot state={dot} />}
          <span className="min-w-0 break-words">{label}</span>
        </p>
        {children}
      </div>
      {control && <div className="flex shrink-0 flex-wrap items-center gap-2">{control}</div>}
    </div>
  );
}

/** A question that needs the master password to go ahead. */
export function PasswordConfirm({
  title,
  lead,
  action,
  tone = 'danger',
  passwordLabel,
  children,
  run,
  onCancel,
  onDone,
}: {
  title: string;
  lead: string;
  action: string;
  /** `normal` for a question that changes nothing, only shows something. */
  tone?: 'danger' | 'normal';
  /** Whose password, when "Master-Passwort" alone could mean two. */
  passwordLabel?: string;
  /** More to decide, between the lead and the password. */
  children?: ReactNode;
  run: (password: string) => Promise<void>;
  onCancel: () => void;
  onDone: () => void;
}) {
  useLanguage();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      await run(password);
      setPassword('');
      onDone();
    } catch (e) {
      setError(failureText(asSyncFailure(e)));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={title}
      tone={tone === 'danger' ? 'warning' : 'default'}
      // Not while it works: the × would leave it running unseen.
      onCancel={() => !busy && onCancel()}
      footer={
        <>
          <Button data-autofocus onClick={onCancel} disabled={busy}>
            {t('Abbrechen')}
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            data-secondary
            busy={busy}
            disabled={!password || busy}
            onClick={() => void submit()}
          >
            {busy ? t('Einen Moment…') : action}
          </Button>
        </>
      }
    >
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <p className="dialog-lead">{lead}</p>
        {children}
        <label className="field">
          <span>{passwordLabel ?? t('Master-Passwort')}</span>
          <PasswordInput
            value={password}
            autoComplete="current-password"
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/**
 * Teams lived on UwUSync only. Moving or leaving keeps them on this device
 * without sync (`stays`); removing the server takes them along.
 */
export function TeamsNote({ server, stays }: { server: string | undefined; stays?: boolean }) {
  useLanguage();
  const teams = teamsOnServer(useSpaces(), server);
  if (teams.length === 0) return null;
  const names = teams.map((team) => team.label.trim()).join(', ');
  if (stays) {
    return (
      <Hint tone="info">
        {teams.length === 1
          ? t(
              'Das Team {team} gab es nur auf UwUSync. Es bleibt auf diesem Gerät, wird aber nicht mehr abgeglichen.',
              { team: names },
            )
          : t(
              'Die Teams {teams} gab es nur auf UwUSync. Sie bleiben auf diesem Gerät, werden aber nicht mehr abgeglichen.',
              { teams: names },
            )}
      </Hint>
    );
  }
  return (
    <Hint tone="warning">
      <span className="sr-only">{t('Achtung:')} </span>
      {teams.length === 1
        ? t('Das Team {team} gab es nur auf UwUSync. Es verschwindet dabei von diesem Gerät.', {
            team: names,
          })
        : t('Die Teams {teams} gab es nur auf UwUSync. Sie verschwinden dabei von diesem Gerät.', {
            teams: names,
          })}
    </Hint>
  );
}
