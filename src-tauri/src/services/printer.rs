use serde::Serialize;
#[cfg(not(target_os = "windows"))]
use std::io::Write;
use std::process::Command;
#[cfg(not(target_os = "windows"))]
use std::process::Stdio;

use crate::error::{AppError, AppResult};
use crate::services::ocr::decode_base64;

const MAX_PRINTER_NAME_CHARS: usize = 128;
const MAX_RAW_PAYLOAD_BYTES: usize = 256 * 1024;
const MAX_COPIES: u8 = 5;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemPrinter {
    pub name: String,
    pub is_default: bool,
    pub status: String,
}

pub fn validate_printer_name(raw: &str) -> AppResult<String> {
    let name = raw.trim();
    if name.is_empty() {
        return Err(AppError::Validation("Printer name is required".to_string()));
    }
    if name.chars().count() > MAX_PRINTER_NAME_CHARS {
        return Err(AppError::Validation(
            "Printer name cannot exceed 128 characters".to_string(),
        ));
    }
    if name.starts_with('-') {
        return Err(AppError::Validation(
            "Printer name cannot start with '-'".to_string(),
        ));
    }
    let forbidden = |c: char| {
        c.is_control()
            || matches!(
                c,
                ';' | '|' | '&' | '$' | '`' | '<' | '>' | '\n' | '\r' | '\0'
            )
    };
    if name.chars().any(forbidden) {
        return Err(AppError::Validation(
            "Printer name contains unsupported characters".to_string(),
        ));
    }
    Ok(name.to_string())
}

pub fn parse_lpstat_output(raw: &str) -> Vec<SystemPrinter> {
    let mut default_name: Option<String> = None;
    let mut printers: Vec<SystemPrinter> = Vec::new();

    for line in raw.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("system default destination:") {
            let name = rest.trim();
            if !name.is_empty() {
                default_name = Some(name.to_string());
            }
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("printer ") {
            let mut parts = rest.splitn(2, ' ');
            let Some(name) = parts.next() else {
                continue;
            };
            let rest_status = parts.next().unwrap_or("ready").trim();
            let status = if rest_status.contains("disabled") {
                "offline".to_string()
            } else if rest_status.contains("now printing") {
                "busy".to_string()
            } else {
                "ready".to_string()
            };
            if !name.is_empty() && !printers.iter().any(|p| p.name == name) {
                printers.push(SystemPrinter {
                    name: name.to_string(),
                    is_default: false,
                    status,
                });
            }
        }
    }

    if let Some(def) = default_name {
        for p in &mut printers {
            if p.name == def {
                p.is_default = true;
            }
        }
    }
    printers
}

pub fn parse_windows_printers_json(raw: &str) -> Vec<SystemPrinter> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
        return Vec::new();
    };
    let items: Vec<&serde_json::Value> = match &val {
        serde_json::Value::Array(arr) => arr.iter().collect(),
        serde_json::Value::Object(_) => vec![&val],
        _ => return Vec::new(),
    };
    let mut printers = Vec::new();
    for item in items {
        let Some(name) = item.get("Name").and_then(|v| v.as_str()).map(str::trim) else {
            continue;
        };
        if name.is_empty() {
            continue;
        }
        let is_default = item
            .get("Default")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let status = match item.get("PrinterStatus") {
            Some(serde_json::Value::String(s)) => s.to_ascii_lowercase(),
            Some(serde_json::Value::Number(n)) if n.as_i64() == Some(0) => "ready".to_string(),
            Some(serde_json::Value::Number(_)) => "busy".to_string(),
            _ => "ready".to_string(),
        };
        printers.push(SystemPrinter {
            name: name.to_string(),
            is_default,
            status,
        });
    }
    printers
}

pub fn list_system_printers() -> Vec<SystemPrinter> {
    #[cfg(target_os = "windows")]
    {
        let output = Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Get-Printer | Select-Object Name, Default, PrinterStatus | ConvertTo-Json -Compress",
            ])
            .output();
        match output {
            Ok(out) if out.status.success() => {
                let stdout = String::from_utf8_lossy(&out.stdout);
                parse_windows_printers_json(&stdout)
            }
            _ => Vec::new(),
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let output = Command::new("lpstat").args(["-p", "-d"]).output();
        match output {
            Ok(out) => {
                let stdout = String::from_utf8_lossy(&out.stdout);
                parse_lpstat_output(&stdout)
            }
            Err(_) => Vec::new(),
        }
    }
}

pub fn decode_raw_payload(payload_base64: &str) -> AppResult<Vec<u8>> {
    let trimmed = payload_base64.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(
            "Receipt print payload cannot be empty".to_string(),
        ));
    }
    // Quick upper bound check before decoding
    if trimmed.len() > MAX_RAW_PAYLOAD_BYTES * 2 {
        return Err(AppError::Validation(
            "Receipt print payload exceeds 256 KB limit".to_string(),
        ));
    }
    let decoded = decode_base64(trimmed)
        .map_err(|_| AppError::Validation("Invalid base64 receipt payload".to_string()))?;
    if decoded.is_empty() {
        return Err(AppError::Validation(
            "Receipt print payload cannot be empty".to_string(),
        ));
    }
    if decoded.len() > MAX_RAW_PAYLOAD_BYTES {
        return Err(AppError::Validation(
            "Receipt print payload exceeds 256 KB limit".to_string(),
        ));
    }
    Ok(decoded)
}

