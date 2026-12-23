//! Settings → Sync: the thread that keeps this device in step through
//! UwULock (see [`crate::lock`], which adds signing in, the realtime channel
//! and the move away from UwUSync), and what the page shows.
//!
//! UwUSync is discontinued. A device that still has a pairing with it does
//! not sync any more; the page says so and offers the move to UwULock, or to
//! stop syncing. What it kept of the pairing is read only for that, and for
//! the account key its vault may need to open.
//!
//! The worker is a plain thread, because the transport is blocking and must
//! not share a thread with the terminals' runtime. It wakes every few seconds,
//! pushes when something is waiting, pulls once a minute, and at once when the
//! page asks. It never runs while the vault is locked: a pass needs the key to
//! seal and to open, and the lock is not the sync's to lift.
//!
//! With two servers there is all of this twice: each server's store has its
//! own [`Sync`], its own worker and its own listener, kept in [`Syncs`]. A
//! command says which one it means (`space`, see [`target`]); none means the
//! main one.

use crate::{err, AppState, CommandResult};
use parking_lot::{Condvar, Mutex};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use uwussh_store::{Spaces, Store, StoreError, VaultStatus, Withheld, NEW_SPACE};
use uwussh_sync::lock::{Lock, LockError};
use uwussh_sync::{SyncError, SyncReport, TransportError};
use zeroize::Zeroizing;

/// How often the worker looks whether something waits to be pushed.
const TICK: Duration = Duration::from_secs(5);
/// How often it pulls when nothing happens here.
const PULL_EVERY: Duration = Duration::from_secs(60);
/// After a failed pass, how long before the next try.
const BACKOFF: Duration = Duration::from_secs(30);
/// While UwULock has app sync switched off, how long before it looks again —
/// quietly, since nothing is wrong here.
const SWITCHED_OFF_WAIT: Duration = Duration::from_secs(5 * 60);
/// With UwULock's realtime channel open, how much longer a pull waits: the
/// channel says when something changed, and this only covers a message that
/// got lost.
const QUIET_PULL: Duration = Duration::from_secs(14 * 60);

/// What the page is told when something went wrong. `kind` is what it acts
/// on; `message` is for showing.
#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub(crate) enum SyncFailure {
    /// The vault has to be opened first.
    VaultLocked,
    /// The master password (or the recovery code with it) is wrong.
    PasswordWrong,
    /// The server couldn't be reached.
    Unreachable {
        message: String,
    },
    /// The server said no, and why.
    Refused {
        message: String,
    },
    Error {
        message: String,
    },
    /// UwULock: the session ended, and only the master password brings it
    /// back.
    SignIn,
    /// UwULock: the server has app sync switched off. The session stays;
    /// syncing waits until an admin switches it on again.
    SwitchedOff,
    /// UwULock refused the email, the master password or the code, in its
    /// own words.
    LoginRefused {
        message: String,
    },
    /// UwULock: the account's key for UwU apps no longer opens (an official
    /// client replaced the key pair). Starting over is the web vault's.
    KeysLost,
    /// UwULock: the account never finished registration.
    NoKeyPair,
    /// UwULock asks for a cheaper key derivation than this account's last
    /// sign-in used. Nothing was sent.
    WeakerKdf {
        message: String,
    },
    /// UwULock lists a space this device left for a newer one, as a server
    /// rolling a rekey back would. Nothing was taken.
    SpaceLeft,
}

impl SyncFailure {
    pub(crate) fn error(message: impl std::fmt::Display) -> Self {
        Self::Error {
            message: message.to_string(),
        }
    }
}

impl From<StoreError> for SyncFailure {
    fn from(error: StoreError) -> Self {
        match error {
            StoreError::VaultLocked => Self::VaultLocked,
            StoreError::Vault(_) => Self::PasswordWrong,
            other => Self::error(other),
        }
    }
}

impl From<TransportError> for SyncFailure {
    fn from(error: TransportError) -> Self {
        match error {
            TransportError::Unreachable(message) => Self::Unreachable { message },
            TransportError::Refused(message) => Self::Refused { message },
            TransportError::SignIn(_) => Self::SignIn,
            TransportError::SwitchedOff => Self::SwitchedOff,
        }
    }
}

