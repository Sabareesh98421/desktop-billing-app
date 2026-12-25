use std::path::PathBuf;
use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub const ALLOWED_MODELS: [&str; 5] = [
    "qwen2.5:1.5b",
    "qwen2.5:3b",
    "qwen2.5:7b",
    "llama3.2:1b",
    "llama3.2:3b",
];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InstallerAiState {
    ai_enabled: Option<bool>,
    ai_install_choice: Option<String>,
    ai_model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiEnvironment {
    pub ollama_installed: bool,
    pub ollama_version: Option<String>,
    pub installed_models: Vec<String>,
    pub safe_models: Vec<String>,
    pub total_ram_mb: u64,
    pub free_disk_mb: u64,
    pub cpu_cores: u32,
    pub safe_ai_ram_mb: u64,
    pub multitasking_headroom_mb: u64,
    pub can_run_local_ai: bool,
    pub recommended_model: Option<String>,
    pub tier_label: String,
    pub reason: String,
    pub installer_choice: Option<String>,
    pub installer_enabled: Option<bool>,
    pub installer_model: Option<String>,
}

pub fn is_allowed_model(model: &str) -> bool {
    ALLOWED_MODELS.contains(&model)
}

pub fn model_required_ram_mb(model: &str) -> u64 {
    match model {
        "llama3.2:1b" | "qwen2.5:1.5b" => 1536,
        "llama3.2:3b" | "qwen2.5:3b" => 3400,
        "qwen2.5:7b" => 5600,
        _ => u64::MAX,
    }
}

pub fn model_required_disk_mb(model: &str) -> u64 {
    match model {
        "llama3.2:1b" | "qwen2.5:1.5b" => 3072,
        "llama3.2:3b" | "qwen2.5:3b" => 5120,
        "qwen2.5:7b" => 8192,
        _ => u64::MAX,
    }
}

pub fn safe_models_for_budget(safe_ai_ram_mb: u64, free_disk_mb: u64) -> Vec<String> {
    ALLOWED_MODELS
        .iter()
        .filter(|m| {
            model_required_ram_mb(m) <= safe_ai_ram_mb && model_required_disk_mb(m) <= free_disk_mb
        })
        .map(|m| (*m).to_string())
        .collect()
}

pub struct ModelRecommendation {
    pub safe_ai_ram_mb: u64,
    pub multitasking_headroom_mb: u64,
    pub can_run_local_ai: bool,
    pub recommended_model: Option<String>,
    pub tier_label: String,
    pub reason: String,
}

/// Multitasking-aware model tier selector:
/// Reserves >= 60% of total RAM (minimum 4096 MB) for OS, Billing app, and concurrent desktop apps.
pub fn recommend_model(total_ram_mb: u64, free_disk_mb: u64) -> ModelRecommendation {
    let sixty_pct = (total_ram_mb.saturating_mul(60)).div_ceil(100);
    let multitasking_headroom_mb = sixty_pct.max(4096);
    let safe_ai_ram_mb = total_ram_mb.saturating_sub(multitasking_headroom_mb);

    if total_ram_mb < 6144 || safe_ai_ram_mb < 1536 {
        return ModelRecommendation {
            safe_ai_ram_mb,
            multitasking_headroom_mb,
            can_run_local_ai: false,
            recommended_model: None,
            tier_label: "Disabled (Low RAM)".to_string(),
            reason: "Less than 6 GB total RAM detected. Keeping Local AI off protects smooth multitasking with other apps.".to_string(),
        };
    }

    if free_disk_mb < 3072 {
        return ModelRecommendation {
            safe_ai_ram_mb,
            multitasking_headroom_mb,
            can_run_local_ai: false,
            recommended_model: None,
            tier_label: "Disabled (Low Disk)".to_string(),
            reason: "At least 3 GB of free disk space is needed to safely store a compact local AI model.".to_string(),
        };
    }

    if safe_ai_ram_mb >= 5600 && free_disk_mb >= 8192 {
        return ModelRecommendation {
            safe_ai_ram_mb,
            multitasking_headroom_mb,
            can_run_local_ai: true,
            recommended_model: Some("qwen2.5:7b".to_string()),
            tier_label: "Standard Multitasking (7B)".to_string(),
            reason: "Strong Tamil & SQL accuracy while leaving over 60% of system RAM free for multitasking.".to_string(),
        };
    }

    if safe_ai_ram_mb >= 3400 && free_disk_mb >= 5120 {
        return ModelRecommendation {
            safe_ai_ram_mb,
            multitasking_headroom_mb,
            can_run_local_ai: true,
            recommended_model: Some("qwen2.5:3b".to_string()),
            tier_label: "Balanced Multitasking (3B)".to_string(),
            reason: "Fast billing & Tamil queries (~2.2 GB RAM) with plenty of headroom for other desktop apps.".to_string(),
        };
    }

    ModelRecommendation {
        safe_ai_ram_mb,
        multitasking_headroom_mb,
        can_run_local_ai: true,
        recommended_model: Some("qwen2.5:1.5b".to_string()),
        tier_label: "Ultra-Light Multitasking (1.5B)".to_string(),
        reason: "Ultra-lightweight (~1.1 GB RAM) so your billing counter and other open apps stay fast.".to_string(),
    }
}

fn installer_config_path() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("APPDATA")
            .map(|dir| PathBuf::from(dir).join("desktop-billing").join("ai-install.json"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
            return Some(PathBuf::from(xdg).join("desktop-billing").join("ai-install.json"));
        }
        std::env::var_os("HOME").map(|home| {
            PathBuf::from(home)
                .join(".config")
                .join("desktop-billing")
                .join("ai-install.json")
        })
    }
}

