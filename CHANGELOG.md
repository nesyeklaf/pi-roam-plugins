# Changelog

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