impl From<LockError> for SyncFailure {
    fn from(error: LockError) -> Self {
        match error {
            LockError::Transport(error) => error.into(),
            LockError::WrongPassword(message) => Self::LoginRefused { message },
            LockError::KeysLost => Self::KeysLost,
            LockError::NoKeyPair => Self::NoKeyPair,
            LockError::Store(error) => error.into(),
            LockError::Crypto(message) => Self::Error { message },
            LockError::WeakerKdf(message) => Self::WeakerKdf { message },
            LockError::SpaceLeft(_) => Self::SpaceLeft,
        }
    }
}

impl From<SyncError> for SyncFailure {
    fn from(error: SyncError) -> Self {
        match error {
            SyncError::VaultLocked => Self::VaultLocked,
            SyncError::Transport(error) => error.into(),
            other => Self::error(other),
        }
    }
}

pub(crate) type SyncResult<T> = Result<T, SyncFailure>;

/// What the last pass did, for the status line.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LastPass {
    at_ms: u64,
    report: Option<SyncReport>,
    /// Why it failed, in the server's or the network's words.
    error: Option<String>,
}

/// One server's worker's side, shared with the commands.
#[derive(Default)]
pub(crate) struct Sync {
    /// The server was removed from this device: no pass runs any more, and
    /// its threads end.
    pub(crate) gone: AtomicBool,
    /// The server is being removed: its threads let go of its store and
    /// wait for how that comes out.
    pub(crate) held: AtomicBool,
    /// UwULock, signed in, kept between passes. Kept on failures other than
    /// a session that ended: its refresh token must not be used twice.
    pub(crate) lock: Mutex<Option<Arc<Lock>>>,
    /// The realtime channel to UwULock is open.
    pub(crate) live: AtomicBool,
    /// UwULock refused the realtime channel; polling until the next sign-in.
    pub(crate) live_refused: AtomicBool,
    /// UwULock has app sync switched off: the last pass was told so.
    pub(crate) switched_off: AtomicBool,
    pub(crate) last: Mutex<Option<LastPass>>,
    pub(crate) running: AtomicBool,
    /// The last pass found the server keeping records back, and the window
    /// has been told.
    alarmed: AtomicBool,
    /// The page asked for a pass now.
    wake: Mutex<bool>,
    woken: Condvar,
}

impl Sync {
    pub(crate) fn poke(&self) {
        *self.wake.lock() = true;
        self.woken.notify_one();
    }
}

/// Every server's [`Sync`], and the second server while it is being set up.
#[derive(Default)]
pub(crate) struct Syncs {
    of: Mutex<HashMap<String, Arc<Sync>>>,
    /// A store that is no space yet: made when the second server's form
    /// first needs one, registered when the server is connected, thrown away
    /// when the person gives up.
    pending: Mutex<Option<Pending>>,
    /// The spaces whose threads run.
    started: Mutex<HashSet<String>>,
}

struct Pending {
    id: String,
    store: Arc<Store>,
    sync: Arc<Sync>,
}

impl Syncs {
    /// A server's side, made when first asked for.
    pub(crate) fn of(&self, id: &str) -> Arc<Sync> {
        Arc::clone(self.of.lock().entry(id.to_string()).or_default())
    }

    /// A pass now on every server: something changed here.
    pub(crate) fn poke(&self) {
        for sync in self.of.lock().values() {
            sync.poke();
        }
    }

    fn forget(&self, id: &str) {
        self.of.lock().remove(id);
        self.started.lock().remove(id);
    }

    pub(crate) fn setting_up(&self) -> bool {
        self.pending.lock().is_some()
    }
}

/// The server a command means.
pub(crate) struct Target {
    pub(crate) id: String,
    pub(crate) store: Arc<Store>,
    pub(crate) sync: Arc<Sync>,
    /// The main server: its password opens the app.
    pub(crate) main: bool,
    /// The second server being set up, not a space yet.
    pub(crate) new: bool,
}

fn open(store: &Store) -> bool {
    matches!(store.vault_status(), Ok(VaultStatus::Unlocked))
}

/// Syncing with a server at all, signed in or not.
pub(crate) fn connected(store: &Store) -> bool {
    store.lock_state().map(|s| s.active).unwrap_or(false)
}

