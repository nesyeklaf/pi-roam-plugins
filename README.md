# Pi Roam Plugins

Three standalone packages and two private replacement workspaces for [Pi Roam](https://docs.earendil.com/pi/latest/roam). Install only the ones you want. These are not Pi CLI extensions.

**Not yet published to npm.** Use a local checkout for now. Already using the old folder layout? Follow the [migration guide](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/docs/migration.md) before updating.

## [Fork from here](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/fork)

Try a different follow-up in a **private session**. The original conversation stays intact. Both sessions share the same files.

[![Fork from here beside a message in the main conversation](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/fork/assets/screenshot.png)](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/fork)

## [Edit Message](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/edit-message)

Revise your own prompt in the native composer. Abort keeps your draft and history. Send changes the active branch **for everyone** in the session.

[![A prompt open for editing in the native composer with Abort and Send controls](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/edit-message/assets/screenshot.png)](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/edit-message)

## [Copy session link](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/session-link)

Copy a link from the Coding sidebar **without opening the session**. The link does not grant access.

<a href="https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/session-link"><img width="320" alt="Copy session link in a session’s Coding sidebar menu" src="https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/session-link/assets/screenshot.png"></a>

## [Threads](threads/) and [GenUI](genui/)

These two forks **replace** their upstream plugins rather than running beside them. Their Pi IDs stay the same so existing tool references and sidebar marks keep their names.

- Threads: dismiss one request, choose from several, or dismiss all current requests in one session. Undo in the sidebar or restore through the Inbox. Native dismissal requires the [Pi Roam patch](compat/pi-roam/README.md); stock builds keep their original Needs you behavior.
- GenUI: a reply action puts editable text into the current composer. Only Send delivers it. Hide a prompt with × and restore it from the transcript or panel, without messaging the agent. This works independently of the Pi patch.

See [compatibility, isolated testing and rollback](compat/pi-roam/README.md) before switching sources.

The optional [Windows updater](updater/README.md) applies and tests the native patch as part of a local Pi build. It does not install plugins or publish packages.

## Install

Tested with Pi Roam 1.11.0. All three packages target `^1.11.0`. Run the commands as a Pi owner with Pi Roam running. Choose one source per plugin. If you use `david.edit-message`, [disable it first](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/edit-message#switching-from-davidedit-message) to avoid two pencil actions.

### Local checkout

```sh
git clone https://github.com/nesyeklaf/pi-roam-plugins.git
cd pi-roam-plugins
```

From the repository root, run only the lines you need. Keep the checkout in place: Pi Roam loads these folders directly.

```sh
pi-roam plugin install ./packages/fork
pi-roam plugin install ./packages/edit-message
pi-roam plugin install ./packages/session-link
```

### npm (pending publication)

After each package’s first release, install it directly without a checkout:

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-fork
pi-roam plugin install npm:@nesyeklaf/pi-roam-edit-message
pi-roam plugin install npm:@nesyeklaf/pi-roam-session-link
```

## Updates

- **Local:** From the checkout root, run `git pull --ff-only`, then `pi-roam apply`. If dependencies changed, run `npm ci --ignore-scripts` before applying. Review other pending plugin changes first: Apply is not limited to this repository.
- **npm:** Update the individual source in **Plugins**. Packages have independent versions. See the [changelog](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/CHANGELOG.md) for each package’s history.

## Development

Use Node.js 26.15.1 or later. Run these commands from the repository root, not an installed plugin folder. For browser tests, set `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` to the absolute path of Chrome or Chromium.

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run test:integration
npm run verify:packages
```

[Contributing](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/CONTRIBUTING.md) · [Security](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/SECURITY.md) · [Releasing](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/docs/releasing.md)

## Credits and license

The replacement workspaces preserve their upstream identities and licenses: [Threads](threads/LICENSE) by Dan Bachelder and [GenUI](genui/LICENSE) by Superdao. See [GenUI notices](genui/NOTICE), [bundled dependencies](genui/licenses/bundled.md) and [the Pi Roam license](compat/pi-roam/LICENSE).

Fork from here adapts [David Gasquez’s Duplicate Session](https://github.com/davidgasquez/dotfiles/tree/a8b052b9e5728ee83f5f143e302048e433b98649/modules/agents/pi-roam/plugins/duplicate-session). Edit Message adapts [David Gasquez’s Edit Message](https://github.com/davidgasquez/dotfiles/tree/0374c64bf7b6ba85344e46a53b08052a5b47ae10/modules/agents/pi-roam/plugins/edit-message). Copy session link is by nesyeklaf. [MIT license](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/LICENSE).
