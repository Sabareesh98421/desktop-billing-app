use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::error::{AppError, AppResult};

const OLLAMA_PORT: u16 = 11434;
const OLLAMA_CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
const OLLAMA_TAGS_TIMEOUT: Duration = Duration::from_secs(2);
const OLLAMA_CHAT_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_HTTP_RESPONSE_BYTES: usize = 2 * 1024 * 1024;

pub const SUGGESTED_MODELS: [&str; 8] = [
    "qwen2.5:1.5b",
    "llama3.2:1b",
    "gemma3:1b",
    "gemma2:2b",
    "qwen2.5:3b",
    "llama3.2:3b",
    "gemma3:4b",
    "qwen2.5:7b",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiInsightResponse {
    pub status: String,
    pub model: String,
    pub response: String,
    pub note: String,
}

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
    pub status: String,
    pub ollama_installed: bool,
    pub ollama_running: bool,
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

#[derive(Debug, Deserialize)]
struct OllamaTagsResponse {
    #[serde(default)]
    models: Vec<OllamaTagModel>,
}

#[derive(Debug, Deserialize)]
struct OllamaTagModel {
    name: String,
}

#[derive(Debug, Deserialize)]
struct OllamaChatResponse {
    message: Option<OllamaChatMessage>,
}

#[derive(Debug, Deserialize)]
struct OllamaChatMessage {
    content: String,
}

/// Model-agnostic safe Ollama model tag validation (`^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,63}$`, no `..`).
pub fn is_allowed_model(model: &str) -> bool {
    let bytes = model.as_bytes();
    if bytes.is_empty() || bytes.len() > 64 || !bytes[0].is_ascii_alphanumeric() {
        return false;
    }
    if model.contains("..") {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'/' | b'-'))
}

pub fn is_embedding_model(name: &str) -> bool {
    let low = name.to_ascii_lowercase();
    low.contains("embed")
        || low.contains("all-minilm")
        || low.contains("minilm")
        || low.starts_with("bge-")
        || low.starts_with("bge:")
        || low.contains("/bge-")
}

fn known_model_required_ram_mb(model: &str) -> Option<u64> {
    match model {
        "gemma3:1b" => Some(1024),
        "llama3.2:1b" | "qwen2.5:1.5b" => Some(1536),
        "gemma2:2b" => Some(2200),
        "gemma3:4b" | "llama3.2:3b" | "qwen2.5:3b" => Some(3400),
        "qwen2.5:7b" => Some(5600),
        _ => None,
    }
}

fn known_model_required_disk_mb(model: &str) -> Option<u64> {
    match model {
        "gemma3:1b" => Some(1536),
        "gemma2:2b" | "llama3.2:1b" | "qwen2.5:1.5b" => Some(3072),
        "gemma3:4b" | "llama3.2:3b" | "qwen2.5:3b" => Some(5120),
        "qwen2.5:7b" => Some(8192),
        _ => None,
    }
}

pub fn safe_models_for_budget(safe_ai_ram_mb: u64, free_disk_mb: u64) -> Vec<String> {
    SUGGESTED_MODELS
        .iter()
        .filter(|m| {
            known_model_required_ram_mb(m).is_some_and(|ram| ram <= safe_ai_ram_mb)
                && known_model_required_disk_mb(m).is_some_and(|disk| disk <= free_disk_mb)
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
            reason: "Strong multilingual & SQL accuracy while leaving over 60% of system RAM free for multitasking.".to_string(),
        };
    }

    if safe_ai_ram_mb >= 3400 && free_disk_mb >= 5120 {
        return ModelRecommendation {
            safe_ai_ram_mb,
            multitasking_headroom_mb,
            can_run_local_ai: true,
            recommended_model: Some("qwen2.5:3b".to_string()),
            tier_label: "Balanced Multitasking (3B)".to_string(),
            reason: "Fast local billing queries (~2.2 GB RAM) with plenty of headroom for other desktop apps.".to_string(),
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

fn ollama_addr() -> SocketAddr {
    SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), OLLAMA_PORT)
}

fn decode_chunked_body(raw: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut pos = 0;
    while pos < raw.len() {
        let Some(rel_end) = raw[pos..].windows(2).position(|w| w == b"\r\n") else {
            return Err("malformed chunk size line".to_string());
        };
        let size_line = std::str::from_utf8(&raw[pos..pos + rel_end])
            .map_err(|_| "invalid chunk size encoding".to_string())?;
        let hex = size_line.split(';').next().unwrap_or("").trim();
        if hex.is_empty() || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("invalid chunk size value".to_string());
        }
        let size = usize::from_str_radix(hex, 16)
            .map_err(|_| "invalid chunk size value".to_string())?;
        pos += rel_end + 2;
        if size == 0 {
            break;
        }
        let need = size
            .checked_add(2)
            .ok_or_else(|| "chunk size overflow".to_string())?;
        if raw.len().saturating_sub(pos) < need {
            return Err("truncated chunk body".to_string());
        }
        if &raw[pos + size..pos + need] != b"\r\n" {
            return Err("missing chunk terminator".to_string());
        }
        if out.len().checked_add(size).is_none_or(|n| n > MAX_HTTP_RESPONSE_BYTES) {
            return Err("response exceeded size limit".to_string());
        }
        out.extend_from_slice(&raw[pos..pos + size]);
        pos += need;
    }
    Ok(out)
}