fn read_installer_state() -> (Option<String>, Option<bool>, Option<String>) {
    let Some(path) = installer_config_path() else {
        return (None, None, None);
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return (None, None, None);
    };
    let cleaned = raw.trim_start_matches('\u{feff}');
    let Ok(parsed) = serde_json::from_str::<InstallerAiState>(cleaned) else {
        return (None, None, None);
    };
    let model = parsed
        .ai_model
        .filter(|m| is_allowed_model(m));
    (parsed.ai_install_choice, parsed.ai_enabled, model)
}

fn hidden_command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // Prevent console window flash in GUI builds (`CREATE_NO_WINDOW`).
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

fn detect_total_ram_mb() -> u64 {
    #[cfg(target_os = "linux")]
    {
        if let Ok(contents) = std::fs::read_to_string("/proc/meminfo") {
            for line in contents.lines() {
                if let Some(rest) = line.strip_prefix("MemTotal:") {
                    if let Some(kb) = rest
                        .split_whitespace()
                        .next()
                        .and_then(|v| v.parse::<u64>().ok())
                    {
                        return kb / 1024;
                    }
                }
            }
        }
        0
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("sysctl")
            .args(["-n", "hw.memsize"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .and_then(|s| s.trim().parse::<u64>().ok())
            .map(|bytes| bytes / (1024 * 1024))
            .unwrap_or(0)
    }
    #[cfg(target_os = "windows")]
    {
        hidden_command("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "[math]::Floor((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1MB)",
            ])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        0
    }
}

fn detect_free_disk_mb() -> u64 {
    #[cfg(unix)]
    {
        let target = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        let out = Command::new("df").args(["-Pm", &target]).output().ok();
        if let Some(o) = out.filter(|o| o.status.success()) {
            if let Ok(text) = String::from_utf8(o.stdout) {
                if let Some(line) = text.lines().nth(1) {
                    if let Some(avail) = line
                        .split_whitespace()
                        .nth(3)
                        .and_then(|v| v.parse::<u64>().ok())
                    {
                        return avail;
                    }
                }
            }
        }
        0
    }
    #[cfg(target_os = "windows")]
    {
        hidden_command("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "[math]::Floor((Get-PSDrive -Name ($env:SystemDrive.TrimEnd(':'))).Free / 1MB)",
            ])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0)
    }
    #[cfg(not(any(unix, target_os = "windows")))]
    {
        0
    }
}

fn detect_ollama() -> (bool, Option<String>, Vec<String>) {
    let version_out = hidden_command("ollama").arg("--version").output().ok();
    let Some(ver) = version_out.filter(|o| o.status.success()) else {
        return (false, None, Vec::new());
    };
    let version = String::from_utf8_lossy(&ver.stdout)
        .trim()
        .lines()
        .next()
        .map(str::to_string)
        .filter(|s| !s.is_empty());

    let mut models = Vec::new();
    if let Ok(list_out) = hidden_command("ollama").arg("list").output() {
        if list_out.status.success() {
            let text = String::from_utf8_lossy(&list_out.stdout);
            for line in text.lines().skip(1) {
                if let Some(name) = line.split_whitespace().next() {
                    if !name.is_empty() {
                        models.push(name.to_string());
                    }
                }
            }
        }
    }

    (true, version, models)
}

