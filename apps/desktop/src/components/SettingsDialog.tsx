import {
  AccentPicker,
  Button,
  FONT_CHOICES,
  FONT_NAMES,
  FONT_STACKS,
  type FontChoice,
  Icon,
  IconButton,
  ICONS,
  NavIndicator,
  NyuScene,
  PasswordInput,
  Segmented,
  Select,
  SettingRow,
  Switch,
  Tag,
  TextInput,
  Wordmark,
} from '@uwusuite/design';
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import pkg from '../../package.json';
import { invoke } from '@tauri-apps/api/core';
import { customRegex, HIGHLIGHT_HEX } from '../lib/highlight';
import { copyText } from '../lib/clipboard';
import { locale, N_, t, useLanguage } from '../lib/i18n';
import { useTeamServers } from '../lib/teamCommands';
import { teamsVisible } from '../lib/teams';
import {
  passphraseNote,
  asKeyFailure,
  deleteKey,
  exportKeyFile,
  FORMAT_LABELS,
  keyPublicLine,
  listKeys,
  renameKey,
  type KeyRecord,
  type PrivateFormat,
} from '../lib/keys';
import {
  checkForUpdates,
  listHosts,
  lockVault,
  openProjectPage,
  setVaultRemembered,
  vaultState,
  type HostRecord,
  type ProjectPage,
  type UpdateInfo,
  type VaultState,
} from '../lib/session';
import {
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  fontName,
  HIGHLIGHT_COLORS,
  SCROLLBACK_CHOICES,
  passwordLoginWarningOn,
  setPasswordLoginWarning,
  updateSettings,
  useSettings,
  workspaceName,
  type CursorStyle,
  type HighlightColor,
  type HighlightRule,
  type StartupSetting,
} from '../lib/settings';
import { terminalFontFamily } from '../lib/driver';
import { localShellAvailable, updatesAvailableInApp } from '../lib/flavor';
import { systemName } from '../lib/platform';
import { isMac, keysLabel, primaryModifier } from '../lib/shortcuts';
import { AssistSettings } from './AssistSettings';
import { KeyboardSettings } from './KeyboardSettings';
import { ExportDialog } from './ExportDialog';
import { SyncSettings } from './SyncSettings';
import { TeamSettings } from './TeamSettings';
import { KeyImportDialog, KeygenDialog } from './keygen/KeyDialogs';
import { Modal } from './Modal';
import { VaultDialog } from './VaultDialog';

export type SettingsSection =
  | 'appearance'
  | 'terminal'
  | 'keyboard'
  | 'highlight'
  | 'vault'
  | 'assist'
  | 'sync'
  | 'teams'
  | 'data'
  | 'updates'
  | 'about';

const SECTIONS: { id: SettingsSection; label: string }[] = [
  { id: 'appearance', label: N_('Darstellung') },
  { id: 'terminal', label: N_('Terminal') },
  { id: 'keyboard', label: N_('Tastatur') },
  { id: 'highlight', label: N_('Hervorhebung') },
  { id: 'vault', label: N_('Tresor & Keys') },
  { id: 'assist', label: N_('KI') },
  { id: 'sync', label: N_('Sync') },
  { id: 'teams', label: N_('Teams') },
  { id: 'data', label: N_('Import & Export') },
  { id: 'updates', label: N_('Updates') },
  { id: 'about', label: N_('Über UwUSSH') },
];

type Props = {
  initial?: SettingsSection;
  onClose: () => void;
  /** A downloaded update, if one is waiting. */
  update: UpdateInfo | null;
  onUpdateFound: (update: UpdateInfo) => void;
  onInstallUpdate: () => void;
  onRunM0: () => void;
  onImport: () => void;
  /** Keys or hosts changed from here: the host list reloads. */
  onChanged: () => void;
  /** "Einrichtung erneut starten": the first-start wizard, once more. */
  onRestartOnboarding: () => void;
};

/**
 * One setting: a label, an optional explanation (plain text) and its control,
 * on @uwusuite/design's SettingRow. Several controls sit side by side.
 */
export function Row({
  label,
  description,
  children,
}: {
  label: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <SettingRow label={label} description={description}>
      <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>
    </SettingRow>
  );
}

/** An on/off setting: the package's Switch, named by its row. */
export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <Switch label={label} checked={checked} onChange={onChange} />;
}

/**
 * Settings → Darstellung → Schrift: the package's choices (UwU Sans, Manrope,
 * Rubik, DM Sans, the system's), each one shown in itself, as in UwULock.
 * The arrow keys move the choice, like Segmented. The terminal keeps its own
 * font size (Settings → Terminal).
 */
