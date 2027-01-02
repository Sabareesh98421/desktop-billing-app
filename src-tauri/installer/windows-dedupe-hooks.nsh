; Windows NSIS pre-install deduplication hook.
; Removes any conflicting MSI or per-machine Desktop Billing install via fast Registry lookup
; (never uses slow Win32_Product; preserves user SQLite databases in %LOCALAPPDATA%\DesktopBilling\data).

!macro NSIS_HOOK_PREINSTALL
  nsExec::ExecToStack 'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$paths = @(''HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'', ''HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'', ''HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*''); Get-ItemProperty $paths -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like ''Desktop Billing*'' -and $_.UninstallString -match ''msiexec'' } | ForEach-Object { if ($_.PSChildName -match ''^\{[0-9A-Fa-f-]+\}$'') { Start-Process msiexec.exe -ArgumentList ''/x'', $_.PSChildName, ''/qn'', ''/norestart'' -Wait } }"'
  Pop $0
  Pop $1
!macroend
