# Pi Roam plugins

Start a private conversation from an earlier message, revise a prompt, or link to another session. Each plugin works independently in [Pi Roam](https://docs.earendil.com/pi/latest/roam), not in the Pi CLI.

## Install

Only Pi owners can install plugins. If Pi Roam isn't running, start it with `pi-roam start`.

Choose the npm command for each plugin you want, or [install from a local checkout](#local-checkout) instead.

### [Fork from here](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/fork)

Try a different follow-up without changing the original conversation. The new session is private, but **both sessions use the same files**.

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-fork
```

[![Fork from here beside a reply](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/fork/assets/screenshot.png)](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/fork)

### [Edit Message](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/edit-message)

Edit a prompt you sent earlier. **Abort** brings back your draft. **Send** switches everyone to a new branch. Later messages stay on the original branch, out of view.

If you use `david.edit-message`, [turn it off first](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/edit-message#switching-from-davidedit-message) to avoid two pencil buttons.

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-edit-message
```

[![Editing a prompt in the Pi Roam composer](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/edit-message/assets/screenshot.png)](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/edit-message)

### [Copy session link](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/session-link)

Right-click a session in the Coding sidebar and choose **Copy session link**. Your current session stays open. The link doesn't grant access.

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-session-link
```

<a href="https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/session-link"><img width="320" alt="Copy session link in the Coding sidebar menu" src="https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/session-link/assets/screenshot.png"></a>

### Local checkout

If you installed a plugin before its folder moved to `packages/`, [follow the migration guide](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/docs/migration.md) before updating. For a new checkout, clone the repository once:

```sh
git clone https://github.com/nesyeklaf/pi-roam-plugins.git
cd pi-roam-plugins
```

Run only the commands you need. Keep the checkout where it is. Pi Roam loads the plugins directly from these folders.

```sh
pi-roam plugin install ./packages/fork
pi-roam plugin install ./packages/edit-message
pi-roam plugin install ./packages/session-link
```

## Updates

**From npm:** Open **Plugins** and update the package you want. You can check the latest version of each package on npm: [Fork from here](https://www.npmjs.com/package/@nesyeklaf/pi-roam-fork), [Edit Message](https://www.npmjs.com/package/@nesyeklaf/pi-roam-edit-message), [Copy session link](https://www.npmjs.com/package/@nesyeklaf/pi-roam-session-link).

**Local checkout:** Run `git pull --ff-only` in the repository. If dependencies changed, run `npm ci --ignore-scripts`. Review pending changes in **Plugins** before running `pi-roam apply`. It also applies changes to plugins outside this repository.

## Compatibility

We tested all three plugins with Pi Roam 1.11.0 on Windows and Linux. They also support later 1.x versions (`^1.11.0`).

## Development

Use Node.js 26.15.1 or later. To run browser tests, set `PI_ROAM_BROWSER_TESTS=1` and point `CHROMIUM_BIN` to your Chrome or Chromium executable.

Run these commands from the repository root:

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run test:integration
npm run verify:packages
```

The integration test runs all three plugins together. The package check installs each plugin on its own, first from the checkout and then from the archive that npm would publish.

[Contributing](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/CONTRIBUTING.md) · [Security](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/SECURITY.md) · [Release process](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/docs/releasing.md) · [Changelog](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/CHANGELOG.md)

## Credits and license

nesyeklaf based Fork from here on [David Gasquez’s Duplicate Session](https://github.com/davidgasquez/dotfiles/tree/a8b052b9e5728ee83f5f143e302048e433b98649/modules/agents/pi-roam/plugins/duplicate-session) and Edit Message on [David Gasquez’s Edit Message](https://github.com/davidgasquez/dotfiles/tree/0374c64bf7b6ba85344e46a53b08052a5b47ae10/modules/agents/pi-roam/plugins/edit-message). nesyeklaf wrote Copy session link.

[MIT license](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/LICENSE).