function FontPicker({
  value,
  onChange,
}: {
  value: FontChoice;
  onChange: (font: FontChoice) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const index = FONT_CHOICES.indexOf(value);
    const next = (index + step + FONT_CHOICES.length) % FONT_CHOICES.length;
    onChange(FONT_CHOICES[next]!);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=radio]')[next]?.focus();
  };
  return (
    <div className="font-picker" role="radiogroup" aria-label={t('Schrift')} onKeyDown={onKeyDown}>
      {FONT_CHOICES.map((choice) => (
        <button
          key={choice}
          type="button"
          role="radio"
          aria-checked={value === choice}
          tabIndex={value === choice ? 0 : -1}
          onClick={() => onChange(choice)}
          style={{ fontFamily: FONT_STACKS[choice] }}
        >
          <span className="font-picker-name">
            {choice === 'system' ? t('System') : FONT_NAMES[choice]}
          </span>
          <span className="font-picker-sample">{t('Verbinden 0123 Il1 O0')}</span>
        </button>
      ))}
    </div>
  );
}

function Appearance({ onRestartOnboarding }: { onRestartOnboarding: () => void }) {
  const settings = useSettings();
  return (
    <>
      <Row
        label="Sprache · Language"
        description={`„System“ folgt der Sprache von ${systemName()}. · “System” follows ${systemName()}.`}
      >
        <Segmented
          label="Sprache · Language"
          value={settings.language}
          onChange={(language) => updateSettings({ language })}
          options={[
            { value: 'system', label: 'System' },
            { value: 'de', label: 'Deutsch' },
            { value: 'en', label: 'English' },
          ]}
        />
      </Row>
      <Row label={t('Farbschema')} description={t('Das Terminal bleibt in jedem Schema dunkel.')}>
        <Segmented
          label={t('Farbschema')}
          value={settings.theme}
          onChange={(theme) => updateSettings({ theme })}
          options={[
            { value: 'system', label: t('System') },
            { value: 'light', label: t('Hell') },
            { value: 'dark', label: t('Dunkel') },
          ]}
        />
      </Row>
      <Row
        label={t('Kontrast')}
        description={t('„System“ folgt der Einstellung von {system}.', { system: systemName() })}
      >
        <Segmented
          label={t('Kontrast')}
          value={settings.contrast}
          onChange={(contrast) => updateSettings({ contrast })}
          options={[
            { value: 'system', label: t('System') },
            { value: 'normal', label: t('Normal') },
            { value: 'high', label: t('Hoch') },
          ]}
        />
      </Row>
      <Row
        label={t('Akzentfarbe')}
        description={t('Knöpfe, Auswahl und Fokus. Das Terminal behält seine Farben.')}
      >
        <AccentPicker
          label={t('Akzentfarbe')}
          value={settings.accent}
          onChange={(accent) => updateSettings({ accent })}
        />
      </Row>
      <Row
        label={t('Animationen')}
        description={t('„System“ folgt der Einstellung von {system}.', { system: systemName() })}
      >
        <Segmented
          label={t('Animationen')}
          value={settings.motion}
          onChange={(motion) => updateSettings({ motion })}
          options={[
            { value: 'system', label: t('System') },
            { value: 'on', label: t('An') },
            { value: 'off', label: t('Aus') },
          ]}
        />
      </Row>
      <div className="flex flex-col gap-3 border-b border-hairline py-3.5">
        <div className="flex flex-col gap-0.5">
          <p className="text-body font-semibold">{t('Schrift')}</p>
          <p className="text-[12.5px] text-muted">
            {t(
              'Die Schrift der Oberfläche, nur auf diesem Gerät. UwU Sans ist die Schrift aller UwU-Apps. Das Terminal behält seine eigene.',
            )}
          </p>
        </div>
        <FontPicker value={settings.font} onChange={(font) => updateSettings({ font })} />
      </div>
      <Row
        label={t('Privat und Business')}
        description={t(
          'Zwei Bereiche in der Hostliste, wie bei UwUMail. Hosts und Gruppen ziehst du einfach in den anderen Bereich.',
        )}
      >
        <Toggle
          label={t('Privat und Business')}
          checked={settings.workspaces}
          onChange={(workspaces) => updateSettings({ workspaces })}
        />
      </Row>
      {settings.workspaces && (
        <Row
          label={t('Namen der Bereiche')}
          description={t('Leer lassen für „Privat“ und „Business“.')}
        >
          <div className="workspace-names">
            {(['private', 'business'] as const).map((id) => (
              <TextInput
                key={id}
                className="h-9"
                value={settings.workspaceNames[id]}
                placeholder={id === 'private' ? t('Privat') : t('Business')}
                maxLength={24}
                aria-label={t('Name für {name}', { name: workspaceName(id, settings) })}
                onChange={(e) =>
                  updateSettings({
                    workspaceNames: { ...settings.workspaceNames, [id]: e.target.value },
                  })
                }
              />
            ))}
          </div>
        </Row>
      )}
      <Row
        label={t('Warnung bei Passwort-Login anzeigen')}
        description={t(
          'Ein Warnzeichen in der Hostliste neben Hosts, die sich mit Benutzer und Passwort statt mit einem SSH-Key anmelden.',
        )}
      >
        <Toggle
          label={t('Warnung bei Passwort-Login anzeigen')}
          checked={passwordLoginWarningOn(settings)}
          onChange={setPasswordLoginWarning}
        />
      </Row>
      <Row
        label={t('Ersteinrichtung')}
        description={t(
          'Design, Tresor und Sync, Import und KI noch einmal Schritt für Schritt. Was schon eingerichtet ist, bleibt.',
        )}
      >
        <Button size="sm" onClick={onRestartOnboarding}>
          {t('Einrichtung erneut starten')}
        </Button>
      </Row>
    </>
  );
}

