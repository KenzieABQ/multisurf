//! Offline profiles.
//!
//! An offline profile is just a username plus the UUID vanilla servers in
//! `online-mode=false` derive for it: Java's `UUID.nameUUIDFromBytes`, i.e. a
//! version-3 UUID over the MD5 of `"OfflinePlayer:<username>"`. Using the same
//! derivation means the player keeps the same inventory/permissions on an offline
//! server across launchers.

use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::error::{to_hex, Error, Result};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub username: String,
    /// Hyphenated form, e.g. `b50ad385-829d-3141-a216-7e7d7539ba7f`.
    pub uuid: String,
    pub created_at: u64,
}

impl Profile {
    /// Undashed form, which is what the vanilla launcher passes as `--uuid`.
    pub fn uuid_simple(&self) -> String {
        self.uuid.replace('-', "")
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProfileStore {
    pub profiles: Vec<Profile>,
    pub active_id: Option<String>,
}

/// Version-3 (MD5, name-based) UUID of `OfflinePlayer:<username>`, identical to
/// `java.util.UUID.nameUUIDFromBytes(("OfflinePlayer:" + name).getBytes(UTF_8))`.
pub fn offline_uuid(username: &str) -> String {
    let mut b = md5::compute(format!("OfflinePlayer:{username}").as_bytes()).0;
    b[6] = (b[6] & 0x0f) | 0x30; // version 3
    b[8] = (b[8] & 0x3f) | 0x80; // IETF variant
    let h = to_hex(&b);
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32])
}

/// Vanilla rules: 3–16 characters of `[A-Za-z0-9_]`. Anything else gets kicked by
/// most servers, so reject it up front.
pub fn validate_username(name: &str) -> Result<()> {
    let len = name.chars().count();
    if !(3..=16).contains(&len) {
        return Err(Error::msg("Username must be 3–16 characters long"));
    }
    if !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err(Error::msg("Username may only contain letters, digits and _"));
    }
    Ok(())
}

impl ProfileStore {
    pub fn create(&mut self, username: &str) -> Result<Profile> {
        let username = username.trim();
        validate_username(username)?;
        if self
            .profiles
            .iter()
            .any(|p| p.username.eq_ignore_ascii_case(username))
        {
            return Err(Error::msg(format!("A profile named \"{username}\" already exists")));
        }
        let uuid = offline_uuid(username);
        let profile = Profile {
            id: uuid.replace('-', ""),
            username: username.to_string(),
            uuid,
            created_at: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0),
        };
        self.profiles.push(profile.clone());
        if self.active_id.is_none() {
            self.active_id = Some(profile.id.clone());
        }
        Ok(profile)
    }

    pub fn delete(&mut self, id: &str) -> Result<()> {
        let before = self.profiles.len();
        self.profiles.retain(|p| p.id != id);
        if self.profiles.len() == before {
            return Err(Error::msg("Profile not found"));
        }
        if self.active_id.as_deref() == Some(id) {
            self.active_id = self.profiles.first().map(|p| p.id.clone());
        }
        Ok(())
    }

    pub fn set_active(&mut self, id: &str) -> Result<()> {
        if !self.profiles.iter().any(|p| p.id == id) {
            return Err(Error::msg("Profile not found"));
        }
        self.active_id = Some(id.to_string());
        Ok(())
    }

    pub fn active(&self) -> Option<&Profile> {
        let id = self.active_id.as_deref()?;
        self.profiles.iter().find(|p| p.id == id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_java_name_uuid_from_bytes() {
        // Known value: offline UUID for "Notch" as computed by vanilla servers.
        assert_eq!(offline_uuid("Notch"), "b50ad385-829d-3141-a216-7e7d7539ba7f");
    }

    #[test]
    fn uuid_is_version_3() {
        let u = offline_uuid("Steve");
        assert_eq!(&u[14..15], "3");
        assert!(matches!(&u[19..20], "8" | "9" | "a" | "b"));
    }

    #[test]
    fn username_rules() {
        assert!(validate_username("Steve_01").is_ok());
        assert!(validate_username("ab").is_err());
        assert!(validate_username("this_name_is_too_long").is_err());
        assert!(validate_username("bad name").is_err());
    }

    #[test]
    fn create_switch_delete() {
        let mut s = ProfileStore::default();
        let a = s.create("Alex").unwrap();
        let b = s.create("Steve").unwrap();
        assert_eq!(s.active().unwrap().id, a.id);
        assert!(s.create("alex").is_err());
        s.set_active(&b.id).unwrap();
        s.delete(&b.id).unwrap();
        assert_eq!(s.active().unwrap().id, a.id);
    }
}
