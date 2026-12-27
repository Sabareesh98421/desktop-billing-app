# Release & Mandatory Update Runbook

This guide defines the mandatory workflow for reviewing changes, merging pull requests **without force push**, publishing documented GitHub releases, and operating the non-disruptive in-app updater.

---

## 0. Supported Platform Categories & License

### Platform & CPU Architecture Matrix
> Note: `x86_64` (`x64` / `amd64`) runs on **both Intel and AMD 64-bit CPUs** — not AMD-only. All uploaded assets are explicitly prefixed with `<os>-<cpu_arch>-` so every CPU architecture is cleanly separated.

| Platform | CPU Architecture | Package Manager / Format | Supported OS / Version | Release Artifacts |
| --- | --- | --- | --- | --- |
| **Windows** | `x86_64` (64-bit Intel & AMD) | NSIS / MSI | Windows 10 / 11 (64-bit) | `windows-x86_64-*setup.exe`, `windows-x86_64-*.msi` |
| **Windows** | `x86` / `i686` (32-bit Intel & AMD) | NSIS / MSI | Windows 10 (32-bit) | `windows-x86-*setup.exe`, `windows-x86-*.msi` |
| **Windows** | `arm64` / `aarch64` (Snapdragon / ARM) | NSIS | Windows 11 on ARM | `windows-arm64-*setup.exe` |
| **Linux** | `x86_64` (64-bit Intel & AMD) | `apt` (`deb`), `dnf`/`zypper` (`rpm`), Portable (`AppImage`) | Ubuntu 22.04+, Debian 12+, Fedora 39+, Arch | `linux-x86_64-*.deb`, `linux-x86_64-*.rpm`, `linux-x86_64-*.AppImage` |
| **Linux** | `arm64` / `aarch64` (ARM64) | `apt` (`deb`), `dnf`/`zypper` (`rpm`), Portable (`AppImage`) | Ubuntu/Debian/Fedora ARM64, Raspberry Pi OS 64-bit | `linux-arm64-*.deb`, `linux-arm64-*.rpm`, `linux-arm64-*.AppImage` |
| **Mobile (Android)** | `arm64-v8a`, `armeabi-v7a`, `x86_64` | Separate per-ABI `.apk` | **Min: Android 7.0 (API 24)** · **Target: Android 14 (API 34)** · Tested to Android 15 (API 35) | `android-arm64-v8a-*.apk`, `android-armeabi-v7a-*.apk`, `android-x86_64-*.apk` |

### License Terms Included with Every Release
Every release ships under [`LICENSE`](../LICENSE) (**Proprietary Internal-Use License — Copyright © 2026 Padmanabhan**):
- **Prasath** (and authorized store staff) may install, run, update, and use the application for Prasath's internal business operations.
- **Selling, reselling, sublicensing, leasing, or redistributing** this application is strictly prohibited.

---

## 1. Mandatory Non-Disruptive Application Updates

Every desktop release supports **mandatory background updates while the user continues working**:

1. **Background Check:** On startup (1.5s after mount) and every 30 minutes, `UpdateBanner.svelte` calls `checkForMandatoryUpdate()`.
2. **Background Download (Zero Disruption):**
   - When signed Tauri updater artifacts (`latest.json` + `.sig`) are published on GitHub Releases, `@tauri-apps/plugin-updater` downloads the update silently in the background while the cashier keeps working.
   - All active working state (billing cart, held bills, import tables, filters) is auto-persisted to local storage/SQLite so applying an update never discards work.
3. **Mandatory Apply:** Once downloaded, the non-dismissible top banner prompts the user to finish saving their current bill and click **Install & Relaunch** (`update.install()` + `@tauri-apps/plugin-process` `relaunch()`).
4. **Fallback Path:** If `TAURI_SIGNING_PRIVATE_KEY` has not yet been provisioned or the app runs unsigned, `checkGitHubLatestRelease()` checks the latest GitHub Release tag and presents the same mandatory banner with a direct download link.

### One-Time Signed Updater Key Setup (Maintainer)

To enable silent signed in-app upgrades via `latest.json`:

