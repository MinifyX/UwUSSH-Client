/**
 * The settings, kept in the page's own storage.
 *
 * Only preferences live here — how things look and behave. Nothing about a
 * host and no secret: those are in the store and the vault, on the Rust side.
 * A setting that Rust needs (the update channel) is handed over on start and
 * on every change.
 */

import {
  ACCENTS,
  isFontChoice,
  type Accent,
  type ContrastSetting,
  type FontChoice,
  type MotionSetting,
  type ThemeSetting,
} from '@uwusuite/design';
import { useSyncExternalStore } from 'react';
import pkg from '../../package.json';
import { t } from './i18n';
import { LAYOUTS } from './keyboardLayouts';
import type { Workspace } from './session';

export type { ContrastSetting, FontChoice, MotionSetting, ThemeSetting };
/** German or English; "system" follows the language Windows prefers. */
export type LanguageSetting = 'system' | 'de' | 'en';
export type CursorStyle = 'block' | 'bar' | 'underline';
/** What opens by itself when UwUSSH starts: nothing, a local shell, or chosen hosts. */
export type StartupSetting = 'nothing' | 'shell' | 'hosts';
/** Beta gets pre-releases (tags like v0.1.0-beta.1) before everyone else. */
export type UpdateChannel = 'stable' | 'beta';

/** The terminal palette's colours a highlight can use. */
export type HighlightColor = 'red' | 'yellow' | 'green' | 'blue' | 'magenta' | 'cyan';

export type HighlightRule = {
  id: string;
  /** A word, or a regular expression when `regex` is set. */
  pattern: string;
  color: HighlightColor;
  regex: boolean;
  caseSensitive: boolean;
};

export type HighlightSettings = {
  enabled: boolean;
  errors: boolean;
  warnings: boolean;
  success: boolean;
  /** IP addresses and URLs. */
  network: boolean;
  custom: HighlightRule[];
};

export type Settings = {
  language: LanguageSetting;
  /** Theme, contrast, motion and accent go onto <html> through @uwusuite/design's useAppearance (lib/appearance.ts). */
  theme: ThemeSetting;
  contrast: ContrastSetting;
  motion: MotionSetting;
  accent: Accent;
  /** The interface font (@uwusuite/design's applyUiFont). The terminal's font is its own. */
  font: FontChoice;
  fontSize: number;
  /** The terminal's font family, as the system names it; empty is the bundled JetBrains Mono. */
  terminalFont: string;
  cursorStyle: CursorStyle;
  cursorBlink: boolean;
  scrollback: number;
  /** Ctrl+V pastes, like in Windows Terminal. Off sends ^V to the remote side. */
  ctrlVPastes: boolean;
  /** Ctrl+C copies while text is selected, and sends ^C otherwise. */
  ctrlCCopies: boolean;
  startup: StartupSetting;
  /** The hosts `startup: 'hosts'` connects to, by id, in this order. */
  startupHosts: string[];
  confirmCloseWithSessions: boolean;
  updateChannel: UpdateChannel;
  highlight: HighlightSettings;
  /** Offer to type the terminal's password when a prompt asks for one. */
  passwordHelper: boolean;
  /** A warning sign next to hosts that log in with a password instead of a key. */
  passwordLoginWarning: boolean;
  /** Private and business hosts apart, like UwUMail's workspaces. */
  workspaces: boolean;
  activeWorkspace: Workspace;
  workspaceNames: Record<Workspace, string>;
  /** Groups folded away in the host list, as `workspace/name`. */
  collapsedGroups: string[];
  /** The host list's width in pixels, and whether it is folded away. Per device, never synced. */
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  /** The files panel next to a terminal, in pixels. Per device, never synced. */
  filesPanelWidth: number;
  /** The keyboard the shortcut settings draw: `auto` asks the system, or a layout's id. */
  keyboardLayout: string;
};

export const FONT_SIZES = [11, 12, 13, 14, 15, 16, 18, 20] as const;
export const FONT_SIZE_MIN = 8;
export const FONT_SIZE_MAX = 32;
export const SIDEBAR_WIDTH = 268;
export const SIDEBAR_MIN = 190;
export const SIDEBAR_MAX = 560;
export const FILES_PANEL_WIDTH = 640;
export const FILES_PANEL_MIN = 480;
export const FILES_PANEL_MAX = 1200;
export const SCROLLBACK_CHOICES = [1_000, 10_000, 50_000] as const;
export const HIGHLIGHT_COLORS: readonly HighlightColor[] = [
  'red',
  'yellow',
  'green',
  'blue',
  'magenta',
  'cyan',
];