/// Whether a second server may be set up: the first is connected and open,
/// and there is no second yet.
pub(crate) fn can_add(spaces: &Spaces) -> bool {
    let main = spaces.main();
    spaces.servers().len() == 1 && spaces.has_room() && connected(&main) && open(&main)
}

/// Which server `space` means: none is the main one, `new` the second one
/// being set up — begun here with `begin`, when it is not yet.
pub(crate) fn target(app: &AppHandle, space: Option<&str>, begin: bool) -> SyncResult<Target> {
    let state = app.state::<AppState>();
    let syncs = app.state::<Syncs>();
    let id = match space {
        None => state.spaces.main_id(),
        Some(NEW_SPACE) => {
            let mut pending = syncs.pending.lock();
            if pending.is_none() {
                if !begin {
                    return Err(SyncFailure::error("no second server is being set up"));
                }
                if !can_add(&state.spaces) {
                    return Err(SyncFailure::error(
                        "a second server needs the first one connected and its vault open",
                    ));
                }
                let (id, store) = state.spaces.prepare()?;
                *pending = Some(Pending {
                    id,
                    store,
                    sync: Arc::default(),
                });
            }
            let pending = pending.as_ref().expect("just made");
            return Ok(Target {
                id: pending.id.clone(),
                store: Arc::clone(&pending.store),
                sync: Arc::clone(&pending.sync),
                main: false,
                new: true,
            });
        }
        Some(id) => id.to_string(),
    };
    let space = state
        .spaces
        .get(&id)
        // A team is no server: it has no connection, password or devices of
        // its own.
        .filter(|space| space.kind == uwussh_store::SpaceKind::Server)
        .ok_or_else(|| SyncFailure::error("this server is not connected on this device"))?;
    Ok(Target {
        sync: syncs.of(&id),
        id,
        store: space.store,
        main: space.main,
        new: false,
    })
}

/// Two servers that are one account would list every host twice.
fn same_account(a: &Store, b: &Store) -> bool {
    let space = |store: &Store| store.lock_state().ok().and_then(|s| s.space_id);
    space(a).is_some_and(|id| space(b) == Some(id))
}

/// The second server is connected: its store becomes a space, its key is
/// chained to the main vault's, and its threads start.
fn adopt_new(app: &AppHandle) -> SyncResult<()> {
    let state = app.state::<AppState>();
    let syncs = app.state::<Syncs>();
    let Some(pending) = syncs.pending.lock().take() else {
        return Err(SyncFailure::error("no second server is being set up"));
    };
    let Pending { id, store, sync } = pending;
    let refused = if state
        .spaces
        .all()
        .iter()
        .any(|space| same_account(&space.store, &store))
    {
        Some(SyncFailure::error(
            "this account is already connected on this device",
        ))
    } else {
        state
            .spaces
            .register(&id, Arc::clone(&store))
            .err()
            .map(SyncFailure::from)
    };
    if let Some(failure) = refused {
        throw_away(&state.spaces, Pending { id, store, sync });
        return Err(failure);
    }
    drop(store);
    syncs.of.lock().insert(id.clone(), sync);
    start_space(app, &id);
    crate::spaces::changed(app);
    Ok(())
}

fn throw_away(spaces: &Spaces, pending: Pending) {
    let Pending { id, store, sync } = pending;
    sync.gone.store(true, Ordering::SeqCst);
    // The connections hold the store; the file goes when nobody does.
    *sync.lock.lock() = None;
    drop(sync);
    drop(store);
    spaces.discard(&id);
}

/// Give up on the second server being set up. Nothing when none is.
pub(crate) fn discard_new(app: &AppHandle) {
    let state = app.state::<AppState>();
    let pending = app.state::<Syncs>().pending.lock().take();
    if let Some(pending) = pending {
        throw_away(&state.spaces, pending);
    }
}

