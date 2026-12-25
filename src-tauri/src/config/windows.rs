use std::path::{Path, PathBuf};

#[cfg(all(windows, not(debug_assertions)))]
impl super::AppConfig {
    pub fn load_windows_install() -> crate::error::AppResult<Self> {
        use crate::error::AppError;

        let exe = std::env::current_exe()
            .map_err(|_| AppError::Config("Cannot locate the executable".into()))?;
        let install = exe
            .parent()
            .ok_or_else(|| AppError::Config("Cannot locate the install directory".into()))?;
        // A shortcut's working directory can be unrelated to the installation.
        let _ = dotenvy::from_path(install.join(".env"));
        let config = install.join("config/app.config.json");
        let mut cfg = if config.is_file() {
            Self::load_from_path(&config)?
        } else {
            Self::from_json_str(super::EMBEDDED_DEFAULT_CONFIG)?
        };
        if cfg.database.driver == super::DbDriver::Sqlite {
            let local = std::env::var_os("LOCALAPPDATA")
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
                .ok_or_else(|| AppError::Config("Cannot locate Local AppData".into()))?;
            cfg.database.sqlite_path = database_path(&cfg.database.sqlite_path, &local, install)
                .map_err(|_| AppError::Config("Cannot access the billing database path".into()))?
                .into_os_string()
                .into_string()
                .map_err(|_| AppError::Config("Invalid billing database path".into()))?;
        }
        Ok(cfg)
    }
}

// Keep business data outside the application and its removable WebView cache.
pub(super) fn database_path(
    configured: &str,
    local_data: &Path,
    install: &Path,
) -> std::io::Result<PathBuf> {
    let path = Path::new(configured);
    if configured == ":memory:" || configured.starts_with("sqlite:") || path.is_absolute() {
        return Ok(path.to_owned());
    }
    let current = local_data.join("Desktop Billing Data").join(path);
    let legacy = install.join(path);
    if !current.try_exists()? && legacy.try_exists()? {
        return Ok(legacy);
    }
    Ok(current)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_install_uses_the_users_data_folder_and_preserves_existing_installations() {
        let root = std::env::temp_dir().join(format!("billing-path-{}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        let install = root.join("Program Files").join("Desktop Billing");
        let local = root.join("Local AppData");
        let path = "data/billing.db";
        let legacy = install.join(path);
        let current = local.join("Desktop Billing Data").join(path);
        assert_eq!(database_path(path, &local, &install).unwrap(), current);
        std::fs::create_dir_all(legacy.parent().unwrap()).unwrap();
        std::fs::write(&legacy, []).unwrap();
        assert_eq!(database_path(path, &local, &install).unwrap(), legacy);
        std::fs::create_dir_all(current.parent().unwrap()).unwrap();
        std::fs::write(&current, []).unwrap();
        assert_eq!(database_path(path, &local, &install).unwrap(), current);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn explicit_paths_and_in_memory_databases_stay_unchanged() {
        let local = std::env::temp_dir();
        let explicit = local.join("custom.db");
        for path in [
            Path::new(":memory:"),
            explicit.as_path(),
            Path::new("sqlite://custom/billing.db?mode=rwc"),
            Path::new("sqlite:custom.db"),
        ] {
            assert_eq!(
                database_path(path.to_str().unwrap(), &local, &local).unwrap(),
                path
            );
        }
    }
}
