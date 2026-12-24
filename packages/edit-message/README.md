# Edit Message

Revise your own prompt in Pi Roam’s native composer without losing your regular draft. **Send changes the active conversation for everyone in the session.**

![A prompt open for editing in the native composer with Abort and Send controls](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/edit-message/assets/screenshot.png)

## Install

**Not yet published to npm.** Install as a Pi owner with Pi Roam running. Choose one source for `roamkit.edit-message`; no other package from this repository is required. If you use `david.edit-message`, disable it first (see below).

**Local checkout:** Run the install command from the repository root. Keep the checkout in place: Pi Roam loads the folder directly. For an existing installation under the old layout, use the [migration guide](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/docs/migration.md) instead.

```sh
git clone https://github.com/nesyeklaf/pi-roam-plugins.git
cd pi-roam-plugins
pi-roam plugin install ./packages/edit-message
```

**npm (pending publication):** After the first release, no checkout is needed:

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-edit-message
```

### Switching from david.edit-message

The original plugin changes branches when you click its pencil. To avoid two pencil actions, turn it off before installing this version:

```sh
pi-roam plugin off david.edit-message
```

The two plugins have distinct IDs. Installing this version does not restore a previously hidden branch.

## Updates

- **Local:** Run `git pull --ff-only` from the checkout root, then `pi-roam apply`. If dependencies changed, run `npm ci --ignore-scripts` before applying. Review other pending plugin changes first.
- **npm:** After publication, run `pi-roam plugin update npm:@nesyeklaf/pi-roam-edit-message`. See the [changelog](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/edit-message/CHANGELOG.md).

## Compatibility

Tested with Pi Roam 1.11.0. Supported range: `^1.11.0`. Requires the built-in plugins `pi.harness`, `pi.sessions` and `pi.transcript`.

## Usage

1. Wait for Pi to finish, then select the pencil on your prompt. Later turns stay visible while you edit.
2. For example, append `Include a short example.` to `Draft a release note for the new search filters.` Type `@` to select a mention, or start with `/` to choose a prompt template. Suggestions come from this session.
3. Choose **Abort** to return to your regular draft, or use **Send** or your configured send shortcut to submit the revision.

**Escape** closes an open suggestion menu first. With the menu closed, **Escape** cancels the edit. Cancelling creates no branch and sends nothing. Reloading before sending also exits edit mode.

## Permissions and privacy

You need **Send** and **Configure** access to the session. The session worker checks authorship and returns the prompt text and mention chips for editing, not the contents of referenced files. Roam resolves mentions again when you send.

Once Pi accepts the revision, the plugin switches the session to a new branch. Later messages on the old branch disappear from everyone’s active view. Pi keeps the old branch, but this plugin has no branch picker. For two sessions in the sidebar, use [Fork from here](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/fork) instead. Neither action undoes file changes or other tool effects.

## Limits

- Edit only your own supported text prompts in the idle main conversation. The editor has no attachment controls or session commands. The pencil depends on Roam’s transcript markup.
- The plugin refuses prompts that include a digest of people-only chat. A new branch cannot replay that context, so editing would silently drop it.
- Before sending, the plugin checks whether the conversation has changed. If it has, the plugin refuses the stale edit. Reopen the prompt and review the new history.
- That check cannot make sending and switching a single operation. Another message can arrive between them. If the connection drops, Pi may have received the revision even if the old branch is visible. Check before resending. Abort cannot recall a submitted prompt.

## Development

Use Node.js 26.15.1 or later in a [source checkout](https://github.com/nesyeklaf/pi-roam-plugins/tree/main). For browser tests, set `PI_ROAM_BROWSER_TESTS=1` and point `CHROMIUM_BIN` at the Chrome or Chromium executable. Run from the repository root:

```sh
npm ci --ignore-scripts
npm run check --workspace @nesyeklaf/pi-roam-edit-message
npm test --workspace @nesyeklaf/pi-roam-edit-message
```

The tests cover author checks, stale edits, Abort, draft isolation and both suggestion menus. [Contributing](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/CONTRIBUTING.md) · [Security](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/SECURITY.md)

## Credits

Adapted by nesyeklaf from [David Gasquez’s Edit Message](https://github.com/davidgasquez/dotfiles/tree/0374c64bf7b6ba85344e46a53b08052a5b47ae10/modules/agents/pi-roam/plugins/edit-message).

## License

[MIT](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/edit-message/LICENSE).