/// A server left this device: its side stops, and nothing holds its store.
pub(crate) fn retire(app: &AppHandle, id: &str, sync: &Sync) {
    sync.gone.store(true, Ordering::SeqCst);
    *sync.lock.lock() = None;
    *sync.last.lock() = None;
    app.state::<Syncs>().forget(id);
    sync.poke();
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// One pass, with the outcome written down and told to the page.
pub(crate) fn pass(app: &AppHandle, store: &Arc<Store>, sync: &Sync) -> SyncResult<SyncReport> {
    if sync.running.swap(true, Ordering::SeqCst) {
        return Err(SyncFailure::error("a pass is already running"));
    }
    if sync.gone.load(Ordering::SeqCst) {
        // What moved to the other server was deleted here on this device
        // only; a pass would delete it for this server's other devices.
        sync.running.store(false, Ordering::SeqCst);
        return Err(SyncFailure::error(
            "this server was removed from this device",
        ));
    }
    if sync.held.load(Ordering::SeqCst) {
        // The same while it is being removed, however the pass was asked for.
        sync.running.store(false, Ordering::SeqCst);
        return Err(SyncFailure::error(
            "this server is being removed from this device",
        ));
    }
    let outcome = crate::lock::connection(store, sync)
        .and_then(|lock| uwussh_sync::sync_once(store, lock.as_ref()).map_err(SyncFailure::from));
    sync.running.store(false, Ordering::SeqCst);
    if matches!(outcome, Err(SyncFailure::SignIn)) {
        crate::lock::session_ended(store, sync);
    }
    let off = matches!(outcome, Err(SyncFailure::SwitchedOff));
    let was_off = sync.switched_off.swap(off, Ordering::SeqCst);
    if was_off && outcome.is_ok() {
        // On again: the realtime channel it refused meanwhile is worth a try.
        sync.live_refused.store(false, Ordering::SeqCst);
    }

    let last = match &outcome {
        // No failure to show: the status says it is switched off.
        Err(SyncFailure::SwitchedOff) => LastPass {
            at_ms: now_ms(),
            report: None,
            error: None,
        },
        Ok(report) => LastPass {
            at_ms: now_ms(),
            report: Some(*report),
            error: None,
        },
        // The connection stays: its tokens are only the server's to end.
        Err(failure) => {
            LastPass {
                at_ms: now_ms(),
                report: None,
                error: Some(describe(failure)),
            }
        }
    };
    *sync.last.lock() = Some(last);
    if let Ok(report) = &outcome {
        if report.apply.applied > 0 {
            // Another device changed something: the host list loads again.
            let _ = app.emit("sync:changed", report.apply.applied);
        }
        // Not just a line on the settings page: the window hears of it once,
        // when it begins, whatever it is showing.
        let withheld = report.withheld.any();
        if withheld && !sync.alarmed.swap(true, Ordering::SeqCst) {
            let _ = app.emit("sync:withheld", report.withheld);
        } else if !withheld {
            sync.alarmed.store(false, Ordering::SeqCst);
        }
    }
    let _ = app.emit("sync:status", ());
    outcome
}

pub(crate) fn describe(failure: &SyncFailure) -> String {
    match failure {
        SyncFailure::VaultLocked => "the vault is locked".into(),
        SyncFailure::PasswordWrong => "wrong password".into(),
        SyncFailure::SignIn => "sign in again".into(),
        SyncFailure::SwitchedOff => "this UwULock server has app sync switched off".into(),
        SyncFailure::KeysLost => "the account's key for UwU apps is lost".into(),
        SyncFailure::NoKeyPair => "the account has no key pair".into(),
        SyncFailure::WeakerKdf { message } => format!("refused: {message}"),
        SyncFailure::SpaceLeft => "the server lists a space this device left".into(),
        SyncFailure::Unreachable { message }
        | SyncFailure::Refused { message }
        | SyncFailure::LoginRefused { message }
        | SyncFailure::Error { message } => message.clone(),
    }
}

/// Starts every server's worker, and the thread that listens to UwULock.
pub(crate) fn start(app: &AppHandle) {
    app.manage(Syncs::default());
    for space in app.state::<AppState>().spaces.servers() {
        start_space(app, &space.id);
    }
}

/// The worker and the listener of one server. They live as long as the
/// server is on this device.
pub(crate) fn start_space(app: &AppHandle, id: &str) {
    if !app.state::<Syncs>().started.lock().insert(id.to_string()) {
        return;
    }
    // A removal that stopped half way, in this run or an earlier one, keeps
    // the server from syncing until it is asked again and gets through.
    if app.state::<AppState>().spaces.is_leaving(id) {
        app.state::<Syncs>()
            .of(id)
            .held
            .store(true, Ordering::SeqCst);
    }
    let (worker_app, worker_id) = (app.clone(), id.to_string());
    std::thread::Builder::new()
        .name("uwussh-sync".into())
        .spawn(move || worker(worker_app, worker_id))
        .expect("the sync thread starts");
    crate::lock::start_live(app, id);
}

fn worker(app: AppHandle, id: String) {
    let state = app.state::<AppState>();
    let sync = app.state::<Syncs>().of(&id);
    // A first pass shortly after start, so a device that was off for a week
    // catches up without waiting a minute.
    let mut next_pull = Instant::now() + Duration::from_secs(3);
    let mut not_before = Instant::now();
    loop {
        let asked = {
            let mut wake = sync.wake.lock();
            if !*wake {
                sync.woken.wait_for(&mut wake, TICK);
            }
            std::mem::take(&mut *wake)
        };
        // Looked up every time and held for one round only: a server that
        // was removed leaves nothing behind that keeps its file open.
        if sync.gone.load(Ordering::SeqCst) {
            return;
        }
        if sync.held.load(Ordering::SeqCst) {
            continue;
        }
        let Some(space) = state.spaces.get(&id) else {
            return;
        };
        let store = space.store;
        let on_lock = store
            .lock_state()
            .map(|s| s.active && s.signed_in)
            .unwrap_or(false);
        let unlocked = matches!(store.vault_status(), Ok(VaultStatus::Unlocked));
        drop_teams(&app, &id, &store);
        if !on_lock || !unlocked {
            continue;
        }
        let now = Instant::now();
        let waiting = store.pending_count().unwrap_or(0) > 0;
        // With UwULock's realtime channel open, a change elsewhere says so
        // itself; the minute's pull is only for when it is not.
        let listening = sync.live.load(Ordering::SeqCst);
        let pull_due = now >= next_pull && !(listening && now < next_pull + QUIET_PULL);
        let due = asked || pull_due || (waiting && now >= not_before);
        if !due {
            continue;
        }
        match pass(&app, &store, &sync) {
            Ok(_) => {
                next_pull = Instant::now() + PULL_EVERY;
                not_before = Instant::now();
            }
            Err(SyncFailure::SwitchedOff) => {
                tracing::info!("UwULock has app sync switched off; looking again later");
                next_pull = Instant::now() + SWITCHED_OFF_WAIT;
                not_before = Instant::now() + SWITCHED_OFF_WAIT;
            }
            Err(failure) => {
                tracing::info!(error = %describe(&failure), "sync pass failed");
                next_pull = Instant::now() + BACKOFF;
                not_before = Instant::now() + BACKOFF;
            }
        }
    }
}

/// Teams lived on UwUSync only. Once a server no longer pairs with it —
/// moved to UwULock, or left — what they held leaves this device. Only when
/// that is known for certain, never on a database error.
fn drop_teams(app: &AppHandle, id: &str, store: &Store) {
    if !matches!(store.sync_state(), Ok(state) if !state.paired()) {
        return;
    }
    let state = app.state::<AppState>();
    let teams = state.spaces.teams_of(id);
    if teams.is_empty() {
        return;
    }
    for team in teams {
        if let Err(error) = state.spaces.remove_team(&team.id) {
            tracing::warn!(%error, "a team's space could not be removed");
        }
    }
    crate::spaces::changed(app);
    let _ = app.emit("sync:changed", 1usize);
}

/// Run blocking sync work for one server on a worker thread, so the window
/// keeps drawing — key derivation takes a moment, and the network takes
/// longer.
pub(crate) async fn blocking<T: Send + 'static>(
    app: &AppHandle,
    space: Option<String>,
    work: impl FnOnce(&AppHandle, &Arc<Store>, &Sync) -> SyncResult<T> + Send + 'static,
) -> SyncResult<T> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let target = target(&app, space.as_deref(), false)?;
        work(&app, &target.store, &target.sync as &Sync)
    })
    .await
    .map_err(SyncFailure::error)?
}