fn http_local_request(
    addr: SocketAddr,
    method: &str,
    path: &str,
    body: Option<&str>,
    io_timeout: Duration,
) -> Result<(u16, String), String> {
    let mut stream = TcpStream::connect_timeout(&addr, OLLAMA_CONNECT_TIMEOUT)
        .map_err(|err| format!("connect failed: {err}"))?;
    let _ = stream.set_read_timeout(Some(io_timeout));
    let _ = stream.set_write_timeout(Some(io_timeout));

    let payload = body.unwrap_or("");
    let request = if body.is_some() {
        format!(
            "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
            addr.port(),
            payload.len()
        )
    } else {
        format!(
            "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",
            addr.port()
        )
    };
    stream
        .write_all(request.as_bytes())
        .map_err(|err| format!("write failed: {err}"))?;

    let mut raw = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                if raw.len().saturating_add(n) > MAX_HTTP_RESPONSE_BYTES {
                    return Err("Ollama response exceeded size cap".to_string());
                }
                raw.extend_from_slice(&buf[..n]);
            }
            Err(err) => return Err(format!("read failed: {err}")),
        }
    }

    let Some(header_end) = raw.windows(4).position(|w| w == b"\r\n\r\n") else {
        return Err("invalid HTTP response".to_string());
    };
    let header_text = String::from_utf8_lossy(&raw[..header_end]);
    let status = header_text
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok())
        .ok_or_else(|| "missing HTTP status code".to_string())?;
    let is_chunked = header_text.lines().any(|line| {
        let low = line.to_ascii_lowercase();
        low.starts_with("transfer-encoding:") && low.contains("chunked")
    });
    let raw_body = &raw[header_end + 4..];
    let decoded = if is_chunked {
        decode_chunked_body(raw_body)?
    } else {
        raw_body.to_vec()
    };
    let body_text = String::from_utf8(decoded)
        .map_err(|_| "invalid UTF-8 in Ollama response".to_string())?;
    Ok((status, body_text))
}

fn fetch_ollama_tags_from(addr: SocketAddr) -> Result<Vec<String>, String> {
    let (status, body) = http_local_request(addr, "GET", "/api/tags", None, OLLAMA_TAGS_TIMEOUT)?;
    if !(200..300).contains(&status) {
        return Err(format!("Ollama /api/tags returned HTTP {status}"));
    }
    let parsed: OllamaTagsResponse = serde_json::from_str(&body)
        .map_err(|err| format!("failed to parse Ollama tags: {err}"))?;
    Ok(parsed
        .models
        .into_iter()
        .map(|m| m.name.trim().to_string())
        .filter(|name| is_allowed_model(name) && !is_embedding_model(name))
        .collect())
}

