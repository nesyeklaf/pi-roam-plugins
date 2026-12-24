# Move local installations to packages/

Pi Roam tracks each local source by its full path. The plugin IDs are unchanged. Installing both locations at once is not supported. Removing a source stops that plugin, but does not remove session history.

## Before updating

1. Finish active edits and agent work. Save drafts. Check `git status --short` and `pi-roam plugin sources --json` privately. Record the exact old paths, enabled state and `git rev-parse HEAD`. Do not share source listings or sign-in links.
2. If you have local changes, save them before continuing. For the last layout before this move, the Git commit is `512bbcb`.
3. Keep the old checkout in place. Clone the merged revision in a **second** directory, then run `npm ci --ignore-scripts` and `npm run check` there. This is the simplest way to keep the previous version ready for rollback.

```sh
git clone https://github.com/nesyeklaf/pi-roam-plugins.git pi-roam-plugins-new
cd pi-roam-plugins-new
npm ci --ignore-scripts
npm run check
```

## Switch one source at a time

For an installation added through Plugins or the CLI, run these commands from the **new** checkout. Use your actual old paths. The example assumes sibling directories. Skip anything you never installed. Do not copy these commands for sources managed in `pi.json` or by device policy. Update those through their original configuration instead.

```sh
pi-roam plugin remove ../pi-roam-plugins/fork
pi-roam plugin install ./packages/fork
pi-roam plugin list
```

Verify `roamkit.fork` loaded and the fork icon appears in an idle test session. Repeat with `edit-message` and `session-link` in place of `fork`, checking `roamkit.edit-message` and `roamkit.session-link`. Test Abort and the session context menu. Restore any previously disabled switches. Keep `david.edit-message` off if you use the new editor. Keep the new directory in place while Roam uses it.

If you need to keep the **same checkout path**, make a separate rollback checkout at the recorded commit first. Remove the affected old sources while their paths still exist. Fast-forward the original checkout, run `npm ci --ignore-scripts`, then install the new `./packages/…` folders. Expect a short interruption to all removed plugins. Never move a folder still registered in Roam.

## Roll back

Stop at the first failure. Check `pi-roam plugin sources --json`. Remove only the new source if it is listed. Install the previous plugin directory from the retained checkout and check the plugin list and UI again. Do not delete the checkout that now supplies the plugin. No change to session data or Git history is needed.
