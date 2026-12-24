# Personal dismissal on Pi Roam

The public SDK exposes request readers and reply actions, but no API to omit a request from the native Inbox, count and transcript together. `dismiss.patch` extends those surfaces rather than editing Ask, MCP and every other producer. The manual path defaults to [Pi `906b29b89b02`](https://github.com/earendil-works/pi/tree/906b29b89b027b56a5c9b5234ab01f23de399835). The [optional Windows updater](../../updater/README.md) pins the exact fetched commit for each run, checks patch compatibility and runs Inbox tests before selecting the build. Installing a plugin alone does not patch Pi.

## Behavior

- The server derives the person from the caller, verifies current eligibility, stores one private `(request, person)` row and invalidates only that person's view. Requests keep their original response policy, deadlines and delivery. A blocked agent stays blocked. Repeated writes and stale actions on settled requests are harmless.
- Dismissed requests do not count as actionable in pages, the Inbox count or Threads. Restore through the Dismissed tab or Show again in the transcript. A settled request goes to History, never back to Waiting. Inbox bulk action applies to the loaded snapshot. Threads bulk action applies to that session's current requests.
- GenUI does not use this API. Its own server table follows read access per session and stores a viewer-specific prompt identity and timestamp, not the contents. Use Panel > Dismissed prompts or Show again. A cached panel without stable source metadata can only be dismissed after a new operation. Static content and unfinished prompts do not get an ×.
- GenUI reply actions draft readable text for review; they never submit or steer. A missing, ambiguous or non-writable composer offers explicit copy. Native Ask still answers through its normal Submit button.

## Sources and replacement

| Private workspace | Source | Pi identity retained |
| --- | --- | --- |
| `threads/` | `@dbachelder/pi-roam-threads@0.6.0` from the installed package, excluding screenshots and local lock | `dbachelder.threads` |
| `genui/` | [T3-Venture-Labs-Limited/pi-roam-plugins](https://github.com/T3-Venture-Labs-Limited/pi-roam-plugins/tree/908adc502d54bd1f9b00f56f9bd892443086f837/genui) at `908adc502d54bd1f9b00f56f9bd892443086f837` | `superdao.genui` |

Use the root lock and Node 26.15.1. The workspace names are not npm publications. Keep just one source for each ID. Never point a live installation at a transient Git worktree. Before switching, record the old sources and launcher and back up the stopped profile. Stage the replacements under stable paths, switch sources while stopped, use the matching Pi build and restart. Confirm exactly one `Threads (Eysen)` and `Generative UI (Eysen)` loaded. Existing marks and tool names keep their keys. Revert by stopping, switching sources and launcher back, and restarting. The original plugins ignore the dismissal tables. The original Inbox can therefore show hidden requests again. Do not copy a test database over a user profile.

## Reproduce in isolation

From the plugin repository in PowerShell, with Git, Node, npm, Rust and Chromium available:

```powershell
$plugins = (Get-Location).Path
npm ci --ignore-scripts
npm run check
$env:CHROMIUM_BIN = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:PI_ROAM_BROWSER_TESTS = '1'
npm test -w threads -w genui
npm run test:page --workspaces --if-present
npm run test:original -w genui

$pi = Join-Path $env:TEMP ('pi-dismiss-' + [guid]::NewGuid())
git init $pi
git -C $pi config core.autocrlf false
git -C $pi config core.longpaths true
git -C $pi fetch --depth 1 https://github.com/earendil-works/pi.git 906b29b89b027b56a5c9b5234ab01f23de399835
git -C $pi checkout --detach FETCH_HEAD
node compat/pi-roam/patch.mjs $pi --check
node compat/pi-roam/patch.mjs $pi --apply
```

Stop on any nonzero exit. `--apply` only writes to the specified clean checkout. Build the patched checkout as described in Pi's `apps/roam/docs/developing.md`. For the tested Windows source build:

```powershell
Push-Location $pi
npm ci --ignore-scripts
npm --prefix packages/ai run hydrate-model-data
foreach ($name in 'telemetry','schema','chord','tui','codemode','mcp','ai','durable','env','agent') {
    $script = if ($name -eq 'ai') { 'build:offline' } else { 'build' }
    npm --prefix "packages/$name" run $script
    if ($LASTEXITCODE) { throw "Dependency failed: $name" }
}
node packages/env/scripts/build-daemon.mjs
node apps/roam/scripts/build-release.ts
Set-Location apps/roam
npx --no-install tsc --noEmit
$env:PI_DISMISS_PLUGINS = $plugins
$logs = Join-Path $env:TEMP ('dismiss-logs-' + [guid]::NewGuid())
New-Item -ItemType Directory -Force -Path "$logs/test/things", "$logs/plugins/coding/test" | Out-Null
node scripts/test.ts --logs $logs test/things/request-inbox.test.ts test/dismiss-threads.test.ts
foreach ($suite in 'requests-cards','requests-inbox.component','requests-make','requests-dismiss.component') {
    node scripts/test.ts --logs $logs "plugins/coding/test/$suite.test.tsx"
    if ($LASTEXITCODE) { throw "Suite failed: $suite" }
}
Pop-Location
```

The component fixtures exclude `pi.ssh` on Windows because its runtime explicitly fails activation there. The optional integration test uses both actual forks and a private server, not a production profile. For a replacement rehearsal, set `PI_ORIGINAL_THREADS` and `PI_ORIGINAL_GENUI` to clean upstream source directories and `PI_STOCK_CLI` to the unpatched `dist/pi-roam.js` at the pinned revision. These checks use fresh temporary data, not the default Pi:

```powershell
node --import @earendil-works/pi-roam/v1/testing/register --test compat/pi-roam/marks.test.ts
node compat/pi-roam/smoke.mjs $env:PI_STOCK_CLI "$pi/apps/roam/dist/pi-roam.js" $env:PI_ORIGINAL_THREADS $env:PI_ORIGINAL_GENUI
```

The mark test writes a private snooze mark through the original plugin, reads it after switching to the fork, writes a settled mark and reads it after switching back. The smoke check verifies both source pairs across stock, patched, patched restart and stock rollback. Neither command installs a production build or modifies the updater.
