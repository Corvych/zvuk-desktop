use crate::error::AppError;
use crate::models::AuthSession;

#[cfg(not(target_os = "macos"))]
const SERVICE_NAME: &str = "zvuk-desktop";
#[cfg(not(target_os = "macos"))]
const TOKEN_KEY: &str = "zvuk_auth_token";

fn non_empty(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn normalize_session(session: AuthSession) -> Result<AuthSession, AppError> {
    let access_token = session.access_token.trim().trim_matches('"').to_string();
    if access_token.is_empty() {
        return Err(AppError::TokenNotFound);
    }

    Ok(AuthSession {
        access_token,
        refresh_token: non_empty(session.refresh_token),
        device_id: non_empty(session.device_id),
        at: non_empty(session.at),
        rt: non_empty(session.rt),
    })
}

fn parse_raw_session(raw: &str) -> Result<AuthSession, AppError> {
    if raw.trim_start().starts_with('{') {
        if let Ok(session) = serde_json::from_str::<AuthSession>(raw) {
            return normalize_session(session);
        }
    }

    normalize_session(AuthSession {
        access_token: raw.trim().trim_matches('"').to_string(),
        refresh_token: None,
        device_id: None,
        at: None,
        rt: None,
    })
}

#[cfg(target_os = "macos")]
mod macos_store {
    use super::*;
    use std::fs::{self, OpenOptions};
    use std::io::{ErrorKind, Write};
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
    use std::path::{Path, PathBuf};

    fn session_dir() -> Result<PathBuf, AppError> {
        let home = std::env::var_os("HOME").ok_or_else(|| {
            AppError::Keyring("HOME environment variable is not set on macOS".into())
        })?;
        Ok(PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("com.corvych.zvuk-desktop"))
    }

    pub(super) fn session_path_in(dir: &Path) -> PathBuf {
        dir.join(".auth_session.json")
    }

    pub(super) fn store_in_dir(dir: &Path, session: &AuthSession) -> Result<(), AppError> {
        let normalized = normalize_session(session.clone())?;
        let json = serde_json::to_string(&normalized)
            .map_err(|e| AppError::Internal(format!("Failed to serialize auth session: {}", e)))?;

        fs::create_dir_all(dir)
            .map_err(|e| AppError::Keyring(format!("Failed to create auth directory: {}", e)))?;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));

        let path = session_path_in(dir);
        let tmp_path = dir.join(format!(".auth_session.json.tmp.{}", std::process::id()));

        let mut file = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp_path)
            .map_err(|e| AppError::Keyring(format!("Failed to create session file: {}", e)))?;

        file.write_all(json.as_bytes())
            .and_then(|_| file.sync_all())
            .map_err(|e| {
                let _ = fs::remove_file(&tmp_path);
                AppError::Keyring(format!("Failed to write session file: {}", e))
            })?;
        drop(file);

        let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
        fs::rename(&tmp_path, &path).map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            AppError::Keyring(format!("Failed to persist session file: {}", e))
        })?;

        Ok(())
    }

    pub(super) fn load_from_dir(dir: &Path) -> Result<AuthSession, AppError> {
        let path = session_path_in(dir);
        match fs::read_to_string(&path) {
            Ok(raw) => parse_raw_session(&raw),
            Err(e) if e.kind() == ErrorKind::NotFound => Err(AppError::TokenNotFound),
            Err(e) => Err(AppError::Keyring(format!(
                "Failed to read session file: {}",
                e
            ))),
        }
    }

    pub(super) fn delete_in_dir(dir: &Path) -> Result<(), AppError> {
        let path = session_path_in(dir);
        match fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
            Err(e) => Err(AppError::Keyring(format!(
                "Failed to remove session file: {}",
                e
            ))),
        }
    }

    pub fn store_session(session: &AuthSession) -> Result<(), AppError> {
        // Store in private 0o600 app-support file on macOS so ad-hoc / unsigned
        // builds do not trigger recurring Keychain ACL prompts or sleep lockouts.
        let dir = session_dir()?;
        store_in_dir(&dir, session)
    }

    pub fn get_session() -> Result<AuthSession, AppError> {
        let dir = session_dir()?;
        load_from_dir(&dir)
    }

    pub fn delete_token() -> Result<(), AppError> {
        let dir = session_dir()?;
        delete_in_dir(&dir)
    }
}