/// How a step of connecting a server came out.
pub(crate) enum Step<T> {
    /// The server is connected.
    Done(T),
    /// The person is asked something and comes back: nothing is settled.
    More(T),
}

/// A step of connecting a server — the main one, or the second one being set
/// up, whose store is made here when there is none yet.
///
/// When the second server is connected, it becomes a space. When a flow of
/// one step fails, its store is thrown away; one of several steps (a code by
/// mail, then the code) keeps it until the person gives up
/// ([`discard_new`]). Either way a vault key may have changed, so the keys
/// kept under the main vault's are sealed again.
pub(crate) async fn setting_up<T: Send + 'static>(
    app: &AppHandle,
    space: Option<String>,
    one_step: bool,
    work: impl FnOnce(&AppHandle, &Target) -> SyncResult<Step<T>> + Send + 'static,
) -> SyncResult<T> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let target = target(&app, space.as_deref(), true)?;
        let new = target.new;
        let outcome = work(&app, &target);
        // Nothing of ours holds the store while it is registered or deleted.
        drop(target);
        match outcome {
            Ok(Step::Done(value)) => {
                if new {
                    adopt_new(&app)?;
                } else {
                    crate::spaces::rechain(&app);
                }
                Ok(value)
            }
            Ok(Step::More(value)) => Ok(value),
            Err(failure) => {
                if new && one_step {
                    discard_new(&app);
                }
                if !new {
                    // A step that failed late may have changed the key
                    // before it did.
                    crate::spaces::rechain(&app);
                }
                Err(failure)
            }
        }
    })
    .await
    .map_err(SyncFailure::error)?
}

