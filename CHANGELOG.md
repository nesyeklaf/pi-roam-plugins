# Changelog

Each plugin now has its own version and changelog:

- [Fork from here](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/fork/CHANGELOG.md)
- [Edit Message](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/edit-message/CHANGELOG.md)
- [Copy session link](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/session-link/CHANGELOG.md)

## Unreleased

- Add private Threads and GenUI replacements with personal dismissal and editable GenUI drafts. No public package versions change.
- Include an optional native Inbox patch and a Windows main updater that builds and tests it before switching launchers.

- Move the three plugins under `packages/` as independent npm workspaces. Keep their Pi Roam IDs and set the supported baseline to Pi Roam 1.11.0.
- Use the [migration guide](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/docs/migration.md) to switch existing local sources. The first npm releases are pending.

The entries below record the original folder releases.

## Copy session link 0.1.0

- Add **Copy session link** to the native session context menu. Keep the current chat open and copy only the selected session's local URL.
- Show a manual copy field if clipboard access fails.

## Edit Message 0.3.0

- Replace the dialog with Pi Roam's native composer in the chat dock, with session-scoped mention and prompt template suggestions.
- Keep the regular draft separate. Escape closes suggestions before it cancels the edit.

## Edit Message 0.2.0

- Open a prompt in a separate editor. Abort and Escape discard the edit without touching the draft or conversation.
- Check whether new messages arrived before creating a branch. Switch only after Pi accepts the revision.
- Preserve existing mentions and add English and German controls, with browser and server tests.

## Fork from here 0.1.0

- Fork a private session after your own prompt or a finished agent reply.
- Preserve the selected context across history pages, resets and compactions.
- Add English and German actions and integration tests with a scripted provider.
