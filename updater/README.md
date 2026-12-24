# Windows main updater with Dismiss

This is a **local customization**, not the official Pi installer. It upgrades the existing `pi-roam-update` layout on Windows x64. It does not initialize an installation, modify plugin sources, restart the server or publish anything.

## Install or refresh the updater

Prerequisites: the existing Windows main launcher and updater under `%LOCALAPPDATA%\Pi\install`, the updater's Node 26 binary, a working npm in the selected main build, Git, Rust with the MSVC linker, and network access. The build downloads and executes code from `earendil-works/pi` main and its locked dependencies. Only run it if you trust that source. Review the [native patch](../compat/pi-roam/dismiss.patch) and the updater before running the installer from this repository's root:

```powershell
node updater/install.mjs
pi-roam-update --check
pi-roam-update
```

The installer checks both existing launcher formats, snapshots the scripts and patch to a content-addressed directory, runs syntax checks and atomically switches `pi-roam-update.cmd`. It prints the path to the previous updater launcher. Re-running the installer with identical contents does not switch again. Editing the checkout later has no effect until you rerun the installer. To revert the updater itself, while no update is running, copy the saved `previous.cmd` over `%LOCALAPPDATA%\Pi\install\bin\pi-roam-update.cmd`.

## What the command does

1. Compare the full upstream commit and SHA-256 digest of the installed patch against the selected build's metadata. A stock build at the same commit still needs the patch. `--check` only compares these identities, not patch compatibility.
2. Clone main to a temporary directory, require the exact advertised commit and a clean checkout, then run `git apply --check` and apply the patch before building. No fallback to an unpatched build.
3. Build the Windows daemon, run the request Inbox server tests and package the workspaces with the upstream release lock. Keep Node and npm in the build. New and previous builds have separate directories.
4. Verify the bundled Dismiss API, window-hiding spawn options, real daemon handshake, npm and required plugins using a fresh temporary profile. Only then change the default `pi-roam.cmd`. A failing check leaves the previous selection unchanged.

The command keeps a shared `update.lock`. If an interrupted update leaves a stale file, first check whether the PID in the file is still running. Do not remove the lock during a build.

## Activate and recover

```powershell
pi-roam-update --test        # test selected build without touching your profile
pi-roam restart              # activate it when convenient
pi-roam-update --rollback    # test and select the recorded predecessor
pi-roam restart              # activate rollback
```

Rollback changes the executable, not your data, plugins or schema. Back up the stopped profile before activating a new upstream version. A stock rollback shows outstanding requests again. Follow the [plugin replacement guide](../compat/pi-roam/README.md) separately for Threads and GenUI.

Run `npm run test:updater` from the repository root for offline fixture tests. No Pi installation is needed for those tests.