pub fn print_raw_receipt(
    printer_name: &str,
    payload_base64: &str,
    copies: u8,
) -> AppResult<String> {
    let copies = copies.clamp(1, MAX_COPIES);
    let validated_name = validate_printer_name(printer_name)?;
    let bytes = decode_raw_payload(payload_base64)?;

    let installed = list_system_printers();
    if !installed.is_empty() && !installed.iter().any(|p| p.name == validated_name) {
        return Err(AppError::Validation(format!(
            "Printer '{validated_name}' is not installed on this system"
        )));
    }

    #[cfg(not(target_os = "windows"))]
    {
        let mut child = Command::new("lp")
            .arg("-d")
            .arg(&validated_name)
            .arg("-n")
            .arg(copies.to_string())
            .arg("-o")
            .arg("raw")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| {
                AppError::Config(
                    "CUPS print spooler ('lp') is not available on this system".to_string(),
                )
            })?;

        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(&bytes).map_err(|_| {
                AppError::Config("Failed to send receipt bytes to printer queue".to_string())
            })?;
        }
        let output = child.wait_with_output().map_err(|_| {
            AppError::Config("Failed while waiting for printer queue response".to_string())
        })?;
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(AppError::Config(format!(
                "Printer queue rejected the job: {}",
                err.trim()
            )));
        }
        Ok(format!(
            "Sent {copies} copy/copies directly to '{validated_name}'."
        ))
    }

    #[cfg(target_os = "windows")]
    {
        let tmp_path = std::env::temp_dir().join(format!(
            "desktop-billing-receipt-{}.bin",
            uuid::Uuid::new_v4()
        ));
        std::fs::write(&tmp_path, &bytes).map_err(|_| {
            AppError::Config("Could not write temporary receipt file for printing".to_string())
        })?;

        let mut last_err = String::new();
        let mut succeeded = true;
        for _ in 0..copies {
            let res = Command::new("powershell")
                .env("BILLING_PRINTER_NAME", &validated_name)
                .env("BILLING_RECEIPT_FILE", &tmp_path)
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "Get-Content -LiteralPath $env:BILLING_RECEIPT_FILE -Raw | Out-Printer -Name $env:BILLING_PRINTER_NAME",
                ])
                .output();
            match res {
                Ok(out) if out.status.success() => {}
                Ok(out) => {
                    succeeded = false;
                    last_err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                    break;
                }
                Err(_) => {
                    succeeded = false;
                    last_err = "Windows printer spooler unavailable".to_string();
                    break;
                }
            }
        }
        let _ = std::fs::remove_file(&tmp_path);
        if !succeeded {
            return Err(AppError::Config(format!(
                "Could not send job to '{validated_name}': {last_err}"
            )));
        }
        Ok(format!(
            "Sent {copies} copy/copies directly to '{validated_name}'."
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cups_lpstat_printers_and_default() {
        let sample = "\
printer EPSON_TM_T82 is idle.  enabled since Sun 27 Dec 2026
printer HP_LaserJet disabled since Sat 26 Dec 2026 -
\tUnplugged or turned off
system default destination: EPSON_TM_T82
";
        let printers = parse_lpstat_output(sample);
        assert_eq!(printers.len(), 2);
        assert_eq!(printers[0].name, "EPSON_TM_T82");
        assert!(printers[0].is_default);
        assert_eq!(printers[0].status, "ready");
        assert_eq!(printers[1].name, "HP_LaserJet");
        assert!(!printers[1].is_default);
        assert_eq!(printers[1].status, "offline");
    }

    #[test]
    fn parses_windows_powershell_json_single_and_array() {
        let single = r#"{"Name":"EPSON TM-T82 Receipt","Default":true,"PrinterStatus":0}"#;
        let p1 = parse_windows_printers_json(single);
        assert_eq!(p1.len(), 1);
        assert_eq!(p1[0].name, "EPSON TM-T82 Receipt");
        assert!(p1[0].is_default);
        assert_eq!(p1[0].status, "ready");

        let array = r#"[{"Name":"TVS RP-3200","Default":false,"PrinterStatus":"Normal"},{"Name":"HP Laser","Default":true,"PrinterStatus":0}]"#;
        let p2 = parse_windows_printers_json(array);
        assert_eq!(p2.len(), 2);
        assert_eq!(p2[1].name, "HP Laser");
        assert!(p2[1].is_default);
    }

    #[test]
    fn validates_printer_names_against_command_and_flag_injection() {
        assert_eq!(
            validate_printer_name("EPSON TM-T82 (Receipt)").unwrap(),
            "EPSON TM-T82 (Receipt)"
        );
        for bad in [
            "",
            "   ",
            "-o raw",
            "printer;rm -rf /",
            "printer|cat /etc/passwd",
            "printer\nnewline",
        ] {
            assert!(
                validate_printer_name(bad).is_err(),
                "expected '{bad}' to be rejected"
            );
        }
    }

    #[test]
    fn decodes_valid_base64_and_rejects_empty_or_malformed() {
        // Base64 of b"\x1b@Hello\n" -> "G0BIZWxsbwo="
        assert_eq!(decode_raw_payload("G0BIZWxsbwo=").unwrap(), b"\x1b@Hello\n");
        assert!(decode_raw_payload("").is_err());
        assert!(decode_raw_payload("!!!not-base64!!!").is_err());
    }
}
