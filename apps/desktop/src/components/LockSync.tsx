import { Button, Hint, ICONS, NyuScene, PasswordInput, Select } from '@uwusuite/design';
import { useState } from 'react';
import { t, useLanguage } from '../lib/i18n';
import {
  asSyncFailure,
  lockSendEmailCode,
  lockSignIn,
  lockSignOut,
  syncNow,
  type AcceptSpace,
  type LockOutcome,
  type SyncStatus,
  type TwoFactorMethod,
} from '../lib/sync';
import {
  ago,
  APP_SYNC_OFF,
  failureText,
  PassDetails,
  PasswordConfirm,
  syncDot,
  SyncRow,
  TeamsNote,
  useAppSyncOff,
  useSpace,
} from './SyncParts';
import { VaultDialog } from './VaultDialog';

/** A two-step method, as the person knows it. */
function methodName(method: TwoFactorMethod): string {
  switch (method.kind) {
    case 'authenticator':
      return t('Authenticator-App');
    case 'email':
      return method.hint
        ? t('Code per E-Mail an {address}', { address: method.hint })
        : t('Code per E-Mail');
    case 'yubikey':
      return t('YubiKey (OTP)');
    default:
      return method.kind;
  }
}

/**
 * Signing in to UwULock: server, email and master password, then the code of
 * the second step if the account has one. `move` is the same for a device
 * still on UwUSync, with words that say what happens to it.
 */
