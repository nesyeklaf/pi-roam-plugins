# Pi Roam plugins

Start a private conversation from an earlier message, revise a prompt, link to another session, keep long sessions within the context window, choose how your agents work, or give Pi Roam a calmer look. Each plugin works independently in [Pi Roam](https://docs.earendil.com/pi/latest/roam), not in the Pi CLI.

## Install

Choose the npm command for each plugin you want, or [install from a local checkout](#local-checkout) instead.

### [Fork from here](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/fork)

Try a different follow-up without changing the original conversation. The new session is private, but **both sessions use the same files**.

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-fork
```

[![Clicking Fork below a prompt opens a private session without the later reply](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/fork/assets/demo.gif)](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/fork)

### [Edit Message](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/edit-message)

Edit a prompt you sent earlier. **Abort** brings back your draft. **Send** switches everyone to a new branch. Later messages stay on the original branch, out of view.

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-edit-message
```

[![Clicking the pencil, revising a prompt and choosing Abort to discard the edit](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/edit-message/assets/demo.gif)](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/edit-message)

### [Copy session link](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/session-link)

Right-click a session in the Coding sidebar and choose **Copy session link**. Your current session stays open. The link doesn't grant access.

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-session-link
```

<a href="https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/session-link"><img width="320" alt="Copying a link from the sidebar without opening the session" src="https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/session-link/assets/demo.gif"></a>

### [Pi Context](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/context)

Keep long sessions within the model's context window. Old tool output and finished work get shorter in each request, while the saved conversation stays unchanged. Its historian makes **additional model calls** that use your provider quota.

Not yet on npm. Use a [local checkout](#local-checkout) for now. After the first release:

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-context
```

<a href="https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/context"><img width="320" alt="The Pi Context side pane with a standing rule, historian usage and cuts" src="https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/context/assets/screenshot.png"></a>

### [Model Picker](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/model-picker)

Set model, reasoning, speed, delegation and tool permission in one panel. It **replaces Pi Roam's picker for everyone** on your Pi. Fast and Ultra use more of your quota.

Not yet on npm. Use a [local checkout](#local-checkout) for now. After the first release:

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-model-picker
```

<a href="https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/model-picker"><img width="420" alt="Applying a setup, switching on Ultra for Overdrive and choosing a permission" src="https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/model-picker/assets/demo.gif"></a>

### [Branches](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/branches)

Start a session in the repository folder or in its own Git worktree, and switch, rename or remove it later. The agent waits until Git has finished. **A switch in the repository folder changes the files for everyone who uses that folder.**

Not yet on npm. Use a [local checkout](#local-checkout) for now. After the first release:

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-branches
```

<a href="https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/branches"><img width="420" alt="Choosing a new worktree on the start screen and sending the first message" src="https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/branches/assets/demo.gif"></a>

### [Workbench](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/workbench)

Give all of Pi Roam a calm graphite look, dark and light, for **everyone on your Pi**. Only the appearance changes. A palette from the Themes plugin keeps its own colours.

Not yet on npm. Use a [local checkout](#local-checkout) for now. After the first release:

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-workbench
```

[![A session beside its changes in the Workbench look, first dark, then light](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/workbench/assets/demo.gif)](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/workbench)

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
pi-roam plugin install ./packages/context
pi-roam plugin install ./packages/model-picker
pi-roam plugin install ./packages/branches
pi-roam plugin install ./packages/workbench
```

## Updates

**From npm:** Open **Plugins** and update the package you want. You can check the latest version of each package on npm: [Fork from here](https://www.npmjs.com/package/@nesyeklaf/pi-roam-fork), [Edit Message](https://www.npmjs.com/package/@nesyeklaf/pi-roam-edit-message), [Copy session link](https://www.npmjs.com/package/@nesyeklaf/pi-roam-session-link).

**Local checkout:** Run `git pull --ff-only` in the repository. If dependencies changed, run `npm ci --ignore-scripts`. Review pending changes in **Plugins** before running `pi-roam apply`. It also applies changes to plugins outside this repository.

## Compatibility

We tested the plugins with Pi Roam 1.11.0 on Windows and Linux, Model Picker and Workbench so far only on Windows. They also support later 1.x versions (`^1.11.0`).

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

The integration test runs Fork from here, Edit Message, Copy session link, Model Picker and Workbench together. The package check installs each plugin on its own, first from the checkout and then from the archive that npm would publish.

[Contributing](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/CONTRIBUTING.md) · [Security](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/SECURITY.md) · [Release process](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/docs/releasing.md) · [Changelog](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/CHANGELOG.md)

## Credits and license

I maintain two hard forks of David Gasquez’s plugins so I can develop new features independently:

- **Fork from here** is based on [Duplicate Session](https://github.com/davidgasquez/dotfiles/tree/a8b052b9e5728ee83f5f143e302048e433b98649/modules/agents/pi-roam/plugins/duplicate-session).
- **Edit Message** is based on [the original Edit Message](https://github.com/davidgasquez/dotfiles/tree/0374c64bf7b6ba85344e46a53b08052a5b47ae10/modules/agents/pi-roam/plugins/edit-message).

**Copy session link**, **Model Picker** and **Workbench** are original plugins by nesyeklaf. Workbench includes the [IBM Plex](https://github.com/IBM/plex) fonts under the [SIL Open Font License](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/workbench/fonts/OFL-sans.txt). **Pi Context** ports nesyeklaf's [CLI extension](https://github.com/nesyeklaf/pi-context/tree/98942ed).

[MIT license](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/LICENSE).
