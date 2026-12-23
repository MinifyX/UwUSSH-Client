//! A store that is a team's vault.
//!
//! Teams lived on UwUSync, which is discontinued. A team's store stays on the
//! device as a space of its own, without sync: its vault id is the team's id
//! and its vault key the team key, kept the way a second server's is, sealed
//! by the main vault. `team_state` holds the number of that key (the
//! *epoch*).
//!
//! There is no password behind such a vault. The header a store has to have
//! wraps the key under a random secret that is thrown away at once.

use crate::sync::parse_uuid;
use crate::{Result, Store, StoreError};
use rand::RngCore;
use rusqlite::{params, OptionalExtension, Transaction};
use uuid::Uuid;
use uwussh_proto::EntityKind;
use uwussh_vault::{KdfParams, Sealed, UnlockedVault, VaultHeader};
use zeroize::Zeroizing;

/// Sealed under a team key so that a key can be told from a wrong one.
const CHECK: &[u8] = b"uwussh/team-key/v1";

/// The record id the check value is sealed under.
fn check_id(team: Uuid) -> Uuid {
    Uuid::from_u128(team.as_u128() ^ 0x7577_7573_7368_2d74_6561_6d2d_6b65_7921)
}

/// A team's epoch as the database holds it. SQLite's integers are signed;
/// an epoch above that is none a server gets to by counting.
fn epoch_column(epoch: u64) -> Result<i64> {
    i64::try_from(epoch).map_err(|_| StoreError::Invalid {
        field: "epoch",
        problem: "out of range",
    })
}

/// What a team's store knows about its key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TeamState {
    pub team: Uuid,
    /// The number of the key the store is sealed under.
    pub epoch: u64,
    /// After a change of key by somebody else: once everything was pulled,
    /// what the server does not hold goes back to it.
    pub requeue: bool,
    /// The epoch of a rotation this device began.
    pub pending_epoch: Option<u64>,
    /// This device took a member out and the team has not had a new key
    /// from it since.
    pub rotation_owed: bool,
}

/// The header a team's store carries. Nothing opens it: the secret it wraps
/// the key under is 32 random bytes nobody keeps, which is also why the
/// cheapest derivation there is does not weaken it.
fn header_for(vault: &UnlockedVault) -> Result<VaultHeader> {
    let mut secret = Zeroizing::new([0u8; 32]);
    rand::thread_rng().fill_bytes(secret.as_mut());
    let kdf = KdfParams {
        memory_kib: 8,
        time_cost: 1,
        parallelism: 1,
    };
    Ok(vault.rewrap(secret.as_ref(), None, kdf)?)
}

fn state_row(conn: &rusqlite::Connection) -> Result<Option<TeamState>> {
    let row = conn
        .query_row(
            "SELECT team_id, epoch, requeue, pending_epoch, rotation_owed
               FROM team_state WHERE id = 1",
            [],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, bool>(2)?,
                    row.get::<_, Option<i64>>(3)?,
                    row.get::<_, bool>(4)?,
                ))
            },
        )
        .optional()?;
    row.map(|(team, epoch, requeue, pending, rotation_owed)| {
        Ok(TeamState {
            team: parse_uuid(&team)?,
            epoch: epoch.max(0) as u64,
            requeue,
            pending_epoch: pending.map(|epoch| epoch.max(0) as u64),
            rotation_owed,
        })
    })
    .transpose()
}

