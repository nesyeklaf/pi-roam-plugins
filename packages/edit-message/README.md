# Edit Message

Use Pi Roam's composer to revise an earlier prompt. Your draft stays separate, and later messages remain visible while you edit.

**When you send the edit, everyone in the session switches to the new branch.** Messages that followed the original prompt disappear from view. Pi keeps the original branch, but this plugin can't switch back to it. To keep both conversations in the sidebar, use [Fork from here](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/fork) instead.

![A prompt open for editing in the native composer with Abort and Send controls](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/edit-message/assets/screenshot.png)

## Usage

1. Wait for Pi to finish, then click the pencil on one of your prompts in the main conversation.
2. Change the text. For example, add "Include a short example" to a request for release notes. Type `@` to see available mentions or start with `/` to choose a prompt template. Both menus show suggestions for this session.
3. Choose **Abort** to discard your edits and return to your draft. To submit the revision, choose **Send** or use your usual send shortcut.

Press **Escape** to cancel. If a suggestion menu is open, the first press closes it. Cancelling or reloading before you send discards the edit without creating a branch or contacting the model.

## Install

Only Pi owners can install plugins. If Pi Roam isn't running, start it with `pi-roam start`.

If you use `david.edit-message`, [turn it off first](#switching-from-davidedit-message) to avoid two pencil buttons.

`roamkit.edit-message` works on its own. Install it from npm or a local checkout, not both.

### [npm](https://www.npmjs.com/package/@nesyeklaf/pi-roam-edit-message)

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-edit-message
```

### Local checkout

If you installed the plugin before it moved to `packages/`, [follow the migration guide](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/docs/migration.md) instead.

```sh
git clone https://github.com/nesyeklaf/pi-roam-plugins.git
cd pi-roam-plugins
pi-roam plugin install ./packages/edit-message
```

Keep the checkout in place. Pi Roam loads the plugin directly from `packages/edit-message`.

### Switching from david.edit-message

The original plugin switches branches as soon as you click its pencil. Disable it before installing this version:

```sh
pi-roam plugin off david.edit-message
```

Installing `roamkit.edit-message` won't restore a branch that `david.edit-message` hid.

## Updates

For an npm installation, run:

```sh
pi-roam plugin update npm:@nesyeklaf/pi-roam-edit-message
```

**Local checkout:** Run `git pull --ff-only` from the repository root. If dependencies changed, run `npm ci --ignore-scripts`. Check **Plugins** before you run `pi-roam apply`: it applies pending changes to all plugins.

[Changelog](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/edit-message/CHANGELOG.md)

## Compatibility

We tested this plugin with Pi Roam 1.11.0 on Windows and Linux. It also supports later 1.x versions (`^1.11.0`).

Required built-in plugins: `pi.harness`, `pi.sessions` and `pi.transcript`.

## Permissions and privacy

You need **Send** and **Configure** access to the session. Pi checks that you wrote the prompt. The editor loads your text and mentions, not the contents of the files you mentioned. Pi resolves those references again when you send.

The plugin switches branches only after Pi accepts your revision. The switch doesn't undo file edits or other actions that tools have already taken.

## Limits

- You can edit your own text prompts only when the main conversation is idle. The editor has no attachment controls or session commands. Changes to Pi Roam's transcript markup can hide the pencil.
- If a prompt includes a summary of chat between people, the plugin refuses the edit. The new branch can't reproduce that context.
- If the conversation changes before you send, the plugin rejects the edit. Review the new messages and reopen the prompt. The plugin checks again before switching branches, but a message can still arrive between the check and the switch.
- If the connection drops or the plugin reports a conflict, **check before resending**. Pi may already be processing the revision on a separate branch even if you still see the original. **Abort** can't recall a submitted prompt.

## Development

Use Node.js 26.15.1 or later. To run browser tests, set `PI_ROAM_BROWSER_TESTS=1` and point `CHROMIUM_BIN` to your Chrome or Chromium executable.

Run these commands from the [repository root](https://github.com/nesyeklaf/pi-roam-plugins/tree/main):

```sh
npm ci --ignore-scripts
npm run check --workspace @nesyeklaf/pi-roam-edit-message
npm test --workspace @nesyeklaf/pi-roam-edit-message
```

The tests cover authorship, changes during an edit, draft recovery, **Abort** and both suggestion menus.

[Contributing](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/CONTRIBUTING.md) · [Security](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/SECURITY.md)

## Credits

Adapted by nesyeklaf from [David Gasquez’s Edit Message](https://github.com/davidgasquez/dotfiles/tree/0374c64bf7b6ba85344e46a53b08052a5b47ae10/modules/agents/pi-roam/plugins/edit-message).

## License

[MIT](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/edit-message/LICENSE).
