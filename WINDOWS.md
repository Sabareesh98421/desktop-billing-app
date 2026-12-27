# Desktop Billing on Windows

For a Windows 11 PC with 6 GB of RAM and a 1 TB hard drive, use the **x64 setup EXE** if the processor is Intel or AMD. For a Snapdragon or other ARM processor, use the **ARM64 setup EXE**. Check **Settings → System → About → System type** if unsure.

| Windows installation | Setup EXE | Native release build |
| --- | --- | --- |
| Windows 11 or 10, 64-bit Intel or AMD | x64 | `x86_64-pc-windows-msvc` |
| Windows 11 on ARM | ARM64 | `aarch64-pc-windows-msvc` |
| Windows 10, 32-bit Intel or AMD | x86 | `i686-pc-windows-msvc` |

These are build targets. Windows 7, 8 and 8.1 are outside the supported range for this build.

## Installation and storage

1. Run one setup EXE to install either for all users on the PC (global / per-machine) or for the current Windows account. The release workflow also builds per-machine MSI installers for x64 and x86 deployment. Use one installer format per machine.
2. The installer includes the [WebView2 bootstrapper](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution). If the runtime is missing, installation needs internet access. For a disconnected PC, install the matching [Evergreen Standalone Installer](https://developer.microsoft.com/en-us/microsoft-edge/webview2/) before running setup.
3. Leave optional local AI off on a 6 GB machine to keep RAM available for billing. The default is off. No model or Ollama installation is required.

Fresh installations use `%LOCALAPPDATA%\Desktop Billing Data\data\billing.db`. Separate Windows accounts have separate default databases. If there is no database there and an existing `data\billing.db` is beside the executable, the app continues using that file. An explicit absolute SQLite path or SQLite connection URL overrides the default. Before upgrading, close the app and back up the entire active data folder, including any WAL files. Keep using the same Windows account.

## Mandatory In-App Updates (While Working)

Desktop Billing checks for mandatory updates automatically on startup and every 30 minutes in the background while you continue billing or managing inventory:

- Active billing carts, held bills, and unsaved import tables are auto-saved so applying an update never discards work in progress.
- When signed updater packages are published, updates download silently in the background with a slim top progress bar; finish saving your active bill, then click **Install & Relaunch**.
- You can also inspect your current version, release notes, or trigger a manual check under **Settings → General → Application Updates**.
- If running completely offline, download the matching setup EXE/MSI from GitHub Releases on another PC and install over the same Windows account (your database in `%LOCALAPPDATA%\Desktop Billing Data\data\billing.db` is preserved).

## Rebuild on Windows

Use a development PC with Node 22, stable Rust, and [Tauri's Windows prerequisites](https://v2.tauri.app/start/prerequisites/). Include the Visual Studio C++ ARM64 build tools when targeting ARM64. Run the relevant commands from the project root.

```powershell
npm ci
npm run check
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
rustup target add x86_64-pc-windows-msvc i686-pc-windows-msvc aarch64-pc-windows-msvc
npm run tauri -- build --ci --target x86_64-pc-windows-msvc --bundles 'msi,nsis' -- --locked
npm run tauri -- build --ci --target i686-pc-windows-msvc --bundles 'msi,nsis' -- --locked
npm run tauri -- build --ci --target aarch64-pc-windows-msvc --bundles nsis -- --locked
```

Find installers under `src-tauri\target\<target>\release\bundle\`. See the [Tauri Windows installer guide](https://v2.tauri.app/distribute/windows-installer/) for cross-compilation and WebView2 options.

## Check on the target PC

Use an isolated test account with an empty database. Launch from the Start menu, check the inventory and reports screens, restart from a shortcut with a different working directory, and confirm the same database opens. Verify startup with the network disconnected after WebView2 is installed. Check Task Manager for memory and disk activity while using the application alongside the other programs normally open at the till.