function TerminalSettings() {
  const settings = useSettings();
  const mac = isMac();
  const sizes = Array.from(
    { length: FONT_SIZE_MAX - FONT_SIZE_MIN + 1 },
    (_, i) => FONT_SIZE_MIN + i,
  );
  const [fonts, setFonts] = useState<string[]>([]);
  useEffect(() => {
    invoke<string[]>('terminal_fonts')
      .then((names) => setFonts(names.filter((name) => fontName(name) === name)))
      .catch(() => setFonts([]));
  }, []);
  // A chosen font that is not installed here (any more) stays in the list.
  const choices =
    settings.terminalFont && !fonts.includes(settings.terminalFont)
      ? [settings.terminalFont, ...fonts]
      : fonts;
  return (
    <>
      <Row
        label={t('Schriftart')}
        description={t('Die mitgelieferte oder eine Festbreitenschrift dieses Geräts.')}
      >
        <Select
          className="w-56"
          aria-label={t('Schriftart')}
          value={settings.terminalFont}
          onChange={(event) => updateSettings({ terminalFont: event.target.value })}
        >
          <option value="">{t('JetBrains Mono (mitgeliefert)')}</option>
          {choices.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </Select>
      </Row>
      <pre
        className="terminal-font-preview"
        aria-label={t('Vorschau')}
        style={{
          fontFamily: terminalFontFamily(settings.terminalFont),
          fontSize: settings.fontSize,
        }}
      >
        {
          'nyu@uwu:~$ ls -la | grep "0O 1lI"\n-rw-r--r--  1 nyu  staff  4096  notes.md  => != {} [] ~'
        }
      </pre>
      <Row
        label={t('Schriftgröße')}
        description={t('Oder {key} + Mausrad über dem Terminal.', { key: primaryModifier() })}
      >
        <Select
          className="w-28"
          aria-label={t('Schriftgröße')}
          value={settings.fontSize}
          onChange={(event) => updateSettings({ fontSize: Number(event.target.value) })}
        >
          {sizes.map((size) => (
            <option key={size} value={size}>
              {size} px
            </option>
          ))}
        </Select>
      </Row>
      <Row label={t('Cursor')}>
        <Segmented<CursorStyle>
          label={t('Cursorform')}
          value={settings.cursorStyle}
          onChange={(cursorStyle) => updateSettings({ cursorStyle })}
          options={[
            { value: 'block', label: t('Block') },
            { value: 'bar', label: t('Strich') },
            { value: 'underline', label: t('Unterstrich') },
          ]}
        />
      </Row>
      <Row label={t('Cursor blinkt')}>
        <Toggle
          label={t('Cursor blinkt')}
          checked={settings.cursorBlink}
          onChange={(cursorBlink) => updateSettings({ cursorBlink })}
        />
      </Row>
      <Row
        label={t('Scrollback')}
        description={t('So viele Zeilen hält jeder Tab zum Zurückscrollen.')}
      >
        <Segmented
          label={t('Scrollback')}
          value={String(settings.scrollback)}
          onChange={(lines) =>
            updateSettings({ scrollback: Number(lines) as (typeof SCROLLBACK_CHOICES)[number] })
          }
          options={SCROLLBACK_CHOICES.map((lines) => ({
            value: String(lines),
            label: lines.toLocaleString(locale()),
          }))}
        />
      </Row>
      <Row
        label={t('Passwort-Helfer')}
        description={t(
          'Fragt sudo oder su im Terminal nach dem Passwort, bietet UwUSSH an, das Passwort des Hosts einzutippen ({keys}).',
          { keys: keysLabel('type-password') },
        )}
      >
        <Toggle
          label={t('Passwort-Helfer')}
          checked={settings.passwordHelper}
          onChange={(passwordHelper) => updateSettings({ passwordHelper })}
        />
      </Row>
      {/* On a Mac ⌘C and ⌘V copy and paste, and ⌃C and ⌃V always go to the program. */}
      {!mac && (
        <>
          <Row
            label={t('Strg+C kopiert markierten Text')}
            description={t('Ohne Markierung geht Strg+C wie immer als Abbruch an das Programm.')}
          >
            <Toggle
              label={t('Strg+C kopiert markierten Text')}
              checked={settings.ctrlCCopies}
              onChange={(ctrlCCopies) => updateSettings({ ctrlCCopies })}
            />
          </Row>
          <Row
            label={t('Strg+V fügt ein')}
            description={t(
              'Aus: Strg+V geht als ^V an das Programm. Strg+Umschalt+V fügt immer ein.',
            )}
          >
            <Toggle
              label={t('Strg+V fügt ein')}
              checked={settings.ctrlVPastes}
              onChange={(ctrlVPastes) => updateSettings({ ctrlVPastes })}
            />
          </Row>
        </>
      )}
      <StartupRow />
      <Row
        label={t('Vor dem Schließen nachfragen')}
        description={t('Wenn noch SSH-Verbindungen offen sind.')}
      >
        <Toggle
          label={t('Vor dem Schließen nachfragen')}
          checked={settings.confirmCloseWithSessions}
          onChange={(confirmCloseWithSessions) => updateSettings({ confirmCloseWithSessions })}
        />
      </Row>
    </>
  );
}

/** What opens when UwUSSH starts: nothing (the default), a local shell, or chosen hosts. */
function StartupRow() {
  const settings = useSettings();
  const [hosts, setHosts] = useState<HostRecord[] | null>(null);
  useEffect(() => {
    if (settings.startup !== 'hosts' || hosts) return;
    void listHosts()
      .then(setHosts)
      .catch(() => setHosts([]));
  }, [settings.startup, hosts]);
  const chosen = new Set(settings.startupHosts);
  const toggle = (id: string, on: boolean) =>
    updateSettings({
      startupHosts: on
        ? [...settings.startupHosts.filter((other) => other !== id), id]
        : settings.startupHosts.filter((other) => other !== id),
    });
  return (
    <>
      <Row
        label={t('Beim Start öffnen')}
        description={t(
          'Normalerweise öffnet UwUSSH keine Verbindung von selbst. Hier kannst du eine lokale Shell oder bestimmte Hosts vorgeben.',
        )}
      >
        <Segmented<StartupSetting>
          label={t('Beim Start öffnen')}
          value={
            settings.startup === 'shell' && !localShellAvailable() ? 'nothing' : settings.startup
          }
          onChange={(startup) => updateSettings({ startup })}
          options={[
            { value: 'nothing', label: t('Nichts') },
            // The App Store build has no local shell.
            ...(localShellAvailable()
              ? [{ value: 'shell' as const, label: t('Lokale Shell') }]
              : []),
            { value: 'hosts', label: t('Hosts') },
          ]}
        />
      </Row>
      {settings.startup === 'hosts' && (
        <div className="startup-hosts" role="group" aria-label={t('Hosts beim Start')}>
          {hosts === null ? (
            <p className="setting-description">{t('Hosts werden geladen…')}</p>
          ) : hosts.length === 0 ? (
            <p className="setting-description">{t('Noch keine Hosts angelegt.')}</p>
          ) : (
            [...hosts]
              .sort((a, b) => a.name.localeCompare(b.name, 'de'))
              .map((host) => (
                <label key={host.id} className="check inline">
                  <input
                    type="checkbox"
                    checked={chosen.has(host.id)}
                    onChange={(event) => toggle(host.id, event.target.checked)}
                  />
                  <span>
                    {host.name}
                    <small>
                      {host.username}@{host.address}
                    </small>
                  </span>
                </label>
              ))
          )}
          {hosts !== null && hosts.length > 0 && chosen.size === 0 && (
            <p className="setting-description">
              {t('Keiner gewählt – dann öffnet beim Start nichts.')}
            </p>
          )}
        </div>
      )}
    </>
  );
}

const COLOR_NAMES: Record<HighlightColor, string> = {
  red: N_('Rot'),
  yellow: N_('Gelb'),
  green: N_('Grün'),
  blue: N_('Blau'),
  magenta: N_('Pink'),
  cyan: N_('Türkis'),
};

function Swatch({ color }: { color: HighlightColor }) {
  return <i className="swatch" style={{ background: HIGHLIGHT_HEX[color] }} aria-hidden />;
}

function Highlighting() {
  const settings = useSettings();
  const highlight = settings.highlight;
  const set = (patch: Partial<typeof highlight>) =>
    updateSettings({ highlight: { ...highlight, ...patch } });
  const [pattern, setPattern] = useState('');
  const [color, setColor] = useState<HighlightColor>('magenta');
  const [regex, setRegex] = useState(false);
  const valid = pattern.length > 0 && customRegex(pattern, regex, false) !== null;

  const add = () => {
    if (!valid) return;
    const rule: HighlightRule = {
      id: `rule-${Date.now().toString(36)}`,
      pattern,
      color,
      regex,
      caseSensitive: false,
    };
    set({ custom: [...highlight.custom, rule] });
    setPattern('');
  };

  const builtin: {
    key: 'errors' | 'warnings' | 'success' | 'network';
    label: string;
    colors: HighlightColor[];
    example: string;
  }[] = [
    {
      key: 'errors',
      label: t('Fehler'),
      colors: ['red'],
      example: 'error, failed, denied, fatal …',
    },
    {
      key: 'warnings',
      label: t('Warnungen'),
      colors: ['yellow'],
      example: 'warning, deprecated …',
    },
    {
      key: 'success',
      label: t('Erfolg'),
      colors: ['green'],
      example: 'ok, active, running, done …',
    },
    {
      key: 'network',
      label: t('Adressen'),
      colors: ['blue', 'cyan'],
      example: t('IPv4, IPv6, http(s)-Links'),
    },
  ];

  return (
    <>
      <Row
        label={t('Schlüsselwörter hervorheben')}
        description={t(
          'Wie bei Termius: Wörter wie „error“ oder „active“ und IP-Adressen bekommen im Terminal eine Farbe. Vollbild-Programme wie vim oder htop bleiben unberührt.',
        )}
      >
        <Toggle
          label={t('Schlüsselwörter hervorheben')}
          checked={highlight.enabled}
          onChange={(enabled) => set({ enabled })}
        />
      </Row>
      {highlight.enabled && (
        <>
          {builtin.map((item) => (
            <Row key={item.key} label={item.label} description={item.example}>
              <span className="swatches">
                {item.colors.map((c) => (
                  <Swatch key={c} color={c} />
                ))}
              </span>
              <Toggle
                label={item.label}
                checked={highlight[item.key]}
                onChange={(on) => set({ [item.key]: on })}
              />
            </Row>
          ))}

          <div className="highlight-custom">
            <p className="text-body font-semibold">{t('Eigene Regeln')}</p>
            {highlight.custom.length === 0 && (
              <p className="setting-description">
                {t(
                  'Noch keine. Zum Beispiel den Namen deiner Server, „prod“ oder eine Regex für Ticketnummern.',
                )}
              </p>
            )}
            <ul>
              {highlight.custom.map((rule) => (
                <li key={rule.id}>
                  <Swatch color={rule.color} />
                  <code style={{ color: HIGHLIGHT_HEX[rule.color] }}>{rule.pattern}</code>
                  {rule.regex && <Tag>Regex</Tag>}
                  <span className="spacer" />
                  <IconButton
                    size="sm"
                    icon={ICONS.delete}
                    className="text-stage-muted hover:text-stage-ink"
                    label={t('Regel {pattern} löschen', { pattern: rule.pattern })}
                    onClick={() =>
                      set({ custom: highlight.custom.filter((r) => r.id !== rule.id) })
                    }
                  />
                </li>
              ))}
            </ul>
            <form
              className="highlight-add"
              onSubmit={(event) => {
                event.preventDefault();
                add();
              }}
            >
              <TextInput
                className="h-10 flex-1"
                value={pattern}
                placeholder={regex ? t('Regex, z. B. INC-\\d+') : t('Wort, z. B. prod')}
                spellCheck={false}
                aria-invalid={pattern.length > 0 && !valid}
                onChange={(e) => setPattern(e.target.value)}
                aria-label={t('Muster')}
              />
              <Select
                className="w-32 [&>select]:h-10"
                value={color}
                onChange={(e) => setColor(e.target.value as HighlightColor)}
                aria-label={t('Farbe')}
              >
                {HIGHLIGHT_COLORS.map((c) => (
                  <option key={c} value={c}>
                    {t(COLOR_NAMES[c])}
                  </option>
                ))}
              </Select>
              <label className="check inline">
                <input
                  type="checkbox"
                  checked={regex}
                  onChange={(e) => setRegex(e.target.checked)}
                />
                <span>Regex</span>
              </label>
              <Button type="submit" variant="primary" icon={ICONS.add} disabled={!valid}>
                {t('Hinzufügen')}
              </Button>
            </form>
          </div>

          <pre className="highlight-preview" aria-label={t('Vorschau')}>
            <span>systemctl status nginx</span>
            {'\n'}● nginx.service – <span style={{ color: HIGHLIGHT_HEX.green }}>active</span> (
            <span style={{ color: HIGHLIGHT_HEX.green }}>running</span>) on{' '}
            <span style={{ color: HIGHLIGHT_HEX.blue }}>192.0.2.12:443</span>
            {'\n'}
            <span style={{ color: HIGHLIGHT_HEX.yellow }}>warning</span>: certificate expires soon
            {'\n'}
            <span style={{ color: HIGHLIGHT_HEX.red }}>error</span>: upstream{' '}
            <span style={{ color: HIGHLIGHT_HEX.red }}>timed out</span>
          </pre>
        </>
      )}
    </>
  );
}

function Vault({ onChanged }: { onChanged: () => void }) {
  useLanguage();
  const [state, setState] = useState<VaultState | null>(null);
  const [keys, setKeys] = useState<KeyRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    | { kind: 'vault' }
    | { kind: 'keygen' }
    | { kind: 'import' }
    | { kind: 'export'; key: KeyRecord; format: PrivateFormat; passphrase: string }
    | { kind: 'rename'; key: KeyRecord; label: string }
    | null
  >(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = () => {
    void vaultState()
      .then(setState)
      .catch((e) => setError(String(e)));
    void listKeys()
      .then(setKeys)
      .catch((e) => setError(String(e)));
  };

  useEffect(load, []);

  const guard = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
    } catch (e) {
      const failure = asKeyFailure(e);
      if (failure.kind === 'vault-locked') setDialog({ kind: 'vault' });
      else if (failure.kind === 'in-use')
        setError(t('Dieser Key wird noch von {hosts} Host(s) benutzt.', { hosts: failure.hosts }));
      else
        setError(
          failure.kind === 'error' ? failure.message : t('Fehler ({kind})', { kind: failure.kind }),
        );
    }
    load();
    onChanged();
  };

  const status = state?.status;
  const text: Record<VaultState['status'], string> = {
    absent: t('Noch kein Tresor. Er entsteht, sobald du ein Passwort oder einen Key speicherst.'),
    locked: t(
      'Gesperrt. UwUSSH fragt nach dem Master-Passwort, sobald etwas daraus gebraucht wird.',
    ),
    unlocked: t('Entsperrt. Gespeicherte Passwörter und Keys können benutzt werden.'),
  };

  return (
    <>
      <Row
        label={t('Status')}
        description={t(
          'Passwörter und Keys liegen verschlüsselt im Tresor, mit Argon2id und XChaCha20-Poly1305. Das Master-Passwort verlässt dieses Gerät nie.',
        )}
      >
        <span className="vault-status" data-status={status ?? 'loading'}>
          {status ? text[status] : error ? error : t('Wird geprüft …')}
        </span>
        {status !== 'unlocked' && (
          <Button
            size="sm"
            variant="primary"
            icon={status === 'absent' ? ICONS.vault : ICONS.unlocked}
            onClick={() => setDialog({ kind: 'vault' })}
          >
            {status === 'absent' ? t('Anlegen') : t('Entsperren')}
          </Button>
        )}
      </Row>
      {status !== 'absent' && (
        <Row
          label={t('Auf diesem Gerät merken')}
          description={t(
            '{system} öffnet den Tresor beim Start für dein Benutzerkonto, ohne Master-Passwort. Andere Konten und andere Rechner brauchen es weiter.',
            { system: systemName() },
          )}
        >
          <Toggle
            label={t('Auf diesem Gerät merken')}
            checked={Boolean(state?.remembered)}
            onChange={(remember) =>
              void guard(async () => {
                if (remember && status !== 'unlocked') {
                  setDialog({ kind: 'vault' });
                  return;
                }
                await setVaultRemembered(remember);
              })
            }
          />
        </Row>
      )}
      {status === 'unlocked' && (
        <Row
          label={t('Tresor sperren')}
          description={
            state?.remembered
              ? t('Bis zum nächsten Start. Offene Verbindungen bleiben bestehen.')
              : t(
                  'Offene Verbindungen bleiben bestehen; neue fragen wieder nach dem Master-Passwort.',
                )
          }
        >
          <Button size="sm" icon={ICONS.locked} onClick={() => void guard(lockVault)}>
            {t('Jetzt sperren')}
          </Button>
        </Row>
      )}

      <div className="key-list">
        <div className="key-list-head">
          <p className="text-body font-semibold">{t('SSH-Keys im Tresor')}</p>
          <span className="spacer" />
          <Button size="sm" icon={ICONS.import} onClick={() => setDialog({ kind: 'import' })}>
            {t('Einfügen oder importieren…')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={ICONS.generate}
            onClick={() => setDialog({ kind: 'keygen' })}
          >
            {t('Erzeugen…')}
          </Button>
        </div>
        {keys.length === 0 ? (
          <p className="setting-description">
            {t(
              'Noch keine Keys. Erzeuge einen mit UwUKeygen oder importiere eine Key-Datei (OpenSSH, PEM oder PuTTY).',
            )}
          </p>
        ) : (
          <ul>
            {keys.map((key) => (
              <li key={key.id}>
                <Icon icon={ICONS.sshKey} className="text-accent-ink" />
                <span className="key-list-text">
                  <b>{key.label}</b>
                  <small>
                    {key.keyType.replace(/^ssh-|^ecdsa-sha2-/, '')}
                    {key.hasPassphrase ? ` · ${t('mit Passphrase')}` : ''}
                    {key.hosts > 0
                      ? ` · ${key.hosts === 1 ? t('1 Host') : t('{count} Hosts', { count: key.hosts })}`
                      : ''}
                  </small>
                </span>
                <span className="spacer" />
                <IconButton
                  size="sm"
                  icon={copied === key.id ? ICONS.done : ICONS.copy}
                  label={t('Public Key von {label} kopieren', { label: key.label })}
                  onClick={() =>
                    void guard(async () => {
                      await copyText(await keyPublicLine(key.id));
                      setCopied(key.id);
                      window.setTimeout(() => setCopied(null), 1600);
                    })
                  }
                />
                <IconButton
                  size="sm"
                  icon={ICONS.export}
                  label={t('{label} exportieren', { label: key.label })}
                  onClick={() =>
                    setDialog({ kind: 'export', key, format: 'openssh', passphrase: '' })
                  }
                />
                <IconButton
                  size="sm"
                  icon={ICONS.edit}
                  label={t('{label} umbenennen', { label: key.label })}
                  onClick={() => setDialog({ kind: 'rename', key, label: key.label })}
                />
                <IconButton
                  size="sm"
                  icon={ICONS.delete}
                  label={
                    key.hosts > 0
                      ? t('{label}: wird noch benutzt', { label: key.label })
                      : t('{label} löschen', { label: key.label })
                  }
                  disabled={key.hosts > 0}
                  onClick={() => void guard(() => deleteKey(key.id))}
                />
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p className="setting-result" data-tone="error">
            {error}
          </p>
        )}
      </div>

      {dialog?.kind === 'vault' && (
        <VaultDialog
          onDone={() => {
            setDialog(null);
            load();
          }}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'keygen' && (
        <KeygenDialog onStored={() => load()} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'import' && (
        <KeyImportDialog onImported={() => load()} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'rename' && (
        <Modal
          title={t('Key umbenennen')}
          onCancel={() => setDialog(null)}
          footer={
            <>
              <Button data-secondary onClick={() => setDialog(null)}>
                {t('Abbrechen')}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  const { key, label } = dialog;
                  setDialog(null);
                  void guard(() => renameKey(key.id, label));
                }}
              >
                {t('Speichern')}
              </Button>
            </>
          }
        >
          <label className="field">
            <span>{t('Name')}</span>
            <input
              data-autofocus
              value={dialog.label}
              onChange={(e) => setDialog({ ...dialog, label: e.target.value })}
            />
          </label>
        </Modal>
      )}
      {dialog?.kind === 'export' && (
        <Modal
          title={t('{label} exportieren', { label: dialog.key.label })}
          onCancel={() => setDialog(null)}
          footer={
            <>
              <Button data-secondary onClick={() => setDialog(null)}>
                {t('Abbrechen')}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  const { key, format, passphrase } = dialog;
                  setDialog(null);
                  void guard(() => exportKeyFile(key.id, format, passphrase || null));
                }}
              >
                {t('Speichern unter…')}
              </Button>
            </>
          }
        >
          <label className="field">
            <span>{t('Format')}</span>
            <Select
              value={dialog.format}
              onChange={(e) => setDialog({ ...dialog, format: e.target.value as PrivateFormat })}
            >
              {(Object.keys(FORMAT_LABELS) as PrivateFormat[]).map((value) => (
                <option key={value} value={value}>
                  {FORMAT_LABELS[value]}
                </option>
              ))}
            </Select>
          </label>
          <label className="field">
            <span>{t('Passphrase für die Datei (optional)')}</span>
            <PasswordInput
              value={dialog.passphrase}
              autoComplete="new-password"
              onChange={(e) => setDialog({ ...dialog, passphrase: e.target.value })}
            />
            <em className="field-hint">
              {dialog.passphrase
                ? passphraseNote(dialog.format, true)
                : t('Ohne Passphrase liegt der private Key unverschlüsselt in der Datei.')}
            </em>
          </label>
        </Modal>
      )}
    </>
  );
}

function Data({ onImport }: { onImport: () => void }) {
  useLanguage();
  const [exporting, setExporting] = useState(false);
  return (
    <>
      <Row
        label={t('Exportieren')}
        description={t(
          'Alle Hosts mit Bereichen, Gruppen und Host-Keys in eine .uwussh-Datei – auf Wunsch mit Passwörtern und Keys, dann mit eigenem Passwort verschlüsselt.',
        )}
      >
        <Button size="sm" icon={ICONS.export} onClick={() => setExporting(true)}>
          {t('Exportieren…')}
        </Button>
      </Row>
      <Row
        label={t('Importieren')}
        description={t(
          'Aus einer .uwussh-Datei, aus Termius, PuTTY, KiTTY oder ~/.ssh/config. Schon vorhandene Hosts werden übersprungen.',
        )}
      >
        <Button size="sm" icon={ICONS.import} onClick={onImport}>
          {t('Importieren…')}
        </Button>
      </Row>
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
    </>
  );
}

function Updates({
  update,
  onUpdateFound,
  onInstallUpdate,
}: Pick<Props, 'update' | 'onUpdateFound' | 'onInstallUpdate'>) {
  const settings = useSettings();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  return (
    <>
      <Row
        label={t('Update-Kanal')}
        description={
          settings.updateChannel === 'beta'
            ? t('Beta bekommt neue Versionen früher. Es kann mal etwas wackeln.')
            : t('Stabil bekommt nur fertige Versionen.')
        }
      >
        <Segmented
          label={t('Update-Kanal')}
          value={settings.updateChannel}
          onChange={(updateChannel) => {
            setResult(null);
            updateSettings({ updateChannel });
          }}
          options={[
            { value: 'stable', label: t('Stabil') },
            { value: 'beta', label: t('Beta') },
          ]}
        />
      </Row>
      <Row
        label={t('Version {version}', { version: pkg.version })}
        description={t(
          'UwUSSH lädt neue Versionen still herunter und installiert sie beim nächsten Start. Jedes Update ist signiert und wird vor dem Start geprüft.',
        )}
      >
        {update ? (
          <Button size="sm" variant="primary" icon={ICONS.download} onClick={onInstallUpdate}>
            {t('{version} installieren', { version: update.version })}
          </Button>
        ) : (
          <Button
            size="sm"
            busy={checking}
            icon={ICONS.refresh}
            onClick={async () => {
              setChecking(true);
              setResult(null);
              try {
                const found = await checkForUpdates();
                if (found) onUpdateFound(found);
                else setResult({ tone: 'info', text: t('UwUSSH ist auf dem neuesten Stand. ✧') });
              } catch (e) {
                setResult({
                  tone: 'error',
                  text: t('Suche fehlgeschlagen: {error}', { error: String(e) }),
                });
              } finally {
                setChecking(false);
              }
            }}
          >
            {checking ? t('Sucht …') : t('Nach Updates suchen')}
          </Button>
        )}
      </Row>
      {result && (
        <p className="setting-result" data-tone={result.tone} role="status">
          {result.text}
        </p>
      )}
    </>
  );
}

function About({ onRunM0 }: { onRunM0: () => void }) {
  useLanguage();
  const open = (page: ProjectPage) => void openProjectPage(page).catch(() => undefined);
  return (
    <div className="about">
      <NyuScene name="about" size={88} />
      <Wordmark product="SSH" className="mt-1.5 text-title" />
      <p className="about-version">{t('Version {version}', { version: pkg.version })}</p>
      <p className="about-text">
        {t(
          'Freie Software unter der GNU GPL v3.0. Nutzen, ändern, weitergeben – nur geänderte Versionen müssen offen bleiben. Kein Tracking, kein Konto.',
        )}
      </p>
      <div className="about-actions">
        <Button size="sm" icon={ICONS.openExternal} onClick={() => open('source')}>
          {t('Quellcode auf GitHub')}
        </Button>
        <Button size="sm" icon={ICONS.openExternal} onClick={() => open('releases')}>
          {t('Versionen')}
        </Button>
        <Button size="sm" icon={ICONS.openExternal} onClick={() => open('license')}>
          {t('Lizenz')}
        </Button>
      </div>
      {/* The measurement runs local programs in a terminal: none in the store build. */}
      {localShellAvailable() && (
        <details className="about-diagnostics">
          <summary>{t('Diagnose')}</summary>
          <p className="setting-description">
            {t(
              'Misst in einem eigenen Tab, wie schnell das Terminal Ausgabe verarbeitet (Meilenstein M0).',
            )}
          </p>
          <Button size="sm" onClick={onRunM0}>
            {t('Durchsatz messen')}
          </Button>
        </details>
      )}
    </div>
  );
}

export function SettingsDialog({
  initial = 'appearance',
  onClose,
  update,
  onUpdateFound,
  onInstallUpdate,
  onRunM0,
  onImport,
  onChanged,
  onRestartOnboarding,
}: Props) {
  useLanguage();
  // The App Store build updates through the App Store: no Updates section.
  const updates = updatesAvailableInApp();
  // Teams have a page only with a server that knows them and has them on.
  const [teamList, refreshTeams] = useTeamServers();
  const teams = teamsVisible(teamList);
  const sections = SECTIONS.filter(
    (s) => (updates || s.id !== 'updates') && (teams || s.id !== 'teams'),
  );
  const [picked, setSection] = useState<SettingsSection>(
    initial === 'updates' && !updates ? 'about' : initial,
  );
  // The last such server went while the page was open: back to where it was connected.
  const section = picked === 'teams' && !teams ? 'sync' : picked;
  return (
    <Modal title={t('Einstellungen')} size="wide" onCancel={onClose}>
      <div className="settings">
        <nav className="settings-nav" aria-label={t('Bereiche')}>
          <NavIndicator />
          {sections.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-current={section === id ? 'page' : undefined}
              onClick={() => setSection(id)}
            >
              {t(label)}
            </button>
          ))}
        </nav>
        <div key={section} className="settings-content uwu-page">
          {section === 'appearance' && <Appearance onRestartOnboarding={onRestartOnboarding} />}
          {section === 'terminal' && <TerminalSettings />}
          {section === 'keyboard' && <KeyboardSettings />}
          {section === 'highlight' && <Highlighting />}
          {section === 'vault' && <Vault onChanged={onChanged} />}
          {section === 'assist' && <AssistSettings />}
          {section === 'sync' && <SyncSettings />}
          {section === 'teams' && <TeamSettings servers={teamList} refresh={refreshTeams} />}
          {section === 'data' && <Data onImport={onImport} />}
          {section === 'updates' && updates && (
            <Updates
              update={update}
              onUpdateFound={onUpdateFound}
              onInstallUpdate={onInstallUpdate}
            />
          )}
          {section === 'about' && <About onRunM0={onRunM0} />}
        </div>
      </div>
    </Modal>
  );
}
