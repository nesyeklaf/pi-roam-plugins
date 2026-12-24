# Edit Message

Edit your own prompt without losing sight of the rest of the conversation. The pencil opens a separate editor. Your regular draft stays in the composer.

- **Abort** or **Escape** closes the editor. No branch is created, nothing is sent, and later messages stay visible. Reloading before sending also discards the edit.
- **Send revision** or **Ctrl+Enter** / **Cmd+Enter** continues the session with the revised prompt. Enter alone adds a line. Pi switches to the new branch only after accepting the message.

**Sending changes the active conversation for everyone in the session.** Later turns on the previous branch will no longer be visible. The old branch remains stored, but this plugin has no branch picker. Use [Fork from here](../fork/) instead if you want a separate private session. Neither plugin rolls back files or other tool effects.

## Switching from david.edit-message

The original plugin changes branches as soon as you press the pencil. Disable it before enabling this version so you can tell which pencil you are using. From the repository root, with Pi Roam running:

```sh
pi-roam plugin off david.edit-message
pi-roam plugin install ./edit-message
```

If you do not have the original installed, skip the first command. You can also use Plugins settings. This version has its own ID, `roamkit.edit-message`, and does not change the original installation. Installing it does **not** restore an earlier branch that is already hidden.

## Behavior and limits

- Tested on Pi Roam 1.11.0. The main conversation must be idle and you need Send and Configure access. The pencil appears on your own supported text prompts, not agent replies. Its placement depends on Roam's transcript markup.
- Existing mentions remain editable as chips. Keep or delete them. Typing a new `@name` in this editor only inserts text. When you send, Roam resolves retained mentions again.
- If another message arrives while you edit, submission is refused. Reopen the prompt to review the current conversation. No prompt is sent on a stale preview.
- Sending and switching are separate operations. If the connection drops during submission or switching, the revision may have reached Pi even if the original branch is still visible. Check before resending. Abort cannot recall an already submitted message.

## Credits

Adapted from [David Gasquez's Edit Message](https://github.com/davidgasquez/dotfiles/tree/0374c64bf7b6ba85344e46a53b08052a5b47ae10/modules/agents/pi-roam/plugins/edit-message). [MIT license](../LICENSE).
