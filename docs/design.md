# Design

UwUSSH looks like every UwU app because it is built from the suite's design
package, [@uwusuite/design](https://github.com/MinifyX/UwUSuite-Design): its
tokens, UwU Sans and the font picker, light, dark and high contrast, the
motion rules, the icons (Lucide through `Icon` and `ICONS`), the components
(Button, IconButton, Dialog, Switch, Segmented, SettingRow, Hint, Tag, Card,
TitleBar, Wordmark, …), the macOS menu bar and Nyu. The rules for all of that
live there, in its `docs/` (color, typography, icons, components, window,
macos, motion, nyu, tone), and the way an app moves onto it in its
[docs/migration.md](https://github.com/MinifyX/UwUSuite-Design/blob/main/docs/migration.md).

This page is only about what is special about UwUSSH: the terminal is the one
place that stays a terminal.

## Where things are

- `apps/desktop/src/styles/index.css` imports Tailwind, the package's
  `tailwind.css` and `font-picker.css`, then the app's own sheets into
  Tailwind's `components` layer (a utility class always wins over them):
  `base.css` (form pieces and checkboxes), `shell.css` (body, tabs, toolbar,
  notices, the terminal panes and their overlays), `sidebar.css` (workspaces,
  groups, host rows, badges, the context menu, the password-login tooltip),
  `dialogs.css` (host form, host keys, import, vault, export, tunnels),
  `settings.css` (settings, sync, the command assistant, the setup wizard,
  the update hint) and `files.css` (the file browser).
- Theme, contrast and motion: Settings → Darstellung, through the package's
  `useAppearance()` (`lib/appearance.ts`); `/boot.js` (the package's
  `bootScript()`, a file because the CSP allows no inline script) puts them on
  `<html>` before the first paint. UwUSSH is dark until the person picks
  something.
- The interface font: Settings → Darstellung → Schrift, the package's choices
  and `applyUiFont()`. A stored font that is no longer offered falls back to
  UwU Sans. The terminal's font is its own setting.
- UwUKeygen (`apps/keygen`) uses the desktop's components and sheets; the
  installer (`apps/setup`) is the package's installer look: always light, the
  tile gradient, plum text, the painted Nyu.

## What is UwUSSH's own

- **The terminal** sits on the package's stage (`--uwu-stage`, dark in both
  themes), and xterm.js' background and foreground are the stage colours. The
  16 ANSI colours (`NYU_THEME` in `lib/driver.ts`) are UwUSSH's: a terminal
  that fights the program's own colours is a broken terminal. Overlays over a
  pane (connecting, failed) use `stage-overlay`.
- **Tabs** sit above the terminal, one per session: an icon for the system
  with a state dot (connecting pulses pink, online mint, ended grey), the
  active tab has the pink top inset, and a second tab to the same host gets a
  small number. The tab bar is the app's, built from tokens.
- **The overview** (`Home`) is the fixed first tab, the app's start page:
  quick connect, quiet warnings (vault locked, sync, failed tabs), recent
  hosts and the groups as cards, and on the right what is running. Nyu only
  shows there when there are no hosts yet.
- **The session toolbar** (`SessionToolbar`) names the tab and its state (dot
  plus text) and holds what can be done with it: password, files panel,
  tunnels, Befehl aus Worten and the split menu. Tooltips name the shortcut.
- **Files next to the terminal** (`FilesPanel`): the server side of the file
  browser, on its own connection, resizable from its left edge. A full files
  tab is still in the host's context menu.
- **Split view**: two tabs side by side or one above the other, a view on top
  of the tab list rather than a tab of its own (`lib/split.ts`). The pane in
  front has the pink outline; split tabs carry the muted "Teilen" icon in the tab bar.
- **The command palette** (`Palette`, the package's `CommandPalette`, ⌘K or
  Ctrl+Shift+K): hosts of every workspace (the active one first) with the
  system icon, the login in mono and, when open, a dot plus "offen in Tab 2";
  the open tabs with the overview; the keymap's actions that apply now with
  their keys as `<kbd>`; and for a terminal in front the query as "Befehl aus
  Worten". Enter connects or switches, Ctrl/⌘+Enter opens a new session next
  to the tab in front. The app filters (`filterCommands`, `filter={false}`),
  so the assistant's row is added after the filter and always matches.
- **Reconnect is a banner, never a modal.** A modal over a running terminal is
  a UX bug, not a safety feature.
- **The sidebar** has two workspaces, Privat and Business (renamable), groups
  that fold, and hosts and groups that move by dragging (pointer events, not
  HTML5 drag and drop, which Tauri's file drop swallows on Windows).
- **System icons** (`OsIcon`): a small rounded Nyu sticker per system —
  Ubuntu, Debian, Fedora, Arch, Windows, macOS, MikroTik, Proxmox and more —
  in its brand colour with two little cat ears. Lucide has no system logos and
  the suite uses no company logos as icons; these only evoke the system, so
  they stay in the app.
- **Nyu** is the package's painted Nyu (`<NyuScene>`, `<Nyu pose>`; app pose
  `terminal`). The poses are not in the package: builds load them from `/nyu/`
  (the `nyu-assets` action fetches them from the public Nyu repo, all rights
  reserved); a build without them fails. UwUKeygen's laser pad (`NyuLaserPad`) is UwUSSH's own: the mat,
  the dot and the paw prints, with Nyu's painted poses moving over it, never
  squashed. Its own pose is `laser`.

## macOS

The system draws the title bar; the gear and the app's actions live in the
menu bar (`lib/macMenu.ts`, the package's `setMacMenu` skeleton): Einstellungen
(⌘,), Neue lokale Shell (⌘T), Neuer Host (⌘N), Tab duplizieren (⌘D), Dateien
ein- und ausblenden (⇧⌘F), and a Sitzung menu with Passwort eintippen (⇧⌘P), Befehl aus
Worten (no key unless the user gives it one) and Tunnel, and Befehle (⌘K)
under Darstellung for the command palette.

One difference to the package: ⌘W closes the **tab** in front, as in
Terminal.app, and only with no tab left does it hide the window. "Fenster
schließen" is ⇧⌘W. Hidden, UwUSSH keeps its connections and tunnels and stays
in the Dock; the Dock icon brings the window back. ⌘Q, the Dock and logging out
ask first while connections are open (`uwu-macos`, `onMacQuit`).

## App icons

`brand/` has UwUSSH's and UwUKeygen's sticker icons from UwUSuite-Design
2.9.1 (`brand/app-icons-v2`): the app icon and the taskbar icon, which is also
the symbol in the wordmark. The small cut and the mono symbol come once the
package has them.
`pnpm exec uwu-icons --brand ../../brand --name uwussh` in `apps/desktop` (and
`--name uwukeygen` in `apps/keygen`) regenerates every platform file, the Dock
icon in Apple's grid.

## Security is never playful

The suite's tone rules apply (playful by default, information first, one
kaomoji at most). UwUSSH adds one that is not negotiable: a changed host key, a
failed vault unlock, a request to forward your agent get no kaomoji and no Nyu,
in both tones, and the warning dialog's focus sits on the safe choice. A sad
face next to a possible man-in-the-middle warning destroys exactly what the
warning is for.
