# Fork from here

## [0.3.0]

### Minor Changes

- ef36193: Change the plugin ID to `roamkit.<name>`. Pi Roam treats this as a new plugin: turn it off again wherever you had turned it off, and remove the old source if both are listed.

### Patch Changes

- 39bdf07: Keep Fork from here and Edit message in sight while an agent works. They are dimmed until it finishes and say why. Before, they disappeared.
- 13faa6a: Clarify installation and update instructions. The guides now show what happens to shared conversations, files and access when you use each plugin. No runtime changes.
- 3b20cec: Place Fork and Edit side by side below the right edge of your prompt. If you install only one plugin, its button sits at the right edge. Actions on Pi's replies stay in place.

## [0.2.1]

### Patch Changes

- 40bb07a: Show the verified npm install and update commands first in the package README. Local installation from a checkout remains available. No runtime changes.

## [0.2.0]

### Minor Changes

- b570c2a: Move the local plugin source under `packages/` and prepare a standalone public package with installation instructions, a screenshot and the MIT license. Pi Roam 1.11.0 or later in the 1.x series is required.

### Patch Changes

- b570c2a: Reject interrupted, failed and truncated assistant replies instead of using a partial answer as a fork boundary.

## [0.1.0]

- Fork a private session after your own prompt or a finished agent reply.
- Preserve the selected context across history pages, resets and compactions.
- Add English and German actions and integration tests with a scripted provider.