export function LockSignInForm({
  mode,
  status,
  onBack,
  onDone,
}: {
  mode: 'sign-in' | 'move';
  status: SyncStatus;
  onBack: () => void;
  onDone: (outcome: LockOutcome) => void;
}) {
  useLanguage();
  const { space, second } = useSpace();
  const [server, setServer] = useState(status.lock.serverUrl ?? '');
  const [email, setEmail] = useState(status.lock.email ?? '');
  const [password, setPassword] = useState('');
  const [methods, setMethods] = useState<TwoFactorMethod[] | null>(null);
  const [provider, setProvider] = useState<number | null>(null);
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(true);
  const [mailed, setMailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  // The account's space is another than the one this device used: asked
  // about, and once agreed to, taken on the next try.
  const [spaceChange, setSpaceChange] = useState<Extract<
    LockOutcome,
    { kind: 'space-changed' }
  > | null>(null);
  const [acceptSpace, setAcceptSpace] = useState<AcceptSpace | null>(null);

  // Said before anyone types a password: the server would refuse anyway.
  const appSyncOff = useAppSyncOff(server);
  const usable = methods?.filter((m) => m.supported) ?? [];
  const chosen = usable.find((m) => m.provider === provider) ?? usable[0] ?? null;
  const ready =
    !busy &&
    !appSyncOff &&
    server.trim().length > 0 &&
    email.trim().length > 0 &&
    password.length > 0 &&
    (methods === null || (chosen !== null && code.trim().length > 0));

  const submit = async (accept: AcceptSpace | null = acceptSpace) => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    const twoFactor =
      methods && chosen ? { provider: chosen.provider, code: code.trim(), remember } : null;
    try {
      const outcome = await lockSignIn(
        server.trim(),
        email.trim(),
        password,
        twoFactor,
        accept,
        space,
      );
      if (outcome.kind === 'space-changed') {
        setSpaceChange(outcome);
        setMethods(null);
        setCode('');
        return;
      }
      if (outcome.kind === 'two-factor') {
        setMethods(outcome.methods);
        setCode('');
        if (outcome.message) setError(outcome.message);
        else if (!outcome.methods.some((m) => m.supported)) {
          setError(
            t(
              'Dein Konto nutzt nur Zwei-Faktor-Wege, die UwUSSH noch nicht kann. Richte im UwULock-Web-Tresor eine Authenticator-App oder Codes per E-Mail ein.',
            ),
          );
        }
        return;
      }
      setPassword('');
      setCode('');
      onDone(outcome);
    } catch (e) {
      const failure = asSyncFailure(e);
      if (failure.kind === 'vault-locked') {
        setUnlocking(true);
        return;
      }
      setError(failureText(failure));
      // A code is used up by trying it; the password stays for the next try.
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const sendMail = async () => {
    setError(null);
    try {
      await lockSendEmailCode(server.trim(), email.trim(), password, space);
      setMailed(true);
    } catch (e) {
      setError(failureText(asSyncFailure(e)));
    }
  };

  if (spaceChange) {
    const agree = () => {
      const accept = { id: spaceChange.now };
      setAcceptSpace(accept);
      setSpaceChange(null);
      void submit(accept);
    };
    return (
      <div className="form sync-form">
        <p className="setting-label">
          {spaceChange.now
            ? t('Neuer Schlüssel für deine UwUSSH-Daten in UwULock?')
            : t('Deine UwUSSH-Daten in UwULock sind weg')}
        </p>
        <p className="dialog-lead">
          {spaceChange.now
            ? t(
                'Dein UwULock-Konto hält die UwUSSH-Daten jetzt unter einem anderen Schlüssel als dem, mit dem dieses Gerät bisher synchronisiert hat. Das ist in Ordnung, wenn du auf einem anderen Gerät einen neuen Schlüssel erzeugt hast – etwa um ein verlorenes Gerät auszusperren. Wenn nicht, verhält sich womöglich der Server falsch: Dann brich ab und frag bei der Person nach, die ihn betreibt. Übernimmst du den neuen Schlüssel, lädt UwUSSH alles von diesem Gerät dorthin hoch.',
              )
            : t(
                'Dein UwULock-Konto hat keine UwUSSH-Daten mehr, obwohl dieses Gerät bisher damit synchronisiert hat. Das ist in Ordnung, wenn du sie im UwULock-Web-Tresor gelöscht hast. Wenn nicht, verhält sich womöglich der Server falsch: Dann brich ab und frag bei der Person nach, die ihn betreibt. Machst du weiter, legt UwUSSH sie neu an und lädt alles von diesem Gerät hinein.',
              )}
        </p>
        <div className="sync-actions">
          <Button
            data-secondary
            onClick={() => {
              setSpaceChange(null);
              setAcceptSpace(null);
            }}
          >
            {t('Abbrechen')}
          </Button>
          <span className="spacer" />
          <Button variant="primary" onClick={agree}>
            {spaceChange.now ? t('Neuen Schlüssel übernehmen') : t('Neu anlegen')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="form sync-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <p className="setting-label">
        {mode === 'move' ? t('Zu UwULock umziehen') : t('Mit UwULock anmelden')}
      </p>
      <p className="dialog-lead">
        {mode === 'move'
          ? t(
              'UwUSSH meldet sich bei UwULock an und nimmt alles von diesem Gerät mit in dein Konto: Hosts, Gruppen, Keys und Passwörter. Danach öffnet das Master-Passwort deines UwULock-Kontos den Tresor hier.',
            )
          : second
            ? t(
                'Was in diesem Konto schon liegt, kommt auf dieses Gerät. Deine bisherigen Hosts bleiben auf dem ersten Server. UwUSSH öffnet weiter mit dem Passwort des Hauptservers.',
              )
            : t(
                'Hosts, Keys und Passwörter auf diesem Gerät kommen mit in dein Konto. Danach öffnet das Master-Passwort deines UwULock-Kontos den Tresor hier.',
              )}
      </p>
      {mode === 'move' && <TeamsNote server={space} stays />}
      {methods === null ? (
        <>
          <label className="field">
            <span>{t('Server')}</span>
            <input
              value={server}
              autoFocus={server.length === 0}
              spellCheck={false}
              placeholder="https://lock.example.com"
              onChange={(e) => {
                setServer(e.target.value);
                setAcceptSpace(null);
              }}
            />
          </label>
          <label className="field">
            <span>{t('E-Mail')}</span>
            <input
              type="email"
              value={email}
              autoComplete="username"
              spellCheck={false}
              onChange={(e) => {
                setEmail(e.target.value);
                setAcceptSpace(null);
              }}
            />
          </label>
          <label className="field">
            <span>{t('Master-Passwort')}</span>
            <PasswordInput
              value={password}
              autoFocus={server.length > 0}
              autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
        </>
      ) : (
        <>
          <p className="field-hint">
            {t('Dein Konto hat eine Zwei-Faktor-Anmeldung. Gib den Code ein.')}
          </p>
          {usable.length > 1 && (
            <label className="field">
              <span>{t('Weg')}</span>
              <Select
                value={chosen?.provider ?? ''}
                onChange={(e) => {
                  setProvider(Number(e.target.value));
                  setMailed(false);
                }}
              >
                {usable.map((method) => (
                  <option key={method.provider} value={method.provider}>
                    {methodName(method)}
                  </option>
                ))}
              </Select>
            </label>
          )}
          {usable.length === 1 && chosen && <p className="field-hint">{methodName(chosen)}</p>}
          {chosen && (
            <label className="field">
              <span>{t('Code')}</span>
              <input
                value={code}
                autoFocus
                autoComplete="one-time-code"
                inputMode={chosen.kind === 'yubikey' ? 'text' : 'numeric'}
                spellCheck={false}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
          )}
          {chosen?.kind === 'email' && (
            <Button
              size="sm"
              className="justify-self-start"
              icon={mailed ? ICONS.done : ICONS.send}
              onClick={() => void sendMail()}
              disabled={busy}
            >
              {mailed ? t('Code ist unterwegs') : t('Code per E-Mail schicken')}
            </Button>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            <span>
              <b>{t('Dieses Gerät merken')}</b>
              <small>{t('Beim nächsten Anmelden fragt UwULock hier nicht nach dem Code.')}</small>
            </span>
          </label>
        </>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {appSyncOff && !error && (
        <p className="field-error" role="alert">
          {APP_SYNC_OFF()}
        </p>
      )}
      {busy && mode === 'move' && (
        <p className="field-hint" role="status">
          {t('Zieht um… das dauert bei vielen Einträgen einen Moment.')}
        </p>
      )}
      <div className="sync-actions">
        <Button
          data-secondary
          onClick={() => {
            if (methods) {
              setMethods(null);
              setError(null);
            } else onBack();
          }}
          disabled={busy}
        >
          {t('Zurück')}
        </Button>
        <span className="spacer" />
        <Button
          type="submit"
          variant="primary"
          busy={busy}
          disabled={!ready}
          title={appSyncOff ? APP_SYNC_OFF() : undefined}
        >
          {busy
            ? mode === 'move'
              ? t('Zieht um…')
              : t('Melde an…')
            : mode === 'move'
              ? t('Umziehen')
              : t('Anmelden')}
        </Button>
      </div>
      {unlocking && (
        <VaultDialog
          reason={t(
            'Zuerst den Tresor dieses Geräts öffnen: seine Passwörter und Keys ziehen mit in dein UwULock-Konto.',
          )}
          onDone={() => {
            setUnlocking(false);
            void submit();
          }}
          onCancel={() => setUnlocking(false)}
        />
      )}
    </form>
  );
}

/** Right after the move: this device syncs through UwULock now. */
export function MoveDone({ onDone }: { onDone: () => void }) {
  useLanguage();
  return (
    <div className="sync-kit">
      <NyuScene name="done" className="sync-scene" />
      <p className="setting-label">{t('Umgezogen ✧ UwUSSH synchronisiert jetzt über UwULock')}</p>
      <p className="dialog-lead">
        {t(
          'Alles von diesem Gerät ist auf dem Weg in dein UwULock-Konto. Der Tresor hier öffnet ab jetzt mit dem Master-Passwort deines UwULock-Kontos. Zieh deine anderen Geräte genauso um, dann sind sie wieder gleich.',
        )}
      </p>
      <div className="sync-actions">
        <span className="spacer" />
        <Button variant="primary" onClick={onDone}>
          {t('Fertig')}
        </Button>
      </div>
    </div>
  );
}

/** Settings → Sync while this device syncs through UwULock. */
export function LockOverview({ status, onChanged }: { status: SyncStatus; onChanged: () => void }) {
  useLanguage();
  const { space, leave, after } = useSpace();
  const [signingIn, setSigningIn] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const locked = status.vault !== 'unlocked';
  const { lock } = status;

  if (signingIn) {
    return (
      <LockSignInForm
        mode="sign-in"
        status={status}
        onBack={() => setSigningIn(false)}
        onDone={() => {
          setSigningIn(false);
          onChanged();
        }}
      />
    );
  }

  return (
    <>
      <SyncRow
        label={t('Verbunden mit UwULock {server}', { server: lock.serverUrl ?? '' })}
        dot={syncDot(status)}
        control={
          lock.needsSignIn ? (
            <Button
              size="sm"
              variant="primary"
              icon={ICONS.signIn}
              onClick={() => setSigningIn(true)}
            >
              {t('Neu anmelden…')}
            </Button>
          ) : locked ? (
            <Button size="sm" icon={ICONS.unlocked} onClick={() => setUnlocking(true)}>
              {t('Entsperren')}
            </Button>
          ) : (
            <Button
              size="sm"
              icon={ICONS.refresh}
              onClick={() => {
                void syncNow(space).then(() => window.setTimeout(onChanged, 400));
              }}
              disabled={status.running}
            >
              {t('Jetzt synchronisieren')}
            </Button>
          )
        }
      >
        {lock.email && <p className="setting-description">{lock.email}</p>}
        {lock.needsSignIn ? (
          <Hint tone="warning" role="alert" className="mt-1">
            {t(
              'Die Anmeldung ist abgelaufen oder wurde beendet. Bis du dich neu anmeldest, bleiben Änderungen auf diesem Gerät.',
            )}
          </Hint>
        ) : lock.switchedOff ? (
          <p className="setting-description" role="status">
            {t(
              'Dieser UwULock-Server hat den App-Sync abgeschaltet. Änderungen bleiben auf diesem Gerät; ist der Sync wieder an, gleicht UwUSSH alles ab – ohne neue Anmeldung.',
            )}
          </p>
        ) : (
          <>
            <PassDetails status={status} />
            {!locked && (
              <p className="setting-description">
                {lock.live
                  ? t('Live: Änderungen anderer Geräte kommen sofort an.')
                  : lock.liveRefused
                    ? t(
                        'Der Server bietet keine Live-Verbindung an – UwUSSH fragt regelmäßig nach.',
                      )
                    : t('Ohne Live-Verbindung – UwUSSH fragt jede Minute nach.')}
              </p>
            )}
          </>
        )}
      </SyncRow>

      <SyncRow label={t('Geräte')}>
        <p className="setting-description">
          {t(
            'Ein weiteres Gerät meldet sich einfach mit demselben UwULock-Konto an. Deine Geräte siehst und entfernst du im UwULock-Web-Tresor.',
          )}
        </p>
        {lock.signedInMs && (
          <p className="setting-description">
            {t('Angemeldet {when}.', { when: ago(lock.signedInMs) })}
          </p>
        )}
      </SyncRow>

      <SyncRow
        label={t('Abmelden')}
        control={
          <Button
            size="sm"
            variant="danger"
            icon={ICONS.signOut}
            onClick={() => (leave ? leave() : setLeaving(true))}
          >
            {t('Abmelden…')}
          </Button>
        }
      >
        <p className="setting-description">
          {leave
            ? t(
                'Dieses Gerät synchronisiert nicht mehr mit diesem Server. Du entscheidest, ob seine Einträge hier bleiben.',
              )
            : t(
                'Dieses Gerät synchronisiert nicht mehr. Hosts und Tresor bleiben hier, das Master-Passwort deines UwULock-Kontos öffnet ihn weiter.',
              )}
        </p>
      </SyncRow>

      {after}

      {leaving && (
        <PasswordConfirm
          title={t('Bei UwULock abmelden?')}
          lead={t(
            'Die anderen Geräte synchronisieren weiter. Wieder anmelden geht jederzeit unter Einstellungen → Sync.',
          )}
          action={t('Abmelden')}
          run={(password) => lockSignOut(password, space)}
          onCancel={() => setLeaving(false)}
          onDone={() => {
            setLeaving(false);
            onChanged();
          }}
        />
      )}
      {unlocking && (
        <VaultDialog
          reason={t('Der Sync braucht den offenen Tresor, um zu ver- und entschlüsseln.')}
          onDone={() => {
            setUnlocking(false);
            onChanged();
            void syncNow(space);
          }}
          onCancel={() => setUnlocking(false)}
        />
      )}
    </>
  );
}