export const DEFAULT_SETTINGS: Settings = {
  language: 'system',
  theme: 'dark',
  contrast: 'system',
  motion: 'system',
  accent: 'pink',
  font: 'uwu',
  fontSize: 13,
  terminalFont: '',
  cursorStyle: 'block',
  cursorBlink: true,
  scrollback: 10_000,
  ctrlVPastes: true,
  ctrlCCopies: true,
  startup: 'nothing',
  startupHosts: [],
  confirmCloseWithSessions: true,
  // Someone who installed a beta wants the next beta too.
  updateChannel: pkg.version.includes('-') ? 'beta' : 'stable',
  highlight: {
    enabled: true,
    errors: true,
    warnings: true,
    success: true,
    network: true,
    custom: [],
  },
  passwordHelper: true,
  passwordLoginWarning: true,
  workspaces: true,
  activeWorkspace: 'private',
  workspaceNames: { private: '', business: '' },
  collapsedGroups: [],
  sidebarWidth: SIDEBAR_WIDTH,
  filesPanelWidth: FILES_PANEL_WIDTH,
  sidebarCollapsed: false,
  keyboardLayout: 'auto',
};

const KEY = 'uwussh.settings';

function sanitizeRules(raw: unknown): HighlightRule[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((rule): rule is Record<string, unknown> => typeof rule === 'object' && rule !== null)
    .map((rule) => ({
      id: typeof rule.id === 'string' ? rule.id.slice(0, 40) : String(Math.random()).slice(2),
      pattern: typeof rule.pattern === 'string' ? rule.pattern.slice(0, 200) : '',
      color: HIGHLIGHT_COLORS.includes(rule.color as HighlightColor)
        ? (rule.color as HighlightColor)
        : 'magenta',
      regex: rule.regex === true,
      caseSensitive: rule.caseSensitive === true,
    }))
    .filter((rule) => rule.pattern.length > 0)
    .slice(0, 50);
}

/**
 * A font family as it goes into CSS: letters, digits, spaces and a few signs.
 * Quotes, commas and backslashes are out, so a name can never end the quoted
 * family it is put into.
 */
export function fontName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const name = raw.trim();
  return name.length <= 80 && /^[\p{L}\p{N} ._+&()-]+$/u.test(name) ? name : '';
}