/// Stores the user's complete authentication session (access token, refresh token, device id, etc.)
pub fn store_session(session: &AuthSession) -> Result<(), AppError> {
    #[cfg(target_os = "macos")]
    {
        return macos_store::store_session(session);
    }

    #[cfg(not(target_os = "macos"))]
    {
        let normalized = normalize_session(session.clone())?;
        let entry = keyring::Entry::new(SERVICE_NAME, TOKEN_KEY)
            .map_err(|e| AppError::Keyring(e.to_string()))?;
        let json = serde_json::to_string(&normalized)
            .map_err(|e| AppError::Internal(format!("Failed to serialize auth session: {}", e)))?;
        entry
            .set_password(&json)
            .map_err(|e| AppError::Keyring(e.to_string()))?;
        Ok(())
    }
}

/// Stores a simple token (convenience / backwards-compatible wrapper).
#[allow(dead_code)]
pub fn store_token(token: &str) -> Result<(), AppError> {
    store_session(&AuthSession {
        access_token: token.trim().trim_matches('"').to_string(),
        refresh_token: None,
        device_id: None,
        at: None,
        rt: None,
    })
}

/// Retrieves the stored authentication session. Supports backward compatibility with plain legacy tokens.
pub fn get_session() -> Result<AuthSession, AppError> {
    #[cfg(target_os = "macos")]
    {
        return macos_store::get_session();
    }

    #[cfg(not(target_os = "macos"))]
    {
        let entry = keyring::Entry::new(SERVICE_NAME, TOKEN_KEY)
            .map_err(|e| AppError::Keyring(e.to_string()))?;
        let raw = match entry.get_password() {
            Ok(pw) => pw,
            Err(keyring::Error::NoEntry) => return Err(AppError::TokenNotFound),
            Err(e) => return Err(AppError::Keyring(e.to_string())),
        };
        parse_raw_session(&raw)
    }
}

/// Retrieves the stored access token from the session.
#[allow(dead_code)]
pub fn get_token() -> Result<String, AppError> {
    get_session().map(|s| s.access_token)
}

/// Deletes the stored session/token (logout).
pub fn delete_token() -> Result<(), AppError> {
    #[cfg(target_os = "macos")]
    {
        return macos_store::delete_token();
    }

    #[cfg(not(target_os = "macos"))]
    {
        let entry = keyring::Entry::new(SERVICE_NAME, TOKEN_KEY)
            .map_err(|e| AppError::Keyring(e.to_string()))?;
        // Ignore "not found" errors on delete — idempotent logout
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(AppError::Keyring(e.to_string())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_raw_session_normalizes_json_and_legacy_tokens() {
        let json = r#"{"access_token":" \"abc123\" ","refresh_token":" ","device_id":"dev-1"}"#;
        let parsed = parse_raw_session(json).expect("json session parses");
        assert_eq!(parsed.access_token, "abc123");
        assert_eq!(parsed.refresh_token, None);
        assert_eq!(parsed.device_id.as_deref(), Some("dev-1"));

        let legacy = parse_raw_session(" \"plain_token_value\" ").expect("legacy token parses");
        assert_eq!(legacy.access_token, "plain_token_value");
        assert_eq!(legacy.refresh_token, None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_file_store_roundtrip_and_permissions() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!(
            "zvuk_token_mgr_test_{}_{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        let session = AuthSession {
            access_token: "test_access".into(),
            refresh_token: Some("test_refresh".into()),
            device_id: Some("dev".into()),
            at: None,
            rt: None,
        };

        macos_store::store_in_dir(&dir, &session).expect("store succeeds");
        let mode = std::fs::metadata(macos_store::session_path_in(&dir))
            .expect("session file exists")
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(mode, 0o600);

        let loaded = macos_store::load_from_dir(&dir).expect("load succeeds");
        assert_eq!(loaded.access_token, "test_access");
        assert_eq!(loaded.refresh_token.as_deref(), Some("test_refresh"));

        macos_store::delete_in_dir(&dir).expect("delete succeeds");
        assert!(matches!(
            macos_store::load_from_dir(&dir),
            Err(AppError::TokenNotFound)
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