fn write_key(tx: &Transaction, vault: &UnlockedVault, epoch: u64, requeue: bool) -> Result<()> {
    let team = vault.vault_id();
    let epoch = epoch_column(epoch)?;
    let check = vault.seal(check_id(team), EntityKind::Secret, CHECK)?;
    tx.execute("DELETE FROM vault", [])?;
    crate::vault::store_header(tx, &header_for(vault)?)?;
    tx.execute(
        "INSERT INTO team_state (id, team_id, epoch, check_nonce, check_blob, requeue)
         VALUES (1, ?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (id) DO UPDATE SET
            team_id = excluded.team_id, epoch = excluded.epoch,
            check_nonce = excluded.check_nonce, check_blob = excluded.check_blob,
            requeue = excluded.requeue,
            pending_epoch = NULL, pending_nonce = NULL, pending_blob = NULL",
        params![team.to_string(), epoch, check.nonce, check.blob, requeue],
    )?;
    // The key this device kept opens the old key's vault.
    tx.execute("DELETE FROM device_unlock", [])?;
    Ok(())
}

impl Store {
    /// What this store knows about its team key; `None` for a store that is
    /// not a team's.
    pub fn team_state(&self) -> Result<Option<TeamState>> {
        state_row(&self.conn.lock())
    }

    /// Make a new, empty store the vault of a team, open under `key`.
    pub fn team_begin(&self, team: Uuid, epoch: u64, key: Zeroizing<[u8; 32]>) -> Result<()> {
        let vault = UnlockedVault::from_key(team, key);
        let mut conn = self.conn.lock();
        let mut guard = self.vault.lock();
        let tx = conn.transaction()?;
        let has_vault: i64 = tx.query_row("SELECT count(*) FROM vault", [], |row| row.get(0))?;
        if has_vault > 0 {
            return Err(StoreError::VaultExists);
        }
        tx.execute(
            "UPDATE meta SET vault_id = ?1 WHERE id = 1",
            [team.to_string()],
        )?;
        write_key(&tx, &vault, epoch, false)?;
        tx.commit()?;
        *guard = Some(vault);
        Ok(())
    }

    /// Open a team's store with the key the server handed out for `epoch`.
    /// `Ok(false)` when that is not the key this store is sealed under.
    pub fn team_unlock(&self, epoch: u64, key: Zeroizing<[u8; 32]>) -> Result<bool> {
        let conn = self.conn.lock();
        let Some(state) = state_row(&conn)? else {
            return Ok(false);
        };
        if state.epoch != epoch {
            return Ok(false);
        }
        let check: Sealed = conn.query_row(
            "SELECT check_nonce, check_blob FROM team_state WHERE id = 1",
            [],
            |row| {
                Ok(Sealed {
                    nonce: row.get(0)?,
                    blob: row.get(1)?,
                })
            },
        )?;
        let vault = UnlockedVault::from_key(state.team, key);
        let fits = vault
            .open(check_id(state.team), EntityKind::Secret, &check)
            .is_ok_and(|plain| plain.as_slice() == CHECK);
        if fits {
            drop(conn);
            *self.vault.lock() = Some(vault);
        }
        Ok(fits)
    }

    /// The team key this store is open under, to wrap it for a member.
    pub fn team_key(&self) -> Result<Zeroizing<[u8; 32]>> {
        let guard = self.vault.lock();
        Ok(guard.as_ref().ok_or(StoreError::VaultLocked)?.export_key())
    }

    /// Whether `key` is the key this store is open under.
    pub fn team_key_is(&self, key: &[u8; 32]) -> Result<bool> {
        let current = self.team_key()?;
        // Not a secret-dependent branch worth hiding: both are ours.
        Ok(current.as_ref() == key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::VaultStatus;

    fn key(byte: u8) -> Zeroizing<[u8; 32]> {
        Zeroizing::new([byte; 32])
    }

    fn team() -> Uuid {
        Uuid::from_u128(0x7ea0)
    }

    fn begun() -> Store {
        let store = Store::open_in_memory().unwrap();
        store.team_begin(team(), 1, key(1)).unwrap();
        store
    }

    #[test]
    fn a_team_store_is_the_teams_vault() {
        let store = begun();
        assert_eq!(store.vault_status().unwrap(), VaultStatus::Unlocked);
        let state = store.team_state().unwrap().unwrap();
        assert_eq!((state.team, state.epoch), (team(), 1));
        assert!(!state.requeue && state.pending_epoch.is_none());
        assert_eq!(store.vault_header().unwrap().unwrap().vault_id, team());
        assert!(store.team_begin(team(), 1, key(1)).is_err());
        assert!(Store::open_in_memory()
            .unwrap()
            .team_state()
            .unwrap()
            .is_none());
    }

    #[test]
    fn only_the_right_key_of_the_right_epoch_opens_it() {
        let store = begun();
        store.lock_vault();
        assert_eq!(store.vault_status().unwrap(), VaultStatus::Locked);
        assert!(!store.team_unlock(1, key(2)).unwrap());
        assert!(!store.team_unlock(2, key(1)).unwrap());
        assert_eq!(store.vault_status().unwrap(), VaultStatus::Locked);
        assert!(store.team_unlock(1, key(1)).unwrap());
        assert_eq!(store.vault_status().unwrap(), VaultStatus::Unlocked);
    }

    #[test]
    fn an_epoch_the_database_cannot_hold_is_refused() {
        let store = Store::open_in_memory().unwrap();
        assert!(store
            .team_begin(team(), i64::MAX as u64 + 1, key(1))
            .is_err());
        assert!(begun().team_key_is(&[1; 32]).unwrap());
    }
}
