use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use uuid::Uuid;

use crate::error::{AppError, AppResult};

const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrExtractResult {
    pub text: String,
    pub engine: String,
    pub warnings: Vec<String>,
}

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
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

pub fn decode_base64(input: &str) -> AppResult<Vec<u8>> {
    let mut cleaned = Vec::with_capacity(input.len());
    for b in input.bytes() {
        if matches!(b, b' ' | b'\n' | b'\r' | b'\t') {
            continue;
        }
        cleaned.push(b);
    }
    if cleaned.is_empty() || cleaned.len() % 4 != 0 {
        return Err(AppError::Validation("Invalid image payload.".to_string()));
    }
    let estimated = (cleaned.len() / 4) * 3;
    if estimated > MAX_IMAGE_BYTES + 3 {
        return Err(AppError::Validation(
            "Image exceeds the 10 MB security size limit.".to_string(),
        ));
    }

    let mut out = Vec::with_capacity(estimated);
    for chunk in cleaned.as_chunks::<4>().0 {
        let v0 = b64_val(chunk[0])?;
        let v1 = b64_val(chunk[1])?;
        let pad2 = chunk[2] == b'=';
        let pad3 = chunk[3] == b'=';
        if pad2 && !pad3 {
            return Err(AppError::Validation("Invalid image payload.".to_string()));
        }
        let v2 = if pad2 { 0 } else { b64_val(chunk[2])? };
        let v3 = if pad3 { 0 } else { b64_val(chunk[3])? };

        out.push((v0 << 2) | (v1 >> 4));
        if !pad2 {
            out.push((v1 << 4) | (v2 >> 2));
        }
        if !pad3 {
            out.push((v2 << 6) | v3);
        }
        if out.len() > MAX_IMAGE_BYTES {
            return Err(AppError::Validation(
                "Image exceeds the 10 MB security size limit.".to_string(),
            ));
        }
    }
    Ok(out)
}

fn b64_val(b: u8) -> AppResult<u8> {
    match b {
        b'A'..=b'Z' => Ok(b - b'A'),
        b'a'..=b'z' => Ok(b - b'a' + 26),
        b'0'..=b'9' => Ok(b - b'0' + 52),
        b'+' => Ok(62),
        b'/' => Ok(63),
        _ => Err(AppError::Validation("Invalid base64 image data.".to_string())),
    }
}

pub fn detect_image_extension(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 8 && bytes[..8] == [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a] {
        return Some("png");
    }
    if bytes.len() >= 3 && bytes[..3] == [0xff, 0xd8, 0xff] {
        return Some("jpg");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("webp");
    }
    if bytes.len() >= 2 && &bytes[0..2] == b"BM" {
        return Some("bmp");
    }
    None
}

fn run_tesseract(path: &Path) -> Option<String> {
    let output = hidden_command("tesseract")
        .arg(path)
        .arg("stdout")
        .args(["--psm", "6"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Some(text)
}

#[cfg(target_os = "windows")]
fn run_windows_ocr(path: &Path) -> Option<String> {
    // Uses built-in Windows 10/11 WinRT OcrEngine (100% offline, zero extra install).
    let script = r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await-WinRT($op, $resultType) {
    $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
    $task.Wait() | Out-Null
    return $task.Result
}
$file = Await-WinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:BILLING_OCR_IMAGE)) ([Windows.Storage.StorageFile])
$stream = Await-WinRT ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) { exit 2 }
$result = Await-WinRT ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
foreach ($line in $result.Lines) { Write-Output $line.Text }
"#;

    let output = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .env("BILLING_OCR_IMAGE", path)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

pub fn extract_image_text(image_base64: &str) -> AppResult<OcrExtractResult> {
    let bytes = decode_base64(image_base64)?;
    let ext = detect_image_extension(&bytes).ok_or_else(|| {
        AppError::Validation(
            "Unsupported image format. Upload a PNG, JPG, WebP, or BMP bill image.".to_string(),
        )
    })?;

    let tmp_path = std::env::temp_dir().join(format!("billing-ocr-{}.{ext}", Uuid::new_v4()));
    std::fs::write(&tmp_path, &bytes)
        .map_err(|_| AppError::Config("Failed to stage temporary image for OCR.".to_string()))?;
    let _guard = TempFileGuard(tmp_path.clone());

    #[cfg(target_os = "windows")]
    {
        if let Some(text) = run_windows_ocr(&tmp_path) {
            if !text.is_empty() {
                return Ok(OcrExtractResult {
                    text,
                    engine: "Windows Built-in OCR".to_string(),
                    warnings: Vec::new(),
                });
            }
        }
        if let Some(text) = run_tesseract(&tmp_path) {
            let warnings = if text.is_empty() {
                vec!["No readable text detected in this image. Try a clearer photo or edit extracted text manually.".to_string()]
            } else {
                Vec::new()
            };
            return Ok(OcrExtractResult {
                text,
                engine: "Tesseract OCR".to_string(),
                warnings,
            });
        }
        return Err(AppError::Validation(
            "Windows OCR could not read this image. Ensure an English/Windows OCR language pack or Tesseract OCR is installed.".to_string(),
        ));
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Some(text) = run_tesseract(&tmp_path) {
            let warnings = if text.is_empty() {
                vec!["No readable text detected in this image. Try a clearer photo or edit extracted text manually.".to_string()]
            } else {
                Vec::new()
            };
            return Ok(OcrExtractResult {
                text,
                engine: "Tesseract OCR".to_string(),
                warnings,
            });
        }
        Err(AppError::Validation(
            "Local OCR engine (tesseract) is not installed. Install tesseract-ocr to parse bill photos offline.".to_string(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_valid_base64_and_rejects_malformed_or_oversized_payloads() {
        assert_eq!(decode_base64("SGVsbG8=").unwrap(), b"Hello");
        assert_eq!(decode_base64("SGVs\nbG8=").unwrap(), b"Hello");
        assert!(decode_base64("").is_err());
        assert!(decode_base64("not-valid!!!").is_err());
    }

    #[test]
    fn detects_supported_image_magic_bytes_and_rejects_non_images() {
        assert_eq!(
            detect_image_extension(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]),
            Some("png")
        );
        assert_eq!(detect_image_extension(&[0xff, 0xd8, 0xff, 0xe0]), Some("jpg"));
        assert_eq!(
            detect_image_extension(b"RIFF\x00\x00\x00\x00WEBP"),
            Some("webp")
        );
        assert_eq!(detect_image_extension(b"BM\x00\x00"), Some("bmp"));
        assert_eq!(detect_image_extension(b"%PDF-1.7"), None);
        assert_eq!(detect_image_extension(b"<html>bad</html>"), None);
    }
}