fn chat_ollama_from(addr: SocketAddr, model: &str, prompt: &str) -> Result<String, String> {
    let payload = json!({
        "model": model,
        "messages": [{ "role": "user", "content": prompt }],
        "stream": false
    });
    let body = serde_json::to_string(&payload)
        .map_err(|err| format!("failed to encode chat request: {err}"))?;
    let (status, resp_body) =
        http_local_request(addr, "POST", "/api/chat", Some(&body), OLLAMA_CHAT_TIMEOUT)?;
    if !(200..300).contains(&status) {
        return Err(format!("Ollama /api/chat returned HTTP {status}"));
    }
    let parsed: OllamaChatResponse = serde_json::from_str(&resp_body)
        .map_err(|err| format!("failed to parse Ollama chat response: {err}"))?;
    let text = parsed
        .message
        .map(|m| m.content.trim().to_string())
        .unwrap_or_default();
    if text.is_empty() {
        return Err("Model returned an empty response.".to_string());
    }
    Ok(text)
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
    let model = parsed.ai_model.filter(|m| is_allowed_model(m));
    (parsed.ai_install_choice, parsed.ai_enabled, model)
}

fn hidden_command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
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
                    if let Some(kb) = rest.split_whitespace().next().and_then(|v| v.parse::<u64>().ok()) {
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
                    if let Some(avail) = line.split_whitespace().nth(3).and_then(|v| v.parse::<u64>().ok()) {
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

fn detect_ollama_cli_version() -> Option<String> {
    let out = hidden_command("ollama").arg("--version").output().ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8_lossy(&out.stdout)
        .trim()
        .lines()
        .next()
        .map(str::to_string)
        .filter(|s| !s.is_empty())
}

fn probe_ollama_status(addr: SocketAddr) -> (String, bool, bool, Option<String>, Vec<String>) {
    if let Ok(models) = fetch_ollama_tags_from(addr) {
        let ver = detect_ollama_cli_version();
        return ("ready".to_string(), true, true, ver, models);
    }
    if let Some(ver) = detect_ollama_cli_version() {
        return ("ollama_stopped".to_string(), true, false, Some(ver), Vec::new());
    }
    ("ollama_not_installed".to_string(), false, false, None, Vec::new())
}

pub fn check_local_ai_environment() -> LocalAiEnvironment {
    let total_ram_mb = detect_total_ram_mb();
    let free_disk_mb = detect_free_disk_mb();
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get() as u32)
        .unwrap_or(1);
    let (status, ollama_installed, ollama_running, ollama_version, installed_models) =
        probe_ollama_status(ollama_addr());
    let rec = recommend_model(total_ram_mb, free_disk_mb);
    let safe_models = safe_models_for_budget(rec.safe_ai_ram_mb, free_disk_mb);
    let (installer_choice, installer_enabled, installer_model) = read_installer_state();

    LocalAiEnvironment {
        status,
        ollama_installed,
        ollama_running,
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
            "Invalid Ollama model name.".to_string(),
        ));
    }

    let env = check_local_ai_environment();
    if let (Some(req_ram), Some(req_disk)) = (
        known_model_required_ram_mb(trimmed),
        known_model_required_disk_mb(trimmed),
    ) {
        if req_ram > env.safe_ai_ram_mb || req_disk > env.free_disk_mb {
            return Err(AppError::Validation(format!(
                "{trimmed} exceeds this computer's multitasking-safe RAM or disk budget. Choose a lighter model."
            )));
        }
    } else if !env.can_run_local_ai {
        return Err(AppError::Validation(
            "System RAM or free disk space is below the safe minimum for local AI models.".to_string(),
        ));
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

fn model_is_installed(requested: &str, installed: &[String]) -> bool {
    installed
        .iter()
        .any(|m| m == requested || (!requested.contains(':') && m == &format!("{requested}:latest")))
}

pub fn generate_local_ai_insight(model: &str, prompt: &str) -> AppResult<LocalAiInsightResponse> {
    let trimmed_model = model.trim();
    if !is_allowed_model(trimmed_model) {
        return Err(AppError::Validation("Invalid Ollama model name.".to_string()));
    }
    let trimmed_prompt = prompt.trim();
    if trimmed_prompt.is_empty() || trimmed_prompt.chars().count() > 6000 {
        return Err(AppError::Validation(
            "Dashboard AI prompt must be between 1 and 6000 characters.".to_string(),
        ));
    }

    let addr = ollama_addr();
    let (status, _, ollama_running, _, installed_models) = probe_ollama_status(addr);
    if !ollama_running {
        let note = if status == "ollama_stopped" {
            "Ollama is installed but not running. Start Ollama to use local AI.".to_string()
        } else {
            "Ollama is not installed on this machine. Install Ollama from https://ollama.com/download to enable local AI.".to_string()
        };
        return Ok(LocalAiInsightResponse {
            status,
            model: trimmed_model.to_string(),
            response: String::new(),
            note,
        });
    }

    if !model_is_installed(trimmed_model, &installed_models) {
        return Ok(LocalAiInsightResponse {
            status: "model_missing".to_string(),
            model: trimmed_model.to_string(),
            response: String::new(),
            note: format!(
                "{trimmed_model} is not downloaded yet in Ollama. Download {trimmed_model} to enable local AI insights."
            ),
        });
    }

    match chat_ollama_from(addr, trimmed_model, trimmed_prompt) {
        Ok(text) => Ok(LocalAiInsightResponse {
            status: "ok".to_string(),
            model: trimmed_model.to_string(),
            response: text,
            note: format!("Generated locally by {trimmed_model} via Ollama HTTP API."),
        }),
        Err(err) => Ok(LocalAiInsightResponse {
            status: "ollama_error".to_string(),
            model: trimmed_model.to_string(),
            response: String::new(),
            note: format!("Local AI request failed ({err}). Showing offline baseline."),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::thread;

    #[test]
    fn validates_model_agnostic_ollama_names() {
        for ok in [
            "qwen2.5:1.5b",
            "phi4-mini-reasoning:3.8b",
            "ministral-3:3b",
            "deepseek-r1:1.5b",
            "llama3.2:1b",
            "gemma3:1b",
        ] {
            assert!(is_allowed_model(ok), "expected valid model: {ok}");
        }
        for bad in ["", "foo; rm -rf /", "../evil", "-bad", "model name"] {
            assert!(!is_allowed_model(bad), "expected rejected model: {bad}");
        }
    }

    #[test]
    fn filters_embedding_models() {
        assert!(is_embedding_model("nomic-embed-text:latest"));
        assert!(is_embedding_model("all-minilm:l6-v2"));
        assert!(is_embedding_model("bge-small:latest"));
        assert!(!is_embedding_model("qwen2.5:1.5b"));
        assert!(!is_embedding_model("phi4-mini-reasoning:3.8b"));
    }

    #[test]
    fn decodes_chunked_http_body() {
        let raw = b"4\r\nWiki\r\n5\r\npedia\r\n0\r\n\r\n";
        let decoded = decode_chunked_body(raw).expect("valid chunked body");
        assert_eq!(decoded, b"Wikipedia");
        assert!(decode_chunked_body(b"ffffffffffffffff\r\n").is_err());
        assert!(decode_chunked_body(b"+4\r\nWiki\r\n0\r\n\r\n").is_err());
        assert!(decode_chunked_body(b"4\r\nWikixx0\r\n\r\n").is_err());
    }

    #[test]
    fn reads_tags_and_chat_over_local_http_including_chunked() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let addr = listener.local_addr().expect("local addr");

        let server = thread::spawn(move || {
            for _ in 0..2 {
                let (mut sock, _) = listener.accept().expect("accept");
                let mut req_buf = [0u8; 2048];
                let n = sock.read(&mut req_buf).expect("read req");
                let req = String::from_utf8_lossy(&req_buf[..n]);
                if req.starts_with("GET /api/tags ") {
                    let body = r#"{"models":[{"name":"nomic-embed-text:latest"},{"name":"qwen2.5:1.5b"}]}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n{:x}\r\n{body}\r\n0\r\n\r\n",
                        body.len()
                    );
                    sock.write_all(resp.as_bytes()).expect("write tags");
                } else if req.starts_with("POST /api/chat ") {
                    let body = r#"{"message":{"content":"{\"answer\":\"ok\",\"citedMetrics\":[]}"}}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    sock.write_all(resp.as_bytes()).expect("write chat");
                }
            }
        });

        let tags = fetch_ollama_tags_from(addr).expect("fetch tags");
        assert_eq!(tags, vec!["qwen2.5:1.5b"]);

        let reply = chat_ollama_from(addr, "qwen2.5:1.5b", "hello").expect("chat reply");
        assert!(reply.contains("citedMetrics"));

        server.join().expect("server thread");
    }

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
}
