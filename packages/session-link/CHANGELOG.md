# Copy session link

## [0.2.0]

### Minor Changes

- ef36193: Change the plugin ID to `roamkit.<name>`. Pi Roam treats this as a new plugin: turn it off again wherever you had turned it off, and remove the old source if both are listed.

### Patch Changes

- 13faa6a: Clarify installation and update instructions. The guides now show what happens to shared conversations, files and access when you use each plugin. No runtime changes.
- 3b20cec: Show how to copy a session link in a short animated README demo.

## [0.1.2]

### Patch Changes

- 40bb07a: Show the verified npm install and update commands first in the package README. Local installation from a checkout remains available. No runtime changes.

## [0.1.1]

### Patch Changes

- b570c2a: Move the local plugin source under `packages/` and prepare a standalone public package with installation instructions, a screenshot and the MIT license. Pi Roam 1.11.0 or later in the 1.x series is required.

## [0.1.0]

- Add **Copy session link** to the native session context menu. Keep the current chat open and copy only the selected session's local URL.
- Show a manual copy field if clipboard access fails.