pub fn check_local_ai_environment() -> LocalAiEnvironment {
    let total_ram_mb = detect_total_ram_mb();
    let free_disk_mb = detect_free_disk_mb();
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get() as u32)
        .unwrap_or(1);
    let (ollama_installed, ollama_version, installed_models) = detect_ollama();
    let rec = recommend_model(total_ram_mb, free_disk_mb);
    let safe_models = safe_models_for_budget(rec.safe_ai_ram_mb, free_disk_mb);
    let (installer_choice, installer_enabled, installer_model) = read_installer_state();

    LocalAiEnvironment {
        ollama_installed,
        ollama_version,
        installed_models,
        safe_models,
        total_ram_mb,
        free_disk_mb,
        cpu_cores,
        safe_ai_ram_mb: rec.safe_ai_ram_mb,
        multitasking_headroom_mb: rec.multitasking_headroom_mb,
        can_run_local_ai: rec.can_run_local_ai,
        recommended_model: rec.recommended_model,
        tier_label: rec.tier_label,
        reason: rec.reason,
        installer_choice,
        installer_enabled,
        installer_model,
    }
}

pub fn pull_ollama_model(model: &str) -> AppResult<String> {
    let trimmed = model.trim();
    if !is_allowed_model(trimmed) {
        return Err(AppError::Validation(
            "Selected model is not in the multitasking-safe allowlist.".to_string(),
        ));
    }

    let env = check_local_ai_environment();
    if model_required_ram_mb(trimmed) > env.safe_ai_ram_mb
        || model_required_disk_mb(trimmed) > env.free_disk_mb
    {
        return Err(AppError::Validation(format!(
            "{trimmed} exceeds this computer's multitasking-safe RAM or disk budget. Choose a lighter model."
        )));
    }

    let output = hidden_command("ollama")
        .args(["pull", trimmed])
        .output()
        .map_err(|_| {
            AppError::Validation(
                "Ollama is not installed on this machine. Install Ollama from https://ollama.com/download first.".to_string(),
            )
        })?;

    if !output.status.success() {
        return Err(AppError::Validation(format!(
            "Ollama could not download {trimmed}. Ensure Ollama is running and internet is available."
        )));
    }

    Ok(format!("Model {trimmed} is ready for offline use."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn low_ram_disables_local_ai_for_multitasking_safety() {
        let rec = recommend_model(4096, 30_000);
        assert!(!rec.can_run_local_ai);
        assert!(rec.recommended_model.is_none());
        assert!(safe_models_for_budget(rec.safe_ai_ram_mb, 30_000).is_empty());
    }

    #[test]
    fn eight_gb_picks_ultra_light_model_and_blocks_7b() {
        let rec = recommend_model(8192, 20_000);
        assert!(rec.can_run_local_ai);
        assert_eq!(rec.recommended_model.as_deref(), Some("qwen2.5:1.5b"));
        assert!(rec.multitasking_headroom_mb >= 4915);
        let safe = safe_models_for_budget(rec.safe_ai_ram_mb, 20_000);
        assert!(safe.contains(&"qwen2.5:1.5b".to_string()));
        assert!(!safe.contains(&"qwen2.5:7b".to_string()));
    }

    #[test]
    fn twelve_gb_picks_balanced_3b_model() {
        let rec = recommend_model(12_288, 20_000);
        assert!(rec.can_run_local_ai);
        assert_eq!(rec.recommended_model.as_deref(), Some("qwen2.5:3b"));
    }

    #[test]
    fn sixteen_plus_gb_caps_at_7b_model() {
        let rec = recommend_model(32_768, 50_000);
        assert!(rec.can_run_local_ai);
        assert_eq!(rec.recommended_model.as_deref(), Some("qwen2.5:7b"));
    }

    #[test]
    fn rejects_non_allowlisted_models() {
        assert!(is_allowed_model("qwen2.5:3b"));
        assert!(!is_allowed_model("qwen2.5:72b"));
        assert!(!is_allowed_model("foo; rm -rf /"));
    }
}