/** Stored values are checked one by one; anything unexpected falls back to its default. */
export function sanitize(raw: unknown): Settings {
  const input = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const oneOf = <T>(value: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  const bool = (value: unknown, fallback: boolean) =>
    typeof value === 'boolean' ? value : fallback;
  const d = DEFAULT_SETTINGS;
  const highlight =
    typeof input.highlight === 'object' && input.highlight !== null
      ? (input.highlight as Record<string, unknown>)
      : {};
  const names =
    typeof input.workspaceNames === 'object' && input.workspaceNames !== null
      ? (input.workspaceNames as Record<string, unknown>)
      : {};
  const name = (value: unknown) => (typeof value === 'string' ? value.slice(0, 24) : '');
  const fontSize =
    typeof input.fontSize === 'number' && Number.isInteger(input.fontSize)
      ? Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, input.fontSize))
      : d.fontSize;
  return {
    language: oneOf(input.language, ['system', 'de', 'en'] as const, d.language),
    theme: oneOf(input.theme, ['system', 'light', 'dark'] as const, d.theme),
    contrast: oneOf(input.contrast, ['system', 'normal', 'high'] as const, d.contrast),
    motion: oneOf(input.motion, ['system', 'on', 'off'] as const, d.motion),
    accent: oneOf(input.accent, ACCENTS, d.accent),
    // A font that is no longer offered falls back to UwU Sans.
    font: isFontChoice(input.font) ? input.font : d.font,
    fontSize,
    terminalFont: fontName(input.terminalFont),
    cursorStyle: oneOf(input.cursorStyle, ['block', 'bar', 'underline'] as const, d.cursorStyle),
    cursorBlink: bool(input.cursorBlink, d.cursorBlink),
    scrollback: oneOf(
      input.scrollback,
      SCROLLBACK_CHOICES,
      d.scrollback as (typeof SCROLLBACK_CHOICES)[number],
    ),
    ctrlVPastes: bool(input.ctrlVPastes, d.ctrlVPastes),
    ctrlCCopies: bool(input.ctrlCCopies, d.ctrlCCopies),
    startup: oneOf(input.startup, ['nothing', 'shell', 'hosts'] as const, d.startup),
    startupHosts: Array.isArray(input.startupHosts)
      ? [
          ...new Set(
            input.startupHosts
              .filter((id): id is string => typeof id === 'string' && id.length <= 64)
              .slice(0, 50),
          ),
        ]
      : [],
    confirmCloseWithSessions: bool(input.confirmCloseWithSessions, d.confirmCloseWithSessions),
    updateChannel: oneOf(input.updateChannel, ['stable', 'beta'] as const, d.updateChannel),
    highlight: {
      enabled: bool(highlight.enabled, d.highlight.enabled),
      errors: bool(highlight.errors, d.highlight.errors),
      warnings: bool(highlight.warnings, d.highlight.warnings),
      success: bool(highlight.success, d.highlight.success),
      network: bool(highlight.network, d.highlight.network),
      custom: sanitizeRules(highlight.custom),
    },
    passwordHelper: bool(input.passwordHelper, d.passwordHelper),
    passwordLoginWarning: bool(input.passwordLoginWarning, d.passwordLoginWarning),
    workspaces: bool(input.workspaces, d.workspaces),
    activeWorkspace: oneOf(
      input.activeWorkspace,
      ['private', 'business'] as const,
      d.activeWorkspace,
    ),
    workspaceNames: { private: name(names.private), business: name(names.business) },
    collapsedGroups: Array.isArray(input.collapsedGroups)
      ? input.collapsedGroups
          .filter((g): g is string => typeof g === 'string')
          .map((g) => g.slice(0, 120))
          .slice(0, 500)
      : [],
    sidebarWidth:
      typeof input.sidebarWidth === 'number' && Number.isFinite(input.sidebarWidth)
        ? Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, input.sidebarWidth)))
        : d.sidebarWidth,
    filesPanelWidth:
      typeof input.filesPanelWidth === 'number' && Number.isFinite(input.filesPanelWidth)
        ? Math.round(Math.min(FILES_PANEL_MAX, Math.max(FILES_PANEL_MIN, input.filesPanelWidth)))
        : d.filesPanelWidth,
    sidebarCollapsed: bool(input.sidebarCollapsed, d.sidebarCollapsed),
    keyboardLayout: LAYOUTS.some((layout) => layout.id === input.keyboardLayout)
      ? (input.keyboardLayout as string)
      : d.keyboardLayout,
  };
}

function load(): Settings {
  try {
    const raw = window.localStorage.getItem(KEY);
    return sanitize(raw ? JSON.parse(raw) : {});
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Whether settings were in storage before this start: someone used the app here. */
const stored = (() => {
  try {
    return window.localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
})();

export function settingsWereStored(): boolean {
  return stored;
}

let current = load();
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  return current;
}

export function updateSettings(patch: Partial<Settings>) {
  current = sanitize({ ...current, ...patch });
  try {
    window.localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Private storage can be unavailable; the change still holds for this run.
  }
  for (const listener of listeners) listener();
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribeSettings, getSettings);
}

/**
 * The setting behind the warning sign next to password logins. Named on its
 * own so the onboarding can switch it without knowing the settings' shape.
 */
export const PASSWORD_LOGIN_WARNING = 'passwordLoginWarning' satisfies keyof Settings;

export function passwordLoginWarningOn(settings: Settings = current): boolean {
  return settings[PASSWORD_LOGIN_WARNING];
}

export function setPasswordLoginWarning(on: boolean) {
  updateSettings({ [PASSWORD_LOGIN_WARNING]: on });
}

/** "Privat" and "Business", or the names the user gave them. */
export function workspaceName(workspace: Workspace, settings: Settings): string {
  const own = settings.workspaceNames[workspace].trim();
  if (own) return own;
  return workspace === 'private' ? t('Privat') : t('Business');
}