```bash
# 1. Generate a Tauri v2 Ed25519 signing key pair (store private key safely outside the repo)
npx tauri signer generate -w ~/.tauri/desktop-billing.key

# 2. Add GitHub Actions repository secrets (never commit private keys!):
#    TAURI_SIGNING_PRIVATE_KEY          = contents of ~/.tauri/desktop-billing.key
#    TAURI_SIGNING_PRIVATE_KEY_PASSWORD = password chosen during key generation

# 3. Add the public key from ~/.tauri/desktop-billing.key.pub to src-tauri/tauri.conf.json:
#    "plugins": {
#      "updater": {
#        "pubkey": "<PUBLIC_KEY_CONTENT>",
#        "endpoints": [
#          "https://github.com/Sabareesh98421/desktop-billing-app/releases/latest/download/latest.json"
#        ]
#      }
#    }
```

When `TAURI_SIGNING_PRIVATE_KEY` is present in GitHub Actions secrets, `.github/workflows/release.yml` automatically passes `createUpdaterArtifacts: true`, uploads `.sig` files, and generates & publishes `latest.json` on the GitHub Release.

---

## 2. GitHub Issue, PR & No-Force-Push Workflow (`gh` CLI)

Reference: Official GitHub CLI documentation (`https://cli.github.com/manual/`).

### Strict Rules
- **Log every review finding as a GitHub Issue** before/during fixing.
- **Work on branches** (`fix/issue-<N>-...` or `feat/...`) — never commit directly to `main`.
- **NEVER force push** (`git push --force`, `git push -f`, or `--force-with-lease` are strictly forbidden). Resolve branch divergence with `git fetch origin && git merge origin/main` and push forward-only commits.

### Standard Commands

```bash
# 1. File an issue discovered during review or QA
gh issue create \
  --title "fix(scope): concise description" \
  --body "Steps to reproduce, expected behavior, and acceptance criteria"

# 2. Create a clean branch from latest main
git checkout main
git pull --ff-only origin main
git checkout -b fix/issue-123-short-name

# 3. Commit verified changes and push normally (NO --force)
git add <files>
git commit -m "fix(scope): concise summary"
git push -u origin fix/issue-123-short-name

# 4. Open a Pull Request linking the issue
gh pr create \
  --base main \
  --head fix/issue-123-short-name \
  --title "fix(scope): concise summary" \
  --body "Closes #123

## Summary
- ...

## Verification
- npm run check && npm test && npm run build
- cargo test --locked --manifest-path src-tauri/Cargo.toml
- cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings"

# 5. Merge cleanly without force push and sync local main
gh pr merge fix/issue-123-short-name --squash --delete-branch
git checkout main
git pull --ff-only origin main
```

---

## 3. Release Preparation Checklist

Before cutting any release tag (`vX.Y.Z`):

1. **Confirm all target issues are closed** via merged PRs:
   ```bash
   gh issue list --state open
   ```
2. **Bump version consistently** across all manifests (via a PR, never force push):
   - `package.json` (`"version": "X.Y.Z"`)
   - `package-lock.json` (`npm install --package-lock-only`)
   - `src-tauri/tauri.conf.json` (`"version": "X.Y.Z"`)
   - `src-tauri/Cargo.toml` (`version = "X.Y.Z"`)
   - `src-tauri/Cargo.lock` (`cargo check --offline --manifest-path src-tauri/Cargo.toml`)
3. **Update Release Documentation:**
   - Add the new `[X.Y.Z] - YYYY-MM-DD` section to `CHANGELOG.md` with Added / Fixed / Changed bullets and issue/PR references.
   - Update `README.md` and `WINDOWS.md` if installation, shortcuts, or upgrade steps changed.
4. **Run Full Local Verification:**
   ```bash
   npm run check
   npm test
   npm run build
   cargo test --locked --manifest-path src-tauri/Cargo.toml
   cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
   ```
5. **Tag & Publish Release:**
   ```bash
   git checkout main
   git pull --ff-only origin main
   git tag -a vX.Y.Z -m "Release vX.Y.Z"
   git push origin vX.Y.Z
   ```
   Pushing `vX.Y.Z` triggers `.github/workflows/release.yml`, which:
   - Extracts the `[X.Y.Z]` section from `CHANGELOG.md` into the GitHub Release notes (`gh release create --notes-file` / `gh release edit --notes-file`).
   - Builds and uploads Windows (`x64`, `x86`, `ARM64` MSI/NSIS), Linux (`deb`, `AppImage`), and Android (`apk`) installers.
   - Uploads `.sig` files and `latest.json` when signing keys are configured.
6. **Verify Published Release:**
   ```bash
   gh release view vX.Y.Z
   ```
   Confirm release notes render cleanly, all platform installers are attached, and running an older installed version detects the mandatory update in-app without interrupting active billing work.
