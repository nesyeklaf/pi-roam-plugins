# Edit Message

## [0.3.2]

### Patch Changes

- 40bb07a: Show the verified npm install and update commands first in the package README. Local installation from a checkout remains available. No runtime changes.

## [0.3.1]

### Patch Changes

- b570c2a: Recheck the original conversation before switching branches, prevent failed sends from restoring discarded drafts and refuse edits that would silently lose a people-only chat digest.
- b570c2a: Move the local plugin source under `packages/` and prepare a standalone public package with installation instructions, a screenshot and the MIT license. Pi Roam 1.11.0 or later in the 1.x series is required.

## [0.3.0]

- Replace the dialog with Pi Roam's native composer in the chat dock, with session-scoped mention and prompt template suggestions.
- Keep the regular draft separate. Escape closes suggestions before it cancels the edit.

## [0.2.0]

- Open a prompt in a separate editor. Abort and Escape discard the edit without touching the draft or conversation.
- Check whether new messages arrived before creating a branch. Switch only after Pi accepts the revision.
- Preserve existing mentions and add English and German controls, with browser and server tests.