// ── What the page shows ────────────────────────────────────────────────────

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SyncStatus {
    /// Still paired with UwUSync, which is discontinued: the page offers the
    /// move to UwULock.
    paired: bool,
    /// The UwUSync server, to name it.
    server_url: Option<String>,
    last_sync_ms: Option<u64>,
    last: Option<LastPass>,
    /// Changes on this device the server hasn't taken yet.
    pending: usize,
    running: bool,
    vault: VaultStatus,
    /// What the last complete check found the server keeping back — kept
    /// across restarts, so it shows before the first pass has run.
    withheld: Withheld,
    /// `none`, `uwusync` or `uwulock`.
    backend: &'static str,
    lock: crate::lock::LockStatus,
}

impl SyncStatus {
    pub(crate) fn of(store: &Store, sync: &Sync) -> uwussh_store::Result<Self> {
        let s = store.sync_state()?;
        let lock = store.lock_state()?;
        let backend = if lock.active {
            "uwulock"
        } else if s.paired() {
            "uwusync"
        } else {
            "none"
        };
        Ok(SyncStatus {
            paired: s.paired(),
            server_url: s.server_url,
            last_sync_ms: s.last_sync_ms,
            last: sync.last.lock().clone(),
            pending: store.pending_count().unwrap_or(0),
            running: sync.running.load(Ordering::SeqCst),
            vault: store.vault_status()?,
            withheld: store.withheld().unwrap_or_default(),
            backend,
            lock: crate::lock::LockStatus::of(lock, sync),
        })
    }

    /// A server nothing is known of yet: the second one, before its form
    /// was sent for the first time.
    pub(crate) fn blank() -> Self {
        let nothing = Sync::default();
        SyncStatus {
            paired: false,
            server_url: None,
            last_sync_ms: None,
            last: None,
            pending: 0,
            running: false,
            vault: VaultStatus::Absent,
            withheld: Withheld::default(),
            backend: "none",
            lock: crate::lock::LockStatus::of(Default::default(), &nothing),
        }
    }
}

#[tauri::command]
pub(crate) fn sync_status(app: AppHandle, space: Option<String>) -> CommandResult<SyncStatus> {
    if space.as_deref() == Some(NEW_SPACE) && !app.state::<Syncs>().setting_up() {
        return Ok(SyncStatus::blank());
    }
    let target = target(&app, space.as_deref(), false).map_err(|failure| describe(&failure))?;
    SyncStatus::of(&target.store, &target.sync).map_err(err)
}

/// Whether the vault should be remembered on this device after pairing: only
/// if it was before. A remembered vault opens for anything running as this
/// user, so that is a choice the person makes where they can see it — the
/// vault dialog's checkbox, the next time it asks — never one pairing makes
/// for them.
pub(crate) fn wants_remembered(store: &Store) -> bool {
    store.vault_is_remembered().unwrap_or(false)
}

/// Keep a remembered vault remembered: a vault key that changed (joining
/// another account's vault) needs sealing again.
///
/// The main vault only. What a second server's store keeps is its key under
/// the main vault's, never under the operating system's: that is sealed
/// again when the step is done (see [`setting_up`]).
pub(crate) fn keep_remembered(target: &Target, was_remembered: bool) {
    if was_remembered && target.main {
        if let Err(error) = target.store.remember_vault(crate::device::protect) {
            tracing::warn!(%error, "could not remember the vault again");
        }
    }
}

/// A pass now, instead of at the next tick: on one server, or on every one
/// when none is named.
#[tauri::command]
pub(crate) fn sync_now(syncs: State<'_, Syncs>, space: Option<String>) {
    match space {
        None => syncs.poke(),
        Some(id) => {
            if let Some(sync) = syncs.of.lock().get(&id) {
                sync.poke();
            }
        }
    }
}

/// A pass now, waited for: a `uwussh://` link to a host this device doesn't
/// know yet looks again after it. False when there is nothing to sync with.
///
/// Without a server named, the other one is asked too — the host may be on
/// either — but only the main one's trouble is this command's.
#[tauri::command]
pub(crate) async fn sync_pass_now(app: AppHandle, space: Option<String>) -> SyncResult<bool> {
    let everywhere = space.is_none();
    let handle = app.clone();
    let passed = blocking(&app, space, pass_now).await?;
    if !everywhere {
        return Ok(passed);
    }
    let others = tauri::async_runtime::spawn_blocking(move || {
        let state = handle.state::<AppState>();
        let syncs = handle.state::<Syncs>();
        let mut passed = false;
        for space in state
            .spaces
            .servers()
            .into_iter()
            .filter(|space| !space.main)
        {
            passed |= pass_now(&handle, &space.store, &syncs.of(&space.id)).unwrap_or(false);
        }
        passed
    })
    .await
    .unwrap_or(false);
    Ok(passed || others)
}

fn pass_now(app: &AppHandle, store: &Arc<Store>, sync: &Sync) -> SyncResult<bool> {
    let lock = store.lock_state()?;
    if !(lock.active && lock.signed_in) {
        return Ok(false);
    }
    // A pass already under way may have started before the record
    // arrived: wait for it, then run one of our own.
    let wait_for_running = || {
        let deadline = Instant::now() + Duration::from_secs(60);
        while sync.running.load(Ordering::SeqCst) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
    };
    wait_for_running();
    match pass(app, store, sync) {
        Ok(_) => Ok(true),
        // The worker started one in between; that one is as fresh.
        Err(_) if sync.running.load(Ordering::SeqCst) => {
            wait_for_running();
            Ok(true)
        }
        Err(failure) => Err(failure),
    }
}

/// Stop syncing through UwUSync on this device, without moving to UwULock.
/// The hosts stay; the vault is wrapped again without the account key, so
/// the master password alone opens it once more.
#[tauri::command]
pub(crate) async fn sync_disconnect(
    app: AppHandle,
    password: String,
    space: Option<String>,
) -> SyncResult<()> {
    let password = Zeroizing::new(password);
    blocking(&app, space, move |app, store, sync| {
        let state = store.sync_state()?;
        if !state.paired() {
            return Ok(());
        }
        // The password first, against the vault as it is: wrong means nothing
        // changes.
        let header = store
            .vault_header()?
            .ok_or_else(|| SyncFailure::error("there is no vault"))?;
        let account_key = kept_account_key(store);
        let unlocked = header
            .unlock_with(password.as_bytes(), account_key.as_ref())
            .map_err(|_| SyncFailure::PasswordWrong)?;
        drop(unlocked);
        if store.vault_status()? != VaultStatus::Unlocked {
            store.unlock_vault_with(password.as_bytes(), account_key.as_ref())?;
        }
        store.rewrap_vault(password.as_bytes(), None)?;
        store.forget_enrolment()?;
        *sync.last.lock() = None;
        let _ = app.emit("sync:status", ());
        // A second server's vault was opened with its own password, perhaps;
        // and the server's name is gone from the list.
        crate::spaces::rechain(app);
        Ok(())
    })
    .await
}

/// The account key this device kept, for unlocking a vault that needs one.
/// `None` when it isn't paired, or what it kept no longer opens.
pub(crate) fn kept_account_key(store: &Store) -> Option<uwussh_vault::AccountKey> {
    store
        .enrolment_keys(crate::device::unprotect_sync)
        .ok()
        .flatten()
        .and_then(|keys| keys.account_key)
}
